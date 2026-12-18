import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 }, acceptDownloads: true, offline: true })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') console.log(message.text()) })
  const app = pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
  const waitReady = () => page.waitForFunction(() => window.__EDITOR__?.isInitialized && window.__DOCSTORE__?.backend === 'indexeddb')
  const more = async (label) => {
    await page.getByTitle('更多', { exact: true }).click()
    await page.getByRole('button', { name: label, exact: true }).click()
  }
  const setSource = async (md) => {
    await more('编辑 Markdown 源码')
    const source = page.getByRole('dialog', { name: 'Markdown 源码' })
    await source.getByRole('textbox', { name: '编辑 Markdown 源码' }).fill(md)
    await source.getByRole('button', { name: '应用更改', exact: true }).click()
  }
  await page.goto(app)
  await waitReady()
  await page.locator('.zh-title').fill('阅读检查')
  await setSource('这道题应始终保留。\n\n$x^2=1$')
  const current = () => page.evaluate(() => window.__EDITOR__.getJSON())
  const visibleBefore = await current()
  const prose = page.locator('.ProseMirror')
  await more('阅读模式')
  await page.getByRole('button', { name: '退出阅读模式' }).waitFor()
  assert.equal(await page.getByRole('region', { name: '编辑工具栏' }).isVisible(), false)
  assert.equal(await page.locator('.zh-statusbar').isVisible(), false)
  assert.equal(await prose.getAttribute('contenteditable'), 'false')
  assert.equal(await page.locator('.zh-title').evaluate(node => node.readOnly), true)
  assert.deepEqual(await page.locator('.editor-card').evaluate(node => {
    const style = getComputedStyle(node)
    return [style.borderTopWidth, style.borderBottomWidth]
  }), ['0px', '0px'])
  await page.locator('.zh-title').focus()
  await page.keyboard.type('禁止修改标题')
  assert.equal(await page.locator('.zh-title').inputValue(), '阅读检查')
  await prose.getByText('这道题应始终保留。', { exact: true }).click()
  await page.keyboard.type('禁止修改正文')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+Alt+n')
  const formula = await page.locator('.math-node').first().boundingBox()
  await page.mouse.click(formula.x + formula.width / 2, formula.y + formula.height / 2)
  assert.equal(await page.getByRole('dialog').count(), 0)
  await prose.dispatchEvent('paste', { clipboardData: await page.evaluateHandle(() => {
    const data = new DataTransfer()
    data.setData('text/plain', '禁止粘贴修改')
    return data
  }) })
  await page.evaluate(() => window.__EDITOR__.commands.insertContent('<p>禁止绕过输入锁</p>'))
  assert.deepEqual(await current(), visibleBefore)
  await page.keyboard.press('Escape')
  await page.getByRole('region', { name: '编辑工具栏' }).waitFor()
  assert.equal(await prose.getAttribute('contenteditable'), 'true')
  await page.keyboard.press('Control+Alt+r')
  await page.getByRole('button', { name: '退出阅读模式' }).click()
  await page.getByRole('region', { name: '编辑工具栏' }).waitFor()
  await page.locator('.zh-title').fill('继续编辑')
  assert.equal(await page.locator('.zh-title').inputValue(), '继续编辑')
  assert.deepEqual(errors, [])
  console.log('PASS: 阅读模式无上下工具栏，标题、键入、粘贴、快捷键和正文变更均受锁定，退出后恢复编辑。')
} finally { await browser.close() }
