const DRAFT_CHANNEL = 'dadealbit.zhihu-draft.v1'

export const ZHIHU_EXT_VERSION = '2.0.2'
export const ZHIHU_EXT_EDGE_STORE_URL = 'https://microsoftedge.microsoft.com/addons/detail/jcgmcflilmpcgjbnnachbjioadmnmidc'
export const ZHIHU_EXT_DOWNLOAD_URL = 'https://dadealbit.xyz/downloads/Dadealbit-Browser-Extension-v2.0.2.zip'
export const ZHIHU_EXT_REPO_URL = 'https://github.com/Dadeal167/Dadeal.bit-Markdown-Editor/issues/new/choose'

export interface ExtensionDraftResult {
  ok: boolean
  saved?: boolean
  draftUrl?: string
  formulasInDraft?: number
  imagesInDraft?: number
  imagesFailed?: number
  tablesInDraft?: number
  warnings?: string[]
  needLogin?: boolean
  error?: string
}

/** 探测浏览器是否已安装并启用支持「一键存草稿」的 Dadealbit Markdown编辑器专用拓展（v2.0.2） */
export function probeZhihuDraftExtension(timeoutMs = 400): Promise<{ available: boolean; version?: string }> {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const port = channel.port1
    let settled = false
    const done = (value: { available: boolean; version?: string }) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      port.close()
      resolve(value)
    }
    const timer = window.setTimeout(() => done({ available: false }), timeoutMs)
    port.onmessage = (event) => {
      const data = event.data as { type?: string; version?: string } | null
      if (data?.type === 'pong') {
        done({ available: true, version: typeof data.version === 'string' ? data.version : undefined })
      } else {
        done({ available: false })
      }
    }
    const targetOrigin = location.protocol === 'file:' ? '*' : location.origin
    window.postMessage({ type: DRAFT_CHANNEL, ping: true }, targetOrigin, [channel.port2])
  })
}

/** 通过浏览器扩展直接把标题、正文、公式、表格与内嵌图片写入已登录的知乎草稿箱 */
export function pushZhihuDraftViaExtension(
  payload: { title: string; html: string },
  signal: AbortSignal,
  onProgress: (message: string) => void,
): Promise<ExtensionDraftResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const channel = new MessageChannel()
    const port = channel.port1
    let settled = false
    let timer = window.setTimeout(() => {
      port.postMessage({ type: 'cancel' })
      finish(() => reject(new Error('未检测到 Dadealbit Markdown编辑器专用拓展（v2.0.2）。请安装/更新扩展并刷新编辑器，或使用「一键复制并打开知乎写作页」。')))
    }, 3500)

    function finish(fn: () => void) {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      port.close()
      fn()
    }
    function onAbort() {
      port.postMessage({ type: 'cancel' })
      finish(() => reject(signal.reason))
    }

    signal.addEventListener('abort', onAbort, { once: true })
    port.onmessage = (event) => {
      const data = event.data as Record<string, unknown> | null
      if (!data) return
      if (data.type === 'ready') {
        window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          port.postMessage({ type: 'cancel' })
          finish(() => reject(new Error('写入知乎草稿超时。请查看刚打开的知乎标签页确认是否已保存。')))
        }, 5 * 60 * 1000)
        onProgress('正在打开知乎写作页并写入草稿…')
      } else if (data.type === 'progress' && typeof data.message === 'string') {
        onProgress(data.message)
      } else if (data.type === 'result') {
        finish(() => resolve({
          ok: data.ok !== false,
          saved: data.saved !== false,
          draftUrl: typeof data.draftUrl === 'string' ? data.draftUrl : undefined,
          formulasInDraft: typeof data.formulasInDraft === 'number' ? data.formulasInDraft : undefined,
          imagesInDraft: typeof data.imagesInDraft === 'number' ? data.imagesInDraft : undefined,
          imagesFailed: typeof data.imagesFailed === 'number' ? data.imagesFailed : undefined,
          tablesInDraft: typeof data.tablesInDraft === 'number' ? data.tablesInDraft : undefined,
          warnings: Array.isArray(data.warnings) ? data.warnings.filter((w): w is string => typeof w === 'string') : undefined,
        }))
      } else if (data.type === 'error') {
        finish(() => resolve({
          ok: false,
          needLogin: data.needLogin === true,
          error: typeof data.message === 'string' ? data.message : '浏览器扩展写入知乎草稿失败。',
        }))
      }
    }

    const targetOrigin = location.protocol === 'file:' ? '*' : location.origin
    window.postMessage(
      { type: DRAFT_CHANNEL, title: payload.title, html: payload.html },
      targetOrigin,
      [channel.port2],
    )
  })
}

/** 把编辑器导出的 [data-latex] 节点转成知乎 Draft.js 原生识别的 <img eeimg="1|2" alt="..."> 公式节点 */
export function toZhihuPasteHtml(rawHtml: string): { html: string; formulas: number } {
  const tpl = document.createElement('template')
  tpl.innerHTML = rawHtml
  let formulas = 0
  for (const node of [...tpl.content.querySelectorAll('[data-latex]')]) {
    const latex = (node.getAttribute('data-latex') ?? node.textContent ?? '').trim()
    if (!latex) continue
    formulas++
    const display = node.hasAttribute('data-math-block') || node.tagName === 'DIV'
    const img = document.createElement('img')
    img.setAttribute('eeimg', display ? '2' : '1')
    img.setAttribute('src', `https://www.zhihu.com/equation?tex=${encodeURIComponent(latex)}`)
    img.setAttribute('alt', latex)
    if (display) {
      const p = document.createElement('p')
      p.appendChild(img)
      node.replaceWith(p)
    } else {
      node.replaceWith(img)
    }
  }
  return { html: tpl.innerHTML, formulas }
}

function htmlToPlainText(html: string): string {
  const box = document.createElement('div')
  box.innerHTML = html
  return (box.innerText || box.textContent || '').trim()
}

/** 零安装方案：把知乎兼容富文本 HTML（含 <img eeimg> 公式）写入系统剪贴板 */
export async function copyZhihuRichContent(html: string): Promise<boolean> {
  const plain = htmlToPlainText(html)
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain || ' '], { type: 'text/plain' }),
      })
      await navigator.clipboard.write([item])
      return true
    } catch {
      /* 降级走 copy 事件写入 text/html */
    }
  }
  return new Promise((resolve) => {
    let copied = false
    const onCopy = (event: ClipboardEvent) => {
      if (!event.clipboardData) return
      event.preventDefault()
      event.clipboardData.setData('text/html', html)
      event.clipboardData.setData('text/plain', plain || ' ')
      copied = true
    }
    document.addEventListener('copy', onCopy, { capture: true })
    try {
      const ok = document.execCommand('copy')
      resolve(copied || ok)
    } catch {
      resolve(false)
    } finally {
      document.removeEventListener('copy', onCopy, { capture: true })
    }
  })
}
