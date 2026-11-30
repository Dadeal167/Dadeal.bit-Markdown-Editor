export async function openZhihuDraft(page) {
  await page.getByTitle('保存', { exact: true }).click()
  await page.locator('.zh-menu--save [data-format="zhihu-draft"]').click()
}

export async function openEditorEffects(page) {
  await page.getByTitle('更多', { exact: true }).click()
  await page.locator('[data-key="effects"]').click()
}
