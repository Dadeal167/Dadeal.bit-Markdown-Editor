import assert from 'node:assert/strict'
import { openAppearance } from './editor-test-ui.mjs'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const origin = 'https://dadealbit.xyz'
const onlineRoot = resolve('dist/online')
const offline = pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
const quiet = 1250
const longDraft = Array.from({ length: 85 }, (_, index) => '第 ' + (index + 1) + ' 行　用于检查长文编辑时的光标和视口。').join('\n\n')

async function palette(page, label) {
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: '全局命令面板' })
  await dialog.getByRole('combobox').fill(label)
  await dialog.getByRole('option', { name: label, exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}

async function setDraft(page, title, markdown, create = false) {
  if (create) await page.getByRole('button', { name: '新建文档标签页' }).click()
  await page.locator('.zh-title').fill(title)
  await page.evaluate((body) => {
    window.__EDITOR__.commands.setContent(body)
    window.__EDITOR__.view.focus()
  }, markdown)
}

async function viewAt(page, index, fraction = 0.72) {
  return page.evaluate(({ index, fraction }) => {
    const editor = window.__EDITOR__
    let position
    editor.state.doc.forEach((node, offset, line) => {
      if (line === index) position = offset + node.nodeSize - 1
    })
    if (position === undefined) throw new Error('测试草稿段落不完整')
    editor.commands.setTextSelection(position)
    editor.view.focus()
    const y = editor.view.coordsAtPos(position).top + scrollY - innerHeight * fraction
    window.scrollTo({ top: y, behavior: 'instant' })
    return scrollY
  }, { index, fraction })
}

async function assertStable(page, top, scenario, duration = 300) {
  const positions = await page.evaluate(async (duration) => {
    const values = []
    const finish = performance.now() + duration
    do {
      await new Promise(requestAnimationFrame)
      values.push(scrollY)
    } while (performance.now() < finish)
    return values
  }, duration)
  const drift = Math.max(...positions.map((position) => Math.abs(position - top)))
  assert.ok(drift <= 3, scenario + '视口移动了 ' + drift + 'px')
}

async function centered(page) {
  await page.waitForFunction(() => {
    const { view, state } = window.__EDITOR__
    const caret = view.coordsAtPos(state.selection.head)
    return Math.abs((caret.top + caret.bottom) / 2 - innerHeight * 0.45) <= 30
  }, undefined, { timeout: 3500 })
}

async function checkTypewriter(page) {
  const prose = page.locator('.ProseMirror')
  const card = page.locator('.editor-card')
  const padding = () => prose.evaluate((node) => parseFloat(getComputedStyle(node).paddingBottom))
  const toggle = () => palette(page, '切换打字机居中模式')
  const selectDraft = async (title) => {
    await page.getByRole('tab', { name: title, exact: true }).click()
    await page.waitForFunction((title) => document.querySelector('.zh-title').value === title, title)
  }

  assert.equal(await card.getAttribute('data-typewriter'), null)
  const normalPadding = await padding()
  await setDraft(page, '打字机甲', longDraft)
  await toggle()
  assert.equal(await page.evaluate(() => localStorage.getItem('dadealbit-typewriter-v1')), 'on')
  assert.equal(await card.getAttribute('data-typewriter'), 'true')
  assert.equal(await padding(), 495)
  assert.ok(await padding() > normalPadding)
  await page.reload()
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
  assert.equal(await card.getAttribute('data-typewriter'), 'true')
  await setDraft(page, '打字机甲', longDraft)

  await viewAt(page, 84, 0.73)
  await page.waitForTimeout(quiet)
  await page.evaluate(() => { window.__WRITING_SCROLLS__ = [] })
  await page.keyboard.insertText('继续写作')
  await centered(page)
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('新段落')
  await centered(page)
  await page.waitForFunction(() => window.__WRITING_SCROLLS__.some(({ behavior }) => behavior === 'instant'))

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await viewAt(page, 58)
  await page.waitForTimeout(quiet)
  await page.evaluate(() => { window.__WRITING_SCROLLS__ = [] })
  await page.keyboard.press('ArrowDown')
  await centered(page)
  assert.ok(await page.evaluate(() => window.__WRITING_SCROLLS__.length >= 2), '常规动态偏好应分多帧平滑居中')

  // Mid-smooth-scroll reverse wheel must stop rAF smooth animation immediately without bouncing back.
  const reverseStart = await viewAt(page, 58, 0.85)
  await page.waitForTimeout(quiet)
  await page.evaluate(() => { window.__WRITING_SCROLLS__ = [] })
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => window.__WRITING_SCROLLS__.length >= 2)
  const midTarget = await page.evaluate(() => {
    const { view, state } = window.__EDITOR__
    const caret = view.coordsAtPos(state.selection.head)
    return scrollY + (caret.top + caret.bottom) / 2 - innerHeight * 0.45
  })
  assert.ok(midTarget > reverseStart + 120)
  await page.mouse.move(30, 450)
  await page.mouse.wheel(0, -140)
  await page.waitForTimeout(80)
  const afterReverse = await page.evaluate(() => scrollY)
  assert.ok(afterReverse < midTarget - 40, '反向滚轮应阻断向旧目标继续滚动')
  await assertStable(page, afterReverse, '平滑居中途中反向滚轮不反弹', 350)

  // Tall viewport last-line check: 55vh padding ensures last line reaches 45% target on tall monitors too.
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await viewAt(page, 84, 0.78)
  await page.waitForTimeout(quiet)
  await page.keyboard.insertText('高屏末行')
  await centered(page)
  await page.setViewportSize({ width: 1440, height: 900 })

  const imeTop = await viewAt(page, 60)
  await page.waitForTimeout(quiet)
  const input = await page.context().newCDPSession(page)
  await input.send('Input.imeSetComposition', { text: '拼', selectionStart: 1, selectionEnd: 1 })
  await page.waitForFunction(() => window.__EDITOR__.view.composing)
  await input.send('Input.imeSetComposition', { text: '拼音', selectionStart: 2, selectionEnd: 2 })
  await assertStable(page, imeTop, '中文 IME 组合中')
  await input.send('Input.insertText', { text: '拼音' })
  await page.waitForFunction(() => !window.__EDITOR__.view.composing && window.__EDITOR__.state.doc.textContent.includes('拼音'))
  await assertStable(page, imeTop, '中文 IME 提交后')
  await input.detach()

  const wheelStart = await viewAt(page, 46, 0.62)
  await page.waitForTimeout(quiet)
  await page.mouse.move(30, 450)
  await page.mouse.wheel(0, -95)
  await page.waitForFunction((previous) => scrollY <= previous - 80, wheelStart)
  const wheelTop = await page.evaluate(() => scrollY)
  await page.keyboard.insertText('滚轮冷却')
  await assertStable(page, wheelTop, '手动滚动冷却')
  await page.waitForTimeout(quiet)
  await page.keyboard.insertText('重新跟随')
  await centered(page)

  const historyTop = await viewAt(page, 46)
  await page.waitForTimeout(quiet)
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => !window.__EDITOR__.state.doc.textContent.includes('重新跟随'))
  await assertStable(page, historyTop, '撤销')
  await page.keyboard.press('Control+y')
  await page.waitForFunction(() => window.__EDITOR__.state.doc.textContent.includes('重新跟随'))
  await assertStable(page, historyTop, '重做')

  const dragTop = await viewAt(page, 55)
  await page.waitForTimeout(quiet)
  const line = await prose.locator('p').nth(55).boundingBox()
  assert.ok(line)
  const y = line.y + line.height / 2
  await page.mouse.move(line.x + 4, y)
  await page.mouse.down()
  await page.mouse.move(line.x + 120, y, { steps: 4 })
  await page.waitForFunction(() => !window.__EDITOR__.state.selection.empty)
  await assertStable(page, dragTop, '拖选文本')
  await page.mouse.up()
  await assertStable(page, dragTop, '保留非空选区')

  await setDraft(page, '打字机乙', longDraft, true)
  const savedView = await viewAt(page, 41)
  await selectDraft('打字机甲')
  const alphaView = await viewAt(page, 30)
  await selectDraft('打字机乙')
  await page.waitForFunction((top) => Math.abs(scrollY - top) <= 3, savedView)
  await assertStable(page, savedView, '切稿恢复视图')

  // Mid-smooth-scroll draft switch must cancel old animation with zero compositor residue.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await viewAt(page, 58, 0.85)
  await page.waitForTimeout(quiet)
  await page.evaluate(() => { window.__WRITING_SCROLLS__ = [] })
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => window.__WRITING_SCROLLS__.length >= 2)
  await selectDraft('打字机甲')
  await page.waitForFunction((top) => Math.abs(scrollY - top) <= 3, alphaView)
  await assertStable(page, alphaView, '平滑居中途中切换草稿不反弹', 350)
  await selectDraft('打字机乙')
  await page.emulateMedia({ reducedMotion: 'reduce' })

  const programmatic = await viewAt(page, 41)
  await page.waitForTimeout(quiet)
  await page.evaluate((body) => window.__EDITOR__.commands.setContent(body), longDraft.replace('用于检查', '用来检查'))
  await assertStable(page, programmatic, '程序化替换长草稿')

  await palette(page, '切换左右分屏（对照草稿 / 源码）')
  await page.getByRole('complementary', { name: '分屏对照' }).waitFor()
  assert.equal(await card.getAttribute('data-typewriter'), null)
  const splitTop = await viewAt(page, 42)
  await page.keyboard.insertText('分屏输入')
  await assertStable(page, splitTop, '分屏写作')
  await page.getByRole('button', { name: '关闭分屏' }).click()
  assert.equal(await card.getAttribute('data-typewriter'), 'true')
  await palette(page, '知识图谱')
  await page.getByRole('dialog', { name: '草稿知识库' }).waitFor()
  assert.equal(await card.getAttribute('data-typewriter'), null)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: '草稿知识库' }).waitFor({ state: 'hidden' })

  await page.emulateMedia({ media: 'print' })
  assert.equal(await padding(), 0, '打印不应包含打字机留白')
  await page.emulateMedia({ media: 'screen' })
  assert.equal(await padding(), 495)
  await toggle()
  assert.equal(await page.evaluate(() => localStorage.getItem('dadealbit-typewriter-v1')), 'off')
  assert.equal(await card.getAttribute('data-typewriter'), null)
  assert.equal(await padding(), normalPadding)
  await page.reload()
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
  assert.equal(await card.getAttribute('data-typewriter'), null)
}

async function checkGoal(page) {
  const bar = page.locator('.zh-statusbar__inner')
  const count = bar.locator('.zh-statusbar__count')
  const details = bar.locator('.zh-statusbar__details-panel')
  const target = details.getByRole('textbox', { name: '目标字数' })
  const progress = details.getByRole('progressbar', { name: '写作目标进度' })
  const direct = await bar.locator(':scope > *').count()
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('dadealbit-writing-goal-v1') ?? '{}'))
  const readCount = async () => Number((await count.innerText()).match(/^字数：(\d+)/)[1])
  const goalEntry = () => palette(page, '设置写作字数目标')
  const widths = [1280, 900, 760, 390, 320]
  const height = 900
  async function measureBar() {
    for (const width of widths) {
      await page.setViewportSize({ width, height })
      const size = await bar.evaluate((bar) => {
        const inner = bar.getBoundingClientRect()
        const visible = Array.from(bar.children).filter((node) => node.getClientRects().length &&
          !node.classList.contains('zh-statusbar__spacer')).map((node) => node.getBoundingClientRect())
        return {
          height: inner.height,
          count: bar.children.length,
          nowrap: getComputedStyle(bar.querySelector('.zh-statusbar__count')).whiteSpace,
          width: bar.clientWidth,
          content: bar.scrollWidth,
          overlap: visible.some((rect, i) => i > 0 && rect.left + 1 < visible[i - 1].right),
        }
      })
      assert.equal(size.height, 52, '状态栏在 ' + width + 'px 应为 52px')
      assert.equal(size.count, direct)
      assert.equal(size.nowrap, 'nowrap')
      assert.ok(size.content <= size.width + 1 && !size.overlap, JSON.stringify(size))
    }
    await page.setViewportSize({ width: 1440, height })
  }

  await setDraft(page, '目标甲', '开始写作', true)
  await page.waitForFunction(() => document.querySelector('.zh-statusbar__count').textContent.trim() === '字数：4')
  await measureBar()
  await count.click()
  await details.getByRole('heading', { name: '写作字数目标' }).waitFor()
  for (const value of ['500', '1000', '2000', '5000']) {
    await details.getByRole('button', { name: value, exact: true }).waitFor()
  }
  await details.getByRole('button', { name: '500', exact: true }).click()
  assert.equal(await target.inputValue(), '500')
  assert.deepEqual(Object.values(await stored()), [500])
  for (const value of ['0', '2.5', '1000001']) {
    await target.fill(value)
    await details.getByRole('button', { name: '保存目标' }).click()
    await details.getByRole('alert').waitFor()
    assert.deepEqual(Object.values(await stored()), [500])
  }
  await page.keyboard.press('Escape')
  await details.waitFor({ state: 'hidden' })
  await goalEntry()
  await target.waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('.zh-writing-goal input'))
  await target.fill('20')
  await target.press('Enter')
  assert.deepEqual(Object.values(await stored()), [20])
  assert.equal(await progress.getAttribute('value'), '20')
  await details.getByText('还差 16 字', { exact: true }).waitFor()
  await page.keyboard.press('Escape')

  const prose = page.locator('.ProseMirror')
  await prose.press('End')
  await page.keyboard.insertText('这一段继续记录写作进度并验证字数目标已经达成')
  await page.waitForFunction(() => document.querySelector('.zh-statusbar__count').dataset.goalComplete === 'true')
  const words = await readCount()
  assert.ok(words > 20)
  assert.equal(words, await page.evaluate(() => window.__EDITOR__.storage.characterCount.characters()))
  assert.equal(await count.innerText(), '字数：' + words + '/20')
  await measureBar()
  await goalEntry()
  assert.equal(await progress.getAttribute('value'), '100')
  await details.getByText('已达成目标（超出 ' + (words - 20) + ' 字）').waitFor()
  await details.getByText(/^预计阅读/).waitFor()
  await page.keyboard.press('Escape')

  await setDraft(page, '目标乙', '另一篇', true)
  await page.waitForFunction(() => document.querySelector('.zh-statusbar__count').textContent.trim() === '字数：3')
  const appearance = await openAppearance(page, '界面')
  await appearance.getByRole('button', { name: '写作字数目标', exact: true }).click()
  await page.waitForFunction(() => document.activeElement?.matches('.zh-writing-goal input'))
  assert.equal(await target.inputValue(), '')
  await target.fill('1000000')
  await target.press('Enter')
  assert.deepEqual(Object.values(await stored()).sort((a, b) => a - b), [20, 1000000])
  await page.keyboard.press('Escape')
  await measureBar()
  // At 320px with a 7-digit goal and a save failure warning, warning text must remain untruncated & recognizable.
  await page.setViewportSize({ width: 320, height })
  await page.evaluate(() => {
    const origPut = IDBObjectStore.prototype.put
    const origSet = Storage.prototype.setItem
    window.__restoreStorage = () => {
      IDBObjectStore.prototype.put = origPut
      Storage.prototype.setItem = origSet
    }
    IDBObjectStore.prototype.put = () => { throw new DOMException('QuotaExceededError', 'QuotaExceededError') }
    Storage.prototype.setItem = () => { throw new DOMException('QuotaExceededError', 'QuotaExceededError') }
  })
  await page.locator('.ProseMirror').click()
  await page.keyboard.insertText('触')
  await page.locator('.zh-statusbar__draft--warn').waitFor({ timeout: 5000 })
  const warnMetrics = await bar.evaluate((el) => {
    const warn = el.querySelector('.zh-statusbar__draft--warn')
    const status = warn?.querySelector('[role="status"]')
    const rect = warn?.getBoundingClientRect()
    const inner = el.getBoundingClientRect()
    const visible = Array.from(el.children).filter((node) => node.getClientRects().length &&
      !node.classList.contains('zh-statusbar__spacer')).map((node) => node.getBoundingClientRect())
    return {
      text: warn?.textContent?.trim() ?? '',
      ariaLabel: status?.getAttribute('aria-label') || warn?.querySelector('button')?.getAttribute('aria-label') || '',
      title: status?.getAttribute('title') || warn?.querySelector('button')?.getAttribute('title') || '',
      width: rect?.width ?? 0,
      truncated: warn ? warn.scrollWidth > warn.clientWidth + 1 : true,
      height: inner.height,
      overflow: el.scrollWidth > el.clientWidth + 1,
      overlap: visible.some((r, i) => i > 0 && r.left + 1 < visible[i - 1].right),
    }
  })
  await page.evaluate(() => window.__restoreStorage?.())
  assert.ok(warnMetrics.text.includes('⚠') && warnMetrics.text.includes('失败'), '320px 下保存失败应带图标且清晰可见: ' + JSON.stringify(warnMetrics))
  assert.equal(warnMetrics.truncated, false, '320px 下保存失败不应被截断: ' + JSON.stringify(warnMetrics))
  assert.ok(warnMetrics.title.length > 0 && warnMetrics.ariaLabel.includes('失败'), '保存失败应保留完整无障碍说明: ' + JSON.stringify(warnMetrics))
  assert.equal(warnMetrics.height, 52)
  assert.equal(warnMetrics.overflow, false)
  assert.equal(warnMetrics.overlap, false)
  await page.keyboard.press('Backspace')
  await page.locator('.zh-statusbar__draft--warn').waitFor({ state: 'hidden', timeout: 5000 })
  await page.setViewportSize({ width: 1440, height })
  await page.reload()
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
  await page.waitForFunction(() => document.querySelector('.zh-statusbar__count').textContent.trim() === '字数：3/1000000')

  await palette(page, '切换深色主题')
  await count.click()
  await target.waitFor()
  const contrast = await target.evaluate((input) => {
    function luma(color) {
      return color.match(/[\d.]+/g).slice(0, 3).map((n) => Number(n) / 255)
        .map((n) => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
        .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
    }
    const style = getComputedStyle(input)
    const ink = luma(style.color)
    const paper = luma(style.backgroundColor)
    return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05)
  })
  assert.ok(contrast >= 4.5)
  await details.getByRole('button', { name: '清除目标' }).click()
  assert.equal(await count.innerText(), '字数：3')
  assert.deepEqual(Object.values(await stored()), [20])
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: '目标甲', exact: true }).click()
  await page.waitForFunction((words) => document.querySelector('.zh-statusbar__count').textContent.trim() === '字数：' + words + '/20', words)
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
    await page.addInitScript(() => {
      window.__WRITING_SCROLLS__ = []
      const scrollTo = window.scrollTo.bind(window)
      window.scrollTo = (...args) => {
        if (typeof args[0] === 'object') window.__WRITING_SCROLLS__.push(args[0])
        return scrollTo(...args)
      }
    })
    if (name === 'online') await routeOnline(page)
    await page.goto(url)
    await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
    await checkTypewriter(page)
    console.log('PASS ' + name + ': caret centering, Chinese IME, manual cooldown, drag, undo, redo, draft switching, print and persistence.')
    await checkGoal(page)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('PASS ' + name + ': goal entries, validation, per-draft persistence, progress, dark mode, and 52px status bar.')
  }
} finally {
  await browser.close()
}
