import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const online = process.argv.includes('--online')
const origin = 'https://dadealbit.xyz'
const root = resolve('dist/online')
const url = online ? origin + '/editor/' : pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href
const shortcutsKey = 'md-editor-shortcuts-v1'
const title = (page) => page.locator('.zh-title')
const sidebar = (page) => page.getByRole('complementary', { name: '工作区导航' })
const library = (page) => sidebar(page).locator('.zh-docmenu')
const folder = (page, name) => library(page).locator('[data-folder-id]').filter({ has: page.getByText(name, { exact: true }) })
const row = (page, name) => library(page).locator('.zh-docmenu__item[data-doc-id]').filter({ has: page.getByText(name, { exact: true }) })
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const palette = (page) => page.getByRole('dialog', { name: '全局命令面板' })
const badge = (page) => page.locator('.zh-folder-picker--compact .zh-folder-picker__trigger')
const errors = []

async function configure(page, saved) {
  page.setDefaultTimeout(12_000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  if (saved) await page.addInitScript(({ key, saved }) => {
    if (sessionStorage.getItem('test-shortcut-seed')) return
    sessionStorage.setItem('test-shortcut-seed', '1')
    localStorage.setItem(key, JSON.stringify(saved))
  }, { key: shortcutsKey, saved })
  if (online) {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8',
      '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
    await page.route(origin + '/editor/**', async (route) => {
      const relative = decodeURIComponent(new URL(route.request().url()).pathname.slice('/editor/'.length) || 'index.html')
      const file = resolve(root, relative)
      const body = file.startsWith(root + sep) ? await readFile(file).catch(() => null) : null
      if (body) await route.fulfill({ body, contentType: types[extname(file)] })
      else await route.fulfill({ status: 404 })
    })
  }
  await page.goto(url)
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized && window.__DOCSTORE__?.backend === 'indexeddb')
}

async function openLibrary(page) {
  if (!await library(page).isVisible()) await page.keyboard.press('Control+Alt+d')
  await library(page).waitFor()
}

async function createFolder(page, name, color, suggested = false) {
  await button(library(page), '＋ 新建文件夹').click()
  if (suggested) await button(library(page).getByRole('group', { name: '分类建议' }), name).click()
  else await library(page).getByRole('textbox', { name: '文件夹名称' }).fill(name)
  await button(library(page).getByRole('group', { name: '文件夹色标' }), color).click()
  await button(library(page), '保存文件夹').click()
  await folder(page, name).waitFor()
  assert.equal(await folder(page, name).getAttribute('aria-pressed'), 'true')
  return folder(page, name).getAttribute('data-folder-id')
}

async function checkBadge(page, expected) {
  await page.waitForFunction((name) => document.querySelector('.zh-folder-picker--compact .zh-folder-picker__trigger')?.textContent === name, expected)
}

async function writeDraft(page, name, text) {
  await button(library(page), '＋ 新建文档').click()
  await title(page).fill(name)
  await page.evaluate((text) => window.__EDITOR__.commands.setContent('<h2>验收章节</h2><p>' + text + '</p>'), text)
  await row(page, name).waitFor()
}

async function restore(page, data) {
  const pending = page.waitForEvent('filechooser')
  await button(library(page), '恢复备份').click()
  await (await pending).setFiles({ name: 'workspace-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await library(page).getByText(/已恢复.*篇/).waitFor()
}

async function disk(page, check) {
  await page.waitForFunction(({ folderId, docId, name }) => new Promise((done) => {
    const req = indexedDB.open('md-editor-docs', 1)
    req.onerror = () => done(false)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(['docs', 'meta'])
      const doc = tx.objectStore('docs').get(docId)
      const catalog = tx.objectStore('meta').get('docFolders')
      tx.oncomplete = () => {
        done(Boolean(doc.result && (doc.result.folderId ?? null) === folderId &&
          (name === undefined || catalog.result?.v.some((folder) => folder.name === name))))
        db.close()
      }
      tx.onabort = () => { db.close(); done(false) }
    }
  }), check)
}

const browser = await chromium.launch({ channel: 'msedge' })
try {
  console.log('Microsoft Edge ' + browser.version() + ' ' + (online ? 'online' : 'offline'))
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true,
    reducedMotion: 'reduce', serviceWorkers: 'block' })
  const page = await context.newPage()
  await configure(page, { quickOpen: 'Mod-P', exportPdf: 'Mod-Alt-P', tools: 'Mod-Alt-K', bold: 'Mod-Shift-B' })
  const keys = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), shortcutsKey)
  assert.equal(keys.exportPdf, 'Mod-P')
  assert.equal(keys.tools, null)
  assert.equal(keys.bold, 'Mod-Shift-B')
  assert.equal(Object.hasOwn(keys, 'quickOpen'), false)
  await page.evaluate(() => { window.print = () => { window.__workspacePrinted = true } })
  await page.keyboard.press('Control+p')
  await page.waitForFunction(() => window.__workspacePrinted === true)
  assert.equal(await palette(page).isVisible(), false)

  await openLibrary(page)
  const firstFolder = await createFolder(page, '研究札记', '浅绿')
  await writeDraft(page, '圆锥曲线', '圆锥曲线正文必须随分类保留。')
  const docId = await row(page, '圆锥曲线').getAttribute('data-doc-id')
  await checkBadge(page, '研究札记')
  await disk(page, { folderId: firstFolder, docId, name: '研究札记' })
  const secondFolder = await createFolder(page, '数学讲义', '浅紫', true)
  await button(library(page), '模板').click()
  await library(page).getByRole('button', { name: /^试卷与答案/ }).click()
  await checkBadge(page, '数学讲义')
  await button(library(page), '返回文档库').click()
  await button(library(page), /^全部文档/).click()
  await button(row(page, '圆锥曲线'), '移到文件夹：圆锥曲线').click()
  await button(row(page, '圆锥曲线').getByRole('group', { name: '移到文件夹' }), '数学讲义').click()
  await disk(page, { folderId: secondFolder, docId })
  await row(page, '圆锥曲线').dragTo(folder(page, '研究札记'))
  await disk(page, { folderId: firstFolder, docId })
  await row(page, '圆锥曲线').locator('.zh-docmenu__open').click()
  await badge(page).click()
  await button(page.locator('.zh-folder-picker--compact'), '数学讲义').click()
  await checkBadge(page, '数学讲义')
  await disk(page, { folderId: secondFolder, docId })
  await folder(page, '数学讲义').click()
  await button(library(page), '折叠 数学讲义').click()
  await library(page).getByText('文件夹已折叠。').waitFor()
  await button(library(page), '展开 数学讲义').click()
  await row(page, '圆锥曲线').waitFor()
  await button(library(page), '编辑文件夹').click()
  await library(page).getByRole('textbox', { name: '文件夹名称' }).fill('代数讲义')
  await button(library(page).getByRole('group', { name: '文件夹色标' }), '浅蓝').click()
  await button(library(page), '保存文件夹').click()
  await checkBadge(page, '代数讲义')
  const tab = page.getByRole('tablist', { name: '打开的文档' }).getByRole('tab', { name: '圆锥曲线' })
  assert.match(await tab.getAttribute('title'), /^圆锥曲线 · 代数讲义 · .+/)
  assert.match(await tab.getAttribute('aria-description'), /^代数讲义 · .+/)
  await disk(page, { folderId: secondFolder, docId, name: '代数讲义' })

  await page.reload()
  await page.waitForFunction(() => window.__DOCSTORE__?.backend === 'indexeddb')
  await checkBadge(page, '代数讲义')
  await openLibrary(page)
  await folder(page, '代数讲义').waitFor()
  assert.equal(await folder(page, '代数讲义').locator('.zh-folder-dot').getAttribute('data-color'), 'blue')
  await row(page, '圆锥曲线').getByRole('button', { name: '移入回收站：圆锥曲线' }).click()
  await button(row(page, '圆锥曲线'), '移入').click()
  await button(row(page, '圆锥曲线'), '撤销').waitFor()
  await library(page).getByRole('button', { name: /^回收站/ }).click()
  await button(library(page).locator('.zh-docmenu__item').filter({ hasText: '圆锥曲线' }), '恢复').click()
  await button(library(page), '返回文档库').click()
  await row(page, '圆锥曲线').locator('.zh-docmenu__open').click()
  await checkBadge(page, '代数讲义')
  assert.match(await page.evaluate(() => window.__MD__()), /圆锥曲线正文必须随分类保留/)
  console.log('PASS folder creation, templates, folder counts and folding, row move, drag, status move, rename, IDB reload and trash restore.')

  await page.keyboard.press('Control+k')
  const search = palette(page).getByRole('combobox')
  await palette(page).getByRole('option', { name: /圆锥曲线.*代数讲义/ }).waitFor()
  assert.equal(await button(palette(page), '全部').getAttribute('aria-pressed'), 'true')
  await button(palette(page), '文档').click()
  await search.fill('圆锥曲线')
  assert.equal(await palette(page).getByRole('option').count(), 1)
  await search.press('Alt+3')
  assert.equal(await button(palette(page), '命令').getAttribute('aria-pressed'), 'true')
  await search.fill('>公式')
  await palette(page).getByRole('option', { name: '公式', exact: true }).waitFor()
  await search.fill('@验收章节')
  assert.equal(await button(palette(page), '章节').getAttribute('aria-pressed'), 'true')
  await palette(page).getByRole('option', { name: /验收章节/ }).waitFor()
  await search.press('Escape')
  await row(page, '欢迎使用').locator('.zh-docmenu__open').click()
  assert.notEqual(await title(page).inputValue(), '圆锥曲线')
  await page.keyboard.press('Control+k')
  await button(palette(page), '文档').click()
  await search.fill('圆锥曲线')
  await search.press('Enter')
  assert.equal(await title(page).inputValue(), '圆锥曲线')
  const downloaded = page.waitForEvent('download')
  await button(library(page), '备份全部文档').click()
  const savedBackup = JSON.parse(await readFile(await (await downloaded).path(), 'utf8'))
  assert.equal(savedBackup.folders.length, 2)
  assert.equal(savedBackup.docs.find((item) => item.id === docId).folderId, secondFolder)

  const restoredContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  const restored = await restoredContext.newPage()
  await configure(restored, { quickOpen: 'Mod-P', exportPdf: 'Mod-Alt-P', link: 'Mod-P', tools: 'Mod-Shift-Y' })
  const retained = await restored.evaluate((key) => JSON.parse(localStorage.getItem(key)), shortcutsKey)
  assert.equal(retained.link, 'Mod-P')
  assert.equal(retained.exportPdf, 'Mod-Alt-P')
  assert.equal(retained.tools, 'Mod-Shift-Y')
  await openLibrary(restored)
  await restore(restored, savedBackup)
  await folder(restored, '代数讲义').waitFor()
  await disk(restored, { folderId: secondFolder, docId, name: '代数讲义' })
  await restore(restored, { format: savedBackup.format, version: 1,
    docs: [{ id: 'old-backup', title: '旧备份', md: '旧备份正文', at: 1 }] })
  await row(restored, '旧备份').waitFor()

  const peer = await context.newPage()
  await configure(peer)
  await openLibrary(peer)
  await folder(page, '代数讲义').click()
  await button(library(page), '删除文件夹').click()
  await library(page).getByText(/仅删除文件夹，内部 .*不会删除正文/).waitFor()
  await button(library(page), '确认删除文件夹').click()
  await checkBadge(page, '未分类')
  await disk(page, { folderId: null, docId })
  await folder(peer, '代数讲义').waitFor({ state: 'hidden' })
  await checkBadge(peer, '未分类')
  await peer.close()
  assert.match(await page.evaluate(() => window.__MD__()), /圆锥曲线正文必须随分类保留/)
  console.log('PASS unified palette filters, shortcut migration, old and current backup restore, safe deletion and cross-tab metadata.')

  const card = page.locator('.editor-card')
  const navigation = sidebar(page)
  assert.equal(await navigation.evaluate((el) => getComputedStyle(el).position), 'sticky')
  assert.ok((await navigation.boundingBox()).x + 268 <= (await card.boundingBox()).x)
  await page.keyboard.press('Control+Alt+o')
  await navigation.getByRole('tab', { name: '大纲', selected: true }).waitFor()
  await navigation.locator('.zh-outline').waitFor()
  assert.equal(await navigation.locator('.zh-outline__head, .zh-outline__close').count(), 0)
  await navigation.locator('.zh-outline > .zh-outline__option:first-child').filter({ hasText: '导出时添加目录' }).waitFor()
  await navigation.getByRole('tab', { name: '本地目录' }).click()
  await button(navigation, '选择文件夹').waitFor()
  for (const width of [900, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await navigation.getByRole('tab', { name: '文档库' }).click()
    assert.equal(await navigation.evaluate((el) => getComputedStyle(el).position), 'fixed')
    const box = await navigation.boundingBox()
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= 844)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const surface = () => navigation.evaluate((el) => getComputedStyle(el).backgroundColor)
  const light = await surface()
  await page.evaluate(() => {
    document.documentElement.dataset.paperTone = 'light'
    document.documentElement.style.setProperty('--doc-bg', '#f7ead0')
  })
  assert.notEqual(await surface(), light)
  await page.keyboard.press('Control+k')
  await palette(page).getByRole('combobox').fill('切换深色主题')
  await palette(page).getByRole('option', { name: '切换深色主题', exact: true }).click()
  assert.equal(await surface(), 'rgb(27, 30, 36)')
  await page.emulateMedia({ media: 'print' })
  assert.equal(await navigation.isVisible(), false)
  assert.deepEqual(errors, [])
  console.log('PASS three sidebar tabs, desktop dock, two drawer viewports, warm paper, dark, print and zero console/page errors.')
} finally {
  await browser.close()
}
