import assert from 'node:assert/strict'
import { openAppearance } from './editor-test-ui.mjs'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { chooseSaveFormat } from './editor-test-ui.mjs'

const origin = 'https://dadealbit.xyz'
const root = resolve('dist/online')
const offline = pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const typographyKey = 'md-editor-typography-v1'
const paperKey = 'md-editor-bg-v1'
const card = '.editor-card'
const prose = '.zh-prose.ProseMirror'
const commandLabel = '打开 AI 学术助手（润色 / 推导检查）'

async function palette(page, query, label = query) {
  await page.keyboard.press('Control+k')
  const menu = page.getByRole('dialog', { name: '全局命令面板' })
  await menu.getByRole('combobox').fill(query)
  await menu.getByRole('option', { name: label, exact: true }).click()
  await menu.waitFor({ state: 'hidden' })
}

const ready = (page) => page.waitForFunction(() => window.__EDITOR__?.isInitialized)
const style = (page, selector, key, pseudo) =>
  page.locator(selector).first().evaluate((node, [key, pseudo]) => getComputedStyle(node, pseudo)[key], [key, pseudo])

async function composeDraft(page) {
  const filler = Array.from({ length: 45 }, (_, i) => '<p>给大纲滚动和排版验收留出足够篇幅，第 ' + (i + 1) + ' 段。</p>').join('')
  const sample = '<p>此段位于首章之前，用于核验选区范围。</p><h1>甲章</h1>' + filler +
    '<h1>乙章</h1><h2>乙章小节</h2>' + filler + '<h3>小节末尾</h3><p><a href="https://example.com">链接示例</a>，以及 <code>code</code>。</p>'
  await page.locator('.zh-title').fill('视觉舒适度验收')
  await page.evaluate((value) => {
    const editor = window.__EDITOR__
    editor.commands.setContent(value)
    editor.commands.setTextSelection(1)
    editor.view.focus()
    window.scrollTo(0, 0)
  }, sample)
}

async function typographyMenu(page) {
  return openAppearance(page)
}

async function checkSurfaces(page) {
  await composeDraft(page)
  assert.equal(await style(page, card, 'backgroundColor'), 'rgb(255, 255, 255)')
  assert.equal(await style(page, '.editor-page', 'backgroundColor'), 'rgb(244, 245, 247)')
  assert.equal(await style(page, card, 'borderTopLeftRadius'), '10px')
  assert.equal(await style(page, card, 'marginTop'), '12px')
  assert.notEqual(await style(page, card, 'boxShadow'), 'none')
  assert.equal(await style(page, '.zh-toolbar', 'backdropFilter', '::before'), 'blur(12px)')
  assert.equal(await style(page, 'html', 'width', '::-webkit-scrollbar'), '6px')
  assert.equal(await style(page, prose + ' h1', 'fontSize'), '27px')
  assert.equal(await style(page, prose + ' h2', 'fontWeight'), '650')
  assert.equal(await style(page, prose + ' a', 'textDecorationThickness'), '1px')
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), paperKey), null)
  for (const label of ['格式', '外观', '插入']) {
    const icon = page.getByRole('button', { name: label, exact: true }).filter({ visible: true }).locator('svg').first()
    assert.equal(await icon.getAttribute('width'), '18')
    assert.equal(await icon.getAttribute('stroke-width'), '1.7')
  }
  await page.evaluate(() => window.scrollTo(0, 300))
  await page.locator('.zh-toolbar[data-page-scrolled]').waitFor()
  await page.evaluate(() => window.scrollTo(0, 0))

  const menu = await openAppearance(page, '主题与背景')
  const baseToolbar = await style(page, '.zh-toolbar', 'backgroundColor')
  const tabs = '.zh-document-tabs'
  const baseTabs = await style(page, tabs, 'backgroundColor')
  for (const [color, expected] of [['淡黄', 'rgb(253, 246, 227)'], ['淡绿', 'rgb(241, 248, 242)']]) {
    await menu.getByTitle('背景：' + color, { exact: true }).click()
    await page.waitForFunction((expected) => getComputedStyle(document.querySelector('.editor-card')).backgroundColor === expected, expected)
    assert.notEqual(await style(page, '.zh-toolbar', 'backgroundColor'), baseToolbar)
    const tintedTabs = await style(page, tabs, 'backgroundColor')
    assert.notEqual(tintedTabs, expected)
    assert.notEqual(tintedTabs, baseTabs)
    assert.equal(await style(page, '.zh-statusbar', 'backgroundColor'), tintedTabs)
    assert.notEqual(await style(page, '.editor-page', 'backgroundColor'), 'rgb(244, 245, 247)')
  }
  await menu.locator('[data-bg-row] input[type=color]').fill('#101722')
  await page.waitForFunction(() => document.documentElement.dataset.paperTone === 'dark')
  assert.equal(await style(page, tabs, 'backgroundColor'), baseTabs)
  await menu.getByTitle('背景：默认（跟随主题）').click()
  assert.equal(await page.evaluate(() => {
    const root = document.documentElement
    return root.dataset.paperTone === undefined &&
      ['--doc-bg', '--doc-ink', '--doc-muted', '--doc-block', '--chrome-bg', '--canvas-bg']
        .every((token) => !getComputedStyle(root).getPropertyValue(token).trim())
  }), true)
  await page.keyboard.press('Escape')

  await palette(page, '切换深色主题')
  assert.equal(await style(page, prose, 'color'), 'rgb(221, 225, 231)')
  assert.equal(await style(page, card, 'backgroundColor'), 'rgb(27, 30, 36)')
  assert.equal(await style(page, '.editor-page', 'backgroundColor'), 'rgb(20, 22, 26)')
  for (const selector of ['.zh-toolbar', tabs, '.zh-statusbar']) {
    const channels = (await style(page, selector, 'backgroundColor')).match(/\d+/g).slice(0, 3).map(Number)
    assert.ok(channels.every((channel) => channel < 90), selector + ' 暗色外框')
  }
  await page.emulateMedia({ media: 'print' })
  assert.equal(await style(page, card, 'boxShadow'), 'none')
  assert.equal(await style(page, card, 'marginTop'), '0px')
  assert.equal(await style(page, prose, 'paddingBottom'), '0px')
  assert.equal(await page.locator('.zh-toolbar').isVisible(), false)
  await page.emulateMedia({ media: 'screen' })
  await palette(page, '切换浅色主题')
}

async function checkTypography(page, online) {
  const menu = await typographyMenu(page)
  assert.equal(await menu.locator('.zh-typomenu__section:visible').count(), 4)
  assert.equal(await style(page, card, 'width'), '694px')
  assert.ok(Math.abs(parseFloat(await style(page, prose, 'lineHeight')) - 29.7) < 0.1)
  const widths = menu.getByRole('group', { name: '版心宽度', exact: true })
  for (const [name, width] of [['紧凑', 640], ['标准', 694], ['舒适', 840], ['宽幅', 1080]]) {
    const button = widths.getByRole('button', { name: new RegExp('^' + name) })
    await button.click()
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
    assert.equal(await style(page, card, 'width'), width + 'px')
  }
  const spacing = menu.getByRole('group', { name: '行距', exact: true })
  for (const [name, ratio] of [['紧凑', 1.5], ['舒适', 1.65], ['舒展', 1.8], ['宽松', 2]]) {
    await spacing.getByRole('button', { name: new RegExp('^' + name) }).click()
    assert.ok(Math.abs(parseFloat(await style(page, prose, 'lineHeight')) - 18 * ratio) < 0.1)
  }
  assert.deepEqual(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), typographyKey),
    { size: 18, family: 'Georgia', width: 'full', lineHeight: 2 })
  await page.keyboard.press('Escape')
  await page.reload()
  await ready(page)
  await composeDraft(page)
  assert.equal(await style(page, card, 'width'), '1080px')
  assert.equal(await style(page, prose, 'lineHeight'), '36px')
  assert.match(await style(page, prose, 'fontFamily'), /Georgia/)

  const [download] = await Promise.all([page.waitForEvent('download'), (async () => {
    if (online) return page.keyboard.press('F8')
    await page.getByTitle('保存', { exact: true }).click()
    await chooseSaveFormat(page, 'html')
  })()])
  const html = await readFile(await download.path(), 'utf8')
  assert.match(html, /width: min\(1080px, 94vw\).*font-size: 18px; line-height: 2; font-family: Georgia;/)
  assert.match(html, /h1 \{ font-size: 1\.5em;/)

  await palette(page, '左右分屏', '切换左右分屏（对照草稿 / 源码）')
  await page.getByRole('complementary', { name: '分屏对照' }).waitFor()
  assert.ok(parseFloat(await style(page, card, 'width')) < 800)
  assert.equal(await style(page, card, 'boxShadow'), 'none')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.getByRole('button', { name: '关闭分屏' }).click()
  await page.getByTitle('更多', { exact: true }).click()
  await page.getByRole('button', { name: '阅读模式', exact: true }).click()
  await page.locator('.editor-page[data-reading]').waitFor()
  assert.equal(await style(page, card, 'width'), '694px')
  assert.equal(await style(page, card, 'boxShadow'), 'none')
  assert.equal(await style(page, card, 'paddingLeft'), '20px')
  await page.keyboard.press('Escape')
  await page.evaluate(() => { document.documentElement.dataset.memoryLobby = 'on' })
  assert.equal(await style(page, card, 'marginTop'), '0px')
  assert.match(await style(page, card, 'boxShadow'), /0px 12px 36px/, '壁纸模式保留原有阴影')
  const lobbyWidth = await style(page, card, 'width')
  await page.evaluate(() => document.documentElement.style.setProperty('--doc-page-width', '640px'))
  assert.equal(await style(page, card, 'width'), lobbyWidth, '壁纸版心独立于正文宽度')
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--doc-page-width', '1080px')
    delete document.documentElement.dataset.memoryLobby
  })

  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await style(page, card, 'paddingLeft'), '20px')
  assert.ok(parseFloat(await style(page, card, 'width')) <= 390 * .94)
  await page.setViewportSize({ width: 1280, height: 900 })
}

async function checkOutline(page) {
  await composeDraft(page)
  await page.getByTitle('更多', { exact: true }).click()
  await page.getByRole('group', { name: '演示与视图', exact: true }).getByRole('button', { name: '大纲', exact: true }).click()
  const outline = page.getByRole('complementary', { name: '大纲' })
  await outline.waitFor()
  const active = outline.locator('button[aria-current="location"]')
  assert.equal(await active.count(), 0)
  const expected = (heading) => page.waitForFunction((label) =>
    document.querySelector('.zh-outline button[aria-current="location"]')?.textContent === label, heading)
  const moveCaret = (heading) => page.evaluate((heading) => {
    const editor = window.__EDITOR__
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && node.textContent === heading) editor.commands.setTextSelection(pos + 1)
    })
  }, heading)
  await moveCaret('甲章')
  await expected('甲章')
  assert.equal(await active.locator('..').getAttribute('data-active'), 'true')
  const delta = await page.locator(prose + ' h2').first().evaluate((node) => node.getBoundingClientRect().top - 86)
  await page.mouse.move(430, 450)
  await page.mouse.wheel(0, delta)
  await expected('乙章小节')
  await outline.getByRole('button', { name: '甲章', exact: true }).click()
  await expected('甲章')
  await outline.getByRole('button', { name: '折叠 甲章' }).click()
  await outline.getByRole('button', { name: '展开 甲章' }).waitFor()
  await outline.getByRole('button', { name: '展开 甲章' }).click()
  await outline.getByRole('button', { name: '上移 乙章', exact: true }).click()
  assert.deepEqual(await page.locator(prose + ' h1').allTextContents(), ['乙章', '甲章'])
  await outline.getByRole('button', { name: '关闭大纲' }).click()
}

async function checkAssistant(page) {
  await page.evaluate(() => {
    localStorage.setItem('dadealbit-formula-ocr-v1', JSON.stringify({
      provider: 'openai', apiKey: 'test-only', model: 'gpt-test',
      endpoint: 'https://api.openai.com/v1/chat/completions',
    }))
    window.__EDITOR__.commands.setTextSelection({ from: 1, to: 8 })
  })
  await palette(page, commandLabel)
  const drawer = page.getByRole('complementary', { name: 'AI 学术助手' })
  const fold = drawer.locator('.zh-ai-settings-fold')
  await fold.waitFor()
  assert.notEqual(await fold.getAttribute('open'), null)
  const send = drawer.getByRole('button', { name: '发送选区' })
  const sendBox = await send.boundingBox()
  assert.ok(sendBox.y + sendBox.height <= 900, '1280×900 下发送按钮在首屏内')
  assert.equal(await send.isDisabled(), true)
  await drawer.getByRole('button', { name: /从公式 OCR 导入配置/ }).click()
  await drawer.getByText('修改配置', { exact: true }).waitFor()
  assert.equal(await fold.getAttribute('open'), null)
  assert.match(await fold.locator('summary').innerText(), /OpenAI.*gpt-test/)
  assert.equal(await send.isEnabled(), true)
  await fold.locator('summary').click()
  await drawer.getByRole('combobox', { name: '服务商' }).waitFor()
  await drawer.getByRole('combobox', { name: '服务商' }).selectOption('custom')
  await drawer.getByText('修改配置', { exact: true }).waitFor()
  assert.match(await fold.locator('summary').innerText(), /127\.0\.0\.1/)
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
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
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.addInitScript(({ key, online }) => {
      if (window.top !== window) return
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ size: 18, family: 'Georgia' }))
      // The online Save menu is compact. Exercise its existing HTML action through a custom binding.
      if (online) localStorage.setItem('md-editor-shortcuts-v1', JSON.stringify({ exportHtml: 'F8' }))
    }, { key: typographyKey, online: name === 'online' })
    if (name === 'online') await serveOnline(page)
    await page.goto(url)
    await ready(page)
    await checkSurfaces(page)
    console.log('PASS ' + name + ': paper texture, soft dark surfaces, warm tint, SVG icons, and print isolation.')
    await checkTypography(page, name === 'online')
    console.log('PASS ' + name + ': four widths and line heights, legacy values, persistence, HTML, reading, split, and mobile.')
    await checkOutline(page)
    await checkAssistant(page)
    assert.deepEqual(errors, [])
    console.log('PASS ' + name + ': caret and viewport outline, folding/reorder, single-screen AI settings, and zero page/console errors.')
    await page.close()
  }
} finally {
  await browser.close()
}
