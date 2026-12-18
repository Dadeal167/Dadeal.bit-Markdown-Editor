/**
 * 工具栏全按钮体检：逐个点击并校验效果，输出每个按钮的真实结果
 */
import { openAppearance, chooseSaveFormat, getMarkdownInputState, openZhihuDraft, toggleMarkdownInput } from './editor-test-ui.mjs'
import { chromium } from 'playwright-core'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const OUT = resolve('.probe')
mkdirSync(OUT, { recursive: true })
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const tiny = resolve(OUT, 'tiny.png')
writeFileSync(tiny, PNG)

const results = []
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? '✅' : '❌'}  ${name}${detail ? '  — ' + detail : ''}`)
}

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1920, height: 900 }, acceptDownloads: true })
const errors = []
const dialogs = []
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const text = m.text()
  const url = m.location()?.url ?? ''
  // 知乎面板会探测本机助手：没开是"连接被拒"，开着但令牌不对是 401 —— 都算正常状态
  if (/ERR_CONNECTION_REFUSED/.test(text)) return
  if (/401/.test(text) && /^https?:\/\/(127\.0\.0\.1|localhost):\d+/.test(url)) return
  errors.push('console: ' + text)
})
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('dialog', async (d) => {
  dialogs.push(d.message())
  if (d.type() === 'confirm' && d.message().includes('换回示例内容')) await d.accept()
  else await d.dismiss()
})

const md = () => page.evaluate(() => window.__MD__?.() ?? '')
// 用 title 属性定位：按钮的可访问名是 "图标 + 文字"（如 "B 加粗"），按名字精确匹配会失败。
// 下拉菜单项不是 .zh-btn，走 .zh-menu__item
const click = async (name) => {
  // 前缀匹配：有的按钮 title 是"标签：说明"（如 导出：HTML 网页 / 另存为 PDF）
  const toolbarBtn = page.locator(`.zh-btn[title^="${name}"]:visible`)
  if ((await toolbarBtn.count()) > 0) {
    await toolbarBtn.first().click()
  } else {
    const parent = { 清除格式: '格式', 引用: '格式', 代码块: '格式', 分割线: '插入', 视频: '插入', 链接: '插入' }[name]
    if (parent && !await page.locator('.zh-menu:visible').count()) await page.getByTitle(parent, { exact: true }).click()
    await page.locator('.zh-menu__item:visible', { hasText: name }).first().click()
  }
  await page.waitForTimeout(350)
}
const caretToEnd = async () => {
  await page.locator('.zh-prose p').first().click()
  await page.keyboard.press('Control+End')
  await page.waitForTimeout(150)
}

const app = process.env.DADEALBIT_TEST_HTML ? pathToFileURL(resolve(process.env.DADEALBIT_TEST_HTML)).href : 'http://127.0.0.1:5173/'
await page.goto(app, { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.ProseMirror', { timeout: 30000 })
await page.waitForTimeout(1500)

// 打印 stub：用于验证"导出 PDF"
await page.evaluate(() => {
  window.__printed = false
  window.print = () => {
    window.__printed = true
  }
  window.__fullscreenAsked = false
  Element.prototype.requestFullscreen = function () {
    window.__fullscreenAsked = true
    return Promise.resolve()
  }
})

// 0. 工具栏按钮清单体检
const toolbarAudit = await page.evaluate(() => {
  const buttons = [...document.querySelectorAll('.zh-toolbar__inner .zh-btn')].filter((el) => el.getClientRects().length)
  return {
    count: buttons.length,
    emptyLabel: buttons.filter((b) => !(b.innerText || '').trim()).length,
    emptyIcon: buttons.filter((b) => !b.querySelector('svg') && !b.querySelector('.zh-glyph')).length,
    labels: buttons.map((b) => (b.innerText || '').trim()).join(' | '),
  }
})
record(
  '工具栏渲染（各按钮均有图标和文字）',
  toolbarAudit.count === 20 &&
    toolbarAudit.emptyLabel === 0 &&
    toolbarAudit.emptyIcon === 0,
  `${toolbarAudit.count} 个：${toolbarAudit.labels.replace(/\n/g, ' ')}`,
)

// 1. 编辑类
await caretToEnd()
await click('加粗')
await page.keyboard.type('B')
let now = await md()
record('加粗', now.includes('**B**'), now.slice(-16).replace(/\n/g, '\\n'))

await caretToEnd()
await click('斜体')
await page.keyboard.type('I')
now = await md()
record('斜体', now.includes('*I*'), now.slice(-16).replace(/\n/g, '\\n'))

await caretToEnd()
await click('标题')
await click('一级标题')
await page.keyboard.type('H1测试')
now = await md()
// 光标所在整段会变成一级标题，段落里可能还带着之前的加粗/斜体标记
record('标题 → 一级标题', /^#\s.*H1测试/m.test(now), (now.match(/^#.*$/m)?.[0] ?? '未找到'))

await caretToEnd()
await page.evaluate(() => {
  const editor = window.__EDITOR__
  let from = 0
  editor.state.doc.descendants((node, position) => {
    if (node.isText && node.marks.some(mark => mark.type.name === 'bold') && node.text.includes('B')) {
      from = position + node.text.indexOf('B')
    }
  })
  if (from) editor.commands.setTextSelection({ from, to: from + 1 })
})
await click('清除格式')
record('清除格式：清除选中文字的加粗', !(await md()).includes('**B**'))

// 2. 块级
await caretToEnd()
await page.keyboard.press('Enter')
await page.keyboard.type('引用测试')
await click('引用')
now = await md()
record('引用', /^>.*引用测试/m.test(now), now.slice(-30).replace(/\n/g, '\\n'))

await caretToEnd()
await page.keyboard.press('Enter')
await click('分割线')
now = await md()
record('分割线', now.includes('---'), '尾部: ' + now.slice(-14).replace(/\n/g, '\\n'))

await caretToEnd()
await page.keyboard.press('Enter')
await page.keyboard.type('code测试')
await click('代码块')
now = await md()
record('代码块', /```[^\n]*\n[\s\S]*?code测试[\s\S]*?\n```/.test(now), '尾部: ' + now.slice(-24).replace(/\n/g, '\\n'))

await caretToEnd()
await page.keyboard.press('Enter')
await page.keyboard.type('有序项')
await click('格式')
await click('有序列表')
now = await md()
record('格式 → 有序列表', /1\.\s*有序项/.test(now), (now.match(/1\.\s*有序项.*/)?.[0] ?? '未找到'))

await caretToEnd()
await page.keyboard.press('Enter')
await page.keyboard.type('无序项')
await click('格式')
await click('无序列表')
now = await md()
record('格式 → 无序列表', /[*-]\s*无序项/.test(now), (now.match(/[*-]\s*无序项.*/)?.[0] ?? '未找到'))

// 3. 文件类
//   「保存」菜单：三种"图片一定显示得出来"的格式（知乎用 .md / 网页 / PDF）
//   + 最后一项纯 .md 存档（备份用，说明里写明别拿去知乎导入）
const [save] = await Promise.all([
  page.waitForEvent('download', { timeout: 6000 }),
  click('保存').then(() => chooseSaveFormat(page, 'plain')),
])
const savedMarkdown = readFileSync(await save.path(), 'utf8')
record('保存 → 存一份自己看的 .md（备份）', save.suggestedFilename().endsWith('.md') && savedMarkdown.includes('无序项'), save.suggestedFilename())

await click('保存')
const [html] = await Promise.all([
  page.waitForEvent('download', { timeout: 8000 }),
  chooseSaveFormat(page, 'html'),
])
const savedHtml = readFileSync(await html.path(), 'utf8')
record('保存 → HTML 网页', html.suggestedFilename().endsWith('.html') && savedHtml.includes('无序项') && savedHtml.includes('<!'), html.suggestedFilename())

await click('保存')
await chooseSaveFormat(page, 'pdf')
await page.waitForTimeout(500)
record('保存 → 另存为 PDF（调用打印）', await page.evaluate(() => window.__printed === true))

// 验证主菜单的文件导出和知乎子菜单的独立 Markdown 导出。
await click('保存')
const saveMenu = page.locator('.zh-menu--save')
const saveItems = await saveMenu.locator('[data-format], [data-save-group]').evaluateAll((items) =>
  items.map((item) => item.dataset.format ?? item.dataset.saveGroup))
record(
  '保存菜单提供 Markdown、PDF、网页和知乎',
  ['plain', 'pdf', 'web', 'zhihu'].every((kind) => saveItems.includes(kind)),
  saveItems.join(' / '),
)
await saveMenu.locator('[data-save-group="zhihu"]').click()
const zhihuMarkdown = await saveMenu.locator('[data-format="zhihu"]').innerText()
record(
  '知乎 Markdown 导出写明内嵌图片的公开链接要求',
  zhihuMarkdown.includes('内嵌图片需要公开链接'),
  zhihuMarkdown,
)
await page.keyboard.press('Escape')

// 「更多」里不该再有它了（用户要求搬到「保存」里）
await click('更多')
const moreItems = (await page.locator('.zh-menu__item').allInnerTexts()).map((t) => t.trim())
record(
  '「更多」里已经没有"存一份自己看的 .md"',
  !moreItems.some((t) => t.includes('自己看的')),
  moreItems.map((t) => t.split('\n')[0]).join(' / '),
)
await page.keyboard.press('Escape')

const panel = await openAppearance(page, '主题与背景')
const themeItems = await panel.getByRole('group', { name: '主题模式' }).getByRole('button').allInnerTexts()
record(
  '外观 → 浅色 / 深色 / 跟随系统',
  themeItems.length === 3,
  themeItems.join(' / '),
)
await page.keyboard.press('Escape')
await page.waitForTimeout(250)

await openZhihuDraft(page)
record('保存菜单 → 打开知乎草稿箱面板', (await page.locator('.zh-modal--zhihu').count()) > 0)
await page.keyboard.press('Escape')
await page.waitForTimeout(300)

await page.getByRole('button', { name: '打开方式', exact: true }).click()
const [openChooser] = await Promise.all([
  page.waitForEvent('filechooser', { timeout: 6000 }),
  page.getByRole('button', { name: '导入为浏览器草稿', exact: true }).click(),
])
record('打开 .md（弹出文件选择）', !!openChooser)
// 故意喂一个非 Markdown 文件（PNG）：必须被拦下来，不能把正文变成二进制乱码
const beforeBadOpen = await md()
await openChooser.setFiles(tiny)
const importNotice = page.getByText('请选择 Markdown 或纯文本文件。', { exact: true })
const rejected = await importNotice.waitFor({ timeout: 3000 }).then(() => true, () => false)
record(
  '打开非 Markdown 文件被拦截（不污染正文）',
  rejected && await md() === beforeBadOpen,
  rejected ? '显示格式提示，正文逐字相同' : '没有出现格式提示',
)

// 4. 插入类（弹窗是否打开）
for (const [btn, selector] of [
  ['图片', null],
  ['视频', '.zh-modal--video'],
  ['链接', '.zh-modal--link'],
  ['公式', '.zh-modal--math'],
  ['表格', '.zh-modal--table'],
]) {
  if (btn === '图片') continue
  await click(btn)
  const visible = (await page.locator(selector).count()) > 0
  record(`插入 → ${btn}（弹窗打开）`, visible)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  // Escape 关不掉就点取消
  const stillOpen = (await page.locator(selector).count()) > 0
  if (stillOpen) {
    await page.getByRole('button', { name: '取消' }).click()
    await page.waitForTimeout(200)
  }
  record(`插入 → ${btn}（弹窗可关闭）`, (await page.locator(selector).count()) === 0)
}

// 链接弹窗真实插入
await click('链接')
await page.locator('.zh-modal--link input').first().fill('测试链接')
await page.locator('.zh-modal--link input').nth(1).fill('https://example.com')
await page.getByRole('button', { name: '确认', exact: true }).click()
await page.waitForTimeout(400)
now = await md()
record('插入 → 链接（真的插进去了）', now.includes('[测试链接](https://example.com)'), now.slice(-40).replace(/\n/g, '\\n'))

// 5. 视图类
await click('大纲')
record('大纲面板打开', (await page.locator('.zh-outline').count()) > 0)
await page.getByRole('button', { name: '收起导航栏' }).click()
await page.waitForTimeout(200)
record('大纲面板可关闭', (await page.locator('.zh-outline').count()) === 0)

await click('更多')
await page.getByRole('button', { name: '快捷键帮助' }).click()
await page.waitForTimeout(300)
record('更多 → 快捷键帮助', (await page.locator('.zh-modal--help').count()) > 0)
await page.locator('.zh-modal--help .zh-modal__footer').getByRole('button', { name: '关闭', exact: true }).click()
await page.waitForTimeout(200)

await click('更多')
await page.getByRole('button', { name: '全屏' }).click()
await page.waitForTimeout(400)
record('更多 → 全屏（已请求）', await page.evaluate(() => window.__fullscreenAsked === true))

await click('更多')
await page.waitForTimeout(200)
const moreTexts = (await page.locator('.zh-menu__item').allInnerTexts()).map((t) => t.trim())
record(
  'Markdown 输入开关位于「格式」菜单',
  !moreTexts.some((t) => t.includes('Markdown 输入')),
  moreTexts.map((t) => t.split('\n')[0]).join(' / '),
)
await page.keyboard.press('Escape')
await toggleMarkdownInput(page)
await page.waitForTimeout(500)
record('格式 → Markdown 输入关', !await getMarkdownInputState(page))

// 关掉 Markdown 输入后，格式按钮仍应正常工作（编辑器会重建，命令要打在新实例上）
// 注意：重建后编辑器失焦，要先点回正文再输入
await page.locator('.zh-prose p').first().click()
await page.evaluate(() => window.__EDITOR__.commands.focus('end'))
await page.waitForTimeout(300)
await click('加粗')
await page.waitForTimeout(400)
const stillEditable = (await page.locator('.ProseMirror').count()) > 0
await page.keyboard.type('S')
await page.waitForTimeout(300)
record('关闭 Markdown 输入后加粗仍生效', stillEditable && (await md()).includes('**S**'), `可编辑=${stillEditable}`)

await toggleMarkdownInput(page)
await page.waitForTimeout(500)
record('Markdown 输入可再开回来', await getMarkdownInputState(page))

await click('更多')
record('更多 → 已移除覆盖当前文档的重置入口', await page.locator('[data-key="reset-doc"]').count() === 0)
await page.keyboard.press('Escape')

// 6. 撤销/重做放在最后
await caretToEnd()
await page.keyboard.type('撤销测试')
await page.waitForTimeout(200)
const beforeUndo = await md()
await click('撤销')
const afterUndo = await md()
record('撤销', afterUndo !== beforeUndo && !afterUndo.includes('撤销测试'))
await click('重做')
record('重做', (await md()).includes('撤销测试'))

record('控制台错误', errors.length === 0, errors.length ? errors.slice(0, 4).join(' | ') : '无')
writeFileSync(resolve(OUT, 'button-audit.json'), JSON.stringify({ results, errors, dialogs }, null, 2))
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 正常`)
if (failed.length) console.log('异常项：\n' + failed.map((f) => ` - ${f.name}：${f.detail}`).join('\n'))
await browser.close()
if (failed.length) process.exitCode = 1
