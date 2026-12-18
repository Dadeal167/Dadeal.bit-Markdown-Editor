import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const app = process.env.PRACTICE_TEST_URL ?? pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, offline: app.startsWith('file:') })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const ready = () => page.waitForFunction(() => window.__EDITOR__?.isInitialized && window.__DOCSTORE__?.backend === 'indexeddb')
  async function more(label, group) {
    await page.getByTitle('更多', { exact: true }).click()
    const menu = group ? page.getByRole('group', { name: group, exact: true }) : page.locator('.zh-menu--organized')
    await menu.getByRole('button', { name: label, exact: true }).click()
  }
  const popup = page.getByRole('dialog', { name: '练习与错题本' })
  const md = [
    'Prelude not part of the sheet.',
    '',
    '> [!EXAMPLE]{practice-quadratic} 二次函数',
    '>',
    '> 求函数 $y=x^2+2x$ 的最小值。',
    '',
    '<!-- dadealbit:edition hint -->',
    '',
    '把二次式配方。',
    '',
    '<!-- /dadealbit:edition -->',
    '',
    '<!-- dadealbit:edition solution -->',
    '',
    '专属解析：最小值为负一。',
    '',
    '<!-- /dadealbit:edition -->',
    '',
    '\x60\x60\x60dadealbit-quiz',
    JSON.stringify({ question: '3×7 等于多少？', answers: ['21'], hint: '九九乘法表。' }),
    '\x60\x60\x60',
    '',
  ].join('\n')

  await page.goto(app, { waitUntil: 'domcontentloaded' })
  await ready()
  await page.locator('.zh-title').fill('练习功能验证')
  await more('编辑 Markdown 源码')
  const editor = page.getByRole('dialog', { name: 'Markdown 源码' })
  await editor.getByRole('textbox', { name: '编辑 Markdown 源码' }).fill(md)
  await editor.getByRole('button', { name: '应用更改', exact: true }).click()
  await page.locator('.zh-statement[data-kind="EXAMPLE"]').waitFor()
  const before = await page.evaluate(() => window.__EDITOR__.getJSON())

  await more('练习与错题本', '学术管理')
  await popup.getByText('二次函数', { exact: true }).waitFor()
  assert.equal(await popup.locator('math').count(), 1)
  assert.equal(await popup.getByText('专属解析：最小值为负一。').isVisible(), false)
  await popup.getByText('查看答案和解析').click()
  await popup.getByText('专属解析：最小值为负一。').waitFor()
  const download = page.waitForEvent('download')
  await popup.getByRole('button', { name: '导出练习卷（.md）' }).click()
  const file = await download
  const exercise = await readFile(await file.path(), 'utf8')
  assert.match(file.suggestedFilename(), /练习卷\.md$/u)
  assert.match(exercise, /\$y=x\^2\+2x\$/)
  assert.match(exercise, /3×7 等于多少/)
  assert.doesNotMatch(exercise, /专属解析|九九乘法表|answers|21|Prelude/)

  await popup.getByRole('button', { name: '做错了，加入错题本' }).click()
  await popup.getByText('已加入错题本，可立即复习。').waitFor()
  await popup.getByRole('button', { name: '下一题' }).click()
  await popup.getByText('3×7 等于多少？').waitFor()
  await popup.getByRole('button', { name: /错题本 · 1 道待复习/ }).click()
  await popup.getByText('二次函数', { exact: true }).waitFor()
  await popup.getByRole('button', { name: '记住了' }).click()
  await popup.getByText('暂时没有到期的错题。').waitFor()
  assert.deepEqual(await page.evaluate(() => window.__EDITOR__.getJSON()), before)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await ready()
  await more('练习与错题本', '学术管理')
  await popup.getByRole('button', { name: '错题本', exact: true }).click()
  await popup.getByText('暂时没有到期的错题。').waitFor()
  await popup.getByRole('button', { name: '查看全部错题' }).click()
  await popup.getByText('二次函数', { exact: true }).waitFor()
  assert.match(await popup.locator('.zh-practice__source').innerText(), /练习功能验证 · 下次复习/u)
  const rows = await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('md-editor-docs')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('meta')
      const read = tx.objectStore('meta').getAll(IDBKeyRange.bound('practice-review:', 'practice-review:\uffff'))
      read.onerror = () => reject(read.error)
      read.onsuccess = () => resolve(read.result.map(({ v }) => ({ stage: v.stage, due: v.due })))
      tx.oncomplete = () => db.close()
    }
  }))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].stage, 1)
  assert.ok(rows[0].due > Date.now() + 23 * 3_600_000)
  assert.deepEqual(errors, [])
  console.log('练习题抽取、公式渲染、答案折叠、练习卷、错题与间隔复习通过。')
} finally {
  await browser.close()
}
