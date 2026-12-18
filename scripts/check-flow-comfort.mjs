import assert from 'node:assert/strict'
import { openAppearance } from './editor-test-ui.mjs'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const origin = 'https://dadealbit.xyz'
const root = resolve('dist/online')
const offline = pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const fadeKey = 'dadealbit-auto-fade-chrome-v1'
const bubble = (page) => page.getByRole('toolbar', { name: '选区工具' })
const quickMath = (page) => page.getByRole('dialog', { name: '公式快编' })
const prose = (page) => page.locator('.ProseMirror')
const menu = (page) => page.getByRole('menu', { name: '编辑器右键菜单' })
const pick = (scope, name) => scope.getByRole('button', { name, exact: true })
const countMath = (page) => page.locator('.ProseMirror .math-node').count()
const clickFormula = (node, options) => node.locator('.katex-html').click(options)

async function palette(page, label) {
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: '全局命令面板' })
  await dialog.getByRole('combobox').fill(label)
  await dialog.getByRole('option', { name: label, exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}

async function setDoc(page, content) {
  await page.evaluate((content) => {
    const editor = window.__EDITOR__
    editor.commands.setContent(content)
    editor.commands.setTextSelection(1)
    editor.view.focus()
    window.scrollTo(0, 0)
  }, content)
}

function selection(page) {
  return page.evaluate(() => {
    const { selection, doc } = window.__EDITOR__.state
    return { from: selection.from, to: selection.to, text: doc.textBetween(selection.from, selection.to) }
  })
}

async function dragFirstText(page, length, duringDrag) {
  const caret = await prose(page).locator('p').first().evaluate((p, count) => {
    const text = p.firstChild
    const range = document.createRange()
    range.setStart(text, 0)
    range.collapse(true)
    const start = range.getBoundingClientRect()
    range.setStart(text, count)
    const end = range.getBoundingClientRect()
    return { start: start.left, end: end.left, y: (start.top + start.bottom) / 2 }
  }, length)
  await page.mouse.move(caret.start + 0.5, caret.y)
  await page.mouse.down()
  await page.mouse.move(caret.end + 0.5, caret.y, { steps: 6 })
  if (duringDrag) await duringDrag()
  await page.mouse.up()
}

async function bounded(page, panel) {
  const viewport = page.viewportSize()
  const box = await panel.boundingBox()
  assert.ok(box.x >= 7 && box.x + box.width <= viewport.width - 7 &&
    box.y >= 0 && box.y + box.height <= viewport.height, JSON.stringify(box))
}

async function selectFirstText(page, length) {
  await page.evaluate((count) => {
    const editor = window.__EDITOR__
    editor.view.focus()
    editor.commands.setTextSelection({ from: 1, to: count + 1 })
  }, length)
  await page.waitForFunction((count) => window.__EDITOR__.state.selection.to === count + 1, length)
}

async function checkSelectionBubble(page) {
  await setDoc(page, '<p>x^2+y 是用于快速排版的正文。</p>' + '<p>用于滚动和定位的正文。</p>'.repeat(45))
  await page.evaluate(() => {
    const paragraph = document.querySelector('.ProseMirror p').getBoundingClientRect()
    const toolbar = document.querySelector('.zh-toolbar-dock--bar').getBoundingClientRect()
    window.scrollTo(0, scrollY + paragraph.top - toolbar.bottom - 12)
  })
  const bar = bubble(page)
  await dragFirstText(page, 5, async () => {
    await page.waitForFunction(() => !window.__EDITOR__.state.selection.empty)
    assert.equal(await bar.isVisible(), false, '拖选未结束时不应出现工具条')
  })
  await bar.waitFor()
  const chosen = await selection(page)
  assert.equal(chosen.text, 'x^2+y')
  await bounded(page, bar)
  assert.equal(await bar.getAttribute('data-side'), 'below', '靠近顶栏应翻到选区下方')
  await page.evaluate(() => window.scrollTo(0, 600))
  await bar.waitFor({ state: 'hidden' })
  assert.deepEqual(await selection(page), chosen)
  await page.evaluate(() => window.scrollTo(0, 0))
  await bar.waitFor()
  for (const [label, mark] of [['加粗', 'bold'], ['斜体', 'italic'], ['行内代码', 'code']]) {
    const button = pick(bar, label)
    await button.click()
    await page.waitForFunction((mark) => window.__EDITOR__.isActive(mark), mark)
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
    assert.deepEqual(await selection(page), chosen)
  }
  await pick(bar, '行内代码').click()
  await pick(bar, '文字颜色').click()
  await pick(bar, '红色').click()
  await page.waitForFunction(() => Boolean(document.querySelector('.ProseMirror [style*="color"]')))
  assert.deepEqual(await selection(page), chosen)
  await pick(bar, '清除格式').click()
  await page.waitForFunction(() => !document.querySelector('.ProseMirror [style*="color"], .ProseMirror strong, .ProseMirror em'))
  assert.deepEqual(await selection(page), chosen)

  await pick(bar, '链接').click()
  const link = page.getByRole('dialog', { name: '插入链接' })
  assert.equal(await link.getByPlaceholder('输入链接文本').inputValue(), chosen.text)
  assert.deepEqual(await selection(page), chosen)
  await bar.waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await link.waitFor({ state: 'hidden' })
  await selectFirstText(page, 5)
  await bar.waitFor()
  await pick(bar, '转为公式').click()
  await page.locator('.ProseMirror .math-node[data-latex="x^2+y"]').waitFor()
  await bar.waitFor({ state: 'hidden' })
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => !document.querySelector('.ProseMirror .math-node') &&
    window.__EDITOR__.state.doc.firstChild.textContent.startsWith('x^2+y'))

  await selectFirstText(page, 5)
  await pick(bar, 'AI 润色').click()
  const assistant = page.getByRole('complementary', { name: 'AI 学术助手' })
  await assistant.waitFor()
  await assistant.getByText(/当前正文选区.*5 个文字字符/).waitFor()
  assert.deepEqual(await selection(page), chosen)
  assert.equal(await bar.isVisible(), false)
  await page.keyboard.press('Escape')
  await assistant.waitFor({ state: 'hidden' })

  await selectFirstText(page, 5)
  await bar.waitFor()
  await page.keyboard.press('Escape')
  await bar.waitFor({ state: 'hidden' })
  assert.deepEqual(await selection(page), chosen)
  await prose(page).press('Home')
  await prose(page).press('Shift+ArrowRight')
  await bar.waitFor()
  await page.keyboard.press('Control+a')
  await bar.waitFor({ state: 'hidden' })
  await setDoc(page, '<pre><code>function test() { return 1 }</code></pre><p>正文</p>')
  await prose(page).press('Shift+ArrowRight')
  await page.waitForFunction(() => !window.__EDITOR__.state.selection.empty)
  assert.equal(await bar.isVisible(), false)

  await page.setViewportSize({ width: 390, height: 844 })
  await setDoc(page, '<p>窄屏选区在页面边界内。</p>')
  await dragFirstText(page, 4)
  await bar.waitFor()
  await bounded(page, bar)
  await pick(bar, '文字颜色').click()
  await bounded(page, bar)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await bar.isVisible(), false)
  await page.emulateMedia({ media: 'screen' })
  await page.setViewportSize({ width: 1280, height: 900 })
}

const formulaDoc = { type: 'doc', content: [
  { type: 'paragraph', content: [
    { type: 'text', text: '公式前文 ' }, { type: 'mathInline', attrs: { latex: 'x+1' } }, { type: 'text', text: ' 公式后文' },
  ] },
  { type: 'mathBlock', attrs: { latex: 'a^2+b^2=c^2' } },
  { type: 'paragraph', content: [{ type: 'text', text: '段落末尾。' }] },
] }

async function checkQuickMath(page) {
  await setDoc(page, formulaDoc)
  const inline = prose(page).locator('.math-node').first()
  const block = prose(page).locator('.math-node--block').first()
  const quick = quickMath(page)
  const source = quick.getByRole('textbox', { name: 'LaTeX 源码' })
  const full = page.locator('.zh-modal--math')
  await clickFormula(inline)
  await quick.waitFor()
  assert.equal(await full.isVisible(), false)
  assert.equal(await source.inputValue(), 'x+1')
  await source.fill('z^3')
  assert.match(await quick.getByLabel('公式实时预览').innerText(), /z/)
  await source.press('Enter')
  await quick.waitFor({ state: 'hidden' })
  assert.equal(await inline.getAttribute('data-latex'), 'z^3')
  await page.keyboard.press('Control+z')
  await inline.and(page.locator('[data-latex="x+1"]')).waitFor()

  await clickFormula(block)
  await quick.waitFor()
  await source.fill('a=b')
  await source.press('Enter')
  assert.match(await source.inputValue(), /\n$/)
  await source.fill('a=b+c')
  await source.press('Control+Enter')
  await quick.waitFor({ state: 'hidden' })
  assert.equal(await block.getAttribute('data-latex'), 'a=b+c')
  await page.keyboard.press('Control+z')
  await block.and(page.locator('[data-latex="a^2+b^2=c^2"]')).waitFor()

  await clickFormula(inline)
  await source.fill('\\doesnotexist')
  assert.match(await quick.getByRole('status').textContent(), /检查 LaTeX 命令和括号/)
  await source.press('Escape')
  await quick.waitFor({ state: 'hidden' })
  assert.equal(await inline.getAttribute('data-latex'), 'x+1')
  await clickFormula(inline)
  await source.fill('u^4')
  await page.locator('.zh-title').click()
  await quick.waitFor({ state: 'hidden' })
  assert.equal(await inline.getAttribute('data-latex'), 'u^4')
  await prose(page).focus()
  await page.keyboard.press('Control+z')
  await inline.and(page.locator('[data-latex="x+1"]')).waitFor()

  await clickFormula(inline)
  await pick(quick, '行间').click()
  await pick(quick, '确定').click()
  await prose(page).locator('.math-node--block[data-latex="x+1"]').waitFor()
  assert.match((await prose(page).innerText()), /公式前文[\s\S]*公式后文/)
  await clickFormula(prose(page).locator('.math-node--block[data-latex="x+1"]'))
  await pick(quick, '行内').click()
  await pick(quick, '确定').click()
  await inline.and(page.locator('[data-latex="x+1"]:not(.math-node--block)')).waitFor()

  await clickFormula(inline)
  await source.fill('v+9')
  await pick(quick, '行间').click()
  await source.press('Home')
  await source.press('ArrowRight')
  await pick(quick, '完整面板').click()
  await full.waitFor()
  const fullSource = full.locator('.zh-mathsource')
  assert.equal(await fullSource.inputValue(), 'v+9')
  assert.equal(await fullSource.evaluate((field) => field.selectionStart), 1)
  assert.match(await pick(full, '行间').getAttribute('class'), /zh-mathmode__btn--active/)
  assert.equal(await inline.getAttribute('data-latex'), 'x+1')
  await page.keyboard.press('Escape')
  await full.waitFor({ state: 'hidden' })

  await setDoc(page, { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'mathInline', attrs: { latex: '\\eqref{eq:demo}' } }] },
    { type: 'mathBlock', attrs: { latex: 'x=3\\tag{7}\\label{eq:demo}' } },
  ] })
  const reference = prose(page).locator('[data-equation-reference="eq:demo"]')
  await clickFormula(reference)
  assert.equal(await quick.isVisible(), false)
  assert.equal(await full.isVisible(), false)
  await page.waitForFunction(() => {
    const { selection, doc } = window.__EDITOR__.state
    return selection.from >= doc.firstChild.nodeSize
  })
  await clickFormula(reference, { modifiers: ['Alt'] })
  await full.waitFor()
  assert.match(await full.locator('textarea').first().inputValue(), /eq:demo/)
  await page.keyboard.press('Escape')
  await full.waitFor({ state: 'hidden' })

  await setDoc(page, formulaDoc)
  await page.setViewportSize({ width: 390, height: 844 })
  await clickFormula(inline)
  await bounded(page, quick)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await quick.isVisible(), false)
  await page.emulateMedia({ media: 'screen' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await source.fill('旧草稿里的修改')
  await setDoc(page, formulaDoc)
  await quick.waitFor({ state: 'hidden' })
  assert.equal(await inline.getAttribute('data-latex'), 'x+1')

  await page.getByTitle('更多', { exact: true }).click()
  await page.getByRole('button', { name: '阅读模式', exact: true }).click()
  await clickFormula(inline)
  assert.equal(await quick.isVisible(), false)
  assert.equal(await full.isVisible(), false)
  assert.equal(await bubble(page).isVisible(), false)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '退出阅读模式' }).waitFor({ state: 'hidden' })
  await palette(page, '切换打字机居中模式')
  const manuscript = page.locator('.editor-card')
  assert.equal(await manuscript.getAttribute('data-typewriter'), 'true')
  const beforeQuick = await page.evaluate(() => ({ scroll: scrollY, height: document.scrollingElement.scrollHeight }))
  await clickFormula(inline)
  await quick.waitFor()
  assert.equal(await manuscript.getAttribute('data-typewriter'), 'true')
  await source.press('End')
  await page.keyboard.type('+1')
  assert.deepEqual(await page.evaluate(() => ({ scroll: scrollY, height: document.scrollingElement.scrollHeight })), beforeQuick)
  await source.press('Escape')
  await quick.waitFor({ state: 'hidden' })
  await palette(page, '切换打字机居中模式')
  await page.getByTitle('公式', { exact: true }).click()
  await full.waitFor()
  await page.keyboard.press('Escape')
  await full.waitFor({ state: 'hidden' })
}

async function checkContext(page) {
  await setDoc(page, '<p>x+1 右键写作工具。</p><p>第二段。</p>')
  await dragFirstText(page, 3)
  const context = menu(page)
  const item = (name) => context.getByRole('menuitem', { name, exact: true })
  await prose(page).locator('p').first().click({ button: 'right', position: { x: 12, y: 8 } })
  await context.waitFor()
  assert.equal(await bubble(page).isVisible(), false)
  for (const label of ['斜体', '行内代码', '复制纯文本', '转为行内公式', 'AI 学术助手（润色 / 检查）']) {
    assert.equal(await item(label).isEnabled(), true)
  }
  await page.keyboard.press('Home')
  const first = await page.evaluate(() => document.activeElement.textContent)
  await page.keyboard.press('End')
  const last = await page.evaluate(() => document.activeElement.textContent)
  assert.notEqual(first, last)
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement.textContent), first)
  await item('复制纯文本').click()
  assert.equal(await page.evaluate(() => window.__FLOW_CLIPBOARD__), 'x+1')
  await context.waitFor({ state: 'hidden' })
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => window.__EDITOR__.state.selection.empty)
  await prose(page).press('Shift+F10')
  await context.waitFor()
  for (const label of ['复制纯文本', '转为行内公式', 'AI 学术助手（润色 / 检查）']) {
    assert.equal(await item(label).isDisabled(), true, label)
  }
  await page.keyboard.press('Escape')
  await context.waitFor({ state: 'hidden' })
}

async function checkAutoFade(page) {
  const key = fadeKey
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), null)
  const pageRoot = page.locator('.editor-page')
  const faded = page.locator('.editor-page[data-chrome-faded="true"]')
  const chrome = page.locator('.zh-toolbar-dock--bar')
  const status = page.locator('.zh-statusbar')
  const readView = () => page.evaluate(() => ({ y: scrollY, top: document.querySelector('.ProseMirror p').getBoundingClientRect().top }))
  await palette(page, '切换打字自动渐隐顶底栏')
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), 'on')
  await page.reload()
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), 'on')
  const type = async (value) => {
    await page.mouse.move(520, 420)
    await prose(page).press('End')
    const before = await readView()
    await page.keyboard.type(value)
    await faded.waitFor()
    assert.deepEqual(await readView(), before)
    assert.equal(await chrome.evaluate((element) => getComputedStyle(element).opacity), '0.08')
    assert.equal(await status.evaluate((element) => getComputedStyle(element).opacity), '0.08')
  }
  await setDoc(page, '<p>渐隐过程中保持正文高度。</p><p>下一段。</p>')
  await type('A')
  await page.mouse.move(525, 25)
  await faded.waitFor({ state: 'hidden' })
  assert.equal(await chrome.evaluate((element) => getComputedStyle(element).opacity), '1')
  await type('B')
  await chrome.getByRole('button', { name: '格式', exact: true }).focus()
  await faded.waitFor({ state: 'hidden' })
  await type('C')
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog', { name: '全局命令面板' }).waitFor()
  assert.equal(await pageRoot.getAttribute('data-chrome-faded'), null)
  await page.keyboard.press('Escape')
  const appearance = await openAppearance(page, '界面')
  const toggle = appearance.getByRole('button', { name: '打字自动渐隐顶底栏', exact: true })
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
  await toggle.click()
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), 'off')
  assert.equal(await pageRoot.getAttribute('data-chrome-faded'), null)
  if (await appearance.isVisible()) await page.keyboard.press('Escape')
}

async function checkDark(page) {
  await palette(page, '切换深色主题')
  await setDoc(page, '<p>深色选区测试。</p>')
  await dragFirstText(page, 4)
  const bar = bubble(page)
  await bar.waitFor()
  const tint = (panel) => panel.evaluate((element) => getComputedStyle(element).backgroundColor)
  assert.equal(await tint(bar), 'rgb(27, 30, 36)')
  await prose(page).press('Shift+F10')
  await menu(page).waitFor()
  assert.equal(await tint(menu(page)), 'rgb(27, 30, 36)')
  await page.keyboard.press('Escape')
  await setDoc(page, formulaDoc)
  await clickFormula(prose(page).locator('.math-node').first())
  await quickMath(page).waitFor()
  assert.equal(await tint(quickMath(page)), 'rgb(27, 30, 36)')
  await page.keyboard.press('Escape')
  await quickMath(page).waitFor({ state: 'hidden' })
}

async function serveOnline(page) {
  const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8',
    '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }
  await page.route(origin + '/editor/**', async (route) => {
    const relative = new URL(route.request().url()).pathname.slice('/editor/'.length) || 'index.html'
    const file = resolve(root, relative)
    const body = file.startsWith(root + sep) ? await readFile(file).catch(() => null) : null
    if (body) await route.fulfill({ body, contentType: mime[extname(file)] })
    else await route.fulfill({ status: 404 })
  })
}

const browser = await chromium.launch({ channel: 'msedge' })
try {
  console.log('Microsoft Edge ' + browser.version())
  for (const [name, url] of [['offline', offline], ['online', origin + '/editor/']]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(10_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.addInitScript(() => {
      if (window !== window.top) return
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value) => { window.__FLOW_CLIPBOARD__ = value } } })
    })
    if (name === 'online') await serveOnline(page)
    await page.goto(url)
    await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
    await page.locator('.zh-title').fill('心流交互验收')
    await checkSelectionBubble(page)
    console.log('PASS ' + name + ': drag, keyboard selection, formatting and undo, AI, full selection, narrow viewport and printing.')
    await checkQuickMath(page)
    console.log('PASS ' + name + ': inline/block edit, preview, undo, outside submit, Esc, full pane, equation reference and reading.')
    await checkContext(page)
    await checkAutoFade(page)
    await checkDark(page)
    assert.equal(await countMath(page), 2)
    assert.deepEqual(errors, [])
    console.log('PASS ' + name + ': context navigation and plain copy, persisted layout-safe chrome fading, dark and zero page/console errors.')
    await page.close()
  }
} finally {
  await browser.close()
}
