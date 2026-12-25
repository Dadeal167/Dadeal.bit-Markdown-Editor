import { docLabel, type Doc } from '../documents'
import { getCloudSyncClient, type CloudSyncConfig } from './cloudClient'
import { callZhihu, fetchZhihuListPages } from './zhihuClient'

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
  const contentsRes = await fetchZhihuListPages<Record<string, unknown>>(
    config,
    { kind: 'contents', contentType: 'all', sortField: 'like_count', sortOrder: 'desc' },
    token,
    { signal, maxPages: 6, limit: 50 },
  ).catch(() => ({ items: [] as Record<string, unknown>[] }))
  const collectionsRes = await callZhihu<{ items?: Record<string, unknown>[] }>(
    config,
    { action: 'list', kind: 'collections', limit: 50 },
    token,
    signal,
  ).catch(() => ({ items: [] as Record<string, unknown>[] }))
  rememberZhihuKnowledge('我的创作', contentsRes.items)
  rememberZhihuKnowledge('近期收藏', Array.isArray(collectionsRes.items) ? collectionsRes.items : [])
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

export interface CrossFavlistIndexResult {
  hits: CrossFavlistHit[]
  failedFavlists: number
}

export async function indexAllPublicFavlists(
  config: CloudSyncConfig,
  accessToken: string,
  favlists: readonly { token: string; title: string; url?: string }[],
  signal: AbortSignal,
  onProgress?: (done: number, total: number, itemCount: number) => void,
): Promise<CrossFavlistIndexResult> {
  const queue = favlists.slice(0, 50)
  const hits: CrossFavlistHit[] = []
  let finished = 0
  let failedFavlists = 0
  for (const fav of queue) {
    if (signal.aborted) break
    try {
      const page = await fetchZhihuListPages<Record<string, unknown>>(
        config,
        { kind: 'favlist_contents', favlistUrlToken: fav.token },
        accessToken,
        { signal, maxPages: 10, limit: 50 },
      )
      if (signal.aborted) break
      rememberZhihuKnowledge(`收藏夹 · ${fav.title}`, page.items)
      for (const item of page.items) {
        hits.push({ favlistToken: fav.token, favlistTitle: fav.title, favlistUrl: fav.url, item })
      }
      if (page.truncatedByError) failedFavlists++
    } catch {
      if (signal.aborted) break
      failedFavlists++
    }
    finished++
    onProgress?.(finished, queue.length, hits.length)
  }
  return { hits, failedFavlists }
}

export type ReviewPeriod = 'all' | 'year' | '90d'

export interface WritingReviewMonth {
  label: string
  count: number
}

export interface WritingReviewHighlight {
  title: string
  metric: string
  source: 'zhihu' | 'local'
}

export interface WritingReviewData {
  displayName: string
  headline?: string
  period: ReviewPeriod
  periodLabel: string
  docCount: number
  totalWords: number
  formulaCount: number
  zhihuCount: number
  zhihuLikes: number
  zhihuFavs: number
  folderCount: number
  monthly: WritingReviewMonth[]
  tags: string[]
  highlights: WritingReviewHighlight[]
}

const REVIEW_TOPIC_RULES: readonly { label: string; re: RegExp }[] = [
  { label: '数学分析', re: /数学分析|微积分|级数|积分|测度|实分析|复分析|微分|泛函|拓扑/i },
  { label: '线性代数', re: /线性代数|矩阵|特征值|向量|张量|群论|代数/i },
  { label: '概率统计', re: /概率|统计|随机|贝叶斯|分布|马尔可夫|信息论/i },
  { label: '物理力学', re: /物理|量子|力学|电磁|热力学|相对论|光学|拉格朗日|哈密顿/i },
  { label: 'AI 与算法', re: /算法|神经网络|transformer|深度学习|机器学习|优化|大模型|ai|数据结构/i },
  { label: '程序开发', re: /typescript|javascript|python|rust|c\+\+|react|代码|前端|后端|工程/i },
  { label: '考研 / 笔记', re: /考研|习题|真题|错题|讲义|笔记|复盘|总结|证明/i },
]

export function countMarkdownFormulas(markdown: string): number {
  const withoutCode = markdown.replace(/```[\s\S]*?```|`[^`\n]+`/g, '')
  const blockMatches = withoutCode.match(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g) ?? []
  const strippedBlocks = withoutCode.replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g, '')
  const inlineMatches = strippedBlocks.match(/(?<!\\)\$(?!\s)[^$\n]+?(?<!\s)\$|\\\(.+?\\\)/g) ?? []
  return blockMatches.length + inlineMatches.length
}

export function countReadableWords(markdown: string): number {
  const plain = markdown
    .replace(/data:[^;\s]+;base64,[A-Za-z0-9+/=]+/g, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~\[\]()]/g, ' ')
    .trim()
  if (!plain) return 0
  const cjk = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length
  const latin = (plain.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length
  return cjk + latin
}

export function computeWritingReviewData(
  opts: {
    displayName?: string
    headline?: string
    period: ReviewPeriod
    localDocs: readonly Doc[]
    folderNames?: readonly string[]
    zhihuItems?: readonly { title: string; summary?: string; likeCount?: number; favoriteCount?: number; createdAt?: number }[]
  },
): WritingReviewData {
  const now = Date.now()
  const cutoff =
    opts.period === '90d'
      ? now - 90 * 86_400_000
      : opts.period === 'year'
        ? now - 365 * 86_400_000
        : 0
  const periodLabel = opts.period === '90d' ? '近 90 天复盘' : opts.period === 'year' ? '近一年复盘' : '累计创作复盘'

  const activeDocs = opts.localDocs.filter((d) => !d.trashedAt && (!cutoff || d.at >= cutoff))
  const zhihuList = (opts.zhihuItems ?? []).filter((item) => {
    if (!cutoff || !item.createdAt) return true
    const ms = item.createdAt < 1e12 ? item.createdAt * 1000 : item.createdAt
    return ms >= cutoff
  })

  let totalWords = 0
  let formulaCount = 0
  const corpus: string[] = []
  const localRanked: { title: string; words: number; formulas: number }[] = []

  for (const doc of activeDocs) {
    const words = countReadableWords(doc.md)
    const formulas = countMarkdownFormulas(doc.md)
    totalWords += words
    formulaCount += formulas
    corpus.push(doc.title, doc.md.slice(0, 600))
    localRanked.push({ title: docLabel(doc), words, formulas })
  }

  let zhihuLikes = 0
  let zhihuFavs = 0
  for (const item of zhihuList) {
    if (typeof item.likeCount === 'number') zhihuLikes += item.likeCount
    if (typeof item.favoriteCount === 'number') zhihuFavs += item.favoriteCount
    corpus.push(item.title, item.summary ?? '')
  }

  // Build 6-month activity trend (latest 6 months including current)
  const ref = new Date(now)
  const buckets: { key: string; label: string; count: number }[] = []
  for (let i = 5; i >= 0; i--) {
    const d = new Date(ref.getFullYear(), ref.getMonth() - i, 1)
    buckets.push({
      key: `${d.getFullYear()}-${d.getMonth()}`,
      label: `${d.getMonth() + 1}月`,
      count: 0,
    })
  }
  const bucketMap = new Map(buckets.map((b) => [b.key, b]))
  const bumpTime = (tsMs: number) => {
    const d = new Date(tsMs)
    const hit = bucketMap.get(`${d.getFullYear()}-${d.getMonth()}`)
    if (hit) hit.count += 1
  }
  activeDocs.forEach((d) => bumpTime(d.at))
  zhihuList.forEach((item) => {
    if (item.createdAt) bumpTime(item.createdAt < 1e12 ? item.createdAt * 1000 : item.createdAt)
  })

  // Extract top domain & folder tags
  const joinedCorpus = corpus.join(' ')
  const tagScores: { label: string; score: number }[] = []
  for (const rule of REVIEW_TOPIC_RULES) {
    const matches = joinedCorpus.match(new RegExp(rule.re.source, 'gi'))
    if (matches?.length) tagScores.push({ label: rule.label, score: matches.length })
  }
  tagScores.sort((a, b) => b.score - a.score)
  const tags: string[] = tagScores.slice(0, 4).map((t) => t.label)
  for (const fname of opts.folderNames ?? []) {
    const clean = fname.replace(/^知乎(?:收藏|创作)\s*[·•]\s*/, '').trim()
    if (clean && !tags.includes(clean) && tags.length < 6) tags.push(clean)
  }
  if (!tags.length) tags.push('Markdown 写作', '公式笔记')

  // Top 3 highlights (prefer Zhihu likes if available, otherwise local formula/word richness)
  const highlights: WritingReviewHighlight[] = []
  if (zhihuList.length) {
    [...zhihuList]
      .sort((a, b) => (b.likeCount ?? 0) - (a.likeCount ?? 0))
      .slice(0, 3)
      .forEach((item) => {
        highlights.push({
          title: item.title || '知乎创作',
          metric: `赞 ${item.likeCount ?? 0}`,
          source: 'zhihu',
        })
      })
  } else {
    localRanked
      .sort((a, b) => (b.words + b.formulas * 35) - (a.words + a.formulas * 35))
      .slice(0, 3)
      .forEach((item) => {
        highlights.push({
          title: item.title,
          metric: item.formulas > 0 ? `${item.words} 字 · ${item.formulas} 公式` : `${item.words} 字`,
          source: 'local',
        })
      })
  }

  return {
    displayName: opts.displayName?.trim() || 'Dadealbit 创作者',
    headline: opts.headline?.trim(),
    period: opts.period,
    periodLabel,
    docCount: activeDocs.length,
    totalWords,
    formulaCount,
    zhihuCount: zhihuList.length,
    zhihuLikes,
    zhihuFavs,
    folderCount: (opts.folderNames ?? []).length,
    monthly: buckets.map(({ label, count }) => ({ label, count })),
    tags,
    highlights,
  }
}
