import MarkdownIt from 'markdown-it'
import type { Session } from '@supabase/supabase-js'
import { docLabel, type Doc } from '../documents'
import { buildStandaloneHtml, renderMathml } from '../editorActions'
import { getCloudSyncClient, type CloudSyncConfig } from './cloudClient'
import { publishShare, shareUrl, type DocumentShare } from './cloudShares'

export interface ShareAuthorMeta {
  name: string
  headline: string
  avatarUrl: string
  profileUrl: string
}

const mdParser = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false,
  typographer: false,
})

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function safeHttpsUrl(value: unknown, allowedHostSuffix?: string): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const parsed = new URL(value.trim())
    if (parsed.protocol !== 'https:') return ''
    if (allowedHostSuffix) {
      const host = parsed.hostname.toLowerCase()
      if (host !== allowedHostSuffix && !host.endsWith('.' + allowedHostSuffix)) return ''
    }
    return parsed.href
  } catch {
    return ''
  }
}

export function resolveShareAuthorFromUser(user: Session['user']): ShareAuthorMeta | null {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>
  const isZhihu = Boolean(user.email?.endsWith('@login.dadealbit.invalid')) || meta.provider === 'zhihu' || Boolean(meta.zhihu_name)
  if (!isZhihu) return null
  const name = (typeof meta.zhihu_name === 'string' && meta.zhihu_name.trim()) ||
    (typeof meta.full_name === 'string' && meta.full_name.trim()) || ''
  if (!name) return null
  return {
    name: name.slice(0, 80),
    headline: typeof meta.zhihu_headline === 'string' ? meta.zhihu_headline.trim().slice(0, 160) : '',
    avatarUrl: safeHttpsUrl(meta.zhihu_avatar_url, 'zhimg.com'),
    profileUrl: safeHttpsUrl(meta.zhihu_url, 'zhihu.com'),
  }
}

export function renderMarkdownToStandaloneBody(markdown: string): string {
  const source = markdown.replace(/\r\n?/g, '\n')
  const codeTokens: string[] = []
  const mathTokens: string[] = []

  // 1. Protect fenced code blocks & inline code from math scanning
  let protectedMd = source.replace(/(^|\n)(```[\s\S]*?\n```|~~~[\s\S]*?\n~~~)/g, (m) => {
    const idx = codeTokens.push(m) - 1
    return `\uE000CODEBLOCK${idx}\uE001`
  })
  protectedMd = protectedMd.replace(/`[^`\n]+`/g, (m) => {
    const idx = codeTokens.push(m) - 1
    return `\uE000CODEINLINE${idx}\uE001`
  })

  // 2. Extract display math $$...$$ and \[...\]
  const pushMath = (tex: string, display: boolean) => {
    const clean = tex.trim()
    if (!clean) return ''
    const rendered = renderMathml(clean, display)
    const html = display
      ? `<div data-math-block="1" data-latex="${escapeHtml(clean)}" style="text-align:center;margin:1em 0;overflow-x:auto">${rendered}</div>`
      : `<span data-latex="${escapeHtml(clean)}">${rendered}</span>`
    const idx = mathTokens.push(html) - 1
    return display ? `\n\nDADEALBITMATHBLOCK${idx}END\n\n` : `DADEALBITMATHINLINE${idx}END`
  }

  protectedMd = protectedMd.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) => pushMath(tex, true))
  protectedMd = protectedMd.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex: string) => pushMath(tex, true))
  protectedMd = protectedMd.replace(/\\\((.+?)\\\)/g, (_m, tex: string) => pushMath(tex, false))
  protectedMd = protectedMd.replace(/(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_m, tex: string) => {
    if (/^\d+(?:[.,]\d+)?$/.test(tex.trim())) return `$${tex}$`
    return pushMath(tex, false)
  })

  // 3. Restore code blocks before markdown-it parses
  protectedMd = protectedMd.replace(/\uE000CODE(?:BLOCK|INLINE)(\d+)\uE001/g, (_m, i: string) => codeTokens[Number(i)] ?? '')

  // 4. Render Markdown -> HTML and splice MathML tokens back in
  let html = mdParser.render(protectedMd)
  html = html.replace(/<p>DADEALBITMATHBLOCK(\d+)END<\/p>/g, (_m, i: string) => mathTokens[Number(i)] ?? '')
  html = html.replace(/DADEALBITMATH(?:BLOCK|INLINE)(\d+)END/g, (_m, i: string) => mathTokens[Number(i)] ?? '')
  return html
}

export function buildSeriesShareHtml(
  folderName: string,
  docs: readonly Doc[],
  author?: ShareAuthorMeta | null,
): { title: string; html: string; chapterCount: number } {
  const ordered = docs
    .filter((doc) => !doc.trashedAt && (doc.md.trim() || doc.title.trim()))
    .sort((a, b) => a.at - b.at)
    .slice(0, 60)

  const cleanFolder = folderName.trim() || '系列讲义'
  const title = `${cleanFolder} · 系列专栏`

  const authorTag = author
    ? `<div data-dadealbit-author="1" data-name="${escapeHtml(author.name)}" data-headline="${escapeHtml(author.headline)}" data-avatar="${escapeHtml(author.avatarUrl)}" data-profile="${escapeHtml(author.profileUrl)}" hidden></div>`
    : ''
  const seriesTag = `<div data-dadealbit-series="1" data-series-title="${escapeHtml(cleanFolder)}" data-series-count="${ordered.length}" hidden></div>`

  const sections = ordered.map((doc, idx) => {
    const chTitle = docLabel(doc)
    const sourceLine = doc.zhihuSource?.url
      ? `<blockquote>来源：${[
          doc.zhihuSource.contentType === 'answer' ? '知乎回答' : '知乎专栏',
          typeof doc.zhihuSource.likeCount === 'number' ? `赞 ${doc.zhihuSource.likeCount}` : '',
          `<a href="${escapeHtml(doc.zhihuSource.url)}" target="_blank" rel="noopener noreferrer">知乎原文</a>`,
        ].filter(Boolean).join(' · ')}</blockquote>`
      : ''
    const bodyHtml = renderMarkdownToStandaloneBody(doc.md)
    const hasLeadingH1 = /^\s*<h1[\s>]/i.test(bodyHtml)
    return `<section data-dadealbit-chapter="1" data-chapter-id="ch-${idx}" data-chapter-title="${escapeHtml(chTitle)}">${hasLeadingH1 ? '' : `<h1>${escapeHtml(chTitle)}</h1>`}${sourceLine}${bodyHtml}</section>`
  })

  const fullBody = `${authorTag}${seriesTag}<article data-series-root="1">${sections.join('\n')}</article>`
  return {
    title,
    html: buildStandaloneHtml(title, fullBody),
    chapterCount: ordered.length,
  }
}

export async function publishFolderSeries(
  config: CloudSyncConfig,
  folder: { id: string; name: string },
  docs: readonly Doc[],
): Promise<{ share: DocumentShare; url: string; chapterCount: number }> {
  const client = getCloudSyncClient(config)
  const { data } = await client.auth.getSession()
  const session = data.session
  if (!session?.user) {
    throw new Error('请先在「云端文档」登录账号后再发布公开系列专栏。')
  }
  const author = resolveShareAuthorFromUser(session.user)
  const built = buildSeriesShareHtml(folder.name, docs, author)
  if (!built.chapterCount) {
    throw new Error('该文件夹暂无可发布的正文文档。')
  }
  const share = await publishShare(client, `series:${folder.id}`, built.title, built.html)
  return { share, url: shareUrl(share.token), chapterCount: built.chapterCount }
}
