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
const ghostTitle = '待写的圆锥曲线'
const draftA = [
  '这行两次引用 [[ note-b #目标小节|阅读小节]] 和 [[NOTE-B]]。',
  '',
  '略过行内代码：`[[行内假链接]]`',
  '',
  '~~~text',
  '[[围栏假链接]]',
  '~~~',
  '',
  '将来补充 [[' + ghostTitle + ']]。',
].join('\n')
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

async function checkGraph(page) {
  const knowledge = page.getByRole('dialog', { name: '草稿知识库' })
  await setDraft(page, '无关草稿', '用于检查当前邻域的范围。')
  await setDraft(page, titleB, draftB, true)
  await setDraft(page, titleA, draftA, true)
  await paletteCommand(page, '反向链接', /反向链接/)
  await knowledge.getByRole('button', { name: '阅读小节', exact: true }).waitFor()
  await knowledge.getByRole('button', { name: '新建草稿 · ' + ghostTitle }).waitFor()
  assert.doesNotMatch(await knowledge.innerText(), /行内假链接|围栏假链接/)
  await page.keyboard.press('Escape')
  await knowledge.waitFor({ state: 'hidden' })

  await page.getByRole('link', { name: '阅读小节', exact: true }).click()
  await waitForDraft(page, titleB)
  await page.waitForFunction(() => window.__EDITOR__.state.selection.$from.parent.textContent === '目标小节')
  await paletteCommand(page, '反向链接', /反向链接/)
  const backlinks = knowledge.getByRole('listitem').filter({ hasText: '2 处引用' })
  await backlinks.getByRole('button', { name: titleA, exact: true }).waitFor()
  assert.match(await backlinks.innerText(), /这行两次引用/)
  assert.doesNotMatch(await knowledge.innerText(), /行内假链接|围栏假链接/)

  await knowledge.getByRole('button', { name: '知识图谱', exact: true }).click()
  const graph = knowledge.getByRole('group', { name: '草稿关系图' })
  const nodes = graph.locator('[data-graph-node]')
  const node = (name) => graph.getByRole('button', { name, exact: true })
  await node('新建草稿 · ' + ghostTitle).waitFor()
  assert.equal(await nodes.count(), 4)
  assert.equal(await graph.locator('[data-graph-edge]').count(), 2)
  assert.equal(await graph.locator('[data-current]').getAttribute('aria-label'), titleB)
  await node(titleB).hover()
  await graph.locator('line.is-related').waitFor()
  assert.match(await node('无关草稿').getAttribute('class'), /is-dim/)
  await knowledge.getByLabel('范围').selectOption('nearby')
  assert.equal(await nodes.count(), 2)
  await knowledge.getByLabel('范围').selectOption('all')
  const search = knowledge.getByRole('searchbox', { name: '搜索图谱节点' })
  await search.fill(ghostTitle)
  assert.equal(await nodes.count(), 1)
  await search.fill('假链接')
  assert.equal(await nodes.count(), 0)
  await search.fill('')

  const camera = graph.locator('g[transform]').first()
  const originalCamera = await camera.getAttribute('transform')
  await graph.hover()
  await page.mouse.wheel(0, -200)
  await page.waitForFunction((original) => document.querySelector('.zh-graph-stage svg > g').getAttribute('transform') !== original, originalCamera)
  await knowledge.getByRole('button', { name: '重置视图' }).click()
  const surface = await graph.boundingBox()
  assert.ok(surface)
  await page.mouse.move(surface.x + 20, surface.y + 30)
  await page.mouse.down()
  await page.mouse.move(surface.x + 80, surface.y + 45, { steps: 4 })
  await page.mouse.up()
  assert.notEqual(await camera.getAttribute('transform'), originalCamera)
  await knowledge.getByRole('button', { name: '重置视图' }).click()
  const a = node(titleA).locator('.zh-graph-dot')
  const before = await node(titleA).getAttribute('transform')
  const box = await a.boundingBox()
  assert.ok(box)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 25, { steps: 4 })
  await page.mouse.up()
  assert.notEqual(await node(titleA).getAttribute('transform'), before)
  assert.equal(await knowledge.isVisible(), true)
  await a.click()
  await waitForDraft(page, titleA)
  await knowledge.waitFor({ state: 'hidden' })

  await paletteCommand(page, '切换深色主题', /切换深色主题/)
  await page.getByTitle('更多', { exact: true }).click()
  await page.getByRole('button', { name: '知识图谱', exact: true }).click()
  await node(titleA).waitFor()
  const contrast = await node(titleA).locator('text').evaluate((text) => {
    const luma = (color) => {
      const channels = color.match(/[\d.]+/g).slice(0, 3).map((value) => Number(value) / 255)
      return channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
        .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
    }
    const ink = luma(getComputedStyle(text).fill)
    const backdrop = luma(getComputedStyle(text.closest('.zh-graph-stage')).backgroundColor)
    return (Math.max(ink, backdrop) + 0.05) / (Math.min(ink, backdrop) + 0.05)
  })
  assert.ok(contrast >= 4.5, '图谱深色标签对比度至少应为 4.5:1')
  await page.keyboard.press('Control+k')
  assert.equal(await page.getByRole('dialog', { name: '全局命令面板' }).count(), 0)
  await page.keyboard.press('Escape')
  await knowledge.waitFor({ state: 'hidden' })
  await paletteCommand(page, '知识图谱', /知识图谱/)
  await node('新建草稿 · ' + ghostTitle).locator('.zh-graph-dot').click()
  await waitForDraft(page, ghostTitle)
  await knowledge.waitFor({ state: 'hidden' })
  await paletteCommand(page, '知识图谱', /知识图谱/)
  await node(ghostTitle).waitFor()
  assert.equal(await graph.locator('[data-ghost]').count(), 0)
  await page.keyboard.press('Escape')
  await knowledge.waitFor({ state: 'hidden' })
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
  await panel.getByRole('heading', { name: ghostTitle, exact: true }).waitFor()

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
  await paletteCommand(page, '幻灯片演示模式', /幻灯片演示模式/)
  await page.getByRole('dialog', { name: '幻灯片演示模式' }).waitFor()
  assert.equal(await panel.isVisible(), false)
  await page.keyboard.press('Escape')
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
    await checkGraph(page)
    console.log('PASS ' + name + ': backlinks, heading jump, ignored code, SVG interactions, theme and ghost creation.')
    await checkSplit(page)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('PASS ' + name + ': draft/source split, drag, keyboard, printing, reading, slides and narrow layout.')
  }
} finally {
  await browser.close()
}
