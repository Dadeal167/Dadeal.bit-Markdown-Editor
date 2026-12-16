/**
 * 多文档管理体检：新建 / 切换 / 删除 / 旧草稿迁移 / 刷新保持 / 打开文件成新文档
 * 默认跑开发服务器，也可通过 DADEALBIT_TEST_HTML 指定离线构建产物。
 */
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const OUT = resolve('.probe')
mkdirSync(OUT, { recursive: true })
const BASE = process.env.DADEALBIT_TEST_HTML
  ? pathToFileURL(resolve(process.env.DADEALBIT_TEST_HTML)).href
  : 'http://127.0.0.1:5173/'
const DOCS_KEY = 'md-editor-docs-v1'
const LEGACY_KEY = 'md-editor-draft-v1'

const results = []
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? '✅' : '❌'}  ${name}${detail ? '  — ' + detail : ''}`)
}

const browser = await chromium.launch({ channel: 'msedge', headless: true })

/* ---------- 1. 旧单草稿迁移（要在页面加载前就把旧数据塞进去） ----------
   注意：不能先开页面再改 localStorage——reload 会触发 beforeunload 保存，
   把当前（示例）文档写回新存储，迁移分支就永远走不到了。 */
const migrationCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } })
await migrationCtx.addInitScript(
  ([docsKey, legacyKey]) => {
    if (!sessionStorage.getItem('__seeded')) {
      sessionStorage.setItem('__seeded', '1')
      localStorage.removeItem(docsKey)
      localStorage.setItem(
        legacyKey,
        JSON.stringify({ title: '旧草稿标题', md: '# 旧草稿\n\n这是老版本留下的内容。', at: Date.now() - 86400000 }),
      )
    }
  },
  [DOCS_KEY, LEGACY_KEY],
)
const migPage = await migrationCtx.newPage()
await migPage.goto(BASE, { waitUntil: 'load', timeout: 60000 })
await migPage.waitForSelector('.ProseMirror', { timeout: 30000 })
await migPage.waitForTimeout(1300)
const migrated = await migPage.evaluate((k) => {
  const raw = localStorage.getItem(k)
  return raw ? JSON.parse(raw) : null
}, DOCS_KEY)
record(
  '旧单草稿自动迁移成文档',
  !!migrated && migrated.docs.length === 1 && migrated.docs[0].md.includes('老版本留下的内容'),
  migrated ? `${migrated.docs.length} 篇，标题="${migrated.docs[0].title}"` : '没有迁移',
)
record('迁移后标题一并恢复', (await migPage.locator('.zh-title').inputValue()) === '旧草稿标题')
await migrationCtx.close()

/* ---------- 其余检查：全新浏览器上下文 ---------- */
const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true })
const page = await context.newPage()
const errors = []
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
page.on('pageerror', (e) => errors.push(String(e.message)))

const ready = async () => {
  await page.waitForSelector('.ProseMirror', { timeout: 30000 })
  await page.waitForTimeout(1300)
}
const md = () => page.evaluate(() => window.__MD__?.() ?? '')
const store = () =>
  page.evaluate((k) => {
    const raw = localStorage.getItem(k)
    if (!raw) return null
    const stored = JSON.parse(raw)
    return {
      ...stored,
      docs: stored.docs.filter((doc) => !doc.trashedAt),
      trashed: stored.docs.filter((doc) => doc.trashedAt),
    }
  }, DOCS_KEY)
const openMenu = async () => {
  // 已经打开文档库时保留当前侧栏视图。
  if (await page.getByRole('tabpanel', { name: '文档库' }).isVisible()) return
  await page.locator('.zh-btn[title^="我的文档"]').click()
  await page.getByRole('tabpanel', { name: '文档库' }).waitFor()
}
const closeMenu = async () => {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
}
const moveToTrash = async (row) => {
  await row.getByRole('button', { name: /^移入回收站：/ }).click()
  await row.getByRole('button', { name: '移入', exact: true }).click()
  await row.getByRole('button', { name: '撤销', exact: true }).waitFor()
}

await page.goto(BASE, { waitUntil: 'load', timeout: 60000 })
await ready()

/* ---------- 2. 新建文档 ---------- */
await openMenu()
const countBefore = (await store()).docs.length
await page.getByRole('tabpanel', { name: '文档库' }).getByRole('button', { name: '＋ 新建文档', exact: true }).click()
await page.waitForTimeout(700)
const afterCreate = await store()
record(
  '新建文档：数量 +1 且切换过去',
  afterCreate.docs.length === countBefore + 1 && afterCreate.currentId === afterCreate.docs[0].id,
  `${countBefore} → ${afterCreate.docs.length} 篇`,
)
record('新建后正文是空的', (await md()).trim() === '' && (await page.locator('.zh-title').inputValue()) === '')

/* ---------- 3. 在新文档里写内容，再切回旧文档 ---------- */
await page.evaluate(() => window.__EDITOR__.commands.focus('start'))
await page.keyboard.type('新文档里的内容')
await page.locator('.zh-title').fill('函数笔记')
await page.waitForTimeout(1800)
await openMenu()
const listText = await page.locator('.zh-docmenu__list').innerText()
record('列表显示标题与时间', listText.includes('函数笔记'), listText.replace(/\n/g, ' | ').slice(0, 80))
await page.screenshot({ path: resolve(OUT, 'docs-menu.png') })

await page.locator('.zh-docmenu__open', { hasText: '欢迎使用' }).click()
await page.waitForTimeout(800)
const backMd = await md()
record('切回另一篇：内容还在', backMd.includes('欢迎使用'), `md 长度 ${backMd.length}`)
record('切回另一篇：标题跟着切', (await page.locator('.zh-title').inputValue()) === '')

/* ---------- 4. 再切到新文档：刚才写的内容在 ---------- */
await openMenu()
await page.locator('.zh-docmenu__open', { hasText: '函数笔记' }).click()
await page.waitForTimeout(800)
record('切回新文档：写的内容还在', (await md()).includes('新文档里的内容'))

/* ---------- 5. 刷新后仍停在当前这篇 ---------- */
await page.reload({ waitUntil: 'load' })
await ready()
record(
  '刷新后仍停在当前文档',
  (await page.locator('.zh-title').inputValue()) === '函数笔记' && (await md()).includes('新文档里的内容'),
)

/* ---------- 6. 打开 .md 变成新文档 ---------- */
const importedFile = resolve(tmpdir(), 'multi-doc-import.md')
writeFileSync(importedFile, '# 导入的文档\n\n来自外部文件。$a^2+b^2=c^2$\n', 'utf-8')
const countBeforeImport = (await store()).docs.length
const openChoices = page.getByRole('button', { name: '打开方式', exact: true })
let importButton = page.getByTitle('打开', { exact: true })
if (await openChoices.isVisible()) {
  await openChoices.click()
  importButton = page.getByRole('button', { name: '导入为浏览器草稿', exact: true })
}
const [chooser] = await Promise.all([
  page.waitForEvent('filechooser', { timeout: 6000 }),
  importButton.click(),
])
await chooser.setFiles(importedFile)
await page.waitForTimeout(1200)
const afterImport = await store()
record(
  '打开 .md 变成一篇新文档（不覆盖原文档）',
  afterImport.docs.length === countBeforeImport + 1 && (await md()).includes('来自外部文件'),
  `${countBeforeImport} → ${afterImport.docs.length} 篇`,
)
record('导入文档的标题取自文件名', (await page.locator('.zh-title').inputValue()) === 'multi-doc-import')
record(
  '导入后原文档内容未被覆盖',
  afterImport.docs.some((d) => d.title === '函数笔记' && d.md.includes('新文档里的内容')),
)

/* ---------- 7. 移入回收站，验证撤销与刷新后的状态 ---------- */
await openMenu()
const beforeDel = await store()
const target = beforeDel.docs.find((doc) => doc.id !== beforeDel.currentId)
const countBeforeDel = beforeDel.docs.length
const importedRow = page.locator('.zh-docmenu__item', { hasText: 'multi-doc-import' })
await moveToTrash(importedRow)
await importedRow.getByRole('button', { name: '撤销', exact: true }).click()
await importedRow.getByRole('button', { name: /^移入回收站：/ }).waitFor()
await page.waitForTimeout(700)
record('撤销后文档回到列表', (await store()).docs.some((doc) => doc.id === beforeDel.currentId))
await importedRow.locator('.zh-docmenu__open').click()
await openMenu()
await moveToTrash(importedRow)
await page.waitForTimeout(800)
const afterDel = await store()
record(
  '移入回收站：活动文档数量 -1 并自动切到别的文档',
  afterDel.docs.length === countBeforeDel - 1 && afterDel.currentId === target.id &&
    afterDel.trashed.some((doc) => doc.id === beforeDel.currentId),
  `${countBeforeDel} → ${afterDel.docs.length} 篇`,
)
const matchesTarget = async () =>
  (await page.locator('.zh-title').inputValue()) === target.title && (await md()).trim() === target.md.trim()
record('删除后加载了目标文档的标题和正文', await matchesTarget())
await page.reload({ waitUntil: 'load', timeout: 60000 })
await ready()
record('刷新后仍是目标文档，旧正文没有被写进去', await matchesTarget())

/* ---------- 8. 移走最后一篇时，打开新的空草稿 ---------- */
let guard = 0
while ((await store()).docs.length > 1 && guard < 6) {
  await openMenu()
  // 删非当前那一篇，避免切文档干扰
  const current = (await store()).currentId
  const items = page.locator('.zh-docmenu__item')
  const total = await items.count()
  let clicked = false
  for (let i = 0; i < total; i += 1) {
    const row = items.nth(i)
    const isActive = (await row.getAttribute('class'))?.includes('--active')
    if (!isActive && await row.locator('.zh-docmenu__open').isEnabled()) {
      await moveToTrash(row)
      clicked = true
      break
    }
  }
  await page.waitForTimeout(700)
  if (!clicked) break
  guard += 1
}
const leftCount = (await store()).docs.length
record('可以一路删到只剩一篇', leftCount === 1, `剩 ${leftCount} 篇（当前 ${(await store()).currentId}）`)

await openMenu()
const last = (await store()).currentId
await moveToTrash(page.locator(`[data-doc-id=${JSON.stringify(last)}]`))
await page.waitForTimeout(600)
const emptied = await store()
record(
  '移走最后一篇后保留原稿并打开一篇空草稿',
  emptied.docs.length === 1 && emptied.currentId !== last && emptied.trashed.some((doc) => doc.id === last) &&
    (await page.locator('.zh-title').inputValue()) === '',
)
await closeMenu()

await closeMenu()
record('全程控制台无错误', errors.length === 0, errors.length ? errors.slice(0, 3).join(' | ').slice(0, 240) : '无')

await browser.close()
for (const r of results) if (!r.ok) console.log(`\n待修：${r.name} — ${r.detail}`)
const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed}/${results.length} 通过`)
process.exit(failed ? 1 : 0)
