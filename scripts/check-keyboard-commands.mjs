import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(pathToFileURL(resolve('Dadealbit Markdown 编辑器.html')).href)
  await page.waitForFunction(() => window.__EDITOR__?.isInitialized)

  const prose = page.locator('.ProseMirror')
  const slashMenu = page.getByRole('listbox', { name: '斜杠指令' })
  const palette = page.getByRole('dialog', { name: '全局命令面板' })
  const query = palette.getByRole('combobox')
  const setBody = (html) => page.evaluate((content) => {
    window.__EDITOR__.commands.setContent(content)
    window.__EDITOR__.commands.focus('start')
  }, html)
  const slash = async (text) => {
    await prose.press('/')
    await slashMenu.waitFor()
    await page.keyboard.insertText(text)
    await prose.press('Enter')
  }

  await setBody('<p></p>')
  await slash('表格')
  const table = page.getByRole('dialog', { name: '插入表格' })
  await table.waitFor()
  await page.keyboard.press('Escape')
  await table.waitFor({ state: 'hidden' })
  assert.equal(await prose.textContent(), '')

  await setBody('<p></p>')
  await slash('截图识公式')
  const ocr = page.getByRole('dialog', { name: /截图识别公式/ })
  await ocr.waitFor()
  await ocr.getByLabel('关闭', { exact: true }).click()
  await page.keyboard.press('Escape')

  await setBody('<p></p>')
  await slash('提示块')
  await prose.locator('[data-github-alert]').waitFor()
  assert.match(await page.evaluate(() => window.__MD__()), /\[!TIP\]/)
  await setBody('<p></p>')
  await slash('任务清单')
  await prose.locator('input[type=checkbox]').waitFor()
  await page.keyboard.insertText('完成测试')
  await prose.locator('input[type=checkbox]').check()
  assert.match(await page.evaluate(() => window.__MD__()), /- \[x\] 完成测试/)

  await setBody('<p></p>')
  await prose.press('/')
  await slashMenu.waitFor()
  await prose.press('Escape')
  await slashMenu.waitFor({ state: 'hidden' })
  await prose.press('End')
  await page.keyboard.insertText('tmp/path')
  assert.equal(await prose.textContent(), '/tmp/path')

  await setBody('<h2>极限与连续</h2><p>一段正文</p>')
  await page.locator('.zh-title').fill('微积分自测稿')
  await page.keyboard.press('Control+k')
  await query.fill('极连')
  await palette.getByRole('option', { name: /极限与连续/ }).waitFor()
  await query.press('Enter')
  await palette.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.__EDITOR__.state.selection.$from.parent.type.name === 'heading')

  await page.keyboard.press('Control+k')
  await query.fill('卡片')
  await query.press('Enter')
  const card = page.getByRole('dialog', { name: '导出高清长图与知识卡片' })
  await card.waitFor()
  await card.getByLabel('关闭', { exact: true }).click()

  await page.keyboard.press('Control+k')
  await query.fill('微信')
  await palette.getByRole('option', { name: /微信公众号排版/ }).waitFor()
  await query.press('Escape')
  await page.keyboard.press('Control+k')
  await query.fill('深色')
  await query.press('Enter')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')

  await page.keyboard.press('Control+k')
  await query.fill('新建文档')
  await query.press('Enter')
  await page.waitForFunction(() => document.querySelector('.zh-title')?.value === '')
  await page.keyboard.press('Control+k')
  await palette.getByRole('button', { name: '文档', exact: true }).click()
  await query.fill('微积稿')
  await palette.getByRole('option', { name: /微积分自测稿/ }).waitFor()
  await query.press('Enter')
  await page.waitForFunction(() => document.querySelector('.zh-title')?.value === '微积分自测稿')
  assert.deepEqual(errors, [])
  console.log('PASS: offline slash commands, OCR, callout, tasks, headings, card export, WeChat search, theme, and document switching.')

  if (process.argv.includes('--online')) {
    const origin = 'https://dadealbit.xyz'
    const types = { js: 'text/javascript', css: 'text/css', html: 'text/html; charset=utf-8', woff2: 'font/woff2' }
    await page.route('**/*', (route) => route.abort())
    await page.route(`${origin}/editor/**`, async (route) => {
      const relative = new URL(route.request().url()).pathname.slice('/editor/'.length) || 'index.html'
      const body = await readFile(resolve('dist/online', relative)).catch(() => null)
      if (body) await route.fulfill({ body, contentType: types[relative.split('.').at(-1)] })
      else await route.fulfill({ status: 404 })
    })
    await page.route(`${origin}/plot/?embed=1`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Plot fixture</title>' }))
    await page.goto(`${origin}/editor/`)
    await page.waitForFunction(() => window.__EDITOR__?.isInitialized)
    await setBody('<p></p>')
    await slash('函数图')
    const plot = page.getByRole('dialog', { name: '坐标绘图' })
    await plot.waitFor()
    assert.equal(await plot.locator('iframe').getAttribute('src'), '/plot/?embed=1')
    assert.deepEqual(errors, [])
    console.log('PASS: online editor bundle opens its plot tool from the slash command.')
  }
} finally {
  await browser.close()
}
