import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import DOMPurify from 'dompurify'
import type { CSSProperties } from 'react'
import { buildExportBody } from '../editorActions'
import { exportDiagrams } from '../mermaidDiagrams'
import { CARD_THEMES, type CardThemeId } from './exportCardImage'

export interface SlidePage {
  readonly title: string
  readonly html: string
}

export interface SlideDeck {
  readonly title: string
  readonly subtitle: string
  readonly date: string
  readonly slides: readonly SlidePage[]
}

function readCoverField(source: ProseMirrorNode, key: 'title' | 'subtitle' | 'date') {
  const header = source.firstChild
  if (header?.type.name !== 'markdownFrontMatter' || typeof header.attrs.source !== 'string') return ''
  const value = new RegExp('^' + key + ':[ \\t]+([^\\r\\n]+)', 'm').exec(header.attrs.source)?.[1].trim() ?? ''
  const quote = value[0]
  return (quote === '"' || quote === "'") && quote === value.at(-1) ? value.slice(1, -1) : value
}

export async function buildSlideDeck(editor: Editor, title: string, source = editor.state.doc): Promise<SlideDeck> {
  const rawHtml = buildExportBody(editor, 'document', undefined, source)
  const withDiagrams = rawHtml.includes('language-mermaid')
    ? (await exportDiagrams(rawHtml, 'docx')).html
    : rawHtml
  const fragment = DOMPurify.sanitize(withDiagrams, {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true, mathMl: true, svg: true },
    ADD_FORBID_CONTENTS: ['annotation'],
    FORBID_TAGS: ['audio', 'button', 'embed', 'form', 'iframe', 'input', 'object', 'select', 'style', 'textarea', 'video'],
    FORBID_ATTR: ['autofocus', 'contenteditable', 'id', 'srcset', 'style', 'tabindex', 'target'],
  })

  for (const link of fragment.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href') ?? ''
    if (!/^https?:\/\//i.test(href)) link.removeAttribute('href')
    else {
      link.setAttribute('target', '_blank')
      link.setAttribute('rel', 'noopener noreferrer')
    }
  }
  for (const image of fragment.querySelectorAll('img')) {
    image.setAttribute('alt', image.alt || '文档图片')
    image.removeAttribute('loading')
  }

  const blocks = Array.from(fragment.children)
  const hasRules = blocks.some((block) => block.matches('hr'))
  const slides: SlidePage[] = []
  let page: Element[] = []
  const flush = () => {
    if (!page.length) return
    const heading = page.find((block) => block.matches('h1, h2, h3, h4, h5, h6'))
    slides.push({
      title: heading?.textContent?.trim() || `第 ${slides.length + 2} 页`,
      html: page.map((block) => block.outerHTML).join(''),
    })
    page = []
  }

  for (const block of blocks) {
    if (block.matches('hr')) {
      flush()
      continue
    }
    if (!hasRules && block.matches('h1, h2')) flush()
    if (block.matches('p') && !block.textContent?.trim() && !block.querySelector('img, math')) continue
    page.push(block)
  }
  flush()

  const deckTitle = title.trim() || readCoverField(source, 'title') || '未命名文档'
  const date = readCoverField(source, 'date') || new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long' }).format()
  return {
    title: deckTitle,
    subtitle: readCoverField(source, 'subtitle'),
    date,
    slides: [{ title: deckTitle, html: '' }, ...slides],
  }
}

export function slideThemeStyle(id: CardThemeId): CSSProperties {
  const theme = CARD_THEMES.find((candidate) => candidate.id === id) ?? CARD_THEMES[0]
  return {
    '--slide-outer': theme.outerBg,
    '--slide-paper': theme.cardBg,
    '--slide-border': theme.cardBorder,
    '--slide-ink': theme.ink,
    '--slide-heading': theme.heading,
    '--slide-muted': theme.muted,
    '--slide-accent': theme.accent,
    '--slide-quote': theme.quoteBg,
    '--slide-code': theme.codeBg,
    '--slide-code-border': theme.codeBorder,
    '--slide-table-head': theme.tableHeadBg,
    '--slide-table-border': theme.tableBorder,
  } as CSSProperties
}
