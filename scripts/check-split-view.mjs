import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const offline = pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const origin = 'https://dadealbit.xyz'
const onlineRoot = resolve('dist/online')
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
const titleA = '笔记 A'
const titleB = 'NOTE-B'
const draftB = [
  '前置条件', '', '## 目标小节', '', '数学公式 $x^2+y^2=1$。',
  '', '| 项 | 值 |', '| --- | --- |', '| 半径 | 1 |',
  '', '> [!TIP]', '> 注意定义域', '', '- [x] 检查公式',
  '', '~~~text', '对照中的代码块', '~~~',
].join('\n')

async function paletteCommand(page, query, name = query) {
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: '全局命令面板' })
  await palette.getByRole('combobox').fill(query)
  await palette.getByRole('option', { name }).click()
  await palette.waitFor({ state: 'hidden' })
}

async function setDraft(page, title, markdown, create = false) {
  if (create) await page.getByRole('button', { name: '新建文档标签页' }).click()
  await page.locator('.zh-title').fill(title)
  await page.evaluate((body) => {
    if (!window.__EDITOR__.commands.setContent(body)) throw new Error('加载测试草稿失败')
    window.__EDITOR__.commands.focus('start')
  }, markdown)
}

function waitForDraft(page, title) {
  return page.waitForFunction((value) => document.querySelector('.zh-title').value === value, title)
}

async function checkSplit(page) {
  const panel = page.getByRole('complementary', { name: '分屏对照' })
  const editor = page.locator('.ProseMirror')
  const card = page.locator('.editor-card')
  const standardWidth = (await card.boundingBox()).width
  await paletteCommand(page, '左右分屏', /切换左右分屏/)
  await panel.waitFor()
  await panel.getByRole('combobox').selectOption({ label: titleB })
  const preview = panel.frameLocator('iframe')
  await preview.getByRole('heading', { name: '目标小节', exact: true }).waitFor()
  await preview.locator('math').first().waitFor()
  assert.doesNotMatch(await preview.locator('body').innerText(), /x\^2\+y\^2=1/, '分屏草稿预览公式不应泄露原始 LaTeX annotation 源码')
  await preview.locator('table').waitFor()
  await preview.locator('pre').getByText('对照中的代码块').waitFor()
  await preview.getByText('注意定义域').waitFor()
  await preview.getByText('检查公式').waitFor()
  assert.equal(await preview.locator('.zh-task-checkbox:checked, [data-task-checked="true"], input:checked').count(), 1)
  assert.equal(await panel.locator('iframe').getAttribute('sandbox'), '')
  await panel.getByRole('button', { name: '在左侧编辑此草稿' }).click()
  await waitForDraft(page, titleB)
  await panel.getByRole('heading', { name: titleA, exact: true }).waitFor()

  await panel.getByRole('button', { name: 'Markdown 源码实时对照' }).click()
  const source = panel.getByRole('textbox', { name: '当前草稿 Markdown 源码' })
  await page.waitForFunction(() => document.querySelector('.zh-split-pane textarea')?.value.includes('目标小节'))
  await editor.press('Control+End')
  await page.keyboard.insertText('实时核验')
  await page.waitForFunction(() => document.querySelector('.zh-split-pane textarea')?.value.includes('实时核验'))
  assert.equal(await source.inputValue(), await page.evaluate(() => window.__MD__()))

  const separator = page.getByRole('separator', { name: '调整左栏宽度' })
  assert.equal(await separator.getAttribute('aria-valuenow'), '50')
  const startWidth = (await card.boundingBox()).width
  const handle = await separator.boundingBox()
  const x = handle.x + handle.width / 2
  const y = handle.y + 135
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 155, y, { steps: 4 })
  await page.mouse.up()
  assert.ok(Number(await separator.getAttribute('aria-valuenow')) > 50)
  assert.ok((await card.boundingBox()).width > startWidth)
  await separator.press('End')
  assert.equal(await separator.getAttribute('aria-valuenow'), '70')
  await separator.press('Home')
  await separator.press('ArrowRight')
  assert.equal(await separator.getAttribute('aria-valuenow'), '32')

  await page.emulateMedia({ media: 'print' })
  assert.equal(await panel.isVisible(), false)
  assert.equal(await separator.isVisible(), false)
  assert.equal(await editor.isVisible(), true)
  assert.equal(await card.evaluate((element) => getComputedStyle(element.parentElement).display), 'contents')
  await page.emulateMedia({ media: 'screen' })
  await panel.waitFor()

  await page.getByTitle('更多', { exact: true }).click()
  await page.getByRole('button', { name: '阅读模式', exact: true }).click()
  await panel.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '退出阅读模式', exact: true }).click()
  await panel.waitFor()
  await page.setViewportSize({ width: 720, height: 900 })
  assert.equal(await separator.isVisible(), false)
  assert.ok((await panel.boundingBox()).y >= (await card.boundingBox()).y)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.setViewportSize({ width: 1440, height: 900 })
  await panel.getByRole('button', { name: '关闭分屏' }).click()
  await panel.waitFor({ state: 'hidden' })
  assert.equal((await card.boundingBox()).width, standardWidth)
  assert.equal(await card.evaluate((element) => getComputedStyle(element.parentElement).display), 'contents')
}

async function routeOnline(page) {
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2' }
  await page.route('**/*', (route) => route.abort())
  await page.route(origin + '/editor/**', async (route) => {
    const relative = new URL(route.request().url()).pathname.slice('/editor/'.length) || 'index.html'
    const file = resolve(onlineRoot, relative)
    const body = file.startsWith(onlineRoot + sep) ? await readFile(file).catch(() => null) : null
    if (body) await route.fulfill({ body, contentType: types[extname(file)] })
    else await route.fulfill({ status: 404 })
  })
}

const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' })
try {
  for (const [name, url] of [['offline', offline], ['online', origin + '/editor/']]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    if (name === 'online') await routeOnline(page)
    await page.goto(url)
    await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
    await setDraft(page, titleB, draftB)
    await setDraft(page, titleA, '对照草稿', true)
    await checkSplit(page)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('PASS ' + name + ': draft/source split, drag, keyboard, printing, reading and narrow layout.')
  }
} finally {
  await browser.close()
}
