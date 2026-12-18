import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { strFromU8, unzipSync } from 'fflate'
import { chooseSaveFormat, selectEditorTheme } from './editor-test-ui.mjs'

const root = resolve('dist/online')
const home = 'https://dadealbit.xyz/editor/'
const offline = pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml' }
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const errors = []
const documents = new Map()
const lazyFiles = new Set()
const requested = new Set()
const email = 'edge@example.invalid'

async function measure() {
  const manifest = JSON.parse(await readFile(resolve(root, '.vite/manifest.json')))
  const seen = new Set()
  let size = 0
  let compressed = 0
  async function scan(key) {
    if (seen.has(key)) return
    seen.add(key)
    const entry = manifest[key]
    const js = await readFile(resolve(root, entry.file))
    const bytes = gzipSync(js).length
    console.log(entry.file, js.length, 'bytes, gzip', bytes)
    if (key === 'index.html') {
      assert.ok(js.length <= 1300000 && bytes <= 430000)
      assert.ok(/https:\/\/[a-z0-9]+\.supabase\.co/.test(js.toString()) && js.includes('sb_publishable_'))
    }
    size += js.length
    compressed += bytes
    for (const dep of entry.imports ?? []) await scan(dep)
  }
  await scan('index.html')
  console.log('Initial JS including static imports', size, 'bytes, gzip', compressed)
  assert.ok(size < 1900000 && compressed < 650000)
  for (const name of ['MathModal', 'CloudSyncModal', 'WorkspacePanel', 'ExportCardModal', 'ScratchPad',
    'PlotDialog', 'ArtworkDialog', 'SearchBox', 'TableModal', 'EffectPanel', 'HelpModal']) {
    const key = Object.keys(manifest).find(key => key.endsWith('/' + name + '.tsx'))
    assert.ok(key && manifest[key].isDynamicEntry && !seen.has(key), name)
    lazyFiles.add(manifest[key].file)
  }
  const lowlight = Object.keys(manifest).find(key => key.endsWith('/lowlight/index.js'))
  assert.ok(lowlight && !seen.has(lowlight))
  lazyFiles.add(manifest[lowlight].file)
}

// Each page gets its own browser storage. Only the in-memory service is shared.
async function serve(route) {
  const req = route.request()
  const url = new URL(req.url())
  if (url.href.startsWith(home)) {
    requested.add(url.pathname.slice('/editor/'.length))
    const file = resolve(root, url.pathname.slice('/editor/'.length) || 'index.html')
    assert.ok(file.startsWith(root + sep))
    return route.fulfill({ body: await readFile(file), contentType: mime[extname(file)] })
  }
  if (url.hostname.endsWith('.supabase.co')) {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, GET, OPTIONS',
      'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? '*' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const send = json => route.fulfill({ headers, json })
    const id = 'f7e57e23-b133-40dc-9ff0-33d999502106'
    const user = { id, email, role: 'authenticated', aud: 'authenticated', app_metadata: {}, user_metadata: {} }
    const action = url.pathname.split('/').at(-1)
    if (action === 'settings') return send({ external: { github: false } })
    if (action === 'token') return send({ user, access_token: 'local-access', refresh_token: 'local-refresh',
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer' })
    if (action === 'user') return send(user)
    if (action === 'write_markdown_sync_document') {
      const { p_user_id, p_document_id, p_expected_revision, p_payload } = req.postDataJSON()
      assert.equal(p_user_id, id)
      const revision = documents.get(p_document_id)?.revision ?? 0
      if (p_expected_revision !== revision) return send(null)
      const record = { user_id: id, document_id: p_document_id, revision: revision + 1, updated_at: new Date().toISOString() }
      documents.set(p_document_id, { ...record, payload: p_payload, label: p_payload.label })
      return send(record)
    }
    if (action === 'markdown_sync_documents') {
      const key = url.searchParams.get('document_id')?.slice(3)
      return send(key ? [documents.get(key)] : [...documents.values()])
    }
    if (url.pathname.startsWith('/rest/v1/')) return send([])
  }
  errors.push(url.pathname)
  return route.abort()
}

async function openEditor(online) {
  const page = await browser.newPage({ viewport: { width: 1480, height: 940 }, offline: !online })
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => errors.push(e.message))
  if (online) await page.route('https://**/*', serve)
  await page.addInitScript(() => {
    window.open = () => null
    Object.defineProperty(navigator, 'clipboard', { value: {
      write: async items => { window.copied = await (await items[0].getType('text/html')).text() },
    } })
  })
  await page.goto(online ? home : offline)
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized && window.__DOCSTORE__?.backend === 'indexeddb')
  return page
}

const setMarkdown = (page, md) => page.evaluate(text =>
  window.__EDITOR__.commands.setContent(text, { contentType: 'markdown' }), md)
async function save(page, format) {
  await page.getByTitle('保存', { exact: true }).click()
  await chooseSaveFormat(page, format)
}
async function download(page, format) {
  const [file] = await Promise.all([page.waitForEvent('download'), save(page, format)])
  return readFile(await file.path())
}

async function legacy(page) {
  const lines = ['[[旧链接]]', '<!-- dadealbit:edition answer -->', '解析仍在。', '<!-- /dadealbit:edition -->',
    '~~~dadealbit-quiz\n{"answer":"不丢内容"}\n~~~']
  let md = lines.join('\n\n')
  for (let i = 0; i < 2; i++) {
    await setMarkdown(page, md)
    const body = await page.locator('.ProseMirror').first().innerText()
    for (const text of [...lines.slice(0, 4), '不丢内容']) assert.ok(body.includes(text), body)
    assert.equal(await page.locator('.ProseMirror pre').count(), 1)
    md = (await download(page, 'plain')).toString()
    assert.ok(md.includes('dadealbit-quiz') && md.includes('不丢内容'), md)
  }
  console.log('PASS legacy Markdown opens and saves twice')
}

async function tabs(page) {
  const tablist = page.getByRole('tablist', { name: '打开的文档' })
  const tabs = tablist.getByRole('tab')
  const order = () => tablist.locator('.zh-document-tab__title').allTextContents()
  for (const name of ['文档甲', '文档乙', '文档丙']) {
    if (name !== '文档甲') await button(page, '新建文档标签页').click()
    await page.locator('.zh-title').fill(name)
  }
  assert.deepEqual(await order(), ['文档甲', '文档乙', '文档丙'])
  const box = await tabs.last().boundingBox()
  await tabs.first().dragTo(tabs.last(), { targetPosition: { x: box.width - 2, y: 12 } })
  assert.deepEqual(await order(), ['文档乙', '文档丙', '文档甲'])
  await tabs.last().dragTo(tabs.first(), { targetPosition: { x: 3, y: 12 } })
  assert.deepEqual(await order(), ['文档甲', '文档乙', '文档丙'])
  await tabs.nth(1).click()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('.zh-title').inputValue(), '文档丙')
  for (let i = 0; i < 3; i++) await tabs.first().click({ button: 'middle' })
  assert.deepEqual(await order(), ['文档丙'])
  console.log('PASS drag, arrow, middle-click, last tab guard')
}

async function contrast(el) {
  const rgb = value => value.match(/[\d.]+/g).map(Number)
  const luminance = channels => channels.slice(0, 3).map(c => c / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], .05)
  const color = getComputedStyle(el)
  const fg = luminance(rgb(color.color))
  let bg = [255, 255, 255]
  const stack = []
  for (let node = el; node; node = node.parentElement) stack.unshift(rgb(getComputedStyle(node).backgroundColor))
  for (const [r, g, b, a = 1] of stack) bg = [r, g, b].map((c, i) => a * c + (1 - a) * bg[i])
  const ratio = fg / luminance(bg)
  return { ratio: Math.max(ratio, 1 / ratio), color: color.backgroundColor }
}

async function highlights(page, online) {
  await setMarkdown(page, '划选文字\n\n和普通正文')
  const bar = page.locator('[data-selection-bubble]')
  const select = async () => {
    await page.evaluate(() => {
      window.__EDITOR__.commands.setTextSelection(1)
      window.__EDITOR__.view.focus()
    })
    await page.keyboard.press('Shift+End')
    await page.waitForFunction(() => {
      const { selection } = window.__EDITOR__.state
      return selection.from === 1 && selection.to === 5 && window.getSelection()?.toString() === '划选文字'
    })
  }
  const pen = async name => {
    await select()
    await button(bar, '荧光笔').click()
    await button(bar, name).click()
  }
  const mark = page.locator('.ProseMirror mark[data-highlight]')
  for (const [id, name] of [['pink', '浅樱粉'], ['blue', '淡天蓝'], ['green', '薄荷绿'], ['yellow', '浅黄']]) {
    await pen(name)
    assert.equal(await mark.getAttribute('data-highlight'), id)
    assert.equal(await mark.textContent(), '划选文字')
    const light = await mark.evaluate(contrast)
    await selectEditorTheme(page, '深色')
    const dark = await mark.evaluate(contrast)
    assert.ok(light.ratio >= 4.5 && dark.ratio >= 4.5 && light.color !== dark.color, JSON.stringify({ light, dark }))
    await page.emulateMedia({ media: 'print' })
    assert.equal((await mark.evaluate(contrast)).color, light.color)
    await page.emulateMedia({ media: 'screen' })
    await selectEditorTheme(page, '浅色')
  }
  const md = await page.evaluate(() => window.__MD__())
  assert.match(md, /<mark data-highlight="yellow">划选文字<\/mark>/)
  await pen('清除高亮')
  assert.equal(await mark.count(), 0)
  await select()
  await button(bar, '荧光笔').waitFor()
  const pos = await page.evaluate(() => {
    const range = window.getSelection().getRangeAt(0)
    const rect = range.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, text: range.toString() }
  })
  assert.equal(pos.text, '划选文字')
  await page.mouse.click(pos.x, pos.y, { button: 'right' })
  await page.getByRole('menuitem', { name: '荧光笔薄荷绿' }).click()
  assert.equal(await mark.getAttribute('data-highlight'), 'green')
  await setMarkdown(page, md)
  assert.equal(await mark.getAttribute('data-highlight'), 'yellow')
  console.log('PASS four shades, contrast, print, clear, Markdown')
  const color = /background(?:-color)?:\s*(?:#fff0a8|rgb\(255,\s*240,\s*168\))/i
  const html = (await download(page, 'html')).toString()
  assert.match(html.slice(html.indexOf('划选文字') - 180, html.indexOf('划选文字') + 10), color)
  if (online) return
  const docx = unzipSync(await download(page, 'docx'))
  const xml = strFromU8(docx['word/document.xml'])
  assert.ok(xml.includes('划选文字') && /w:fill="fff0a8"/i.test(xml), xml.slice(xml.indexOf('划选文字') - 240, xml.indexOf('划选文字') + 35))
  for (const format of ['wechat', 'zhihu-copy']) {
    await page.evaluate(() => { window.copied = '' })
    await save(page, format)
    await page.waitForFunction(() => window.copied?.includes('划选文字'))
    const copy = await page.evaluate(() => window.copied)
    assert.match(copy.slice(0, copy.indexOf('划选文字')), color, format)
  }
  console.log('PASS Word shading, HTML, WeChat and Zhihu clipboard')
}

async function signIn(page) {
  await page.locator('.zh-statusbar__cloud').click()
  const modal = page.locator('dialog.zh-cloud-modal[open]')
  await modal.locator('input[type=email]').fill(email)
  await modal.locator('input[type=password]').fill('local-fixture-only')
  await modal.locator('button[type=submit]').click()
  await button(modal, '保存当前稿到云端').waitFor()
  return modal
}

const name = '跨设备讲义'
async function createFolder(page, color, label = name) {
  const library = page.locator('.zh-docmenu')
  if (!await library.isVisible()) await page.keyboard.press('Control+Alt+d')
  await button(library, '＋ 新建文件夹').click()
  await library.getByRole('textbox', { name: '文件夹名称' }).fill(label)
  await button(library.getByRole('group', { name: '文件夹色标' }), color).click()
  await button(library, '保存文件夹').click()
  const folderId = await library.locator('[data-folder-id][aria-pressed=true]').getAttribute('data-folder-id')
  assert.ok(folderId)
  return folderId
}

async function cloud(page) {
  const folderId = await createFolder(page, '浅蓝')
  await button(page.locator('.zh-docmenu'), '＋ 新建文档').click()
  await page.locator('.zh-title').fill('跨端测试')
  await setMarkdown(page, '第一份正文')
  await page.keyboard.press('Control+Alt+d')
  const modal = await signIn(page)
  await button(modal, '保存当前稿到云端').click()
  await modal.getByText('已同步到云端。', { exact: true }).waitFor()
  const record = () => [...documents.values()][0]
  assert.equal(documents.size, 1)
  assert.equal(record().payload.folderId, folderId)
  assert.equal(record().payload.folderName, name)
  assert.equal(record().payload.folderColor, 'blue')
  await modal.locator('.zh-modal__close').click()
  const library = page.locator('.zh-docmenu')
  if (!await library.isVisible()) await page.keyboard.press('Control+Alt+d')
  await button(library, '编辑文件夹').click()
  await library.getByRole('textbox', { name: '文件夹名称' }).fill('更新后的讲义')
  await button(library.getByRole('group', { name: '文件夹色标' }), '浅紫').click()
  await button(library, '保存文件夹').click()
  await page.keyboard.press('Control+Alt+d')
  await setMarkdown(page, '第二份正文')
  for (let i = 0; i < 60 && record().revision === 1; i++) await page.waitForTimeout(200)
  assert.equal(record().revision, 2)
  assert.equal(record().payload.folderName, '更新后的讲义')
  assert.equal(record().payload.folderColor, 'violet')
  assert.ok(record().payload.md.includes('第二份正文'))
  const pull = async (peer, label) => {
    const dialog = await signIn(peer)
    await button(dialog.locator('.zh-cloud-list li').filter({ hasText: label }), '打开').click()
    await dialog.waitFor({ state: 'hidden' })
    await peer.locator('.ProseMirror').getByText('第二份正文').waitFor()
  }
  for (const reuse of [false, true]) {
    const peer = await openEditor(true)
    const expectedId = reuse ? await createFolder(peer, '浅绿', '更新后的讲义') : folderId
    await pull(peer, '跨端测试')
    const folders = await peer.evaluate(() => JSON.parse(localStorage.getItem('md-editor-folders-v1')).folders)
    assert.equal(folders.length, 1)
    assert.equal(folders[0].id, expectedId)
    assert.equal(folders[0].color, reuse ? 'green' : 'violet')
    assert.equal(await peer.locator('.zh-folder-picker--compact .zh-folder-picker__trigger').textContent(), '更新后的讲义')
    await peer.close()
  }
  assert.equal(documents.size, 1)
  delete record().payload.folderName
  delete record().payload.folderColor
  const old = await openEditor(true)
  await pull(old, '跨端测试')
  assert.equal(await old.evaluate(() => JSON.parse(localStorage.getItem('md-editor-folders-v1'))?.folders.length ?? 0), 0)
  await old.close()
  console.log('PASS Supabase fixture manual and automatic revision, restore, name match and old payload')
}

await measure()
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  for (const online of [false, true]) {
    const page = await openEditor(online)
    console.log(online ? 'Online bundle' : 'Offline file')
    if (online) {
      assert.deepEqual([...requested].filter(file => lazyFiles.has(file)), [])
      console.log('Cold requests', [...requested].filter(file => file.endsWith('.js')).join(', '))
    }
    await legacy(page)
    await tabs(page)
    await highlights(page, online)
    if (online) await cloud(page)
    await page.close()
    assert.deepEqual(errors, [])
  }
} finally { await browser.close() }
