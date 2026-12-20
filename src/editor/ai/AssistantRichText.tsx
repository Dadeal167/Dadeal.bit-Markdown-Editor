import { Fragment, useMemo, type ReactNode } from 'react'
import katex from 'katex'

function renderLatexHtml(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    })
  } catch {
    return ''
  }
}

/**
 * Renders inline Markdown (`code`, **bold**, *italic*) + LaTeX math ($...$, \(...\))
 * purely into safe React nodes (only KaTeX's trust:false HTML is used for math).
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  // Order matters: inline code first, then \( ... \), then $...$ (non-empty, not flanked by spaces), then **bold**, *italic*
  const re = /(`[^`\n]+`)|\\\(([\s\S]+?)\\\)|(?<!\\)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$|\*\*([^*\n]+?)\*\*|\*([^*\n]+?)\*/g
  let last = 0
  let idx = 0
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0
    if (start > last) {
      nodes.push(text.slice(last, start))
    }
    const key = `${keyPrefix}-${idx++}`
    if (m[1]) {
      nodes.push(<code key={key} className="zh-ai-inline-code">{m[1].slice(1, -1)}</code>)
    } else if (m[2] !== undefined || m[3] !== undefined) {
      const expr = (m[2] ?? m[3] ?? '').trim()
      const html = expr ? renderLatexHtml(expr, false) : ''
      if (html) {
        nodes.push(
          <span
            key={key}
            className="zh-ai-math-inline"
            data-ai-math="inline"
            dangerouslySetInnerHTML={{ __html: html }}
          />,
        )
      } else {
        nodes.push(m[0])
      }
    } else if (m[4]) {
      nodes.push(<strong key={key}>{renderInline(m[4], key)}</strong>)
    } else if (m[5]) {
      nodes.push(<em key={key}>{renderInline(m[5], key)}</em>)
    }
    last = start + m[0].length
  }
  if (last < text.length) {
    nodes.push(text.slice(last))
  }
  return nodes
}

type Block =
  | { type: 'code'; lang: string; content: string }
  | { type: 'math'; latex: string }
  | { type: 'text'; content: string }

function splitTopLevelBlocks(raw: string): Block[] {
  const blocks: Block[] = []
  const normalized = raw.replace(/\r\n?/g, '\n')
  // Match fenced code blocks, $$...$$ display math, or \[...\] display math
  const re = /(?:^|\n)```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```(?=\n|$)|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g
  let last = 0
  for (const m of normalized.matchAll(re)) {
    const start = m.index ?? 0
    if (start > last) {
      const chunk = normalized.slice(last, start)
      if (chunk.trim()) blocks.push({ type: 'text', content: chunk })
    }
    if (m[2] !== undefined) {
      blocks.push({ type: 'code', lang: m[1] || '', content: m[2].replace(/\n$/, '') })
    } else {
      const latex = (m[3] ?? m[4] ?? '').trim()
      if (latex) blocks.push({ type: 'math', latex })
    }
    last = start + m[0].length
  }
  if (last < normalized.length) {
    const tail = normalized.slice(last)
    if (tail.trim()) blocks.push({ type: 'text', content: tail })
  }
  return blocks
}

function renderTextBlock(content: string, keyPrefix: string): ReactNode[] {
  const lines = content.replace(/^\n+|\n+$/g, '').split('\n')
  const out: ReactNode[] = []
  let para: string[] = []
  let idx = 0

  const flushPara = () => {
    if (!para.length) return
    const key = `${keyPrefix}-p-${idx++}`
    out.push(
      <p key={key} className="zh-ai-md-p">
        {para.map((line, i) => (
          <Fragment key={i}>
            {i > 0 && <br />}
            {renderInline(line, `${key}-${i}`)}
          </Fragment>
        ))}
      </p>,
    )
    para = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      flushPara()
      continue
    }
    const headingMatch = /^#{1,4}\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      flushPara()
      const key = `${keyPrefix}-h-${idx++}`
      out.push(
        <div key={key} className="zh-ai-md-heading">
          {renderInline(headingMatch[1], key)}
        </div>,
      )
      continue
    }
    const ulMatch = /^[-*•]\s+(.+)$/.exec(trimmed)
    if (ulMatch) {
      flushPara()
      const key = `${keyPrefix}-ul-${idx++}`
      out.push(
        <div key={key} className="zh-ai-md-list-item">
          <span className="zh-ai-md-bullet" aria-hidden="true">•</span>
          <span>{renderInline(ulMatch[1], key)}</span>
        </div>,
      )
      continue
    }
    const olMatch = /^(\d+[.)])\s+(.+)$/.exec(trimmed)
    if (olMatch) {
      flushPara()
      const key = `${keyPrefix}-ol-${idx++}`
      out.push(
        <div key={key} className="zh-ai-md-list-item">
          <span className="zh-ai-md-num">{olMatch[1]}</span>
          <span>{renderInline(olMatch[2], key)}</span>
        </div>,
      )
      continue
    }
    para.push(line)
  }
  flushPara()
  return out
}

export default function AssistantRichText({ text, className }: { text: string; className?: string }) {
  const rendered = useMemo(() => {
    const blocks = splitTopLevelBlocks(text)
    return blocks.map((block, i) => {
      if (block.type === 'code') {
        return (
          <pre key={i} className="zh-ai-code-block" data-lang={block.lang || undefined}>
            <code>{block.content}</code>
          </pre>
        )
      }
      if (block.type === 'math') {
        const html = renderLatexHtml(block.latex, true)
        return html ? (
          <div
            key={i}
            className="zh-ai-math-block"
            data-ai-math="block"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <pre key={i} className="zh-ai-code-block"><code>{block.latex}</code></pre>
        )
      }
      return <Fragment key={i}>{renderTextBlock(block.content, `b${i}`)}</Fragment>
    })
  }, [text])

  return <div className={className ? `zh-ai-rich ${className}` : 'zh-ai-rich'}>{rendered}</div>
}
