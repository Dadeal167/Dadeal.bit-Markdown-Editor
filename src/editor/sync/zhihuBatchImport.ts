import type { ZhihuImportedArticle } from '../zhihuImport'

const CHANNEL = 'dadealbit.zhihu-import.v1'
export const MAX_ZHIHU_BATCH_URLS = 30

export function supportsZhihuBatchImport(version?: string): boolean {
  if (!version) return false
  const parts = version.split('.').map((n) => Number.parseInt(n, 10))
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return false
  return parts[0] > 2 || (parts[0] === 2 && parts[1] >= 3)
}

export interface BatchProgressEvent {
  index: number
  total: number
  url: string
  message: string
}

export interface BatchItemResultEvent {
  index: number
  total: number
  url: string
  article: ZhihuImportedArticle
}

export interface BatchItemErrorEvent {
  index: number
  total: number
  url: string
  message: string
  needsAttention?: boolean
}

export interface BatchImportSummary {
  total: number
  succeeded: number
  failed: number
  paused: boolean
  pauseReason?: string
}

export interface BatchImportCallbacks {
  onProgress?: (event: BatchProgressEvent) => void
  onItemResult?: (event: BatchItemResultEvent) => void
  onItemError?: (event: BatchItemErrorEvent) => void
}

function readImportedArticle(data: Record<string, unknown>): ZhihuImportedArticle | undefined {
  if (
    typeof data.title !== 'string' ||
    typeof data.markdown !== 'string' ||
    !data.markdown.trim() ||
    data.markdown.length > 21 * 1024 * 1024 ||
    data.markdown.includes('\u0000')
  ) {
    return undefined
  }
  const linkedImages =
    typeof data.linkedImages === 'number' && Number.isSafeInteger(data.linkedImages) && data.linkedImages > 0
      ? data.linkedImages
      : 0
  return {
    title: data.title.trim().slice(0, 200) || '知乎文档',
    markdown: data.markdown,
    linkedImages,
  }
}

export function requestZhihuBatchArticles(
  urls: string[],
  signal: AbortSignal,
  callbacks: BatchImportCallbacks = {},
): Promise<BatchImportSummary> {
  const uniqueUrls = [...new Set(urls)].slice(0, MAX_ZHIHU_BATCH_URLS)
  return new Promise<BatchImportSummary>((resolve, reject) => {
    if (!uniqueUrls.length) {
      resolve({ total: 0, succeeded: 0, failed: 0, paused: false })
      return
    }
    if (signal.aborted) {
      reject(signal.reason)
      return
    }

    const channel = new MessageChannel()
    const port = channel.port1
    const isLocal = location.protocol === 'file:'
    let settled = false
    let succeeded = 0
    let failed = 0

    const resetTimer = (ms: number, message: string) => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        port.postMessage({ type: 'cancel' })
        finish(() => reject(new Error(message)))
      }, ms)
    }

    let timer = window.setTimeout(() => {
      port.postMessage({ type: 'cancel' })
      finish(() =>
        reject(
          new Error(
            '未检测到支持批量导入的浏览器扩展（需 v2.3.0 及以上）。请安装/更新扩展后刷新编辑器重试。',
          ),
        ),
      )
    }, 4000)

    function finish(settle: () => void) {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      port.close()
      settle()
    }

    function onAbort() {
      port.postMessage({ type: 'cancel' })
      finish(() =>
        resolve({
          total: uniqueUrls.length,
          succeeded,
          failed,
          paused: true,
          pauseReason: '已手动停止剩余导入。',
        }),
      )
    }

    signal.addEventListener('abort', onAbort, { once: true })

    port.onmessage = ({ data }) => {
      if (!data || typeof data !== 'object') return
      const packet = data as Record<string, unknown>
      if (packet.type === 'ready') {
        resetTimer(48000, '批量导入等待知乎正文超时。请检查刚打开的知乎页面后重试。')
        return
      }
      if (packet.type === 'progress') {
        resetTimer(48000, '批量导入等待知乎正文超时。请检查刚打开的知乎页面后重试。')
        callbacks.onProgress?.({
          index: typeof packet.index === 'number' ? packet.index : 0,
          total: typeof packet.total === 'number' ? packet.total : uniqueUrls.length,
          url: typeof packet.url === 'string' ? packet.url : '',
          message: typeof packet.message === 'string' ? packet.message : '正在读取知乎正文…',
        })
        return
      }
      if (packet.type === 'item_result') {
        resetTimer(48000, '批量导入等待知乎正文超时。请检查刚打开的知乎页面后重试。')
        const article = readImportedArticle(packet)
        const itemUrl = typeof packet.url === 'string' ? packet.url : ''
        const idx = typeof packet.index === 'number' ? packet.index : succeeded + failed
        const tot = typeof packet.total === 'number' ? packet.total : uniqueUrls.length
        if (article) {
          succeeded++
          callbacks.onItemResult?.({ index: idx, total: tot, url: itemUrl, article })
        } else {
          failed++
          callbacks.onItemError?.({ index: idx, total: tot, url: itemUrl, message: '提取结果格式无法识别。' })
        }
        return
      }
      if (packet.type === 'item_error') {
        resetTimer(48000, '批量导入等待知乎正文超时。请检查刚打开的知乎页面后重试。')
        failed++
        callbacks.onItemError?.({
          index: typeof packet.index === 'number' ? packet.index : succeeded + failed - 1,
          total: typeof packet.total === 'number' ? packet.total : uniqueUrls.length,
          url: typeof packet.url === 'string' ? packet.url : '',
          message: typeof packet.message === 'string' ? packet.message : '无法读取该篇知乎内容。',
          needsAttention: packet.needsAttention === true,
        })
        return
      }
      if (packet.type === 'batch_done') {
        finish(() =>
          resolve({
            total: typeof packet.total === 'number' ? packet.total : uniqueUrls.length,
            succeeded: typeof packet.succeeded === 'number' ? packet.succeeded : succeeded,
            failed: typeof packet.failed === 'number' ? packet.failed : failed,
            paused: packet.paused === true,
            pauseReason: typeof packet.pauseReason === 'string' && packet.pauseReason ? packet.pauseReason : undefined,
          }),
        )
        return
      }
      if (packet.type === 'error') {
        finish(() =>
          reject(
            new Error(
              typeof packet.message === 'string'
                ? packet.message
                : '扩展未支持批量导入，请更新至 v2.3.0 后刷新编辑器重试。',
            ),
          ),
        )
      }
    }

    window.postMessage(
      { type: CHANNEL, urls: uniqueUrls },
      isLocal ? '*' : location.origin,
      [channel.port2],
    )
  })
}

export interface IndexEntry {
  title: string
  url: string
  typeLabel: string
  author?: string
  summary?: string
  dateText?: string
  likes?: string
}

export function buildZhihuCollectionMarkdown(
  heading: string,
  entries: IndexEntry[],
  sourceUrl?: string,
): string {
  const lines: string[] = [`# ${heading}`, '']
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  lines.push(
    sourceUrl
      ? `> 共收录 ${entries.length} 条公开内容 · 整理于 ${stamp} · [在知乎打开](${sourceUrl})`
      : `> 共收录 ${entries.length} 条公开内容 · 整理于 ${stamp}`,
    '',
  )
  entries.forEach((entry, idx) => {
    const safeTitle = entry.title.replace(/[\r\n\[\]]/g, ' ').trim() || entry.url
    const meta = [entry.typeLabel, entry.author, entry.dateText, entry.likes ? `赞 ${entry.likes}` : '']
      .filter(Boolean)
      .join(' · ')
    lines.push(`${idx + 1}. [${safeTitle}](${entry.url})${meta ? ` — *${meta}*` : ''}`)
    if (entry.summary) {
      const cleanSummary = entry.summary.replace(/\s+/g, ' ').trim()
      if (cleanSummary) lines.push(`   > ${cleanSummary}`)
    }
    lines.push('')
  })
  return lines.join('\n').trimEnd() + '\n'
}

export function formatZhihuFolderName(prefix: string, name?: string): string {
  const base = name?.trim() ? `${prefix} · ${name.trim()}` : prefix
  return base.slice(0, 42)
}
