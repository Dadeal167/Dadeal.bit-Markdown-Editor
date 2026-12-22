import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { selectEditorTheme } from './editor-test-ui.mjs'

const root = resolve('dist/online')
const read = file => readFileSync(resolve(root, file))
const manifest = JSON.parse(read('.vite/manifest.json'))
const core = new Set()
function collect(key) {
  if (core.has(key)) return
  core.add(key)
  const chunk = manifest[key]
  for (const file of [chunk.file, ...chunk.css ?? [], ...chunk.assets ?? []]) {
    assert.ok(statSync(resolve(root, file)).size > 0 && !file.includes('live2d'), file)
  }
  for (const dep of chunk.imports ?? []) collect(dep)
}
collect('index.html')
const widget = 'src/editor/live2d/Live2DPetWidget.tsx'
assert.ok(manifest[widget].isDynamicEntry && !core.has(widget))
const entry = read(manifest['index.html'].file)
console.log('Entry', manifest['index.html'].file, entry.length, 'gzip', gzipSync(entry).length)
assert.ok(entry.length <= 491667 + 12000)
const scripts = ['live2dcubismcore.min.js', 'pixi.min.js', 'cubism4.min.js', 'live2d-pet.js']
assert.deepEqual(readdirSync(resolve(root, 'live2d-vendor')).sort(), [...scripts].sort())
for (const file of scripts) assert.ok(read('live2d-vendor/' + file).equals(readFileSync('public/live2d-vendor/' + file)))
const types = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-unsafe-swiftshader'] })
console.log('Microsoft Edge', browser.version())

function contrast(element) {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const rgb = value => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = value
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const luminance = c => c.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], .05)
  const fg = luminance(rgb(getComputedStyle(element).color))
  let bg = [255, 255, 255]
  const stack = []
  for (let n = element; n; n = n.parentElement) stack.unshift(rgb(getComputedStyle(n).backgroundColor))
  for (const [r, g, b, a = 1] of stack) bg = [r, g, b].map((c, i) => a * c + (1 - a) * bg[i])
  return Math.max(fg / luminance(bg), luminance(bg) / fg)
}
async function readable(locator) {
  const ratio = await locator.evaluate(contrast)
  assert.ok(ratio >= 4.5, locator + ' contrast ' + ratio)
}

// A short silent WAV exercises the real Web Audio and HTMLAudio playback paths without any model.
function silence() {
  const wav = Buffer.alloc(44 + 3200)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  return wav
}

async function run(online, local = false) {
  const base = local ? 'http://localhost:4200/editor/' : 'https://editor.invalid/editor/'
  const release = base + 'releases/v-test/'
  let ready = false
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 }, reducedMotion: 'reduce', offline: !online })
  page.setDefaultTimeout(12000)
  const imageCalls = []
  const translations = []
  const errors = [], vendor = [], requests = [], api = [], sentences = [], ttsCalls = [], cloudCalls = []
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  page.on('pageerror', err => errors.push(err.message))
  page.on('request', req => requests.push(req.url()))
  await page.addInitScript(paper => {
    if (paper) localStorage.setItem('md-editor-bg-v1', JSON.stringify({ color: '#f1f8f2' }))
    localStorage.setItem('dadealbit-pet-dock-layout-v2', JSON.stringify({ bottom: 99 }))
    window.spoken = []
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ localService: true, lang: 'zh-CN' }],
      speak: u => window.spoken.push(u.text), cancel() {},
    } })
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  }, !local)
  await page.route('**/*', async route => {
    const url = route.request().url()
    if (url.startsWith('file:')) return route.continue()
    if (url === base) return route.fulfill({ contentType: 'text/html',
      body: read('index.html').toString().replaceAll('./assets/', './releases/v-test/assets/') })
    if (url.startsWith(release)) {
      const name = new URL(url).pathname.slice(new URL(release).pathname.length)
      assert.ok(resolve(root, name).startsWith(root + sep))
      if (name.startsWith('live2d-vendor/')) vendor.push(name.split('/').pop())
      if (name.includes('Live2DPetWidget') && name.endsWith('.js')) await new Promise(resolve => setTimeout(resolve, 400))
      return route.fulfill({ contentType: types[extname(name)], body: read(name) })
    }
    if (url.startsWith('http://127.0.0.1:8765/api/')) {
      const name = new URL(url).pathname.slice(5)
      api.push(name)
      if (name === 'health' && !ready) return route.fulfill({ json: { ok: false } })
      if (name === 'split-sentences') return route.fulfill({ json: { sentences: ['第一句。', '第二句。'] } })
      if (name === 'tts') {
        const data = route.request().postDataJSON()
        assert.equal(data.backend, 'qwen')
        sentences.push(data.text)
        ttsCalls.push(data)
        return route.fulfill({ contentType: 'audio/wav', body: silence() })
      }
      if (name === 'models') {
        const sd = new URL(url).searchParams.get('scan_dir') || ''
        if (sd.includes('demo-models')) {
          return route.fulfill({
            json: {
              ok: true,
              scan_dir: sd,
              dir_exists: true,
              models: [{ name: 'DemoVoice', model_path: sd + '\\DemoVoice.pth', index_path: sd + '\\DemoVoice.index' }],
              current_model: '',
            },
          })
        }
        return route.fulfill({ json: { ok: true, dir_exists: true, models: [] } })
      }
      // Even when companion claims dev_live2d_available=true, the editor must NEVER expose a preloaded model button!
      return route.fulfill({ json: { ok: true, dev_live2d_available: true, models: [], samples: [], presets: [] } })
    }
    if (url === 'https://tts.example/v1/audio/speech' || url === 'https://api.fish.audio/v1/tts') {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' }
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      const auth = route.request().headers()['authorization'] || ''
      assert.equal(auth, 'Bearer demo-tts-key')
      cloudCalls.push(route.request().postDataJSON())
      return route.fulfill({ headers, contentType: 'audio/wav', body: silence() })
    }
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' }
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      imageCalls.push(route.request().postDataJSON())
      return route.fulfill({ headers, json: { candidates: [{ content: { parts: [{ text: '图中第二步两边同除以二。' }] }, finishReason: 'STOP' }] } })
    }
    if (url === 'https://academic.example/v1/chat/completions') {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' }
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      const reqBody = route.request().postDataJSON()
      const sysMsg = reqBody?.messages?.[0]?.content ?? ''
      const userMsg = reqBody?.messages?.at(-1)?.content ?? ''
      if (Array.isArray(userMsg)) {
        imageCalls.push(reqBody)
        return route.fulfill({ headers, json: { choices: [{ message: { content: '看图回答：先移项。' }, finish_reason: 'stop' }] } })
      }
      if (String(sysMsg).includes('口语化日语台词')) {
        translations.push(userMsg)
        if (userMsg === '翻译失败测试') return route.fulfill({
          headers, json: { choices: [{ message: { content: '无法翻译。' }, finish_reason: 'stop' }] },
        })
        return route.fulfill({
          headers,
          json: {
            choices: [{
              message: { content: 'ねえ、エネルギーと質量の関係だよ！すごく大事なんだよっ。' },
              finish_reason: 'stop',
            }],
          },
        })
      }
      if (String(userMsg).includes('【引用内容】')) {
        return route.fulfill({
          headers,
          json: {
            choices: [{
              message: {
                content: '这是针对拖入引用内容的清晰解答：质能方程 $E = mc^2$ 与麦克斯韦方程组：\n\n$$\\nabla \\times \\mathbf{B} = \\mu_0 \\mathbf{J} + \\mu_0 \\varepsilon_0 \\frac{\\partial \\mathbf{E}}{\\partial t}$$\n\n核心含义已整理完毕。',
              },
              finish_reason: 'stop',
            }],
          },
        })
      }
      const payload = JSON.stringify({ suggestions: [{ original: '测试润色。', revised: '测试润色优化。', reason: '更清晰。' }] })
      return route.fulfill({ headers, json: { choices: [{ message: { content: payload }, finish_reason: 'stop' }] } })
    }
    errors.push('Unexpected request ' + url)
    return route.abort()
  })

  const trigger = page.locator('.zh-statusbar__pet')
  const aiButton = page.getByTitle('AI 助手', { exact: true })
  const dock = page.locator('.db-pet-dock')
  const settings = page.locator('[data-pet-drawer-toggle]')
  const drawer = page.getByRole('complementary', { name: 'AI 学术助手' })
  const aiTab = drawer.locator('[data-assistant-tab-btn="ai"]')
  const petTab = drawer.locator('[data-assistant-tab-btn="pet"]')
  const readButton = page.getByRole('button', { name: '朗读', exact: true })

  const select = async (expectSpeech = true) => {
    await page.evaluate(() => {
      const ed = window.__EDITOR__
      ed.commands.setContent('<p>只读选文</p><p>不要朗读这一段</p>')
      ed.view.focus()
      ed.commands.setTextSelection(1)
    })
    await page.locator('.ProseMirror p').first().click({ position: { x: 4, y: 8 } })
    await page.waitForFunction(() => window.__EDITOR__?.view?.hasFocus())
    await page.evaluate(() => {
      const ed = window.__EDITOR__
      ed.view.focus()
      ed.commands.setTextSelection({ from: 1, to: 5 })
    })
    await page.waitForFunction(() => window.__EDITOR__.state.selection.to === 5)
    await readButton.waitFor()
    await readable(readButton)
    const beforeCount = await page.evaluate(() => window.spoken.length)
    await readButton.click()
    if (expectSpeech) {
      await page.waitForFunction((n) => window.spoken.length > n, beforeCount)
      assert.equal(await page.evaluate(() => window.spoken.at(-1)), '只读选文')
    } else {
      await dock.getByText(/语音功能已在设置中关闭/).waitFor()
      assert.equal(await page.evaluate(() => window.spoken.length), beforeCount)
    }
  }

  try {
    await page.goto(online ? base : pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href)
    await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
    assert.equal(await page.evaluate(() => document.documentElement.dataset.paperTone), local ? undefined : 'light')
    assert.equal(await dock.count(), 0)
    assert.ok(!requests.some(url => /live2d|8765/i.test(url)))
    assert.equal(await page.evaluate(() => !!window.Live2DPetController), false)
    await readable(trigger)

    if (online && !local) {
      // Reproduce the original bug before opening any lazy cloud-sync UI.
      const mathBar = page.locator('.zh-mobile-math-bar')
      const cdp = await page.context().newCDPSession(page)
      for (const width of [1366, 390]) {
        await page.setViewportSize({ width, height: 840 })
        await page.evaluate(() => window.__EDITOR__.commands.focus())
        await page.waitForFunction(() => window.__EDITOR__.view.hasFocus())
        assert.equal(await mathBar.count(), 0)
      }
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true })
      await mathBar.waitFor()
      assert.equal(await mathBar.getByRole('button').count(), 5)
      assert.equal(await mathBar.evaluate(el => getComputedStyle(el).position), 'fixed')
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await mathBar.waitFor({ state: 'detached' })
      await cdp.detach()
      await page.setViewportSize({ width: 1366, height: 840 })
      console.log('PASS desktop formula bar absent, touch shortcuts preserved')
    }

    // Opening AI Assistant on Tab 1 must NOT trigger Live2D loading!
    await aiButton.click()
    await drawer.waitFor()
    assert.equal(await aiTab.getAttribute('aria-selected'), 'true')
    assert.equal(await dock.count(), 0)
    assert.ok(!requests.some(url => /live2d|8765/i.test(url)))
    await readable(aiTab)
    await readable(petTab)

    // Close unified drawer first, then test selection "朗读" / statusbar "桌宠"
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden' })

    if (online) await select(true)
    else await trigger.click()
    await dock.waitFor()
    if (online) {
      await page.waitForFunction(() => window.Live2DPetController && !document.querySelector('.db-pet-loading'))
      assert.deepEqual(vendor, scripts)
    } else {
      assert.ok(!requests.some(url => /live2d-vendor/i.test(url)))
    }
    const square = dock.locator('[data-pet-square]')
    await square.waitFor()
    assert.equal((await square.boundingBox()).width, 64)
    assert.equal(await dock.locator('.db-pet-empty').count(), 0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.mouse.move(30, 45, { steps: 5 })
    await page.waitForFunction(() => Number(document.querySelector('[data-pet-square] ellipse').getAttribute('cx')) < 38)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForFunction(() => Number(document.querySelector('[data-pet-square] ellipse').getAttribute('cx')) === 40.5)
    // Preloaded model shortcut and bottom minibar must NEVER exist
    assert.equal(await page.locator('[data-pet-dev-load]').count(), 0)
    assert.equal(await page.locator('.db-pet-minibar').count(), 0)

    await readable(trigger)
    await readable(settings)
    const before = await dock.boundingBox()
    await settings.click()
    await drawer.waitFor()
    assert.equal(await petTab.getAttribute('aria-selected'), 'true')
    // Must be unified single drawer (no separate .db-pet-drawer)
    assert.equal(await page.locator('.db-pet-drawer').count(), 0)
    await drawer.locator('[data-pet-settings-panel]').waitFor()
    if (online) assert.ok(await drawer.getByRole('button', { name: '导入模型', exact: true }).isEnabled())
    else assert.ok((await drawer.innerText()).includes('离线单文件'))
    const after = await dock.boundingBox()
    assert.ok(after.x < before.x && after.x + after.width <= (await drawer.boundingBox()).x)
    assert.equal(await dock.evaluate(n => getComputedStyle(n).transitionDuration), '0s')

    const status = drawer.locator('[data-pet-companion-status]')
    assert.match(await status.innerText(), /未连接/)
    await readable(status)
    await readable(drawer.locator('[data-pet-synth-btn]'))
    assert.equal(api.length, 0)

    const address = drawer.getByLabel('本地伴侣服务地址')
    const connect = drawer.getByRole('button', { name: '连接本地伴侣', exact: true })
    await address.fill('https://example.invalid/')
    await connect.click()
    await dock.getByText(/无法连接本地伴侣/).waitFor()
    assert.deepEqual(api, [])

    await address.fill('http://127.0.0.1:8765')
    const health = page.waitForResponse('http://127.0.0.1:8765/api/health')
    await connect.click()
    await health
    await status.filter({ hasText: '未连接' }).waitFor()
    assert.deepEqual(api, ['health'])
    assert.equal(await page.locator('[data-pet-dev-load]').count(), 0)

    ready = true
    await connect.click()
    await drawer.getByText(/本地伴侣已连/).waitFor()
    assert.ok(api.includes('health') && api.includes('models'))
    // Still NO preloaded dev model button even on localhost with dev_live2d_available=true!
    assert.equal(await page.locator('[data-pet-dev-load]').count(), 0)

    // Test RVC scan directory with surrounding Windows Explorer quotes + Enter key
    const rvcDirInput = drawer.getByLabel('本机 RVC 模型目录', { exact: true })
    await rvcDirInput.fill('"D:\\demo-models"')
    await rvcDirInput.press('Enter')
    await drawer.locator('[data-pet-scan-status]').filter({ hasText: '已扫描到 1 个模型：DemoVoice (+index)' }).waitFor()
    assert.equal(await rvcDirInput.inputValue(), 'D:\\demo-models')

    const input = drawer.getByLabel('输入台词', { exact: false })
    await input.fill('第一句。\n第二句。')
    const start = drawer.locator('[data-pet-synth-btn]')
    await start.click()
    await drawer.locator('[data-pet-synth-status]').filter({ hasText: '完成（共 2 句）' }).waitFor()
    assert.deepEqual(sentences, ['第一句。', '第二句。'])

    await start.click()
    await drawer.locator('[data-pet-synth-status]').filter({ hasText: '朗读中' }).waitFor()
    await drawer.getByTitle('停止播放并清空队列').click()
    await page.waitForFunction(() => !document.querySelector('[data-pet-synth-btn]').disabled)

    // Test Voice Master Toggle OFF -> muted mode hides TTS/companion cards & blocks speech
    const voiceToggle = drawer.locator('[data-pet-voice-toggle]')
    assert.equal(await voiceToggle.isChecked(), true)
    await voiceToggle.uncheck()
    await drawer.locator('[data-pet-voice-hint]').filter({ hasText: '语音功能已关闭' }).waitFor()
    assert.equal(await drawer.locator('[data-pet-synth-btn]').count(), 0)
    assert.equal(await drawer.locator('.db-pet-lip').count(), 0)
    const sentBeforeMute = sentences.length
    assert.equal(await drawer.getByRole('button', { name: '元气', exact: true }).count(), 0)
    assert.equal(await drawer.getByRole('button', { name: '撒娇', exact: true }).count(), 0)
    assert.equal(await drawer.getByRole('button', { name: '傲娇', exact: true }).count(), 0)
    assert.equal(sentences.length, sentBeforeMute)

    // Close unified drawer so SelectionBubbleBar is active, verify "朗读" respects voice-off setting
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden' })
    await select(false)

    // A real browser drag must copy just the selected image and wait for explicit consent.
    const original = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 320
      canvas.height = 100
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, 320, 100)
      ctx.fillStyle = 'black'
      ctx.font = '28px serif'
      ctx.fillText('2x + 1 = 5', 20, 52)
      const src = canvas.toDataURL()
      window.__EDITOR__.commands.setContent('<p>未选正文</p><p><img src="' + src + '" /></p>')
      return window.__EDITOR__.getHTML()
    })
    const picture = page.locator('.zh-editor-body .ProseMirror img').first()
    await picture.dragTo(square)
    const preview = drawer.getByAltText('待提问的题目或解析')
    await preview.waitFor()
    assert.equal(await page.evaluate(() => window.__EDITOR__.getHTML()), original)
    assert.equal(await preview.evaluate(el => el.naturalWidth), 320)
    assert.equal(imageCalls.length, 0)
    const provider = drawer.getByRole('combobox', { name: '服务商' })
    const solve = drawer.getByRole('button', { name: '解这道题' })
    await provider.selectOption('deepseek')
    await drawer.getByLabel('API Key', { exact: true }).fill('demo-key')
    assert.ok(await solve.isDisabled())
    const settingsFold = drawer.locator('.zh-ai-settings-fold')
    const expandSettings = async () => {
      if (await settingsFold.getAttribute('open') === null) await settingsFold.locator('summary').click()
    }
    await provider.selectOption('custom')
    await expandSettings()
    await drawer.getByLabel('接口地址', { exact: true }).fill('https://academic.example/v1/chat/completions')
    await drawer.getByLabel('模型', { exact: true }).fill('demo-model')
    await drawer.getByLabel('API Key', { exact: true }).fill('demo-key')
    assert.equal(imageCalls.length, 0)
    await solve.click()
    const thread = drawer.locator('[data-ai-ask-thread]')
    await thread.filter({ hasText: '看图回答' }).waitFor()
    const src = await preview.getAttribute('src')
    assert.deepEqual(imageCalls[0].messages.at(-1).content, [
      { type: 'text', text: '解这道题' }, { type: 'image_url', image_url: { url: src } },
    ])
    assert.ok(!JSON.stringify(imageCalls).includes('未选正文'))
    await expandSettings()
    await provider.selectOption('gemini')
    await expandSettings()
    await drawer.getByLabel('API Key', { exact: true }).fill('demo-key')
    await drawer.getByRole('button', { name: '解释这段解析' }).click()
    await thread.filter({ hasText: '图中第二步' }).waitFor()
    assert.equal(imageCalls.length, 2)
    assert.equal(imageCalls[1].contents.flatMap(m => m.parts).filter(p => p.inlineData).length, 1)
    assert.deepEqual(imageCalls[1].contents.at(-1).parts, [
      { text: '解释这段解析' }, { inlineData: { mimeType: 'image/png', data: src.split(',')[1] } },
    ])
    await drawer.locator('[data-ai-ask-panel]').getByRole('button', { name: '清空' }).click()
    assert.equal(await preview.count(), 0)
    assert.ok(await drawer.locator('[data-ai-ask-send]').isDisabled())
    await expandSettings()
    await drawer.getByLabel('API Key', { exact: true }).fill('')
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden' })
    await settings.click()
    await drawer.waitFor()

    // Test AI Assistant <-> Live2D Emotion Sync + Drag-Text-to-Pet AI Q&A (using user API Key!)
    if (online) {
      await aiTab.click()
      assert.equal(await aiTab.getAttribute('aria-selected'), 'true')
      // Dock remains cleanly shifted left beside the unified drawer
      const dockDuringAi = await dock.boundingBox()
      assert.ok(dockDuringAi.x + dockDuringAi.width <= (await drawer.boundingBox()).x)
      const aiSettings = drawer.locator('.zh-ai-settings-fold')
      if (await aiSettings.getAttribute('open') === null) await aiSettings.locator('summary').click()
      // Verify DeepSeek provider preset is available and populates endpoint + model
      await drawer.getByRole('combobox', { name: '服务商' }).selectOption('deepseek')
      assert.equal(await drawer.getByLabel('接口地址', { exact: true }).inputValue(), 'https://api.deepseek.com/v1/chat/completions')
      assert.equal(await drawer.getByLabel('模型', { exact: true }).inputValue(), 'deepseek-chat')
      await drawer.getByRole('combobox', { name: '服务商' }).selectOption('custom')
      if (await aiSettings.getAttribute('open') === null) await aiSettings.locator('summary').click()
      await drawer.getByLabel('接口地址', { exact: true }).fill('https://academic.example/v1/chat/completions')
      await drawer.getByLabel('模型', { exact: true }).fill('demo-model')
      await drawer.getByLabel('API Key', { exact: true }).fill('demo-key')
      await page.evaluate(() => {
        const ed = window.__EDITOR__
        ed.commands.setContent('<p>测试润色。</p>')
        ed.commands.setTextSelection({ from: 1, to: ed.state.doc.content.size - 1 })
        ed.view.focus()
      })
      await drawer.getByRole('button', { name: '发送选区' }).click()
      await dock.getByText(/润色建议已生成/).waitFor()

      // Simulate dragging selected editor text onto the Live2D pet to ask AI + verify KaTeX LaTeX rendering
      await page.evaluate(() => {
        const stage = document.querySelector('.db-pet-stage')
        const dt = new DataTransfer()
        dt.setData('text/plain', '量子叠加态与 $E = mc^2$ 的关系')
        stage.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
        stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
      })
      await drawer.locator('[data-ai-ask-quote] [data-ai-math="inline"] .katex').waitFor()
      await drawer.locator('[data-ai-ask-input]').fill('通俗解释一下这个概念')
      await drawer.locator('[data-ai-ask-send]').click()
      await drawer.locator('[data-ai-ask-thread]').filter({ hasText: '这是针对拖入引用内容的清晰解答' }).waitFor()
      assert.ok(await drawer.locator('[data-ai-ask-thread] [data-ai-math="inline"] .katex').count() >= 1)
      assert.ok(await drawer.locator('[data-ai-ask-thread] [data-ai-math="block"] .katex').count() >= 1)
      await dock.getByText(/回答整理好啦/).waitFor()

      // Re-enable voice & verify auto-translate Chinese AI answer -> spoken Japanese -> genki_ja TTS!
      await petTab.click()
      await voiceToggle.check()
      assert.equal(await drawer.locator('[data-pet-auto-ja-toggle]').isChecked(), true)
      await aiTab.click()
      const ttsBefore = ttsCalls.length
      await drawer.getByRole('button', { name: '让桌宠朗读', exact: true }).click()
      await page.waitForFunction((n) => true, ttsBefore)
      await dock.locator('.db-pet-bubble').filter({ hasText: '这是针对拖入引用内容的清晰解答' }).waitFor()
      const lastTts = ttsCalls.at(-1)
      assert.equal(lastTts.text, 'ねえ、エネルギーと質量の関係だよ！すごく大事なんだよっ。')
      assert.equal(lastTts.preset, 'genki_ja')
      await petTab.click()

      // Verify Cloud TTS API mode (presets, session-only key, direct speech with Chinese bubble + Japanese audio)
      const cloudBtn = drawer.locator('[data-pet-source-btn="cloud"]')
      const localBtn = drawer.locator('[data-pet-source-btn="local"]')
      await cloudBtn.click()
      await drawer.locator('[data-pet-cloud-card]').waitFor()
      await readable(cloudBtn)
      const cloudSelect = drawer.locator('[data-pet-cloud-provider]')
      const advDetails = drawer.locator('.db-pet-details')
      await advDetails.locator('summary').click()
      const cloudEndpoint = drawer.locator('[data-pet-cloud-endpoint]')
      const cloudModel = drawer.locator('[data-pet-cloud-model]')
      assert.equal(await cloudEndpoint.inputValue(), 'https://api.siliconflow.cn/v1/audio/speech')
      await cloudSelect.selectOption('openai')
      assert.equal(await cloudEndpoint.inputValue(), 'https://api.openai.com/v1/audio/speech')
      assert.equal(await cloudModel.inputValue(), 'gpt-4o-mini-tts')
      await cloudSelect.selectOption('fish')
      assert.equal(await cloudEndpoint.inputValue(), 'https://api.fish.audio/v1/tts')
      await cloudSelect.selectOption('custom')
      await cloudEndpoint.fill('https://tts.example/v1/audio/speech')
      await drawer.locator('[data-pet-cloud-key]').fill('demo-tts-key')
      const keyLeaked = await page.evaluate(() =>
        Object.keys(localStorage).some(k => String(localStorage.getItem(k) || '').includes('demo-tts-key')),
      )
      assert.equal(keyLeaked, false, 'Cloud TTS API key must never enter localStorage')
      assert.equal(await page.evaluate(() => sessionStorage.getItem('dadealbit-pet-cloud-tts-key-v1')), 'demo-tts-key')
      await drawer.locator('[data-pet-cloud-test-btn]').click()
      await drawer.locator('[data-pet-synth-status]').filter({ hasText: '完成（日语朗读 · 自定义兼容 · 共 1 句）' }).waitFor()
      assert.equal(cloudCalls.length, 1)
      assert.match(cloudCalls[0].input, /こんにちは/)
      await dock.locator('.db-pet-bubble').filter({ hasText: '你好呀，云端语音已经准备就绪' }).waitFor()

      const synthStatus = drawer.locator('[data-pet-synth-status]')
      const jaToggle = drawer.locator('[data-pet-auto-ja-toggle]')
      const translated = 'ねえ、エネルギーと質量の関係だよ！すごく大事なんだよっ。'
      const mixed = '请解释「ありがとう」这句话。'
      await input.fill(mixed)
      await start.click()
      await synthStatus.filter({ hasText: '完成（日语朗读 · 自定义兼容' }).waitFor()
      assert.equal(translations.at(-1), mixed)
      assert.equal(cloudCalls.at(-1).input, translated)
      await dock.locator('.db-pet-bubble').filter({ hasText: mixed }).waitFor()

      await cloudSelect.selectOption('fish')
      await drawer.locator('[data-pet-cloud-key]').fill('demo-tts-key')
      const long = '这是一段很长的解答。'.repeat(125) + '结尾不能丢失。'
      const previous = translations.length
      await input.fill(long)
      await start.click()
      await synthStatus.filter({ hasText: '完成（日语朗读 · Fish Audio' }).waitFor()
      assert.equal(translations.slice(previous).join(''), long)
      assert.equal(translations.length - previous, 2)
      assert.equal(cloudCalls.slice(2).map(call => call.text).join(''), translated.repeat(2))
      const countBefore = cloudCalls.length
      await input.fill('翻译失败测试')
      await start.click()
      await synthStatus.filter({ hasText: '日语转换失败' }).waitFor()
      assert.equal(cloudCalls.length, countBefore)
      await aiTab.click()
      await expandSettings()
      await drawer.getByLabel('API Key', { exact: true }).fill('')
      await petTab.click()
      await input.fill('本次只朗读中文原文。')
      await start.click()
      await synthStatus.filter({ hasText: '配置翻译模型' }).waitFor()
      assert.equal(cloudCalls.length, countBefore)
      await jaToggle.uncheck()
      await start.click()
      await synthStatus.filter({ hasText: '完成（Fish Audio' }).waitFor()
      assert.equal(cloudCalls.at(-1).text, '本次只朗读中文原文。')
      await jaToggle.check()
      console.log('PASS Japanese before cloud speech, mixed language, long text, Fish, no fallback and manual opt-out')

      // Switch back to Local Companion mode for dark-theme contrast checks
      await localBtn.click()
      await status.waitFor()
    }

    // Ensure voice toggle is checked for dark-mode contrast audit below
    if (!await voiceToggle.isChecked()) await voiceToggle.check()
    await drawer.locator('[data-pet-synth-btn]').waitFor()
    assert.equal(await drawer.locator('.db-pet-lip').count(), 1)

    // Escape closes unified drawer and returns focus to pet settings trigger
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-pet-drawer-toggle'))

    if (online && !local) {
      await square.hover()
      await dock.locator('.db-pet-quick-lock').click()
      const lockedDock = page.locator('.db-pet-dock[data-locked="true"]')
      await lockedDock.waitFor()
      assert.equal(await settings.count(), 0)
      assert.equal(await dock.locator('.db-pet-resize-grip, .db-pet-move-handle').count(), 0)
      assert.ok(await dock.evaluate(el => {
        const rect = el.getBoundingClientRect()
        return !el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
      }))
      await page.keyboard.press('Escape')
      await page.keyboard.press('Alt+u')
      await page.keyboard.press('Control+Alt+Shift+u')
      assert.equal(await lockedDock.count(), 1)
      await trigger.click()
      await dock.waitFor({ state: 'detached' })
      // Use the real controller and mock only the model metadata, without bundling user assets.
      await page.evaluate(() => {
        const proto = window.Live2DPetController.prototype
        const remembered = proto.getRememberedDirectory
        proto.getRememberedDirectory = function () {
          window.testPet = this
          window.loadTestModel = (key, moods = ['眨眼', '害羞', '微笑']) => {
            this.moodNames = moods
            this.expressionDefs = new Map(moods.map(name => [name, { Parameters: [] }]))
            this.callbacks.onModelLoaded({
              name: '同名模型', modelKey: key, moods, activeAccessories: [], accessories: [],
              mocVersion: 5, textures: 1, maskCount: 1, maskBuffers: 1,
            })
          }
          return remembered.call(this)
        }
      })
      await trigger.click()
      await lockedDock.waitFor()
      await page.waitForFunction(() => !!window.testPet)
      await page.evaluate(() => window.__EDITOR__.commands.focus())
      await page.keyboard.press('Control+Alt+u')
      await settings.waitFor()
      assert.equal(await page.locator('.zh-modal-mask').count(), 0)
      await settings.click()
      const face = drawer.getByLabel('默认表情', { exact: true })
      await page.evaluate(() => window.loadTestModel('first'))
      await face.selectOption({ label: '眨眼' })
      assert.equal(await square.count(), 0)
      const pin = drawer.locator('[data-pet-pin-bottom]')
      assert.ok(await pin.isChecked())
      const expectDocked = async () => page.waitForFunction(() => {
        const top = document.querySelector('.zh-statusbar').getBoundingClientRect().top
        return ['.db-pet-dock','.db-pet-stage','.db-pet-canvas'].every(s =>
          Math.abs(document.querySelector(s).getBoundingClientRect().bottom - top) <= 1)
      })
      await expectDocked()
      const canvas = dock.locator('.db-pet-canvas')
      const height = (await canvas.boundingBox()).height
      await page.evaluate(() => {
        document.querySelector('.zh-statusbar').style.height = '72px'
        document.querySelector('.db-pet-bubble span').textContent = '气泡换行'.repeat(90)
      })
      await expectDocked()
      assert.equal((await canvas.boundingBox()).height, height)
      await page.setViewportSize({ width: 1210, height: 690 })
      await expectDocked()
      await pin.uncheck()
      await page.evaluate(() => document.querySelector('.zh-statusbar').style.removeProperty('height'))
      await pin.check()
      await page.setViewportSize({ width: 1366, height: 840 })
      await expectDocked()
      console.log('PASS real Live2D canvas aligned across status bar resize, speech and pin toggles')
      assert.equal(await page.evaluate(() => window.testPet.activeMood), '眨眼')
      await page.evaluate(() => window.loadTestModel('second'))
      assert.equal(await page.evaluate(() => window.testPet.activeMood), '微笑')
      await face.selectOption({ label: '模型原始表情' })
      assert.equal(await page.evaluate(() => window.testPet.activeMood), null)
      await face.selectOption({ label: '害羞' })
      await page.evaluate(() => window.loadTestModel('first'))
      assert.equal(await page.evaluate(() => window.testPet.activeMood), '眨眼')
      await page.evaluate(() => {
        window.testPet.setMood('害羞')
        window.testPet.callbacks.onSpeechEnd()
      })
      await page.waitForFunction(() => window.testPet.activeMood === '眨眼')
      await page.evaluate(() => window.loadTestModel('first', ['害羞']))
      assert.equal(await page.evaluate(() => window.testPet.activeMood), null)
      await drawer.getByRole('button', { name: '锁定桌宠', exact: true }).click()
      await lockedDock.waitFor()
      assert.ok(await drawer.getByRole('button', { name: '重置位置' }).isDisabled())
      await page.keyboard.press('Control+Alt+u')
      await settings.waitFor()
      await page.keyboard.press('Escape')
      await drawer.waitFor({ state: 'hidden' })
      console.log('PASS shortcut-only lock, click-through, reopen, per-model mood and speech reset')
    }

    // Dark theme contrast & mobile narrow widths & print
    await trigger.click()
    await selectEditorTheme(page, '深色')
    if (!online) await select(true)
    else await trigger.click()
    await settings.click()
    await drawer.waitFor()
    await readable(aiTab)
    await readable(petTab)
    await readable(status)
    await readable(trigger)
    await readable(drawer.locator('[data-pet-source-btn="local"]'))
    await readable(drawer.locator('[data-pet-synth-btn]'))

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 740 })
      const info = await page.locator('.zh-statusbar__inner').evaluate(el => [el.scrollWidth, el.clientWidth, el.offsetHeight])
      assert.ok(info[0] <= width + 1 && info[2] <= 52, JSON.stringify(info))
      assert.ok(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth))
    }
    await page.emulateMedia({ media: 'print' })
    assert.ok(!await drawer.isVisible() && !await dock.isVisible())
    await page.emulateMedia({ media: 'screen' })
    await drawer.getByText('隐藏桌宠').click()
    assert.equal(await dock.count(), 0)
    assert.equal(await drawer.count(), 0)
    assert.deepEqual(errors, [])
    console.log('PASS', online ? (local ? 'localhost' : 'versioned release') : 'offline', 'unified AI+Pet drawer, voice toggle, emotion sync, no preloaded model, contrast, mobile, print, 0 errors')
  } catch (err) {
    console.log('Errors', errors, 'Vendor', vendor, 'API', api)
    throw err
  } finally { await page.close() }
}

try {
  await run(false)
  await run(true)
  await run(true, true)
} finally { await browser.close() }
