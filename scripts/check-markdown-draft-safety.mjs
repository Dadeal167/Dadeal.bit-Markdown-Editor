import { chooseSaveFormat } from './editor-test-ui.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { unzipSync } from 'fflate'

const app = pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const yaml = '---\ntitle: 草稿回归\nbudget: "$120"\n---\n\n'
const source = yaml + [
  '# 草稿回归', '',
  '- [ ] 未完成', '- [x] 已完成', '  - [ ] 嵌套任务', '- 普通项目', '- \\[x\\] 字面括号', '',
  '> [!TIP]', '> 有 **两段** 内容。', '>', '> 第二段。', '',
  '正文含 $x^2+1$ 和 `$x$`。',
].join('\n')
const browser = await chromium.launch({ channel: 'msedge' })

try {
  for (const backend of ['indexeddb', 'localstorage']) {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
    if (backend === 'localstorage') await context.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', { value: undefined })
    })
    try {
      const open = async () => {
        const page = await context.newPage()
        await page.goto(app)
        await page.waitForFunction((expected) => window.__EDITOR__?.isInitialized && window.__DOCSTORE__?.backend === expected, backend)
        return page
      }
      const first = await open()
      const importMarkdown = async (name, markdown) => {
        const chooser = first.waitForEvent('filechooser')
        await first.getByTitle('打开', { exact: true }).click()
        await (await chooser).setFiles({ name: name + '.md', mimeType: 'text/markdown', buffer: Buffer.from(markdown) })
        await first.waitForFunction((expected) => document.querySelector('.zh-title')?.value === expected, name)
      }
      const download = async (format) => {
        const pending = first.waitForEvent('download')
        await first.getByTitle('保存', { exact: true }).click()
        await chooseSaveFormat(first, format)
        return readFile(await (await pending).path())
      }
      await importMarkdown('草稿回归', source)
      if (backend === 'indexeddb') {
        const tasks = first.getByRole('checkbox', { name: '任务完成状态' })
        assert.equal(await tasks.count(), 3)
        await tasks.first().check()
        const alert = first.locator('.zh-prose blockquote[data-github-alert="TIP"]')
        assert.equal(await alert.locator('.zh-alert-label').innerText(), '提示')
        assert.deepEqual(await alert.locator('p').allTextContents(), ['有 两段 内容。', '第二段。'])
        const plain = (await download('plain')).toString()
        const archive = unzipSync(await download('zip'))
        for (const markdown of [plain, Buffer.from(archive['草稿回归.md']).toString()]) {
          assert.ok(markdown.startsWith(yaml))
          assert.match(markdown, /^- \[x\] 未完成/m)
          assert.match(markdown, /^  - \[ \] 嵌套任务/m)
          assert.match(markdown, /^- 普通项目/m)
          assert.match(markdown, /^- \\\[x\\\] 字面括号/m)
          assert.match(markdown, /^> \[!TIP\]\n> 有 \*\*两段\*\* 内容。\n>\s*\n> 第二段。/m)
          assert.match(markdown, /\$x\^2\+1\$ 和 `\$x\$`/)
        }
        await importMarkdown('往返检查', plain)
        assert.equal(await tasks.count(), 3)
        await first.locator('.zh-prose blockquote[data-github-alert="TIP"]').waitFor()
        await importMarkdown('表格往返', [
          '~~~text', '| 代码里的竖线 |', '~~~', '',
          '| 表头左 | 表头右 |', '| --- | --- |', '| a\\|b | 正文右侧 |',
        ].join('\n'))
        const cells = first.locator('.ProseMirror table tr').nth(1).locator('td')
        assert.deepEqual(await cells.allTextContents(), ['a|b', '正文右侧'])
        await importMarkdown('竖线往返', (await download('plain')).toString())
        assert.deepEqual(await cells.allTextContents(), ['a|b', '正文右侧'])
        await first.locator('.ProseMirror th').first().click()
        await first.evaluate(() => {
          const editor = window.__EDITOR__
          const headers = []
          editor.state.doc.descendants((node, pos) => { if (node.type.name === 'tableHeader') headers.push(pos) })
          if (!editor.commands.setCellSelection({ anchorCell: headers[0], headCell: headers[1] })) {
            throw new Error('无法选中测试表头')
          }
        })
        await first.getByTitle('合并选中的多个单元格', { exact: true }).click()
        await importMarkdown('合并表头往返', (await download('plain')).toString())
        assert.equal(await first.locator('.ProseMirror th').first().getAttribute('colspan'), '2')
        assert.deepEqual(await cells.allTextContents(), ['a|b', '正文右侧'])
        await importMarkdown('草稿回归', '编辑前正文。')
      }

      const second = await open()
      await second.waitForFunction(() => document.querySelector('.zh-title')?.value === '草稿回归')
      const append = async (page, marker) => {
        const body = page.locator('.ProseMirror')
        await body.press('Control+End')
        await page.keyboard.insertText(marker)
        const saved = () => page.evaluate(async ({ marker, backend }) => {
          const docs = backend === 'localstorage' ? JSON.parse(localStorage.getItem('md-editor-docs-v1')).docs
            : await new Promise((done, fail) => {
              const open = indexedDB.open('md-editor-docs')
              open.onerror = () => fail(open.error)
              open.onsuccess = () => {
                const db = open.result
                const all = db.transaction('docs').objectStore('docs').getAll()
                all.onsuccess = () => { db.close(); done(all.result) }
                all.onerror = () => { db.close(); fail(all.error) }
              }
            })
          return docs.some((doc) => doc.title === '草稿回归' && doc.md.includes(marker))
        }, { marker, backend })
        for (let attempt = 0; attempt < 40; attempt++) {
          if (await saved()) return
          await new Promise((done) => setTimeout(done, 150))
        }
        throw new Error(`草稿未保存：${marker}`)
      }
      await append(first, '第一标签页的修改。')
      await append(second, '第二标签页的修改。')
      await second.getByRole('status').getByText(/已在文档列表保留.*冲突副本/).waitFor()
      await append(second, '继续输入。')
      const reopened = await open()
      await reopened.waitForFunction(() => document.querySelector('.zh-prose')?.textContent.includes('继续输入。'))
      assert.match(await reopened.locator('.ProseMirror').innerText(), /第二标签页的修改。继续输入。/)
      await reopened.getByRole('button', { name: '文档', exact: true }).click()
      const copy = reopened.locator('.zh-docmenu__open').filter({ has: reopened.getByText('草稿回归（冲突副本）', { exact: true }) })
      await copy.first().waitFor()
      assert.equal(await copy.count(), 1)
      await copy.click()
      assert.match(await reopened.locator('.ProseMirror').innerText(), /第一标签页的修改。/)
      if (backend === 'indexeddb') {
        const image = await first.evaluate(() => {
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 900
          const context = canvas.getContext('2d')
          const pixels = context.createImageData(900, 900)
          let seed = 839582
          for (let i = 0; i < pixels.data.length; i += 4) {
            seed ^= seed << 13
            seed ^= seed >>> 17
            seed ^= seed << 5
            pixels.data[i] = seed & 255
            pixels.data[i + 1] = (seed >>> 8) & 255
            pixels.data[i + 2] = (seed >>> 16) & 255
            pixels.data[i + 3] = 255
          }
          context.putImageData(pixels, 0, 0)
          return canvas.toDataURL('image/png')
        })
        assert.ok(image.length > 2 * 1024 * 1024)
        await importMarkdown('大图草稿', '![图片](' + image + ')\n\n原文。')
        const pending = first.getByRole('tab', { name: '大图草稿' }).locator('.zh-document-tab__pending')
        await pending.waitFor()
        await pending.waitFor({ state: 'hidden' })
        await first.locator('.ProseMirror').press('Control+End')
        await first.keyboard.insertText('刷新前最后输入。')
        await first.reload()
        await first.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent.includes('刷新前最后输入。'))
      }
      console.log(`PASS: ${backend} 冲突提示、两份内容持久化、单标签页继续写入。`)
    } finally {
      await context.close()
    }
  }
  console.log('PASS: YAML、任务清单、提示块、公式、表格、Markdown/ZIP 往返和大图草稿刷新恢复。')
} finally {
  await browser.close()
}
