import { docLabel, type Doc } from '../documents'
import { getCloudSyncClient, type CloudSyncConfig } from './cloudClient'
import { callZhihu } from './zhihuClient'

export interface ZhihuKnowledgeEntry {
  url: string
  title: string
  summary: string
  typeLabel: string
  sourceLabel: string
  author?: string
  likeCount?: number
}

const TYPE_LABELS: Record<string, string> = {
  article: '文章',
  answer: '回答',
  pin: '想法',
  question: '提问',
  zvideo: '视频',
}

const cache = new Map<string, ZhihuKnowledgeEntry>()

function safeZhihuUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const parsed = new URL(value.trim())
    const host = parsed.hostname.toLowerCase()
    if (parsed.protocol === 'https:' && (host === 'zhihu.com' || host.endsWith('.zhihu.com'))) {
      return parsed.href
    }
  } catch { /* ignore */ }
  return ''
}

export function rememberZhihuKnowledge(sourceLabel: string, items: readonly Record<string, unknown>[]): void {
  for (const item of items) {
    const url = safeZhihuUrl(item.Url)
    if (!url) continue
    const typeKey = String(item.ContentType || '').toLowerCase()
    const title = typeof item.Title === 'string' && item.Title.trim()
      ? item.Title.trim()
      : typeKey === 'pin' ? '知乎想法' : ''
    const summary = typeof item.Summary === 'string' ? item.Summary.trim() : ''
    if (!title && !summary) continue
    const authorObj = item.Author && typeof item.Author === 'object' ? (item.Author as Record<string, unknown>) : null
    const author = typeof authorObj?.Name === 'string' ? authorObj.Name.trim() : undefined
    const likeCount = typeof item.LikeCount === 'number' && Number.isFinite(item.LikeCount) ? item.LikeCount : undefined
    cache.set(url, {
      url,
      title: title || summary.slice(0, 32),
      summary,
      typeLabel: TYPE_LABELS[typeKey] || '内容',
      sourceLabel,
      author,
      likeCount,
    })
  }
}

export function getCachedZhihuKnowledge(): ZhihuKnowledgeEntry[] {
  return [...cache.values()]
}

export async function loadZhihuKnowledgeOnDemand(
  config: CloudSyncConfig,
  signal?: AbortSignal,
): Promise<{ entries: ZhihuKnowledgeEntry[]; connected: boolean; error?: string }> {
  if (cache.size > 0) {
    return { entries: getCachedZhihuKnowledge(), connected: true }
  }
  const client = getCloudSyncClient(config)
  const { data } = await client.auth.getSession()
  const token = data.session?.access_token
  if (!token) {
    return { entries: [], connected: false, error: '请先使用知乎登录，再检索个人创作与收藏夹知识库。' }
  }
  const status = await callZhihu<{ connected: boolean; expired: boolean; dataAvailable: boolean }>(
    config,
    { action: 'status' },
    token,
    signal,
  )
  if (!status.connected || status.expired || !status.dataAvailable) {
    return {
      entries: [],
      connected: false,
      error: status.expired ? '知乎授权已过期，请在左侧「知乎」栏重新授权。' : '尚未绑定知乎账号，请先在左侧「知乎」栏授权登录。',
    }
  }
  const [contentsRes, collectionsRes] = await Promise.all([
    callZhihu<{ items: Record<string, unknown>[] }>(
      config,
      { action: 'list', kind: 'contents', contentType: 'all', sortField: 'like_count', sortOrder: 'desc' },
      token,
      signal,
    ).catch(() => ({ items: [] })),
    callZhihu<{ items: Record<string, unknown>[] }>(
      config,
      { action: 'list', kind: 'collections' },
      token,
      signal,
    ).catch(() => ({ items: [] })),
  ])
  rememberZhihuKnowledge('我的创作', contentsRes.items)
  rememberZhihuKnowledge('近期收藏', collectionsRes.items)
  return { entries: getCachedZhihuKnowledge(), connected: true }
}

function tokenizeQuery(query: string): string[] {
  const clean = query.toLowerCase().trim()
  if (!clean) return []
  const parts = clean.split(/[\s,，。；;、?!？！()（）[\]【】《》"“”':：/+-]+/).filter(Boolean)
  const tokens = new Set<string>()
  for (const part of parts) {
    if (part.length >= 2) tokens.add(part)
    // Add 2-char CJK bigrams so natural Chinese questions match titles cleanly
    if (/^[\u4e00-\u9fff]{3,}$/.test(part)) {
      for (let i = 0; i <= part.length - 2; i++) {
        tokens.add(part.slice(i, i + 2))
      }
    }
  }
  return [...tokens]
}

export function searchZhihuKnowledge(
  query: string,
  entries: readonly ZhihuKnowledgeEntry[],
  limit = 6,
): ZhihuKnowledgeEntry[] {
  const tokens = tokenizeQuery(query)
  if (!tokens.length) {
    return [...entries]
      .sort((a, b) => (b.likeCount ?? 0) - (a.likeCount ?? 0))
      .slice(0, limit)
  }
  const scored: { entry: ZhihuKnowledgeEntry; score: number }[] = []
  for (const entry of entries) {
    const titleLow = entry.title.toLowerCase()
    const summaryLow = entry.summary.toLowerCase()
    const authorLow = (entry.author || '').toLowerCase()
    const sourceLow = entry.sourceLabel.toLowerCase()
    let score = 0
    for (const token of tokens) {
      if (titleLow.includes(token)) score += 4
      if (summaryLow.includes(token)) score += 1.5
      if (authorLow.includes(token) || sourceLow.includes(token)) score += 2
    }
    if (score > 0) scored.push({ entry, score })
  }
  return scored
    .sort((a, b) => b.score - a.score || (b.entry.likeCount ?? 0) - (a.entry.likeCount ?? 0))
    .slice(0, limit)
    .map((item) => item.entry)
}

export function buildAiZhihuDigestPrompt(heading: string, entries: readonly ZhihuKnowledgeEntry[]): string {
  const slice = entries.slice(0, 18)
  const lines = [
    `以下是来自「${heading}」的 ${slice.length} 篇知乎内容标题与摘要，请帮我：`,
    '1. 按主题脉络提炼一份清晰的综述大纲（带逻辑分层与核心结论）；',
    '2. 标出值得优先精读或互相印证的关键篇目与公式/概念线索；',
    '3. 给出可直接放进 Markdown 笔记的读书框架。',
    '',
  ]
  slice.forEach((entry, idx) => {
    const meta = [entry.typeLabel, entry.author, entry.likeCount ? `赞 ${entry.likeCount}` : '']
      .filter(Boolean)
      .join(' · ')
    lines.push(`${idx + 1}. 《${entry.title}》${meta ? `（${meta}）` : ''} — ${entry.url}`)
    if (entry.summary) lines.push(`   摘要：${entry.summary.replace(/\s+/g, ' ').slice(0, 220)}`)
  })
  return lines.join('\n')
}

function shiftMarkdownHeadings(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  let inFence = false
  let fenceChar = ''
  return lines
    .map((line) => {
      const fence = /^\s*(`{3,}|~{3,})/.exec(line)
      if (fence) {
        const ch = fence[1][0]
        if (!inFence) {
          inFence = true
          fenceChar = ch
        } else if (ch === fenceChar) {
          inFence = false
        }
        return line
      }
      if (inFence) return line
      const heading = /^(#{1,5})(\s+.*)$/.exec(line)
      if (heading) return `${heading[1]}#${heading[2]}`
      return line
    })
    .join('\n')
    .trim()
}

export function mergeFolderDocsToBook(
  folderName: string,
  docs: readonly Doc[],
): { title: string; markdown: string; chapterCount: number } {
  const chapters = docs.filter((doc) => {
    if (doc.trashedAt) return false
    const label = docLabel(doc)
    // Skip previously merged book or directory-only index docs to avoid recursive duplication
    if (label.endsWith('· 合集') || label.endsWith('· 知乎收藏夹目录')) return false
    return Boolean(doc.md.trim())
  })
  const ordered = [...chapters].reverse()
  const bookTitle = `${folderName} · 合集`
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const sections: string[] = [
    `> 由文件夹「${folderName}」自动合订 · 共 ${ordered.length} 篇 · 生成于 ${stamp}（已开启自动目录与统一公式编号，可直接导出 Word / PDF / 离线电子书）`,
  ]
  for (const doc of ordered) {
    const title = docLabel(doc)
    const parts: string[] = [`# ${title}`]
    if (doc.zhihuSource?.url) {
      const stats = [
        doc.zhihuSource.author ? `作者：${doc.zhihuSource.author}` : '',
        typeof doc.zhihuSource.likeCount === 'number' ? `赞 ${doc.zhihuSource.likeCount}` : '',
        `[知乎原文](${doc.zhihuSource.url})`,
      ]
        .filter(Boolean)
        .join(' · ')
      parts.push(`> ${stats}`)
    }
    const body = shiftMarkdownHeadings(doc.md)
    if (body) parts.push(body)
    sections.push(parts.join('\n\n'))
  }
  return {
    title: bookTitle,
    markdown: sections.join('\n\n---\n\n') + '\n',
    chapterCount: ordered.length,
  }
}

export interface PinDraftEntry {
  url: string
  summary: string
  dateText?: string
  createdAt?: number
  likeCount?: number
}

export function buildPinsEssayMarkdown(pins: readonly PinDraftEntry[]): string {
  const ordered = [...pins].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const lines: string[] = [
    `> 由 ${ordered.length} 条知乎想法按时间脉络整理于 ${stamp}（可继续补充过渡段落，或选中全文交给「AI 学术助手」润色扩写为专栏长文）`,
    '',
  ]
  ordered.forEach((pin, idx) => {
    const label = pin.dateText ? `${pin.dateText} · 随记 ${idx + 1}` : `随记 ${idx + 1}`
    lines.push(`## ${label}`, '')
    lines.push(pin.summary.trim() || '（无文字摘要）', '')
    const meta = [
      typeof pin.likeCount === 'number' ? `赞 ${pin.likeCount}` : '',
      pin.url ? `[查看原想法](${pin.url})` : '',
    ]
      .filter(Boolean)
      .join(' · ')
    if (meta) lines.push(`> ${meta}`, '')
  })
  return lines.join('\n').trimEnd() + '\n'
}

export interface PortfolioProfile {
  displayName: string
  headline?: string
  profileUrl?: string
}

export interface PortfolioContent {
  title: string
  url: string
  typeLabel: string
  summary?: string
  likeCount?: number
  favoriteCount?: number
  dateText?: string
}

export interface PortfolioFavlist {
  title: string
  url?: string
  description?: string
}

export function buildZhihuPortfolioMarkdown(
  profile: PortfolioProfile,
  creations: readonly PortfolioContent[],
  favlists: readonly PortfolioFavlist[],
): { title: string; markdown: string } {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  let totalLikes = 0
  let totalFavs = 0
  for (const item of creations) {
    if (typeof item.likeCount === 'number') totalLikes += item.likeCount
    if (typeof item.favoriteCount === 'number') totalFavs += item.favoriteCount
  }
  const top = [...creations]
    .sort((a, b) => (b.likeCount ?? 0) - (a.likeCount ?? 0))
    .slice(0, 10)
  const title = `${profile.displayName || '知乎创作者'} · 知乎作品集`
  const lines: string[] = []
  const bioParts = [
    profile.headline?.trim() || '',
    profile.profileUrl ? `[访问知乎主页](${profile.profileUrl})` : '',
    `更新于 ${stamp}`,
  ].filter(Boolean)
  if (bioParts.length) lines.push(`> ${bioParts.join(' · ')}`, '')
  lines.push(
    '## 创作概览',
    '',
    '| 公开创作 | 累计获赞 | 累计收藏 | 公开收藏夹 |',
    '| :---: | :---: | :---: | :---: |',
    `| ${creations.length} 篇 | ${totalLikes} | ${totalFavs} | ${favlists.length} 个 |`,
    '',
  )
  if (top.length) {
    lines.push('## 高赞代表作', '')
    top.forEach((item, idx) => {
      const safeTitle = item.title.replace(/[\r\n\[\]]/g, ' ').trim() || item.url
      const meta = [
        item.typeLabel,
        item.dateText,
        typeof item.likeCount === 'number' ? `赞 ${item.likeCount}` : '',
        typeof item.favoriteCount === 'number' ? `藏 ${item.favoriteCount}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      lines.push(`${idx + 1}. [${safeTitle}](${item.url})${meta ? ` — *${meta}*` : ''}`)
      if (item.summary) lines.push(`   > ${item.summary.replace(/\s+/g, ' ').slice(0, 180)}`)
      lines.push('')
    })
  }
  if (favlists.length) {
    lines.push('## 公开收藏夹与专题导航', '')
    favlists.forEach((fav) => {
      const safeName = fav.title.replace(/[\r\n\[\]]/g, ' ').trim() || '公开收藏夹'
      const linkPart = fav.url ? `[${safeName}](${fav.url})` : `**${safeName}**`
      lines.push(`- ${linkPart}${fav.description ? ` — ${fav.description.replace(/\s+/g, ' ').trim()}` : ''}`)
    })
    lines.push('')
  }
  return { title, markdown: lines.join('\n').trimEnd() + '\n' }
}

export interface CrossFavlistHit {
  favlistToken: string
  favlistTitle: string
  favlistUrl?: string
  item: Record<string, unknown>
}

export async function indexAllPublicFavlists(
  config: CloudSyncConfig,
  accessToken: string,
  favlists: readonly { token: string; title: string; url?: string }[],
  signal: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<CrossFavlistHit[]> {
  const queue = favlists.slice(0, 18)
  const hits: CrossFavlistHit[] = []
  let cursor = 0
  let finished = 0
  const workers = Math.min(3, queue.length)
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (cursor < queue.length) {
        if (signal.aborted) return
        const fav = queue[cursor++]
        try {
          const page = await callZhihu<{ items: Record<string, unknown>[] }>(
            config,
            { action: 'list', kind: 'favlist_contents', favlistUrlToken: fav.token },
            accessToken,
            signal,
          )
          if (signal.aborted) return
          const items = Array.isArray(page.items) ? page.items : []
          rememberZhihuKnowledge(`收藏夹 · ${fav.title}`, items)
          for (const item of items) {
            hits.push({ favlistToken: fav.token, favlistTitle: fav.title, favlistUrl: fav.url, item })
          }
        } catch { /* skip single favlist failure gracefully */ }
        finished++
        onProgress?.(finished, queue.length)
      }
    }),
  )
  return hits
}
