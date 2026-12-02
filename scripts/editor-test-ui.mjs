export async function chooseSaveFormat(page, format, { confirmLayout = true } = {}) {
  const menu = page.locator('.zh-menu--save:visible')
  const group = {
    plain: 'markdown', zip: 'markdown', copy: 'markdown', editions: 'markdown',
    html: 'web', 'interactive-html': 'web', zhihu: 'zhihu', 'zhihu-draft': 'zhihu',
  }[format]
  if (group) await menu.locator(`[data-save-group="${group}"]`).click()
  if (format === 'zip') await menu.getByRole('checkbox', { name: '连图片一起打包（ZIP）' }).check()
  if (format === 'interactive-html') await menu.getByRole('checkbox', { name: '保留答题和函数图交互' }).check()
  await menu.locator(`[data-format="${format}"]`).click()
  const label = { docx: '导出 Word', pdf: '另存为 PDF' }[format]
  if (label && confirmLayout && await page.locator('.editor-page[data-effect-ui]').count()) {
    await page.getByRole('dialog', { name: label, exact: true }).getByRole('button', { name: label, exact: true }).click()
  }
}

export async function openZhihuDraft(page) {
  await page.getByTitle('保存', { exact: true }).click()
  await chooseSaveFormat(page, 'zhihu-draft')
}

export async function openEditorEffects(page) {
  await page.getByTitle('更多', { exact: true }).click()
  await page.locator('[data-key="effects"]').click()
}
