import { useEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { cloudConfig } from './cloudConfig'
import { CopyButton } from './CopyButton'
import './cloudSync.css'

const SHARE_THEME_KEY = 'dadealbit-share-theme'
const SHARE_TOC_CSS = `<style data-share-toc>
html{scroll-behavior:smooth}
h1[id],h2[id],h3[id]{scroll-margin-top:20px}
.zh-share-toc{position:fixed;top:14px;right:16px;z-index:20;max-width:min(264px,calc(100vw - 32px));font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:13px;line-height:1.45}
.zh-share-toc summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:1px solid #d5dbe6;background:rgba(255,255,255,.94);color:#1f2937;box-shadow:0 4px 14px rgba(15,23,42,.08);user-select:none}
.zh-share-toc summary::-webkit-details-marker{display:none}
.zh-share-toc[open]{background:rgba(255,255,255,.97);border:1px solid #d5dbe6;border-radius:10px;padding:8px 10px 10px;box-shadow:0 10px 28px rgba(15,23,42,.14)}
.zh-share-toc[open] summary{border:0;background:transparent;box-shadow:none;padding:2px 4px 6px;font-weight:600;width:100%}
.zh-share-toc nav{display:grid;gap:2px;max-height:min(62vh,420px);overflow:auto;margin-top:2px}
.zh-share-toc__item{display:block;padding:4px 6px;border-radius:5px;color:#374151;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.zh-share-toc__item:hover{background:#eef3ff;color:#294eb5}
.zh-share-toc__l2{padding-left:14px}
.zh-share-toc__l3{padding-left:24px;font-size:12px;color:#6b7280}
@media print{.zh-share-toc{display:none!important}}
</style>`
const SHARE_DARK_CSS = `<style data-share-dark>
html,body{background:#161920!important;color:#e5e9f2!important}
a{color:#7da6ff!important}
blockquote{color:#9ba7be!important;border-left-color:#3a4356!important}
pre,code{background:#202531!important;color:#dce4f5!important}
table,td,th{border-color:#2f384a!important}
th{background:#212735!important}
hr,.document-contents,.document-footnotes,.document-bibliography{border-color:#2f384a!important}
figcaption,table>caption{color:#98a4bc!important}
[data-scholar-statement]{border-inline-start-color:#6b8cff!important;background:rgba(91,140,255,.06)!important}
.zh-share-toc summary{background:rgba(28,32,42,.94)!important;border-color:#343e52!important;color:#e5e9f2!important}
.zh-share-toc[open]{background:rgba(28,32,42,.97)!important;border-color:#343e52!important}
.zh-share-toc__item{color:#cfd8e8!important}
.zh-share-toc__item:hover{background:#2a3347!important;color:#8ab4ff!important}
.zh-share-toc__l3{color:#9aa7c0!important}
@media print{html,body{background:#fff!important;color:#191b1f!important}pre,code{background:#f6f6f6!important;color:#191b1f!important}th{background:#f0f2f6!important}}
</style>`

function loadInitialShareDark(): boolean {
  try {
    const saved = localStorage.getItem(SHARE_THEME_KEY)
    if (saved === 'dark') return true
    if (saved === 'light') return false
  } catch { /* ignore */ }
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

function injectShareDark(html: string): string {
  return html.includes('</head>') ? html.replace('</head>', `${SHARE_DARK_CSS}</head>`) : `${SHARE_DARK_CSS}${html}`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VIEW_POLICY = "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"

interface ShareAuthor {
  name: string
  headline: string
  avatarUrl: string
  profileUrl: string
}

interface ShareChapter {
  id: string
  title: string
  html: string
  markdown: string
}

interface Snapshot {
  title: string
  html: string
  markdown: string
  author?: ShareAuthor
  seriesTitle?: string
  chapters?: ShareChapter[]
}

function safeHostHttps(value: string | null | undefined, hostSuffix: string): string {
  if (!value?.trim()) return ''
  try {
    const parsed = new URL(value.trim())
    const host = parsed.hostname.toLowerCase()
    if (parsed.protocol === 'https:' && (host === hostSuffix || host.endsWith('.' + hostSuffix))) {
      return parsed.href
    }
  } catch { /* ignore */ }
  return ''
}

function extractShareAuthor(doc: Element): ShareAuthor | undefined {
  const node = doc.querySelector('[data-dadealbit-author]')
  if (!node) return undefined
  const name = (node.getAttribute('data-name') || '').trim().slice(0, 80)
  if (!name) return undefined
  return {
    name,
    headline: (node.getAttribute('data-headline') || '').trim().slice(0, 160),
    avatarUrl: safeHostHttps(node.getAttribute('data-avatar'), 'zhimg.com'),
    profileUrl: safeHostHttps(node.getAttribute('data-profile'), 'zhihu.com'),
  }
}

function extractMathLatex(el: Element): { tex: string; display: boolean } | null {
  const texAttr = el.getAttribute('data-latex')?.trim()
  if (texAttr) {
    const display = el.hasAttribute('data-math-block') || el.tagName.toLowerCase() === 'div'
    return { tex: texAttr, display }
  }
  const mathEl = el.tagName.toLowerCase() === 'math' ? el : el.querySelector('math')
  if (mathEl) {
    const ann = mathEl.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim()
    if (ann) {
      const display = mathEl.getAttribute('display') === 'block' || Boolean(el.closest('.katex-display'))
      return { tex: ann, display }
    }
  }
  return null
}

function inlineMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (node.nodeType !== Node.ELEMENT_NODE) return ''
  const el = node as Element
  const tag = el.tagName.toLowerCase()
  if (el.classList.contains('zh-task-mark')) return ''
  if (el.hasAttribute('data-latex') || el.classList.contains('katex') || tag === 'math') {
    const math = extractMathLatex(el)
    if (math) return math.display ? `\n$$\n${math.tex}\n$$\n` : `$${math.tex}$`
  }
  const inner = [...el.childNodes].map(inlineMarkdown).join('')
  if (tag === 'strong' || tag === 'b') return `**${inner}**`
  if (tag === 'em' || tag === 'i') return `*${inner}*`
  if (tag === 'del' || tag === 's') return `~~${inner}~~`
  if (tag === 'code') return `\`${inner}\``
  if (tag === 'br') return '\n'
  if (tag === 'a') {
    const href = el.getAttribute('href') || ''
    return href && !href.startsWith('about:srcdoc') ? `[${inner || href}](${href})` : inner
  }
  if (tag === 'img') {
    const src = el.getAttribute('src') || ''
    const alt = (el.getAttribute('alt') || '').replace(/[\[\]]/g, '')
    return src ? `![${alt}](${src})` : ''
  }
  return inner
}

function extractCloneMarkdown(docEl: Element): string {
  const root = docEl.querySelector('article, main, .zh-doc, body') ?? docEl
  const blocks: string[] = []
  const walk = (container: Element) => {
    for (const child of [...container.children]) {
      const tag = child.tagName.toLowerCase()
      if (tag === 'style' || tag === 'nav' || child.classList.contains('zh-toc')) continue
      if (
        child.classList.contains('katex-display') ||
        child.hasAttribute('data-math-block') ||
        tag === 'math' ||
        child.classList.contains('katex') ||
        (tag === 'div' && Boolean(child.querySelector('math[display="block"], .katex-display')) && !child.querySelector('p, h1, h2, h3, h4, ul, ol, table, pre, blockquote'))
      ) {
        const math = extractMathLatex(child)
        if (math?.tex) {
          blocks.push(math.display ? `$$\n${math.tex}\n$$` : `$${math.tex}$`)
          continue
        }
      }
      if (/^h[1-6]$/.test(tag)) {
        const lvl = Number(tag[1])
        const txt = inlineMarkdown(child).trim()
        if (txt) blocks.push(`${'#'.repeat(lvl)} ${txt}`)
      } else if (tag === 'p') {
        const txt = inlineMarkdown(child).trim()
        if (txt) blocks.push(txt)
      } else if (tag === 'blockquote') {
        const alertKind = child.getAttribute('data-github-alert')?.toUpperCase()
        if (alertKind) {
          const fold = child.getAttribute('data-alert-fold')
          const safeFold = fold === '+' || fold === '-' ? fold : ''
          const titleAttr = child.getAttribute('data-alert-title')?.trim()
          const bodyContainer = child.querySelector(':scope > [data-alert-content]') ?? child
          const bodyLines = [...bodyContainer.children]
            .filter((c) => !c.classList.contains('zh-alert-caption') && !c.classList.contains('zh-alert-label'))
            .map((c) => inlineMarkdown(c).trim())
            .filter(Boolean)
            .join('\n')
          const header = `> [!${alertKind}]${safeFold}${titleAttr ? ` ${titleAttr}` : ''}`
          const quoted = bodyLines ? bodyLines.split('\n').map((l) => `> ${l}`).join('\n') : '>'
          blocks.push(`${header}\n${quoted}`)
          continue
        }
        const txt = [...child.children].length
          ? [...child.children].map((c) => inlineMarkdown(c).trim()).filter(Boolean).join('\n')
          : inlineMarkdown(child).trim()
        if (txt) blocks.push(txt.split('\n').map((l) => `> ${l}`).join('\n'))
      } else if (tag === 'pre') {
        const codeEl = child.querySelector('code')
        const lang = codeEl?.className.match(/language-([\w+-]+)/)?.[1] ?? ''
        const text = (codeEl?.textContent ?? child.textContent ?? '').replace(/\n$/, '')
        blocks.push(`\`\`\`${lang}\n${text}\n\`\`\``)
      } else if (tag === 'ul' || tag === 'ol') {
        const items = [...child.children].filter((c) => c.tagName.toLowerCase() === 'li')
          .map((li, i) => {
            const checkedAttr = li.getAttribute('data-task-checked')
            if (checkedAttr === 'true' || checkedAttr === 'false') {
              return `- [${checkedAttr === 'true' ? 'x' : ' '}] ${inlineMarkdown(li).trim()}`
            }
            return `${tag === 'ol' ? `${i + 1}.` : '-'} ${inlineMarkdown(li).trim()}`
          })
        if (items.length) blocks.push(items.join('\n'))
      } else if (tag === 'table') {
        const rows = [...child.querySelectorAll('tr')].map((tr) =>
          [...tr.children].map((cell) => inlineMarkdown(cell).trim().replace(/\|/g, '\\|').replace(/\n+/g, ' ')),
        ).filter((r) => r.length > 0)
        if (rows.length) {
          const cols = Math.max(...rows.map((r) => r.length))
          const pad = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ')} |`
          blocks.push([pad(rows[0]), `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`, ...rows.slice(1).map(pad)].join('\n'))
        }
      } else if (tag === 'hr') {
        blocks.push('---')
      } else if (tag === 'figure' || tag === 'img') {
        const img = tag === 'img' ? child : child.querySelector('img')
        if (img) {
          const md = inlineMarkdown(img).trim()
          if (md) blocks.push(md)
        }
      } else {
        walk(child)
      }
    }
  }
  walk(root)
  return blocks.join('\n\n')
}

async function loadSnapshot(token: string, signal: AbortSignal): Promise<Snapshot | null> {
  if (!cloudConfig || !UUID.test(token)) return null
  const response = await fetch(cloudConfig.url + '/rest/v1/rpc/read_markdown_share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: cloudConfig.publishableKey },
    body: JSON.stringify({ p_token: token }),
    signal,
    credentials: 'omit',
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('无法读取讲义。')
  const [snapshot] = await response.json()
  if (typeof snapshot?.title !== 'string' || typeof snapshot.html !== 'string') return null
  const documentElement = DOMPurify.sanitize(snapshot.html, {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    ADD_FORBID_CONTENTS: ['annotation'],
    FORBID_TAGS: ['base', 'meta', 'script', 'frame', 'iframe', 'object', 'embed', 'form'],
  })
  if (!(documentElement instanceof Element)) throw new Error('无法读取讲义。')
  // DOMPurify 默认会移除 MathML 内的 <annotation encoding="application/x-tex"> 元数据，
  // 因此用惰性 DOMParser（不执行任何脚本）仅提取纯文本/LaTeX Markdown 用于「复制到我的编辑器」，
  // iframe 渲染仍严格使用上面的 DOMPurify 净化结果。
  const rawDoc = new DOMParser().parseFromString(snapshot.html, 'text/html').documentElement
  const author = rawDoc ? extractShareAuthor(rawDoc) : undefined
  const seriesMeta = rawDoc?.querySelector('[data-dadealbit-series]')
  const seriesTitle = (seriesMeta?.getAttribute('data-series-title') || '').trim().slice(0, 100) || undefined
  rawDoc?.querySelectorAll('[data-dadealbit-author], [data-dadealbit-series]').forEach((el) => el.remove())
  documentElement.querySelectorAll('[data-dadealbit-author], [data-dadealbit-series]').forEach((el) => el.remove())

  const wrapChapterDoc = (titleText: string, innerHtml: string, baseStyles: string): string => {
    const wrapped = DOMPurify.sanitize(
      `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${titleText.replace(/</g, '&lt;')}</title>${baseStyles}</head><body>${innerHtml}</body></html>`,
      {
        WHOLE_DOCUMENT: true,
        RETURN_DOM: true,
        ADD_FORBID_CONTENTS: ['annotation'],
        FORBID_TAGS: ['base', 'meta', 'script', 'frame', 'iframe', 'object', 'embed', 'form'],
      },
    )
    if (!(wrapped instanceof Element)) return ''
    const chBody = wrapped.querySelector('body')
    const chDoc = wrapped.ownerDocument
    if (chBody && chDoc) {
      const headings: { id: string; level: number; text: string }[] = []
      let skippedTitle = false
      const cleanT = titleText.trim()
      for (const el of wrapped.querySelectorAll('h1, h2, h3')) {
        if (el.closest('nav, .document-contents')) continue
        const text = (el.textContent ?? '').trim()
        if (!text) continue
        const level = Number(el.tagName[1])
        if (level === 1 && !skippedTitle && cleanT && text === cleanT) {
          skippedTitle = true
          continue
        }
        let id = el.getAttribute('id')?.trim()
        if (!id) {
          id = `zh-share-h-${headings.length}`
          el.setAttribute('id', id)
        }
        headings.push({ id, level, text })
      }
      if (headings.length >= 2) {
        const toc = chDoc.createElement('details')
        toc.className = 'zh-share-toc'
        const summary = chDoc.createElement('summary')
        summary.textContent = `本节目录（${headings.length}）`
        const nav = chDoc.createElement('nav')
        nav.setAttribute('aria-label', '本节目录')
        for (const item of headings) {
          const a = chDoc.createElement('a')
          a.className = `zh-share-toc__item zh-share-toc__l${item.level}`
          a.setAttribute('href', `#${item.id}`)
          a.textContent = item.text
          nav.appendChild(a)
        }
        toc.append(summary, nav)
        chBody.prepend(toc)
      }
    }
    for (const link of wrapped.querySelectorAll('a[href^="#"]')) {
      link.setAttribute('href', 'about:srcdoc' + link.getAttribute('href'))
    }
    const chHead = '<head><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<meta name="referrer" content="no-referrer">' +
      '<meta http-equiv="Content-Security-Policy" content="' + VIEW_POLICY + '">' +
      SHARE_TOC_CSS
    return '<!doctype html>' + wrapped.outerHTML.replace('<head>', chHead)
  }

  // Detect multi-chapter folder series share
  const sanitizedChapters = [...documentElement.querySelectorAll('section[data-dadealbit-chapter]')]
  const rawChapters = rawDoc ? [...rawDoc.querySelectorAll('section[data-dadealbit-chapter]')] : []
  if (seriesTitle && sanitizedChapters.length > 0) {
    const baseStyles = [...documentElement.querySelectorAll('head style')].map((s) => s.outerHTML).join('')
    const chapters: ShareChapter[] = sanitizedChapters.map((sec, idx) => {
      const chTitle = (sec.getAttribute('data-chapter-title') || `第 ${idx + 1} 讲`).trim().slice(0, 120)
      const chId = sec.getAttribute('data-chapter-id') || `ch-${idx}`
      const rawSec = rawChapters[idx] ?? sec
      return {
        id: chId,
        title: chTitle,
        html: wrapChapterDoc(chTitle, sec.innerHTML, baseStyles),
        markdown: extractCloneMarkdown(rawSec),
      }
    })
    return {
      title: snapshot.title,
      html: chapters[0]?.html || '',
      markdown: chapters.map((c) => `# ${c.title}\n\n${c.markdown}`).join('\n\n---\n\n'),
      author,
      seriesTitle,
      chapters,
    }
  }

  const markdown = extractCloneMarkdown(rawDoc ?? documentElement)
  // 自动解析讲义 H1-H3 生成纯 HTML/CSS 悬浮目录（零脚本、不破坏 sandbox 与 CSP、不污染 .md 导出）
  const bodyEl = documentElement.querySelector('body')
  const ownerDoc = documentElement.ownerDocument
  if (bodyEl && ownerDoc) {
    const headings: { id: string; level: number; text: string }[] = []
    let skippedTitle = false
    const cleanTitle = snapshot.title.trim()
    for (const el of documentElement.querySelectorAll('h1, h2, h3')) {
      if (el.closest('nav, .document-contents')) continue
      const text = (el.textContent ?? '').trim()
      if (!text) continue
      const level = Number(el.tagName[1])
      if (level === 1 && !skippedTitle && cleanTitle && text === cleanTitle) {
        skippedTitle = true
        continue
      }
      let id = el.getAttribute('id')?.trim()
      if (!id) {
        id = `zh-share-h-${headings.length}`
        el.setAttribute('id', id)
      }
      headings.push({ id, level, text })
    }
    if (headings.length >= 2) {
      const toc = ownerDoc.createElement('details')
      toc.className = 'zh-share-toc'
      const summary = ownerDoc.createElement('summary')
      summary.textContent = `目录（${headings.length}）`
      const nav = ownerDoc.createElement('nav')
      nav.setAttribute('aria-label', '讲义目录')
      for (const item of headings) {
        const a = ownerDoc.createElement('a')
        a.className = `zh-share-toc__item zh-share-toc__l${item.level}`
        a.setAttribute('href', `#${item.id}`)
        a.textContent = item.text
        nav.appendChild(a)
      }
      toc.append(summary, nav)
      bodyEl.prepend(toc)
    }
  }
  // Keep table-of-contents and equation links inside the sandboxed document.
  for (const link of documentElement.querySelectorAll('a[href^="#"]')) {
    link.setAttribute('href', 'about:srcdoc' + link.getAttribute('href'))
  }
  const head = '<head><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta http-equiv="Content-Security-Policy" content="' + VIEW_POLICY + '">' +
    SHARE_TOC_CSS
  return { title: snapshot.title, html: '<!doctype html>' + documentElement.outerHTML.replace('<head>', head), markdown, author }
}

export default function SharedDocument({ token }: { token: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [dark, setDark] = useState(loadInitialShareDark)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [chapterIndex, setChapterIndex] = useState(0)
  const [chapterQuery, setChapterQuery] = useState('')
  const [seriesNavOpen, setSeriesNavOpen] = useState(true)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const chapters = snapshot?.chapters
  const isSeries = Boolean(chapters && chapters.length > 0)
  const safeIdx = isSeries ? Math.min(chapterIndex, chapters!.length - 1) : 0
  const activeChapter = isSeries ? chapters![safeIdx] : undefined
  const activeHtml = activeChapter ? activeChapter.html : (snapshot?.html ?? '')
  const activeTitle = activeChapter ? activeChapter.title : (snapshot?.title ?? '')
  const activeMarkdown = activeChapter ? activeChapter.markdown : (snapshot?.markdown ?? '')
  const renderedHtml = useMemo(
    () => (activeHtml ? (dark ? injectShareDark(activeHtml) : activeHtml) : ''),
    [activeHtml, dark],
  )
  const filteredChapters = useMemo(() => {
    if (!chapters) return [] as { idx: number; chapter: ShareChapter }[]
    const q = chapterQuery.trim().toLowerCase()
    return chapters
      .map((chapter, idx) => ({ idx, chapter }))
      .filter(({ chapter }) => !q || chapter.title.toLowerCase().includes(q))
  }, [chapters, chapterQuery])

  const toggleDark = () => {
    setDark((prev) => {
      const next = !prev
      try { localStorage.setItem(SHARE_THEME_KEY, next ? 'dark' : 'light') } catch { /* ignore */ }
      return next
    })
  }

  const downloadMd = () => {
    if (!snapshot) return
    const name = (activeTitle || '分享讲义').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').trim() || '分享讲义'
    const blob = new Blob([activeMarkdown || `# ${name}\n`], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${name}.md`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  useEffect(() => {
    const controller = new AbortController()
    void loadSnapshot(token, controller.signal).then((loaded) => {
      setSnapshot(loaded)
      setChapterIndex(0)
      if (loaded?.title) document.title = `${loaded.title} · Dadealbit ${loaded.chapters?.length ? '公开专栏' : '只读讲义'}`
    }).catch(() => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => controller.abort()
  }, [token, attempt])

  const cloneToEditor = (wholeSeries = false) => {
    if (!snapshot) return
    try {
      if (wholeSeries && chapters?.length) {
        sessionStorage.setItem('dadealbit-share-clone-v1', JSON.stringify({
          title: snapshot.seriesTitle || snapshot.title || '分享专栏',
          chapters: chapters.map((c) => ({ title: c.title, markdown: c.markdown })),
        }))
      } else {
        sessionStorage.setItem('dadealbit-share-clone-v1', JSON.stringify({
          title: activeTitle || '分享讲义副本',
          markdown: activeMarkdown || `# ${activeTitle || '分享讲义'}\n`,
        }))
      }
    } catch { /* ignore */ }
    location.href = './'
  }

  return <main className={`zh-shared${isSeries ? ' zh-shared--series' : ''}`} data-theme={dark ? 'dark' : 'light'}>
    <header>
      <div className="zh-shared-brand">
        {isSeries && (
          <button
            type="button"
            className="zh-shared-btn"
            aria-expanded={seriesNavOpen}
            aria-label={seriesNavOpen ? '收起专栏目录' : '展开专栏目录'}
            onClick={() => setSeriesNavOpen((v) => !v)}
          >
            ☰ 目录
          </button>
        )}
        <a href="./">Dadealbit 编辑器</a>
        <span className="zh-shared-title">{snapshot?.title ? snapshot.title : '只读讲义'}</span>
        {isSeries && <span className="zh-shared-author__pill">{chapters!.length} 讲</span>}
      </div>
      <div className="zh-shared-actions">
        <button
          type="button"
          className="zh-shared-btn"
          aria-pressed={dark}
          title="切换浅色或深色阅读外观"
          onClick={toggleDark}
        >
          {dark ? '浅色' : '深色'}
        </button>
        {snapshot && (
          <>
            <CopyButton
              value={location.href}
              label="复制链接"
              copiedLabel="已复制"
              failedLabel="复制失败"
              compact
            />
            <button type="button" className="zh-shared-btn" onClick={downloadMd}>
              {isSeries ? '下载本讲 .md' : '下载 .md'}
            </button>
            <button
              type="button"
              className="zh-shared-btn"
              onClick={() => {
                try { iframeRef.current?.contentWindow?.print() } catch { window.print() }
              }}
            >
              打印 / 存 PDF
            </button>
            <button type="button" className="zh-shared-btn zh-shared-btn--primary" onClick={() => cloneToEditor(isSeries)}>
              {isSeries ? '克隆全套到编辑器' : '复制到我的编辑器'}
            </button>
          </>
        )}
      </div>
    </header>
    {snapshot?.author && (
      <aside className="zh-shared-author" aria-label="作者名片" data-shared-author-card>
        <div className="zh-shared-author__left">
          <div className="zh-shared-author__avatar">
            {snapshot.author.avatarUrl && !avatarFailed ? (
              <img src={snapshot.author.avatarUrl} alt="" referrerPolicy="no-referrer" onError={() => setAvatarFailed(true)} />
            ) : (
              <span aria-hidden="true">知</span>
            )}
          </div>
          <div className="zh-shared-author__meta">
            <div className="zh-shared-author__row">
              <strong>{snapshot.author.name}</strong>
              <span className="zh-shared-author__pill">知乎创作者</span>
            </div>
            {snapshot.author.headline && <span className="zh-shared-author__bio">{snapshot.author.headline}</span>}
          </div>
        </div>
        {snapshot.author.profileUrl && (
          <a
            className="zh-shared-author__cta"
            href={snapshot.author.profileUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            去知乎主页 ↗
          </a>
        )}
      </aside>
    )}
    {error ? <div className="zh-shared-message" role="alert">无法读取讲义。
      <button type="button" onClick={() => { setError(false); setAttempt(attempt + 1) }}>重试</button>
    </div> : snapshot ? (
      isSeries ? (
        <div className={`zh-series-layout${seriesNavOpen ? '' : ' is-nav-collapsed'}`} data-series-reader>
          {seriesNavOpen && (
            <aside className="zh-series-nav" aria-label="系列讲义目录" data-series-sidebar>
              <div className="zh-series-nav__head">
                <strong>{snapshot.seriesTitle || snapshot.title}</strong>
                <span>共 {chapters!.length} 讲</span>
              </div>
              {chapters!.length > 4 && (
                <input
                  type="search"
                  className="zh-series-nav__search"
                  placeholder="筛选章节标题…"
                  aria-label="筛选章节标题"
                  value={chapterQuery}
                  onChange={(e) => setChapterQuery(e.target.value)}
                />
              )}
              <ol className="zh-series-nav__list">
                {filteredChapters.map(({ idx, chapter }) => (
                  <li key={chapter.id}>
                    <button
                      type="button"
                      className={`zh-series-nav__item${idx === safeIdx ? ' is-active' : ''}`}
                      aria-current={idx === safeIdx ? 'page' : undefined}
                      onClick={() => setChapterIndex(idx)}
                    >
                      <span className="zh-series-nav__num">{String(idx + 1).padStart(2, '0')}</span>
                      <span className="zh-series-nav__text">{chapter.title}</span>
                    </button>
                  </li>
                ))}
              </ol>
              <div className="zh-series-nav__foot">
                <button type="button" className="zh-shared-btn" onClick={() => cloneToEditor(false)}>
                  仅克隆本讲
                </button>
                <button type="button" className="zh-shared-btn zh-shared-btn--primary" data-series-clone-all onClick={() => cloneToEditor(true)}>
                  克隆全套专栏
                </button>
              </div>
            </aside>
          )}
          <div className="zh-series-stage">
            <iframe ref={iframeRef} title={activeTitle || '只读讲义'} sandbox="allow-modals" referrerPolicy="no-referrer" srcDoc={renderedHtml} />
            <nav className="zh-series-pager" aria-label="章节切换">
              <button
                type="button"
                className="zh-shared-btn"
                disabled={safeIdx <= 0}
                onClick={() => setChapterIndex((i) => Math.max(0, i - 1))}
              >
                ← 上一讲
              </button>
              <span className="zh-series-pager__pos">{safeIdx + 1} / {chapters!.length} · {activeTitle}</span>
              <button
                type="button"
                className="zh-shared-btn"
                disabled={safeIdx >= chapters!.length - 1}
                onClick={() => setChapterIndex((i) => Math.min(chapters!.length - 1, i + 1))}
              >
                下一讲 →
              </button>
            </nav>
          </div>
        </div>
      ) : (
        <iframe ref={iframeRef} title={snapshot.title || '只读讲义'} sandbox="allow-modals" referrerPolicy="no-referrer" srcDoc={renderedHtml} />
      )
    ) : <p className="zh-shared-message" role="status">{snapshot === null ? '分享链接已撤销或无效。' : '正在打开讲义…'}</p>}
  </main>
}
