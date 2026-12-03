export async function loadWordExporter(): Promise<{ buildWordDocument: typeof import('./exportWord').buildWordDocument } | { error: string }> {
  try {
    return await import('./exportWord')
  } catch {
    return {
      error: navigator.onLine
        ? '无法加载 Word 导出工具。请刷新页面后重试。'
        : 'Word 导出工具尚未缓存。请联网刷新页面并导出一次 Word，再离线使用。也可以用单文件 HTML 版导出。',
    }
  }
}
