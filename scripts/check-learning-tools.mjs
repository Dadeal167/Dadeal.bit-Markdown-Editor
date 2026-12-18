import { chooseSaveFormat, openAppearance } from './editor-test-ui.mjs'
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { unzipSync } from 'fflate'

const browser = await chromium.launch({ channel: 'msedge' })
const errors = []

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const app = pathToFileURL(resolve(process.env.DADEALBIT_TEST_HTML || 'Dadealbit Markdown 编辑器.html')).href
  await page.goto(app)
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
  const more = async (name) => {
    await page.getByTitle('更多', { exact: true }).click()
    await page.getByText(name, { exact: true }).click()
  }
  const save = async (format) => {
    await page.getByTitle('保存', { exact: true }).click()
    const wait = page.waitForEvent('download')
    await chooseSaveFormat(page, format)
    return await wait
  }
  const editor = page.locator('.ProseMirror')
  const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
  const heading = (text) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] })
  const math = (latex) => ({ type: 'mathBlock', attrs: { latex } })
  const plot = { expression: 'y = ax² + bx + c', x: [-6, 6], y: [-10, 10], parameters: {
    a: { min: -3, max: 3, step: .1, value: 1 }, b: { min: -3, max: 3, step: .1, value: 0 },
    c: { min: -3, max: 3, step: .1, value: 0 },
  } }
  const code = (language, config) => ({ type: 'codeBlock', attrs: { language }, content: [
    { type: 'text', text: typeof config === 'string' ? config : JSON.stringify(config, null, 2) },
  ] })
  const edition = (kind, text) => ({ type: 'editionBlock', attrs: { kind }, content: [paragraph(text)] })
  const geometry = {
    version: 1, view: { x: 0, y: 0, sx: 36, sy: 36 },
    options: { grid: 'off', axisX: true, axisY: true, labels: true, background: '#fcfdff' },
    objects: [
      { id: 1, kind: 'point', name: 'A', x: -2, y: -1 },
      { id: 2, kind: 'point', name: 'B', x: 2, y: -1 },
      { id: 3, kind: 'point', name: 'C', x: 0, y: 2 },
      { id: 4, kind: 'segment', name: 'AB', refs: [1, 2] },
      { id: 5, kind: 'polygon', name: '△ABC', refs: [1, 2, 3] },
      { id: 6, kind: 'circle', name: '圆 A', refs: [1, 3] },
    ],
  }
  const geometryImage = (label, state) => ({ type: 'image', attrs: {
    src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1f0AAAAASUVORK5CYII=',
    alt: label, plotState: JSON.stringify(state),
  } })
  const advanced = { ...geometry, objects: [...geometry.objects, { id: 7, kind: 'arc', name: '圆弧', refs: [1, 2, 3] }] }
  async function setContent(content) {
    await page.evaluate((content) => window.__EDITOR__.commands.setContent({ type: 'doc', content }),
      content)
  }

  await setContent([heading('推导与图像'), math('(x+1)^2'), math('=x^2+x+1'), math('2x=4'),
    math('(x-1)^2=x^2-2x+1'), paragraph('独立练习'),
    code('dadealbit-plot', plot),
    geometryImage('互动坐标图', geometry), geometryImage('高级圆弧图', advanced),
    edition('hint', '先把分数约分。'),
    code('dadealbit-quiz', { question: '用分数回答二分之一。', answers: ['1/2'] }),
    code('dadealbit-calc', 'm = 2 kg\na = 3.5 m/s²\nF = m·a =\nwrong = 3 m + 1 s ='),
  ])
  await editor.getByText('这一步可能有误').waitFor()
  assert.equal(await editor.locator('.zh-derivation-note').count(), 1)
  await editor.getByText(/7 N/).waitFor()
  await editor.getByText(/单位不匹配/).waitFor()

  const graph = editor.locator('.handout-plot')
  assert.equal(await graph.getByRole('slider').count(), 3)
  const curve = graph.locator('path')
  const original = await curve.getAttribute('d')
  await graph.getByRole('slider', { name: '参数 b' }).fill('2')
  assert.notEqual(await curve.getAttribute('d'), original)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await graph.getByRole('slider').count(), 0)
  assert.equal(await curve.isVisible(), true)
  await page.emulateMedia({ media: 'screen' })

  await page.getByTitle('更多', { exact: true }).click()
  const toolSearch = page.getByRole('searchbox', { name: '搜索功能' })
  assert.equal(await page.getByRole('group', { name: '演示与视图' }).locator('[data-key="teaching-mode"]').count(), 1)
  await toolSearch.fill('板书讲课模式')
  await toolSearch.press('Enter')
  const teaching = page.getByRole('dialog', { name: '板书讲课模式' })
  await teaching.getByRole('heading', { name: '推导与图像' }).waitFor()
  assert.equal(await teaching.getByRole('slider').count(), 0)
  for (let index = 0; index < 6; index++) await page.keyboard.press('Space')
  assert.equal(await teaching.getByRole('slider').count(), 3)
  const teachingCurve = teaching.locator('.handout-plot path')
  assert.ok(await teachingCurve.getAttribute('d'))
  await page.keyboard.press('Space')
  const teachingPoint = teaching.locator('.handout-geometry-point[data-point-name="A"]')
  const teachingPosition = await teachingPoint.getAttribute('aria-label')
  await teachingPoint.press('ArrowRight')
  assert.notEqual(await teachingPoint.getAttribute('aria-label'), teachingPosition)
  await teaching.getByRole('button', { name: '红笔' }).click()
  const overlay = teaching.locator('.zh-teaching__body > canvas')
  const area = await overlay.boundingBox()
  await page.mouse.move(area.x + 90, area.y + 100)
  await page.mouse.down()
  await page.mouse.move(area.x + 180, area.y + 180, { steps: 6 })
  await page.mouse.up()
  assert.equal(await overlay.evaluate((canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(Boolean)), true)
  await page.keyboard.press('Escape')
  await teaching.waitFor({ state: 'hidden' })

  const output = await save('interactive-html')
  const saved = resolve('.probe', 'learning-tools', 'standalone.html')
  await mkdir(resolve('.probe', 'learning-tools'), { recursive: true })
  await output.saveAs(saved)
  assert.match(await readFile(saved, 'utf8'), /<details class="handout-disclosure">/)
  const offlinePage = await context.newPage()
  await offlinePage.route(/^https?:/, (route) => route.abort())
  offlinePage.on('pageerror', (error) => errors.push(error.message))
  await offlinePage.goto(pathToFileURL(saved).href)
  const disclosure = offlinePage.locator('details.handout-disclosure').first()
  assert.equal(await disclosure.getAttribute('open'), null)
  await disclosure.locator('summary').click()
  await disclosure.getByText('先把分数约分。').waitFor()
  await offlinePage.getByRole('textbox', { name: '用分数回答二分之一。' }).fill('2/4')
  await offlinePage.getByRole('button', { name: '检查答案' }).click()
  await offlinePage.getByRole('status').getByText('回答正确。').waitFor()
  const exportedPlot = offlinePage.locator('.handout-plot')
  const exportedCurve = exportedPlot.locator('path')
  const initial = await exportedCurve.getAttribute('d')
  await exportedPlot.getByRole('slider', { name: '参数 c' }).fill('2')
  assert.notEqual(await exportedCurve.getAttribute('d'), initial)
  const offlinePoint = offlinePage.locator('.handout-geometry-point[data-point-name="A"]')
  const offlinePosition = await offlinePoint.getAttribute('aria-label')
  await offlinePoint.press('ArrowRight')
  assert.notEqual(await offlinePoint.getAttribute('aria-label'), offlinePosition)
  await offlinePage.getByRole('button', { name: '复位' }).click()
  assert.equal(await offlinePoint.getAttribute('aria-label'), offlinePosition)
  await offlinePoint.scrollIntoViewIfNeeded()
  const pointBox = await offlinePoint.boundingBox()
  const pointX = pointBox.x + pointBox.width / 2
  const pointY = pointBox.y + pointBox.height / 2
  await offlinePage.mouse.move(pointX, pointY)
  await offlinePage.mouse.down()
  await offlinePage.mouse.move(pointX + 24, pointY - 14, { steps: 4 })
  await offlinePage.mouse.up()
  assert.notEqual(await offlinePoint.getAttribute('aria-label'), offlinePosition)
  assert.equal(await offlinePage.getByAltText('高级圆弧图').isVisible(), true)
  await offlinePage.close()

  await setContent([paragraph('公式输入测试')])
  await page.getByTitle('公式', { exact: true }).first().click()
  const modal = page.getByRole('dialog', { name: '公式编辑器' })
  const entry = modal.getByRole('textbox', { name: '输入 LaTeX 或中文公式描述' })
  await entry.fill('从 0 到 1 对 x 平方积分')
  await modal.getByRole('button', { name: /采用转写/ }).waitFor()
  await entry.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.match(await entry.inputValue(), /积分/)
  await entry.press('Enter')
  assert.equal(await entry.inputValue(), '\\int_{0}^{1} x^2 \\, dx')
  await modal.getByRole('button', { name: '确认', exact: true }).click()
  assert.equal(await editor.locator('.math-node[data-latex]').last().getAttribute('data-latex'), '\\int_{0}^{1} x^2 \\, dx')

  await more('草稿纸')
  const scratch = page.getByRole('complementary', { name: '当前文档草稿纸' })
  const pad = await scratch.locator('canvas').boundingBox()
  await page.mouse.move(pad.x + 30, pad.y + 30)
  await page.mouse.down()
  await page.mouse.move(pad.x + 100, pad.y + 90, { steps: 5 })
  await page.mouse.up()
  await scratch.getByRole('button', { name: '收起' }).click()
  await more('草稿纸')
  assert.equal(await scratch.getByRole('button', { name: '撤销上一笔' }).isEnabled(), true)
  await scratch.getByRole('button', { name: '撤销上一笔' }).click()
  assert.equal(await scratch.getByRole('button', { name: '撤销上一笔' }).isEnabled(), false)
  await scratch.getByRole('button', { name: '收起' }).click()

  const statement = (kind, key, title, reference) => ({
    type: 'mathStatement', attrs: { kind, key, title },
    content: [{ type: 'paragraph', content: [{ type: 'scholarReference', attrs: { kind: 'statement', key: reference } }] }],
  })
  await setContent([
    statement('THEOREM', 'thm', '第一定理', 'def'),
    statement('DEFINITION', 'def', '一个定义', 'thm'),
  ])
  const theorem = editor.locator('.zh-statement').first()
  await theorem.getByRole('button', { name: '前置知识' }).click()
  await theorem.getByRole('link', { name: /一个定义/ }).waitFor()
  await more('知识依赖')
  const dependencies = page.getByRole('dialog', { name: '知识依赖' })
  await dependencies.locator('summary').filter({ hasText: '第一定理' }).click()
  await dependencies.getByText('引用了后面的结构块', { exact: false }).waitFor()
  await dependencies.locator('summary').filter({ hasText: '循环引用' }).first().waitFor()
  await dependencies.getByRole('button', { name: '关闭' }).click()

  await setContent([heading('函数图静态导出'), code('dadealbit-plot', plot)])
  const docx = await save('docx')
  const word = unzipSync(new Uint8Array(await readFile(await docx.path())))
  assert.ok(Object.keys(word).some((name) => /^word\/media\/.+\.png$/.test(name)), Object.keys(word).join(', '))

  const warningCount = (count) => page.waitForFunction((expected) =>
    document.querySelectorAll('.ProseMirror .zh-derivation-note').length === expected &&
    document.querySelectorAll('.ProseMirror .zh-derivation-warning').length === expected, count)
  const dismiss = editor.getByRole('button', { name: '忽略此处的推导提示', exact: true })
  const repeatWarning = [math('(x+1)^2'), math('=x^2+x+1')]
  await page.locator('.zh-title').fill('忽略推导测试')
  await setContent([paragraph('前面的说明'), ...repeatWarning, paragraph('下一例'), ...repeatWarning])
  await warningCount(2)
  const originalMarkdown = await page.evaluate(() => window.__MD__())
  await dismiss.first().click()
  await warningCount(1)
  assert.equal(await page.evaluate(() => window.__MD__()), originalMarkdown)
  await page.evaluate(() => {
    const instance = window.__EDITOR__
    instance.view.dispatch(instance.state.tr.insertText('新加说明。', 1))
  })
  await page.waitForFunction(() => {
    const draft = JSON.parse(localStorage.getItem('md-editor-docs-v1') ?? '{}')
    return draft.docs?.some((doc) => doc.title === '忽略推导测试' && doc.md.includes('新加说明。'))
  })
  await warningCount(1)
  await page.reload()
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
  await warningCount(1)
  await page.evaluate(() => {
    const instance = window.__EDITOR__
    instance.view.dispatch(instance.state.tr.insertText('切换前新加说明。', 1))
  })
  await page.getByRole('button', { name: '新建文档标签页', exact: true }).click()
  await setContent(repeatWarning)
  await warningCount(1)
  await page.getByRole('tab', { name: '忽略推导测试', exact: true }).click()
  await warningCount(1)

  const derivationToggle = async () => (await openAppearance(page, '界面')).getByRole('button', { name: '自动检查推导' })
  await (await derivationToggle()).click()
  await warningCount(0)
  await page.reload()
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
  const switchItem = await derivationToggle()
  assert.equal(await switchItem.getAttribute('aria-pressed'), 'false')
  await warningCount(0)
  await switchItem.click()
  await page.keyboard.press('Escape')
  await warningCount(1)
  await page.evaluate(() => {
    const instance = window.__EDITOR__
    const firstStep = instance.state.doc.child(0).nodeSize
    instance.view.dispatch(instance.state.tr.setNodeMarkup(firstStep, null, { latex: '(x+2)^2' }))
  })
  await warningCount(2)
  await dismiss.first().click()
  await page.evaluate(() => {
    const instance = window.__EDITOR__
    const secondStep = instance.state.doc.child(0).nodeSize + instance.state.doc.child(1).nodeSize
    instance.view.dispatch(instance.state.tr.setNodeMarkup(secondStep, null, { latex: '=x^2+x+2' }))
  })
  await warningCount(2)
  assert.deepEqual(errors, [])
  console.log('推导、单位、函数图、几何图、讲课、离线答题、公式转写、草稿纸、知识依赖和 Word 图像通过。')
} finally {
  await browser.close()
}
