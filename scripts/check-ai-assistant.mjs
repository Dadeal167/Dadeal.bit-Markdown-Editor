import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const site = 'https://dadealbit.xyz'
const onlineRoot = resolve('dist/online')
const offline = pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
const accountEndpoint = 'https://academic.example/v1/chat/completions'
const geminiBase = 'https://gemini.example/v1beta/models'
const ocrKey = 'dadealbit-formula-ocr-v1'
const fixture = { provider: 'custom', endpoint: accountEndpoint, model: 'academic-fixture', apiKey: 'ocr-test-key' }
const lead = '我们得到一个较好的结论。'
const revisedLead = '据此可得以下结论。'
const tail = '后续说明尚需修改。'
const revisedTail = '后续还需补充说明。'
const protectedTypes = ['mathInline', 'mathBlock', 'codeBlock', 'wikiLink', 'scholarReference', 'objectReference', 'image', 'videoEmbed']
const text = (value, mark) => ({ type: 'text', text: value, ...(mark ? { marks: [{ type: mark }] } : {}) })
const block = (type, attrs, ...content) => ({ type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) })
const body = { type: 'doc', content: [
  block('paragraph', undefined,
    text(lead, 'bold'), block('mathInline', { latex: 'x^2+y^2=1' }), text(' 对照 '), text('fn_a', 'code'),
    text(' 并参考 '), block('wikiLink', { raw: '[[参考笔记]]' }),
    block('scholarReference', { kind: 'citation', key: 'author_2025' }), block('objectReference', { target: 'fig-test' })),
  block('mathBlock', { latex: 'z^2+3=7' }),
  block('codeBlock', { language: 'text' }, text('private_code_block')),
  block('image', { src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', alt: 'private_image' }),
  block('videoEmbed', { kind: 'bilibili', src: 'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD' }),
  block('paragraph', undefined, text(tail)),
] }

async function palette(page, name) {
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: '全局命令面板' })
  await dialog.getByRole('combobox').fill(name)
  await dialog.getByRole('option', { name, exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}

async function openDrawer(page, toolbar) {
  if (toolbar) {
    await page.getByTitle('更多', { exact: true }).click()
    await page.getByRole('button', { name: 'AI 学术助手', exact: true }).click()
  } else {
    await palette(page, '打开 AI 学术助手（润色 / 推导检查）')
  }
  const drawer = page.getByRole('complementary', { name: 'AI 学术助手' })
  await drawer.waitFor()
  return drawer
}

async function setBody(page, content) {
  await page.evaluate((content) => {
    const editor = window.__EDITOR__
    editor.commands.setContent(content)
    editor.commands.setTextSelection(1)
    editor.view.focus()
  }, content)
}

async function selectAllText(page) {
  await page.evaluate(() => {
    const editor = window.__EDITOR__
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 })
    editor.view.focus()
  })
}

const readDoc = (page) => page.evaluate(() => window.__EDITOR__.getJSON())
const openaiJson = (text) => ({ choices: [{ message: { content: text }, finish_reason: 'stop' }] })
const sse = (chunks, complete) => chunks.map((chunk) =>
  'data: ' + JSON.stringify({ choices: [{ delta: { content: chunk }, finish_reason: null }] }) + '\r\n\r\n').join('') +
  (complete ? 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n' : '')

async function installFixture(page, useOnline) {
  const mock = { kind: 'stream', requests: [] }
  await page.addInitScript(({ fixture, ocrKey }) => {
    if (window !== window.top) return
    const getItem = Storage.prototype.getItem
    const setItem = Storage.prototype.setItem
    setItem.call(localStorage, ocrKey, JSON.stringify(fixture))
    window.__AI_OCR_READS__ = 0
    window.__AI_STORAGE_WRITES__ = []
    Storage.prototype.getItem = function (key) {
      if (this === localStorage && key === ocrKey) window.__AI_OCR_READS__++
      return getItem.call(this, key)
    }
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage) window.__AI_STORAGE_WRITES__.push([key, value])
      return setItem.call(this, key, value)
    }
    window.__AI_SIGNALS__ = []
    const fetchOriginal = window.fetch.bind(window)
    window.fetch = async (url, options) => {
      const address = new URL(url instanceof Request ? url.url : url, location.href)
      if (!address.hostname.endsWith('.example')) return fetchOriginal(url, options)
      window.__AI_SIGNALS__.push(options.signal)
      const response = await fetchOriginal(url, options)
      if (response.headers.get('x-ai-hold') !== '1') return response
      // Stagger actual response bytes so the drawer can be inspected between SSE frames.
      const content = await response.text()
      const boundary = content.indexOf('\r\n\r\n') + 4
      const encode = new TextEncoder()
      const first = encode.encode(content.slice(0, boundary))
      const rest = encode.encode(content.slice(boundary))
      let done = false
      let release
      const stream = new ReadableStream({
        start(controller) {
          const signal = options.signal
          const abort = () => {
            if (!done) { done = true; controller.error(signal.reason) }
          }
          signal.addEventListener('abort', abort, { once: true })
          const split = first.findIndex((byte) => byte > 127) + 1
          if (split > 0) controller.enqueue(first.slice(0, split))
          controller.enqueue(first.slice(split))
          release = () => {
            if (done) return
            done = true
            signal.removeEventListener('abort', abort)
            controller.enqueue(rest)
            controller.close()
          }
        },
        cancel() { done = true },
      })
      window.__AI_RELEASE__ = release
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
    }
  }, { fixture, ocrKey })

  await page.route('**/*', (route) => {
    if (route.request().url().startsWith('data:')) return route.continue()
    return route.abort()
  })
  if (useOnline) {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2' }
    await page.route(site + '/editor/**', async (route) => {
      const relative = new URL(route.request().url()).pathname.slice('/editor/'.length) || 'index.html'
      const file = resolve(onlineRoot, relative)
      const content = file.startsWith(onlineRoot + sep) ? await readFile(file).catch(() => null) : null
      if (content) await route.fulfill({ body: content, contentType: types[extname(file)] })
      else await route.fulfill({ status: 404 })
    })
  } else {
    await page.route('file:///**', (route) => route.continue())
  }
  await page.route(/^https:\/\/(?:academic|gemini)\.example\//, async (route) => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
      'access-control-allow-methods': 'POST, OPTIONS', 'access-control-expose-headers': 'x-ai-hold' }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const payload = request.postDataJSON()
    const gemini = request.url().startsWith(geminiBase)
    const source = JSON.parse(gemini ? payload.contents[0].parts[0].text : payload.messages[1].content).selection
    mock.requests.push({ url: request.url(), headers: request.headers(), source, payload })
    const diagnostic = { diagnostics: [{ step: '两边除以 x', type: '前提缺失', explanation: '缺失条件 x ≠ 0', suggestion: '另行检查 x = 0。' }] }
    if (gemini) return route.fulfill({ headers, json: { candidates: [
      { finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(diagnostic) }] } },
    ] } })
    if (mock.kind === 'diagnostic') return route.fulfill({ headers, json: openaiJson(JSON.stringify(diagnostic)) })
    const original = source.endsWith(tail) ? source.slice(0, -tail.length) : source
    const polished = { original, revised: original.replace(lead, revisedLead), reason: '让结论表述更清晰。' }
    const second = { original: tail, revised: revisedTail, reason: '改善句子语序。' }
    const overlap = { original: lead, revised: '这里可以得出一个结论。', reason: '同一段落的另一种写法。' }
    if (mock.kind === 'bad') {
      const suggestions = ['', '⟪LOCK_0⟫⟪LOCK_0⟫', '⟪LOCK_999⟫', '⟪LOCK_00⟫'].map((marker) => ({
        ...polished, revised: polished.revised.replace('⟪LOCK_0⟫', marker),
      }))
      return route.fulfill({ headers, json: openaiJson(JSON.stringify({ suggestions })) })
    }
    const result = JSON.stringify({ suggestions: source.endsWith(tail) ? [polished, second, overlap] : [polished] })
    if (mock.kind === 'truncated') return route.fulfill({ headers, contentType: 'text/event-stream', body: sse([result], false) })
    if (mock.kind === 'instant') return route.fulfill({ headers, json: openaiJson(result) })
    const cut = result.indexOf('原文') > 0 ? result.indexOf('原文') + 1 : Math.floor(result.length / 3)
    const body = sse([result.slice(0, cut), result.slice(cut)], true)
    return route.fulfill({ headers: { ...headers, 'x-ai-hold': '1' }, contentType: 'text/event-stream', body })
  })
  return mock
}

async function checkAssistant(page, mock) {
  const editorCard = page.locator('.editor-card')
  await page.locator('.zh-title').fill('学术助手测试稿')
  await setBody(page, body)
  const original = await readDoc(page)
  for (const type of protectedTypes) assert.match(JSON.stringify(original), new RegExp('"type":"' + type + '"'))
  await palette(page, '切换打字机居中模式')
  assert.equal(await editorCard.getAttribute('data-typewriter'), 'true')
  const drawer = await openDrawer(page, true)
  assert.equal(await editorCard.getAttribute('data-typewriter'), null)
  const send = drawer.getByRole('button', { name: '发送选区' })
  const endpoint = drawer.getByLabel('接口地址', { exact: true })
  const key = drawer.getByLabel('API Key', { exact: true })
  const accept = drawer.getByRole('button', { name: '接受', exact: true })
  const preview = drawer.getByRole('region', { name: '发送确认' })
  const streaming = drawer.getByLabel('正在生成的内容')
  const importOcr = drawer.getByRole('button', { name: '从公式 OCR 导入配置（仅本次会话生效）' })
  const settings = drawer.locator('.zh-ai-settings-fold')
  const editSettings = async () => {
    if (await settings.getAttribute('open') === null) await settings.locator('summary').click()
  }
  assert.notEqual(await settings.getAttribute('open'), null)
  assert.equal(await page.evaluate(() => window.__AI_OCR_READS__), 0)
  assert.equal(await key.inputValue(), '')
  assert.equal(await send.isDisabled(), true)
  await preview.getByText(/^请在正文框选/).waitFor()
  await importOcr.click()
  assert.equal(await settings.getAttribute('open'), null)
  assert.equal(await page.evaluate(() => window.__AI_OCR_READS__), 1)
  assert.equal(await key.inputValue(), fixture.apiKey)
  assert.equal(await endpoint.inputValue(), accountEndpoint)
  assert.equal(await send.isDisabled(), true)

  await selectAllText(page)
  await preview.getByText(/当前正文选区.*文字字符.*保护标记/).waitFor()
  await preview.getByText(/https:\/\/academic\.example\/v1\/chat\/completions.*academic-fixture/).waitFor()
  await editSettings()
  await endpoint.fill(accountEndpoint + '?secret=do-not-show')
  assert.doesNotMatch(await preview.innerText(), /do-not-show/)
  await endpoint.fill(accountEndpoint)
  await preview.getByText('预览将发送的正文').click()
  for (const badge of ['公式', '代码', '双链', '文献引用', '图表引用', '图片', '视频']) {
    assert.ok(await preview.getByText('[' + badge + ']', { exact: true }).count(), badge)
  }
  await endpoint.fill('http://evil.example/v1/chat/completions')
  await drawer.getByRole('alert').filter({ hasText: '仅支持 https' }).waitFor()
  assert.equal(await key.inputValue(), '')
  assert.equal(await send.isDisabled(), true)
  assert.equal(mock.requests.length, 0)
  await importOcr.click()
  await send.click()
  await streaming.waitFor()
  assert.equal(await accept.count(), 0)
  assert.equal(await send.isDisabled(), true)
  const sent = mock.requests.at(-1)
  assert.equal(sent.headers.authorization, 'Bearer ' + fixture.apiKey)
  assert.equal(sent.payload.stream, true)
  assert.match(sent.source, /⟪LOCK_0⟫/)
  assert.doesNotMatch(sent.source, /x\^2\+y\^2|z\^2\+3|fn_a|参考笔记|author_2025|fig-test|private_|BV1xx411c7mD/)
  assert.ok(!JSON.stringify(sent.payload).includes(fixture.apiKey))
  await page.evaluate(() => window.__AI_RELEASE__())
  await accept.first().waitFor()
  assert.equal(await accept.count(), 3)
  assert.ok(await drawer.locator('.zh-ai-diff ins').count())
  assert.ok(await drawer.locator('.zh-ai-diff del').count())
  await accept.first().click()
  const expected = structuredClone(original)
  expected.content[0].content[0].text = revisedLead
  assert.deepEqual(await readDoc(page), expected, '接受只应改普通文本，保留加粗标记及全体受保护节点')
  await drawer.getByText('与已接受的建议重叠。').waitFor()
  assert.equal(await accept.first().isEnabled(), true, '未冲突的建议应继续可接受')
  await accept.first().click()
  const twice = structuredClone(expected)
  twice.content.at(-1).content[0].text = revisedTail
  assert.deepEqual(await readDoc(page), twice)
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => window.__EDITOR__.state.doc.textContent.includes('后续说明尚需修改。'))
  assert.deepEqual(await readDoc(page), expected, '一次撤销只撤销一条建议')
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => window.__EDITOR__.state.doc.textContent.includes('我们得到一个较好的结论。'))
  assert.deepEqual(await readDoc(page), original)

  // Accepting a suggestion then immediately typing adjacent text must stay two independent undo steps.
  mock.kind = 'instant'
  await selectAllText(page)
  await send.click()
  await accept.first().waitFor()
  await accept.first().click()
  await page.evaluate((pos) => {
    window.__EDITOR__.commands.setTextSelection(pos)
    window.__EDITOR__.view.focus()
  }, 1 + revisedLead.length)
  await page.keyboard.insertText('紧邻手写')
  const withHandEdit = structuredClone(expected)
  withHandEdit.content[0].content[0].text = revisedLead + '紧邻手写'
  assert.deepEqual(await readDoc(page), withHandEdit)
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => !window.__EDITOR__.state.doc.textContent.includes('紧邻手写'))
  assert.deepEqual(await readDoc(page), expected, '第一次 Ctrl+Z 只能撤销紧邻手写，不能连带撤销 AI 建议')
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => window.__EDITOR__.state.doc.textContent.includes('我们得到一个较好的结论。'))
  assert.deepEqual(await readDoc(page), original, '第二次 Ctrl+Z 才应撤销 AI 建议')

  mock.kind = 'bad'
  await selectAllText(page)
  await send.click()
  await drawer.getByText('保护占位符不一致，公式、代码和引用保持原样。', { exact: true }).first().waitFor()
  assert.equal(await accept.count(), 4)
  for (const button of await accept.all()) assert.equal(await button.isDisabled(), true)
  assert.deepEqual(await readDoc(page), original)

  mock.kind = 'truncated'
  await send.click()
  await drawer.getByText('生成流提前中断，未收到完整结果。').waitFor()
  assert.equal(await accept.count(), 0)
  mock.kind = 'instant'
  await send.click()
  await accept.first().waitFor()
  await page.evaluate(() => {
    const editor = window.__EDITOR__
    editor.view.dispatch(editor.state.tr.insertText('手动编辑', 2))
  })
  await drawer.getByText('已过期（原文已变更）').waitFor()
  for (const button of await accept.all()) assert.equal(await button.isDisabled(), true)
  assert.match(JSON.stringify(await readDoc(page)), /手动编辑/)

  mock.kind = 'stream'
  await setBody(page, body)
  await selectAllText(page)
  await send.click()
  await streaming.waitFor()
  await page.evaluate(() => {
    const editor = window.__EDITOR__
    editor.view.dispatch(editor.state.tr.insertText('生成期间的新改动', 2))
  })
  await drawer.getByText('已过期（原文已变更）').waitFor()
  assert.equal(await page.evaluate(() => window.__AI_SIGNALS__.at(-1).aborted), true)
  await page.evaluate(() => window.__AI_RELEASE__())
  assert.equal(await accept.count(), 0)

  mock.kind = 'instant'
  await setBody(page, body)
  await selectAllText(page)
  await send.click()
  await accept.first().waitFor()
  await page.getByRole('button', { name: '新建文档标签页' }).click()
  await drawer.getByText('已过期（原文已变更）').waitFor()
  for (const button of await accept.all()) assert.equal(await button.isDisabled(), true)

  await setBody(page, '等式两边除以 x，继续推导。')
  await selectAllText(page)
  await drawer.getByRole('button', { name: '推导检查（只读）' }).click()
  mock.kind = 'diagnostic'
  const beforeCheck = await readDoc(page)
  await send.click()
  const diagnoses = drawer.getByRole('region', { name: '推导诊断' })
  await diagnoses.getByText('缺失条件 x ≠ 0').waitFor()
  await diagnoses.getByRole('button', { name: '复制诊断清单' }).waitFor()
  assert.equal(await diagnoses.getByRole('button').count(), 1)
  assert.deepEqual(await readDoc(page), beforeCheck)

  const provider = drawer.getByRole('combobox', { name: '服务商' })
  await editSettings()
  await provider.selectOption('gemini')
  await endpoint.fill(geminiBase)
  await key.fill('gemini-test-key')
  await send.click()
  await diagnoses.getByText('缺失条件 x ≠ 0').waitFor()
  const gemini = mock.requests.at(-1)
  assert.equal(gemini.url, geminiBase + '/gemini-2.5-flash:generateContent')
  assert.equal(gemini.headers['x-goog-api-key'], 'gemini-test-key')
  assert.ok(!gemini.url.includes('gemini-test-key'))
  assert.deepEqual(await readDoc(page), beforeCheck)

  await editSettings()
  await importOcr.click()
  await drawer.getByRole('button', { name: '学术润色', exact: true }).click()
  mock.kind = 'stream'
  await send.click()
  await streaming.waitFor()
  await drawer.getByRole('button', { name: '停止生成' }).click()
  await drawer.getByText('已停止生成。').waitFor()
  assert.equal(await page.evaluate(() => window.__AI_SIGNALS__.at(-1).aborted), true)
  await page.evaluate(() => window.__AI_RELEASE__())
  assert.equal(await accept.count(), 0)
  await send.click()
  await streaming.waitFor()
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.__AI_SIGNALS__.at(-1).aborted), true)
  assert.equal(await editorCard.getAttribute('data-typewriter'), 'true')
  await palette(page, '切换深色主题')
  await openDrawer(page, false)
  assert.equal(await key.inputValue(), fixture.apiKey, '重新打开可复用本页会话的配置')
  await editSettings()
  assert.equal(await provider.evaluate((node) => getComputedStyle(node).colorScheme), 'dark')
  assert.equal(await provider.locator('option').first().evaluate((node) => getComputedStyle(node).colorScheme), 'dark')
  const menuContrast = await provider.locator('option').first().evaluate((element) => {
    const luma = (color) => color.match(/[\d.]+/g).slice(0, 3)
      .map((channel) => Number(channel) / 255)
      .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0)
    const style = getComputedStyle(element)
    const ink = luma(style.color)
    const background = luma(style.backgroundColor)
    return (Math.max(ink, background) + 0.05) / (Math.min(ink, background) + 0.05)
  })
  assert.ok(menuContrast >= 4.5, '深色服务商选项文字应具有至少 4.5:1 的对比度')
  await key.focus()
  await page.keyboard.press('Control+k')
  assert.equal(await page.getByRole('dialog', { name: '全局命令面板' }).count(), 0)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await drawer.isVisible(), false)
  await page.emulateMedia({ media: 'screen' })
  await drawer.waitFor()
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })

  const privacy = await page.evaluate((ocrKey) => ({
    writes: window.__AI_STORAGE_WRITES__.filter(([key, value]) =>
      /(?:ai-session|formula-ocr)/.test(key) || /(?:ocr-test-key|gemini-test-key)/.test(value)),
    original: JSON.parse(localStorage.getItem(ocrKey)),
  }), ocrKey)
  assert.deepEqual(privacy.writes, [])
  assert.deepEqual(privacy.original, fixture)
  await page.reload()
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
  await openDrawer(page, false)
  assert.equal(await key.inputValue(), '', '刷新清除内存中的会话凭证')
  assert.equal(await page.evaluate(() => window.__AI_OCR_READS__), 0)
}

const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' })
try {
  for (const [name, url] of [['offline', offline], ['online', site + '/editor/']]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const mock = await installFixture(page, name === 'online')
    await page.goto(url)
    await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
    await checkAssistant(page, mock)
    assert.deepEqual(errors, [])
    console.log('PASS ' + name + ': credential isolation, consent, SSE, AST integrity, independent undo, invalid tokens, staleness, JSON/Gemini diagnostics, abort, dark, print and Escape.')
    await page.close()
  }
} finally {
  await browser.close()
}
