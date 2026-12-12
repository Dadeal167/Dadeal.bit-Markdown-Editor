import { useEffect, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { cloudConfig } from './cloudConfig'
import './cloudSync.css'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VIEW_POLICY = "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"

interface Snapshot { title: string; html: string; markdown: string }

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
  const markdown = extractCloneMarkdown(rawDoc ?? documentElement)
  // Keep table-of-contents and equation links inside the sandboxed document.
  for (const link of documentElement.querySelectorAll('a[href^="#"]')) {
    link.setAttribute('href', 'about:srcdoc' + link.getAttribute('href'))
  }
  const head = '<head><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta http-equiv="Content-Security-Policy" content="' + VIEW_POLICY + '">'
  return { title: snapshot.title, html: '<!doctype html>' + documentElement.outerHTML.replace('<head>', head), markdown }
}

export default function SharedDocument({ token }: { token: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [copied, setCopied] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    void loadSnapshot(token, controller.signal).then((loaded) => {
      setSnapshot(loaded)
      if (loaded?.title) document.title = `${loaded.title} · Dadealbit 只读讲义`
    }).catch(() => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => controller.abort()
  }, [token, attempt])

  const cloneToEditor = () => {
    if (!snapshot) return
    try {
      sessionStorage.setItem('dadealbit-share-clone-v1', JSON.stringify({
        title: snapshot.title || '分享讲义副本',
        markdown: snapshot.markdown || `# ${snapshot.title || '分享讲义'}\n`,
      }))
    } catch { /* ignore */ }
    location.href = './'
  }

  return <main className="zh-shared">
    <header>
      <div className="zh-shared-brand">
        <a href="./">Dadealbit 编辑器</a>
        <span className="zh-shared-title">{snapshot?.title ? snapshot.title : '只读讲义'}</span>
      </div>
      {snapshot && (
        <div className="zh-shared-actions">
          <button
            type="button"
            className="zh-shared-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(location.href).then(() => {
                setCopied(true)
                window.setTimeout(() => setCopied(false), 2000)
              }).catch(() => {})
            }}
          >
            {copied ? '已复制链接 ✓' : '复制链接'}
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
          <button type="button" className="zh-shared-btn zh-shared-btn--primary" onClick={cloneToEditor}>
            复制到我的编辑器
          </button>
        </div>
      )}
    </header>
    {error ? <div className="zh-shared-message" role="alert">无法读取讲义。
      <button type="button" onClick={() => { setError(false); setAttempt(attempt + 1) }}>重试</button>
    </div> : snapshot ? <iframe ref={iframeRef} title={snapshot.title || '只读讲义'} sandbox="allow-modals" referrerPolicy="no-referrer" srcDoc={snapshot.html} />
      : <p className="zh-shared-message" role="status">{snapshot === null ? '分享链接已撤销或无效。' : '正在打开讲义…'}</p>}
  </main>
}
