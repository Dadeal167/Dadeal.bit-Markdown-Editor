import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { chromium } from 'playwright-core'
import { unzipSync } from 'fflate'
import { chooseSaveFormat } from './editor-test-ui.mjs'

const [, , websitePath] = process.argv
if (!websitePath) throw new Error('Build the online editor, then run: node scripts/check-artwork-insert.mjs <website checkout>')

const website = resolve(websitePath)
const online = resolve('dist/online')
await stat(resolve(website, 'image-to-formula/index.html'))
await stat(resolve(online, 'index.html'))

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
    const editor = pathname.startsWith('/editor/')
    const root = editor ? online : website
    const path = editor ? pathname.slice('/editor'.length) : pathname
    const file = resolve(root, '.' + path + (path.endsWith('/') ? 'index.html' : ''))
    if (!file.startsWith(root + sep)) {
      response.writeHead(403).end()
      return
    }
    const bytes = await readFile(file)
    response.writeHead(200, { 'Content-Type': mimeTypes[extname(file)] ?? 'application/octet-stream' }).end(bytes)
  } catch {
    response.writeHead(404).end()
  }
})

const baseline = '这一句需要保留。'
const trailing = '配图后面还有正文。'
const title = '图片转公式联动验收'
const image = pg => pg.locator('.ProseMirror img[src^="data:image/png;base64,"]')
const waitEditor = pg => pg.waitForFunction(() => window.__EDITOR__?.isInitialized, undefined, { timeout: 20000 })
const waitSaved = pg => pg.locator('.zh-statusbar__save-state').getByText('已保存到本机', { exact: true }).waitFor({ timeout: 15000 })

async function openWorkbench(page) {
  await page.getByTitle('插入', { exact: true }).click()
  await page.locator('[data-key="image-to-formula"]:visible').click()
  return page.frameLocator('iframe[title="图片转公式工作台"]')
}

async function run(origin, browser) {
  const errors = []
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true, reducedMotion: 'reduce' })
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)))

  try {
    const page = await context.newPage()
    await page.goto(origin + '/editor/')
    await waitEditor(page)
    await page.locator('.zh-title').fill(title)
    await page.evaluate(([before, after]) => {
      const editor = window.__EDITOR__
      editor.commands.setContent({
        type: 'doc',
        content: [before, after].map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
      })
      editor.commands.setTextSelection({ from: 1, to: 1 + before.length })
    }, [baseline, trailing])

    const frame = await openWorkbench(page)
    await frame.getByRole('button', { name: '插入当前稿件', exact: true }).click({ timeout: 25000 })
    await image(page).first().waitFor({ timeout: 12000 })
    assert.equal(await image(page).count(), 1)
    assert.equal(await image(page).first().evaluate(el => el.naturalWidth > 0), true)
    assert.deepEqual(await page.evaluate(() => window.__EDITOR__.state.doc.content.content.map(node => [node.type.name, node.textContent])),
      [['paragraph', baseline], ['image', ''], ['paragraph', trailing]])
    assert.match(await page.evaluate(() => window.__MD__()), /!\[.+\]\(data:image\/png;base64,/)
    await waitSaved(page)
    await page.close()

    const reloaded = await context.newPage()
    await reloaded.goto(origin + '/editor/')
    await waitEditor(reloaded)
    await image(reloaded).first().waitFor({ timeout: 15000 })
    assert.equal(await image(reloaded).count(), 1)
    assert.equal(await reloaded.locator('.zh-title').inputValue(), title)
    assert.ok((await reloaded.evaluate(() => window.__MD__())).includes(trailing))
    console.log('PASS desktop in-editor insertion preserves selected text, caret placement, Markdown, and the reopened draft.')

    await reloaded.getByTitle('保存', { exact: true }).click()
    const htmlPending = reloaded.waitForEvent('download')
    await chooseSaveFormat(reloaded, 'html')
    const html = await readFile(await (await htmlPending).path(), 'utf8')
    assert.match(html, /<img[^>]+data:image\/png;base64,/)
    assert.ok(html.includes(baseline))
    assert.doesNotMatch(html, /dadealbit-artwork:/)

    await reloaded.getByTitle('保存', { exact: true }).click()
    const wordPending = reloaded.waitForEvent('download', { timeout: 30000 })
    await chooseSaveFormat(reloaded, 'docx')
    const word = unzipSync(new Uint8Array(await readFile(await (await wordPending).path())))
    assert.ok(Object.entries(word).some(([name, entry]) => name.startsWith('word/media/') && entry.length > 1000))
    console.log('PASS HTML and Word export include the inserted artwork.')

    const originalPreview = await image(reloaded).first().getAttribute('src')
    await image(reloaded).first().dblclick()
    const reopen = reloaded.frameLocator('iframe[title="图片转公式工作台"]')
    await reopen.locator('#insert-artwork:enabled').waitFor({ timeout: 25000 })
    assert.equal(await reopen.locator('#colors').inputValue(), '24')
    await reopen.locator('#resolution').evaluate(input => {
      input.value = '384'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await reopen.locator('#colors').evaluate(input => {
      input.value = '8'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await reopen.getByRole('button', { name: '更新稿件配图' }).click({ timeout: 25000 })
    await reloaded.getByRole('dialog', { name: '图片转公式', exact: true }).waitFor({ state: 'hidden' })
    assert.equal(await image(reloaded).count(), 1)
    assert.ok((await image(reloaded).first().getAttribute('src')) !== originalPreview, 'Preview must change')
    await waitSaved(reloaded)
    await reloaded.reload()
    await image(reloaded).first().dblclick()
    await reopen.locator('#insert-artwork:enabled').waitFor({ timeout: 25000 })
    assert.equal(await reopen.locator('#colors').inputValue(), '8')
    assert.equal(await reopen.locator('#resolution').inputValue(), '384')
    await reloaded.getByRole('button', { name: '关闭', exact: true }).click()
    console.log('PASS reopening restores source and settings; re-edit replaces the same image and persists.')

    const stale = await openWorkbench(reloaded)
    await reloaded.evaluate(() => window.__EDITOR__.commands.insertContentAt(1, '后台更新'))
    await stale.getByRole('button', { name: '插入当前稿件', exact: true }).click({ timeout: 25000 })
    await stale.getByRole('status').getByText(/正文已在后台更新/).waitFor({ timeout: 12000 })
    assert.equal(await image(reloaded).count(), 1)
    await stale.getByRole('button', { name: '试用示例' }).press('Escape')
    await reloaded.getByRole('dialog', { name: '图片转公式', exact: true }).waitFor({ state: 'hidden' })
    await waitSaved(reloaded)
    console.log('PASS a changed draft rejects the stale insertion and keeps the artwork available for export.')

    const workbench = await context.newPage()
    await workbench.setViewportSize({ width: 390, height: 800 })
    await workbench.goto(origin + '/image-to-formula/')
    const popupPending = workbench.waitForEvent('popup', { timeout: 25000 })
    await workbench.getByRole('button', { name: '插入编辑器', exact: true }).click({ timeout: 25000 })
    const popup = await popupPending
    await waitEditor(popup)
    const preview = popup.getByRole('dialog', { name: '插入生成的配图' })
    await preview.getByRole('button', { name: '插入当前稿件' }).waitFor({ timeout: 22000 })
    const target = preview.getByLabel('目标稿件')
    const oldDraft = await target.locator('option', { hasText: title }).getAttribute('value')
    assert.ok(oldDraft)
    assert.equal(await target.inputValue(), oldDraft)
    assert.equal(await preview.locator('img').evaluate(el => el.naturalWidth > 0), true)
    assert.equal(await image(popup).count(), 1)
    await preview.getByRole('button', { name: '插入当前稿件' }).click()
    await popup.waitForFunction(() => document.querySelectorAll('.ProseMirror img[src^="data:image/png;base64,"]').length === 2)
    assert.equal(new URL(popup.url()).searchParams.has('artwork'), false)
    await waitSaved(popup)
    await popup.reload()
    await popup.waitForFunction(() => document.querySelectorAll('.ProseMirror img[src^="data:image/png;base64,"]').length === 2)
    const createPopup = workbench.waitForEvent('popup', { timeout: 25000 })
    await workbench.getByRole('button', { name: '插入编辑器', exact: true }).click()
    const created = await createPopup
    await waitEditor(created)
    const createPreview = created.getByRole('dialog', { name: '插入生成的配图' })
    await createPreview.getByLabel('目标稿件').selectOption('')
    await createPreview.getByRole('button', { name: '新建稿件并插入' }).click()
    await image(created).first().waitFor()
    assert.equal(await image(created).count(), 1)
    assert.equal(await created.locator('.zh-title').inputValue(), '')
    await waitSaved(created)

    const choosePopup = workbench.waitForEvent('popup', { timeout: 25000 })
    await workbench.getByRole('button', { name: '插入编辑器', exact: true }).click()
    const chosen = await choosePopup
    await waitEditor(chosen)
    const choosePreview = chosen.getByRole('dialog', { name: '插入生成的配图' })
    await choosePreview.getByLabel('目标稿件').selectOption(oldDraft)
    await choosePreview.getByRole('button', { name: '插入所选稿件' }).click()
    await chosen.waitForFunction(() => document.querySelectorAll('.ProseMirror img[src^="data:image/png;base64,"]').length === 3)
    assert.equal(await chosen.locator('.zh-title').inputValue(), title)
    assert.equal(await image(created).count(), 1)
    console.log('PASS standalone transfer supports the current draft, another saved draft, and a new draft.')

    await chosen.evaluate(() => {
      window.addEventListener('message', event => {
        if (event.source !== window || event.data?.type !== 'dadealbit.zhihu-import.v1') return
        window.__zhihuRequestedUrl = event.data.url
        const reply = event.ports[0]
        reply.postMessage({ type: 'ready' })
        reply.postMessage({
          type: 'result', url: event.data.url, title: '知乎分享验收',
          markdown: '分享正文，含公式 $x^2+1$。', linkedImages: 0,
        })
      })
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', '【手机端分享标题】 - 知乎\nhttps://zhuanlan.zhihu.com/p/1234567890?source=share')
      window.__EDITOR__.view.dom.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    })
    const zhihu = chosen.getByRole('dialog', { name: '从知乎链接导入' })
    await zhihu.getByText('识别到「手机端分享标题」').waitFor()
    assert.equal(await chosen.evaluate(() => window.__zhihuRequestedUrl), undefined)
    await zhihu.getByRole('button', { name: '导入知乎内容' }).click()
    await chosen.getByRole('tab', { name: '知乎分享验收', selected: true }).waitFor()
    assert.equal(await chosen.evaluate(() => window.__zhihuRequestedUrl), 'https://zhuanlan.zhihu.com/p/1234567890')
    assert.match(await chosen.evaluate(() => window.__MD__()), /\$x\^2\+1\$/)
    assert.deepEqual(errors, [])
    console.log('PASS Zhihu share text previews its title and imports only the confirmed, canonical link.')
  } finally {
    await context.close()
  }
}

await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolve)
})
try {
  const options = process.env.DADEALBIT_TEST_CHROMIUM
    ? { executablePath: process.env.DADEALBIT_TEST_CHROMIUM }
    : { channel: 'msedge' }
  const browser = await chromium.launch({ ...options, headless: true })
  try {
    await run('http://127.0.0.1:' + server.address().port, browser)
  } finally {
    await browser.close()
  }
} finally {
  await new Promise(resolve => server.close(resolve))
}
