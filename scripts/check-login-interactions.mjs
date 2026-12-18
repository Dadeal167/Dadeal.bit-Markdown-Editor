import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { selectEditorTheme } from './editor-test-ui.mjs'

const online = process.argv.includes('--online')
const root = resolve('dist/online')
const out = resolve('.probe/login-micro-edge')
const home = 'https://dadealbit.xyz/editor/'
const app = online ? home : pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml' }
const errors = []
const email = 'edge@example.invalid'
const password = 'BW8RWW88BW8R'
let authorization
await mkdir(out, { recursive: true })

// Exercise the bundled Supabase client. No traffic to external accounts, storage or OAuth providers.
async function setup(page) {
  page.setDefaultTimeout(9000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.protocol === 'file:' || url.protocol === 'data:' || url.protocol === 'blob:') return route.continue()
    if (url.href.startsWith(home)) {
      const asset = url.pathname.slice('/editor/'.length) || 'index.html'
      const file = resolve(root, asset)
      assert.ok(file.startsWith(root + sep))
      return route.fulfill({ body: await readFile(file), contentType: mime[extname(file)] })
    }
    if (url.pathname === '/auth/v1/authorize' && url.hostname.endsWith('.supabase.co')) {
      authorization = url.searchParams
      return route.fulfill({ contentType: 'text/html', body: '<title>Local OAuth fixture</title>' })
    }
    if (url.origin === 'http://127.0.0.1:5174') return route.fulfill({ json: { ok: false },
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'x-dadealbit-token' } })
    errors.push('Unexpected request ' + url.pathname)
    return route.abort()
  })
  await page.addInitScript(({ email }) => {
    const user = { id: 'f7e57e23-b133-40dc-9ff0-33d999502106', email, role: 'authenticated',
      aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }
    const session = { user, access_token: 'local-access', refresh_token: 'local-refresh',
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer' }
    const originalFetch = window.fetch
    const fixture = window.fixture = { github: true, calls: [], reject: '', hold: false, badSizes: 0, draws: 0,
      pending: 0, cancellations: 0, done: 0 }
    window.fetch = async (resource, init) => {
      const url = new URL(resource instanceof Request ? resource.url : resource, location.href)
      if (!url.hostname.endsWith('.supabase.co')) return originalFetch(resource, init)
      const action = url.searchParams.get('grant_type') || url.pathname.split('/').at(-1)
      fixture.calls.push(action)
      if (action === 'settings') return Response.json({ external: { github: fixture.github } })
      if (url.pathname.startsWith('/rest/v1/')) return Response.json([])
      if (fixture.hold) await new Promise(resolve => { fixture.release = resolve })
      if (fixture.reject) return Response.json({ error_code: fixture.reject, msg: 'Local authentication failure' },
        { status: 400, headers: { 'x-supabase-api-version': '2024-01-01' } })
      if (action === 'recover') return Response.json({})
      if (action === 'signup' || action === 'user') return Response.json(user)
      if (action === 'logout') return new Response(null, { status: 204 })
      if (action === 'pkce') fixture.hasVerifier = Boolean(JSON.parse(init.body).code_verifier)
      if (action === 'pkce' || action === 'password') return Response.json(session)
      throw new Error('Unexpected endpoint ' + action)
    }
    // Track only the rAF callback that paints the password field. Other editor animations may run.
    const request = window.requestAnimationFrame.bind(window)
    const cancel = window.cancelAnimationFrame.bind(window)
    let painting, current
    window.requestAnimationFrame = cb => {
      const id = request(now => {
        current = cb
        try { cb(now) } finally { current = undefined }
      })
      if (cb === painting) fixture.pending = id
      return id
    }
    window.cancelAnimationFrame = id => {
      if (id === fixture.pending) { fixture.pending = 0; fixture.cancellations++ }
      cancel(id)
    }
    const proto = CanvasRenderingContext2D.prototype
    const draw = proto.drawImage
    proto.drawImage = function (...args) {
      if (this.canvas.matches('.zh-cloud-glass canvas')) {
        fixture.draws++
        if (current) painting = current
      }
      return draw.apply(this, args)
    }
    const create = proto.createImageData
    proto.createImageData = function (...args) {
      if (!args[0] || args[1] === 0) fixture.badSizes++
      return create.apply(this, args)
    }
    new MutationObserver(() => {
      if (document.querySelector('.zh-cloud-submit[data-phase=done]')) fixture.done++
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-phase'] })
  }, { email })
  await page.goto(app)
  await ready(page)
}
const ready = page => page.waitForFunction(() => window.__EDITOR__?.isInitialized)
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const themeName = dark => dark ? 'dark' : 'light'
async function checkCat(page, target, dark, runAway = false) {
  await target.hover()
  await target.locator('svg [data-part=head][d]').first().waitFor({ state: 'attached' })
  assert.ok(await target.evaluate(el => el.hasAttribute('data-alive')))
  const { ground, background, stage, rim, ink } = await target.evaluate(el => {
    const style = getComputedStyle(el)
    const css = document.createElement('span')
    el.append(css)
    css.style.color = 'var(--cat)'
    const ground = getComputedStyle(css).color
    css.style.color = 'var(--stage-plain)'
    const stage = getComputedStyle(css).color
    css.remove()
    return { ground, stage, background: style.backgroundColor, ink: style.color,
      rim: getComputedStyle(el.querySelector('svg:last-child > g > g > g')).fill }
  })
  assert.equal(background, ground)
  assert.equal(rim, ground)
  assert.ok(dark ? stage === 'rgb(39, 43, 49)' : stage === 'rgb(246, 246, 246)', stage)
  assert.notEqual(ink, ground)
  if (runAway) {
    await page.waitForFunction(() => document.querySelector('[data-alive] > svg > g > g')?.style.display === '')
    await page.waitForFunction(() => document.querySelector('[data-alive] > svg > g > g')?.style.display === 'none')
  }
  await page.mouse.move(2, 2)
  await page.waitForFunction(() => !document.querySelector('.zh-github-cat[data-alive]'))
}
async function checkFeedback(page, dark) {
  await selectEditorTheme(page, dark ? '深色' : '浅色')
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: '全局命令面板' })
  await palette.getByRole('combobox').fill('使用反馈')
  await palette.getByRole('option', { name: '使用反馈', exact: true }).click()
  const feedback = page.getByRole('dialog', { name: '使用反馈' })
  await feedback.waitFor()
  const links = feedback.locator('a.zh-github-cat')
  assert.equal(await links.count(), 2)
  for (const [i, suffix] of ['issues/new/choose', 'discussions'].entries()) {
    const link = links.nth(i)
    assert.equal(await link.getAttribute('href'), 'https://github.com/Dadeal167/Dadeal.bit-Markdown-Editor/' + suffix)
    assert.equal(await link.getAttribute('target'), '_blank')
    assert.match(await link.getAttribute('rel'), /noopener/)
    await checkCat(page, link, dark, i === 0 && !dark)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await links.first().hover()
  assert.equal(await links.first().getAttribute('data-alive'), null)
  await page.mouse.move(2, 2)
  await feedback.screenshot({ path: resolve(out, (online ? 'online' : 'offline') + '-feedback-' + themeName(dark) + '.png') })
  await page.keyboard.press('Escape')
  await feedback.waitFor({ state: 'hidden' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('PASS ' + themeName(dark) + ' Issues and Discussions links, cat motion, exact ground fill, reduced motion.')
}
const cloudTrigger = '.zh-statusbar__cloud'
const glass = '.zh-cloud-glass canvas'
const waitDrawing = page => page.waitForFunction(() => window.fixture.pending > 0)
const waitStopped = async page => {
  await page.waitForFunction(() => window.fixture.pending === 0)
  const draws = await page.evaluate(() => window.fixture.draws)
  await page.waitForTimeout(140)
  assert.equal(await page.evaluate(() => window.fixture.draws), draws, 'password canvas must be idle')
}
async function pixels(page, dark) {
  return page.locator(glass).evaluate((canvas, dark) => {
    const scale = canvas.width / canvas.offsetWidth
    const a = canvas.getContext('2d').getImageData(15 * scale, 16 * scale, 120 * scale, 20 * scale).data
    let ink = 0, light = 0
    for (let i = 0; i < a.length; i += 4) {
      light += a[i]
      // Count sharp text cores only. Softly masked password dots and moving wisps are visible in both states.
      if (dark ? a[i] > 193 : a[i] < 63) ink++
    }
    return { ink, light: Math.round(light * 4 / a.length) }
  }, dark)
}
async function checkSteam(page, dark) {
  await selectEditorTheme(page, dark ? '深色' : '浅色')
  await page.locator(cloudTrigger).click()
  const panel = page.locator('dialog.zh-cloud-modal[open]')
  const input = panel.locator('input[type=password]')
  await input.waitFor()
  assert.equal(await input.getAttribute('autocomplete'), 'current-password')
  assert.ok(await input.evaluate(el => el.required))
  await input.fill(password)
  await panel.locator('input[type=email]').focus()
  await waitDrawing(page)
  await page.waitForTimeout(100)
  assert.equal(await panel.locator('.zh-cloud-password-label span').isVisible(), true)
  const before = await pixels(page, dark)
  assert.ok(dark ? before.light < 130 : before.light > 185, JSON.stringify(before))
  const rect = await input.boundingBox()
  await page.mouse.move(rect.x + 12, rect.y + rect.height / 2)
  await page.mouse.move(rect.x + 144, rect.y + rect.height / 2, { steps: 5 })
  await page.waitForTimeout(55)
  const wiped = await pixels(page, dark)
  await page.mouse.move(1, 1)
  assert.ok(wiped.ink > before.ink + 60, JSON.stringify({ before, wiped }))
  await page.waitForTimeout(3200)
  const after = await pixels(page, dark)
  assert.ok(after.ink < wiped.ink * .15, JSON.stringify({ wiped, after }))
  assert.equal(await input.inputValue(), password)
  assert.equal(await panel.evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await panel.screenshot({ path: resolve(out, 'login-' + themeName(dark) + '.png') })
  const github = button(panel, '使用 GitHub 登录')
  await checkCat(page, github, dark)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await waitStopped(page)
  assert.equal(await panel.locator(glass).isVisible(), false)
  assert.equal(await panel.locator('.zh-cloud-password-label span').isVisible(), false)
  assert.ok(await input.evaluate(el => getComputedStyle(el).color !== 'transparent' && el.type === 'password'))
  await github.hover()
  assert.equal(await github.getAttribute('data-alive'), null)
  await page.mouse.move(1, 1)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await waitDrawing(page)
  await panel.locator('.zh-cloud-glass').evaluate(el => { el.style.display = 'none' })
  await waitStopped(page)
  await panel.locator('.zh-cloud-glass').evaluate(el => { el.style.removeProperty('display') })
  await waitDrawing(page)
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await waitStopped(page)
  const stats = await page.evaluate(() => [window.fixture.cancellations, window.fixture.badSizes])
  assert.ok(stats[0] >= 3)
  assert.equal(stats[1], 0)
  console.log('PASS ' + themeName(dark) + ' wipe and return, native password, reduced motion, resize and rAF cancellation', { before, wiped, after })
}

async function checkAuth(page) {
  const dialog = page.locator('dialog.zh-cloud-modal[open]')
  const input = dialog.locator('input[type=password]')
  const submit = dialog.locator('button[type=submit]')
  const phase = name => dialog.locator('.zh-cloud-submit[data-phase=' + name + ']').waitFor()
  const signOut = async () => {
    await button(dialog, '退出登录').click()
    await phase('idle')
    await waitDrawing(page)
  }
  const reject = async (code, message) => {
    await page.evaluate(value => { window.fixture.reject = value }, code)
    await submit.click()
    await dialog.getByRole('alert').filter({ hasText: message }).waitFor()
    await phase('idle')
    assert.equal(await submit.isEnabled(), true)
    assert.equal(await input.inputValue(), password)
    await page.evaluate(() => { window.fixture.reject = '' })
  }
  await page.evaluate(() => { window.fixture.github = false })
  await page.locator(cloudTrigger).click()
  await phase('idle')
  await waitDrawing(page)
  assert.equal(await dialog.locator('.zh-github-cat').count(), 0, 'disabled provider must have no button')
  await dialog.locator('input[type=email]').fill(email)
  await input.fill(password)
  await reject('invalid_credentials', '邮箱或密码有误。')
  await page.evaluate(() => { window.fixture.hold = true })
  await input.press('Enter')
  await phase('busy')
  await waitStopped(page)
  await page.waitForFunction(() => window.fixture.release)
  assert.equal(await submit.isDisabled(), true)
  assert.equal(await dialog.locator('.zh-cloud-spinner').evaluate(el => getComputedStyle(el).animationDuration), '0.8s')
  await page.waitForTimeout(1100)
  assert.equal(await submit.getAttribute('data-phase'), 'busy', 'the client promise still has not resolved')
  await page.evaluate(() => { window.fixture.hold = false; window.fixture.release() })
  await phase('done')
  await dialog.locator('.zh-cloud-account').waitFor()
  assert.equal(await input.count(), 0)
  await waitStopped(page)
  assert.ok((await page.evaluate(() => window.fixture.done)) > 0)
  await signOut()
  console.log('PASS login error, pending network, done tick, session, sign out and disabled provider.')

  await button(dialog, '注册账号').click()
  await dialog.locator('input[type=email]').fill(email)
  assert.equal(await input.getAttribute('autocomplete'), 'new-password')
  assert.equal(await input.getAttribute('minlength'), '6')
  await input.fill(password)
  await reject('weak_password', '密码没有达到安全要求。请使用更长的密码。')
  await submit.click()
  await phase('done')
  await button(dialog, '登录').waitFor()
  assert.equal(await input.inputValue(), '')
  await dialog.getByText('请查看验证邮件，确认邮箱后即可登录。').waitFor()
  await button(dialog, '忘记密码').click()
  await waitStopped(page)
  assert.equal(await input.count(), 0)
  await submit.click()
  await phase('done')
  await phase('idle')
  await dialog.getByText('如果该邮箱已注册，你将收到重置链接。').waitFor()
  await page.goto(home + '?code=recovery-test')
  await ready(page)
  await button(dialog, '保存新密码').waitFor()
  await waitDrawing(page)
  assert.equal(await input.getAttribute('autocomplete'), 'new-password')
  assert.equal(await dialog.locator('input[type=email]').count(), 0)
  await input.fill(password)
  await reject('same_password', '请使用一个不同的新密码。')
  await submit.click()
  await phase('done')
  await dialog.locator('.zh-cloud-account').waitFor()
  await waitStopped(page)
  assert.equal(await page.evaluate(() => window.fixture.hasVerifier), true)
  await signOut()
  console.log('PASS signup, confirmation, reset email, recovery callback and password update error/success.')

  await button(dialog, '使用 GitHub 登录').click()
  // A real 302 can leave the route handler. Start the callback as a new intercepted navigation.
  await page.waitForURL(url => url.pathname === '/auth/v1/authorize')
  assert.equal(await page.title(), 'Local OAuth fixture')
  await page.goto(home + '?code=editor-test')
  await ready(page)
  await dialog.locator('.zh-cloud-account').waitFor()
  assert.equal(authorization?.get('provider'), 'github')
  assert.equal(authorization.get('redirect_to'), home)
  assert.equal(authorization.get('code_challenge_method')?.toLowerCase(), 's256')
  assert.ok(authorization.get('code_challenge')?.length >= 43)
  assert.equal(await page.evaluate(() => window.fixture.hasVerifier), true)
  assert.deepEqual(await page.evaluate(() => window.fixture.badSizes), 0)
  console.log('PASS OAuth provider, callback origin, PKCE challenge and local code exchange.')

  await signOut()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await waitStopped(page)
  await dialog.locator('input[type=email]').fill(email)
  await input.fill(password)
  await page.evaluate(() => { window.fixture.hold = true })
  await submit.click()
  await phase('busy')
  await page.waitForFunction(() => window.fixture.release)
  assert.equal(await dialog.locator('.zh-cloud-spinner').isVisible(), false)
  assert.equal(await dialog.locator('.zh-cloud-pending').isVisible(), true)
  assert.equal(await submit.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
  await page.evaluate(() => { window.fixture.hold = false; window.fixture.release() })
  await dialog.locator('.zh-cloud-account').waitFor()
  await waitStopped(page)
  console.log('PASS reduced-motion login: readable pending label, no animations, immediate session.')

}

const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  console.log('Microsoft Edge', browser.version(), online ? 'online (local dist)' : 'offline (file)')
  await setup(page)
  for (const dark of [false, true]) {
    await page.setViewportSize(dark ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    await checkFeedback(page, dark)
    if (online) await checkSteam(page, dark)
  }
  if (online) {
    await page.setViewportSize({ width: 1280, height: 900 })
    await checkAuth(page)
  } else {
    assert.equal(await page.locator(cloudTrigger + ',.zh-cloud-form').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.fixture.calls), [])
    console.log('PASS offline: cloud login absent, no authentication requests.')
  }
  assert.deepEqual(errors, [])
  console.log('PASS zero page errors and zero console errors.')
} catch (cause) {
  console.error(errors.slice(0, 6))
  throw cause
} finally { await browser.close() }
