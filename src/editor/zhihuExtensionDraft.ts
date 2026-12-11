const DRAFT_CHANNEL = 'dadealbit.zhihu-draft.v1'
const HANDOFF_CHANNEL = 'dadealbit.ext-handoff.v1'
const DRAFT_LINKS_KEY = 'md-editor-zhihu-draft-links-v1'
const ZHIHU_DRAFT_EDIT_RE = /^https:\/\/zhuanlan\.zhihu\.com\/p\/(\d+)\/edit\/?$/

export const ZHIHU_EXT_VERSION = '2.1.0'
export const ZHIHU_EXT_EDGE_STORE_URL = 'https://microsoftedge.microsoft.com/addons/detail/jcgmcflilmpcgjbnnachbjioadmnmidc'
export const ZHIHU_EXT_DOWNLOAD_URL = 'https://dadealbit.xyz/downloads/Dadealbit-Browser-Extension-v2.1.0.zip'
export const ZHIHU_EXT_REPO_URL = 'https://github.com/Dadeal167/Dadeal.bit-Markdown-Editor/issues/new/choose'

export interface SavedZhihuDraft {
  url: string
  title: string
  updatedAt: number
}

export interface ExtensionDraftResult {
  ok: boolean
  saved?: boolean
  reusedDraft?: boolean
  draftUrl?: string
  formulasInDraft?: number
  imagesInDraft?: number
  imagesFailed?: number
  tablesInDraft?: number
  warnings?: string[]
  needLogin?: boolean
  error?: string
}

export interface ExtensionHandoffArticle {
  title: string
  markdown: string
  linkedImages?: number
  url?: string
}

export function normalizeZhihuDraftUrl(value: string | undefined | null): string | null {
  if (!value) return null
  const m = ZHIHU_DRAFT_EDIT_RE.exec(value.trim())
  return m ? `https://zhuanlan.zhihu.com/p/${m[1]}/edit` : null
}

/** v2.1.0 及以上扩展支持按草稿 URL 覆盖更新原草稿 */
export function supportsZhihuDraftUpdate(version?: string): boolean {
  if (!version) return false
  const parts = version.split('.').map((n) => Number.parseInt(n, 10))
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return false
  return parts[0] > 2 || (parts[0] === 2 && parts[1] >= 1)
}

function loadDraftLinkMap(): Record<string, SavedZhihuDraft> {
  try {
    const raw = localStorage.getItem(DRAFT_LINKS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, SavedZhihuDraft>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function saveDraftLinkMap(map: Record<string, SavedZhihuDraft>): void {
  try {
    const entries = Object.entries(map)
      .sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0))
      .slice(0, 100)
    localStorage.setItem(DRAFT_LINKS_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    /* ignore storage quota errors */
  }
}

export function getSavedZhihuDraft(docId: string | undefined): SavedZhihuDraft | null {
  if (!docId) return null
  const entry = loadDraftLinkMap()[docId]
  const cleanUrl = normalizeZhihuDraftUrl(entry?.url)
  if (!cleanUrl) return null
  return { url: cleanUrl, title: entry.title || '', updatedAt: Number(entry.updatedAt) || 0 }
}

export function saveZhihuDraftLink(docId: string | undefined, draftUrl: string | undefined, title: string): SavedZhihuDraft | null {
  if (!docId) return null
  const cleanUrl = normalizeZhihuDraftUrl(draftUrl)
  if (!cleanUrl) return null
  const map = loadDraftLinkMap()
  const next: SavedZhihuDraft = { url: cleanUrl, title: title.trim() || '未命名文档', updatedAt: Date.now() }
  map[docId] = next
  saveDraftLinkMap(map)
  return next
}

export function clearZhihuDraftLink(docId: string | undefined): void {
  if (!docId) return
  const map = loadDraftLinkMap()
  if (docId in map) {
    delete map[docId]
    saveDraftLinkMap(map)
  }
}

/** 接收来自浏览器扩展弹窗「在 Dadealbit 编辑器中编辑」一键送入的知乎文章 */
export function subscribeExtensionHandoff(onArticle: (article: ExtensionHandoffArticle) => void): () => void {
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window) return
    if (location.protocol !== 'file:' && event.origin !== location.origin) return
    const data = event.data as { type?: string; article?: ExtensionHandoffArticle } | null
    if (!data || data.type !== HANDOFF_CHANNEL || !data.article) return
    if (typeof data.article.markdown !== 'string' || !data.article.markdown.trim()) return
    onArticle({
      title: typeof data.article.title === 'string' && data.article.title.trim() ? data.article.title.trim() : '知乎导入文章',
      markdown: data.article.markdown,
      linkedImages: typeof data.article.linkedImages === 'number' ? data.article.linkedImages : 0,
      url: typeof data.article.url === 'string' ? data.article.url : undefined,
    })
  }
  window.addEventListener('message', onMessage)
  const targetOrigin = location.protocol === 'file:' ? '*' : location.origin
  window.postMessage({ type: HANDOFF_CHANNEL, ready: true }, targetOrigin)
  return () => window.removeEventListener('message', onMessage)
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

/** 通过浏览器扩展直接把标题、正文、公式、表格与内嵌图片写入已登录的知乎草稿箱（支持覆盖更新原草稿） */
export function pushZhihuDraftViaExtension(
  payload: { title: string; html: string; draftUrl?: string },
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
      finish(() => reject(new Error(`未检测到 Dadealbit Markdown编辑器专用拓展（v${ZHIHU_EXT_VERSION}）。请安装/更新扩展并刷新编辑器，或使用「一键复制并打开知乎写作页」。`)))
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
          reusedDraft: data.reusedDraft === true,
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
    const cleanDraftUrl = normalizeZhihuDraftUrl(payload.draftUrl)
    window.postMessage(
      { type: DRAFT_CHANNEL, title: payload.title, html: payload.html, ...(cleanDraftUrl ? { draftUrl: cleanDraftUrl } : {}) },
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
