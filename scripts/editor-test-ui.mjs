export async function chooseSaveFormat(page, format, { confirmLayout = true } = {}) {
  const menu = page.locator('.zh-menu--save:visible')
  const group = {
    zip: 'markdown', copy: 'markdown',
    html: 'web', wechat: 'web', 'interactive-html': 'web', zhihu: 'zhihu', 'zhihu-copy': 'zhihu', latex: 'markdown', 'zhihu-draft': 'zhihu',
  }[format]
  if (group) await menu.locator(`[data-save-group="${group}"]`).click()
  if (format === 'interactive-html') await menu.getByRole('checkbox', { name: '保留函数图交互' }).check()
  await menu.locator(`[data-format="${format}"]`).click()
  const label = { docx: '导出 Word', pdf: '另存为 PDF' }[format]
  if (label && confirmLayout && await page.locator('.editor-page[data-effect-ui]').count()) {
    await page.getByRole('dialog', { name: label, exact: true }).getByRole('button', { name: label, exact: true }).click()
  }
}

export async function openZhihuDraft(page) {
  await page.getByTitle('保存', { exact: true }).click()
  await chooseSaveFormat(page, 'zhihu-draft')
  await page.locator('.zh-modal--zhihu').waitFor()
}

export async function exportZhihuFile(page) {
  await page.getByRole('button', { name: '导出知乎用 Markdown', exact: true }).click()
  const review = page.getByRole('button', { name: '继续导出', exact: true })
  if (await review.isVisible()) await review.click()
}

export async function openAppearance(page, tab = '排版') {
  const panel = page.locator('.zh-typomenu')
  if (!await panel.isVisible()) await page.getByRole('button', { name: '外观', exact: true }).click()
  const target = panel.getByRole('tab', { name: tab, exact: true })
  if (await target.getAttribute('aria-selected') !== 'true') await target.click()
  return panel
}

export async function selectEditorTheme(page, label) {
  const panel = await openAppearance(page, '主题与背景')
  await panel.getByRole('button', { name: label, exact: true }).click()
  if (await panel.isVisible()) await page.keyboard.press('Escape')
}

export async function openEditorEffects(page) {
  const panel = await openAppearance(page, '主题与背景')
  await panel.getByRole('button', { name: '打开动态壁纸与鼠标特效', exact: true }).click()
}

async function openMarkdownInputSetting(page) {
  const control = page.locator('.zh-menu:visible [data-key="markdown-input"]')
  if (!await control.isVisible()) await page.getByTitle('格式', { exact: true }).click()
  return control
}

export async function getMarkdownInputState(page) {
  const control = await openMarkdownInputSetting(page)
  const state = await control.getAttribute('aria-pressed')
  await page.getByTitle('格式', { exact: true }).click()
  if (state !== 'true' && state !== 'false') throw new Error('Markdown 输入菜单项缺少开关状态。')
  return state === 'true'
}

export async function toggleMarkdownInput(page) {
  const control = await openMarkdownInputSetting(page)
  await control.click()
}
