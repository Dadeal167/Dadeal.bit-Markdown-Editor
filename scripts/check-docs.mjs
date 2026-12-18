import { openEditorEffects } from './editor-test-ui.mjs'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const readme = readFileSync('README.md', 'utf8')
const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
const builtInCommands = new Set(['install'])
const documentedCommands = new Set([
  ...Array.from(readme.matchAll(/\bpnpm[ \t]+([a-z][\w:-]*)/g), match => match[1]),
  ...Array.from(readme.matchAll(/(?:\/\s*`|--only=)((?:audit|build|check|mutation):[\w:-]+)/g), match => match[1]),
])
const unknownCommands = [...documentedCommands].filter(command => !builtInCommands.has(command) && !Object.hasOwn(scripts, command))
assert.deepEqual(unknownCommands, [], `README 包含不存在的 pnpm 命令：${unknownCommands.join('、')}`)
console.log(`通过 ${documentedCommands.size} 条 README 命令检查。`)

const editorFile = resolve('Dadealbit Markdown 编辑器.html')
assert.ok(existsSync(editorFile), '请先运行 pnpm build 生成单文件编辑器。')

const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, offline: true })
  await page.goto(pathToFileURL(editorFile).href)
  await page.locator('.ProseMirror').waitFor()

  await page.getByTitle('保存', { exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载 Markdown（.md）', exact: true }).click()
  assert.match((await download).suggestedFilename(), /\.md$/)

  assert.ok(readme.includes('保存 → 发到知乎 → 存到知乎草稿箱'), 'README 应给出知乎草稿箱的新入口。')
  await page.getByTitle('保存', { exact: true }).click()
  await page.locator('[data-save-group="zhihu"]').click()
  await page.getByRole('button', { name: /^存到知乎草稿箱/ }).waitFor()
  await page.getByRole('button', { name: /^导出知乎用 Markdown/ }).waitFor()
  await page.getByRole('button', { name: '返回保存与导出' }).click()
  await page.getByRole('button', { name: 'Markdown 选项', exact: true }).click()
  await page.locator('[data-format="zip"]').waitFor()
  await page.getByRole('button', { name: /^一稿多版/ }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  assert.ok(!readme.includes('docs/screenshots/wallpaper'), 'README 不应恢复已移除的壁纸展示。')
  await page.getByTitle('更多', { exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '时钟显示秒数', exact: true }).count(), 0)
  assert.match(await page.locator('.zh-statusbar__clock-digits').innerText(), /^\d{2}:\d{2}$/)
  await page.keyboard.press('Escape')
  await openEditorEffects(page)
  await page.getByRole('button', { name: '背景', exact: true }).waitFor()
  await page.keyboard.press('Escape')

  assert.ok(readme.includes('文档 → 模板'), 'README 应给出写作模板的入口。')
  await page.getByTitle(/^我的文档/).click()
  const library = page.getByRole('tabpanel', { name: '文档库' })
  await library.getByRole('button', { name: '模板', exact: true }).click()
  await library.getByRole('button', { name: /^试卷与答案/ }).waitFor()

  console.log('已验证单文件的保存、动态壁纸、分钟时钟和写作模板。')
} finally {
  await browser.close()
}
