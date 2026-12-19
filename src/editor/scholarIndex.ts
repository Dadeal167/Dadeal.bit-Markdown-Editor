import type { Node as PMNode } from '@tiptap/pm/model'

export const BIB_LANGUAGE = 'bibtex'
export const STATEMENT_NAMES = { THEOREM: '定理', LEMMA: '引理', DEFINITION: '定义', EXAMPLE: '例题', PROOF: '证明' } as const
export type StatementKind = keyof typeof STATEMENT_NAMES
export type RefKind = 'footnote' | 'citation' | 'statement'
export const SCHOLAR_KEY = /^[\p{L}\p{N}][\p{L}\p{N}_.:/-]{0,119}$/u

export function statementKind(value: unknown): StatementKind {
  return typeof value === 'string' && Object.hasOwn(STATEMENT_NAMES, value) ? value as StatementKind : 'THEOREM'
}

export function refKind(value: unknown): RefKind {
  return value === 'citation' || value === 'statement' ? value : 'footnote'
}

export interface BibEntry { key: string; title: string; text: string }
type BibParseResult = { entries: BibEntry[]; error?: string }
const bibliographies = new Map<string, BibParseResult>()
let fullBibParser: ((source: string) => BibParseResult) | null = null
let bibParserPromise: Promise<void> | null = null
let bibParserVersion = 0
const bibListeners = new Set<() => void>()

export function subscribeBibParser(listener: () => void) {
  bibListeners.add(listener)
  return () => { bibListeners.delete(listener) }
}

export function bibParserRevision() { return bibParserVersion }

export function loadBibTeXParser(): Promise<void> {
  if (fullBibParser) return Promise.resolve()
  if (!bibParserPromise) {
    bibParserPromise = import('./bibtexParser').then(({ parseBibTeXFull }) => {
      fullBibParser = parseBibTeXFull
      bibliographies.clear()
      bibParserVersion++
      for (const listener of bibListeners) listener()
    }).catch(() => {
      bibParserPromise = null
    })
  }
  return bibParserPromise
}

function parseBibTeXFast(source: string): BibParseResult {
  const entries: BibEntry[] = []
  const cleaned = source.trim()
  if (!cleaned) return { entries }
  const entryRe = /@[a-zA-Z]+\s*\{\s*([^,\s]+)\s*,([\s\S]*?)\n?\s*\}(?=\s*(?:@|$))/g
  let match: RegExpExecArray | null
  let seenAny = false
  while ((match = entryRe.exec(cleaned))) {
    seenAny = true
    const key = match[1].trim()
    if (!SCHOLAR_KEY.test(key)) continue
    const body = match[2]
    const readField = (name: string) => {
      const m = new RegExp(`(?:^|[,\\n])\\s*${name}\\s*=\\s*(?:\\{([^{}]*(?:\\{[^{}]*\\}[^{}]*)*)\\}|"([^"]*)"|([^,\\n}]+))`, 'i').exec(body)
      return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
    }
    const title = readField('title') || key
    const author = readField('author').replace(/\s+and\s+/gi, ', ')
    const pub = readField('journal') || readField('booktitle') || readField('publisher')
    const year = readField('year')
    const doi = readField('doi')
    const url = readField('url')
    entries.push({ key, title, text: [author, title, pub, year, doi ? `DOI ${doi}` : url].filter(Boolean).join('. ') })
  }
  if (!seenAny) return { entries: [], error: 'BibTeX 文件无法解析。请检查文献条目格式。' }
  return { entries }
}

export function parseBibTeX(source: string): BibParseResult {
  const known = bibliographies.get(source)
  if (known) return known
  let result: BibParseResult
  if (fullBibParser) {
    result = fullBibParser(source)
  } else {
    result = parseBibTeXFast(source)
    if (source.trim()) void loadBibTeXParser()
  }
  if (bibliographies.size >= 16) bibliographies.delete(bibliographies.keys().next().value!)
  bibliographies.set(source, result)
  return result
}

export interface Target {
  key: string
  pos: number
  label: string
  anchor: string
  kind?: StatementKind
  title?: string
  text?: string
}
export interface ScholarLink { kind: RefKind; key: string; pos: number; anchor: string; target?: Target }

function buildIndex(doc: PMNode) {
  const footnotes = new Map<string, Target | null>()
  const statements = new Map<string, Target | null>()
  const statementNodes = new Map<number, Target>()
  const footnoteNodes = new Map<number, Target>()
  const library = new Map<string, BibEntry>()
  const bibProblems: { pos: number; error: string }[] = []
  const links = new Map<number, ScholarLink>()
  let chapter = 0
  let h1 = 0
  let h2 = 0
  doc.forEach((node) => { if (node.type.name === 'heading') {
    if (node.attrs.level === 1) h1++
    if (node.attrs.level === 2) h2++
  } })
  const chapterLevel = h1 > 1 || (h1 === 1 && !h2) ? 1 : 2
  const counts = new Map<StatementKind, number>()
  doc.descendants((node, pos, parent) => {
    if (node.type.name === 'heading' && parent === doc && node.attrs.level === chapterLevel) {
      chapter++
      counts.clear()
    }
    const key = String(node.attrs.key ?? '')
    if (node.type.name === 'scholarReference') links.set(pos, { kind: refKind(node.attrs.kind), key, pos, anchor: `scholar-link-${links.size + 1}` })
    if (node.type.name === 'footnoteDefinition') {
      const entry = { key, pos, label: '脚注', anchor: `scholar-note-${footnoteNodes.size + 1}` }
      footnoteNodes.set(pos, entry)
      footnotes.set(key, footnotes.has(key) ? null : entry)
    }
    if (node.type.name === 'mathStatement') {
      const kind = statementKind(node.attrs.kind)
      const number = (counts.get(kind) ?? 0) + 1
      counts.set(kind, number)
      const entry = { key, pos, kind, title: String(node.attrs.title ?? ''),
        label: `${STATEMENT_NAMES[kind]} ${chapter ? `${chapter}.` : ''}${number}`, anchor: `scholar-statement-${statementNodes.size + 1}` }
      statementNodes.set(pos, entry)
      if (key) statements.set(key, statements.has(key) ? null : entry)
    }
    if (node.type.name === 'codeBlock' && node.attrs.language === BIB_LANGUAGE) {
      const result = parseBibTeX(node.textContent)
      for (const entry of result.entries) if (!library.has(entry.key)) library.set(entry.key, entry)
      if (result.error) bibProblems.push({ pos, error: result.error })
    }
  })

  const bibliography = new Map<string, Target>()
  const backlinks = new Map<string, ScholarLink[]>()
  let noteNumber = 0
  for (const link of links.values()) {
    if (link.kind === 'footnote') {
      const target = footnotes.get(link.key)
      if (target) {
        if (!backlinks.has(target.anchor)) target.label = String(++noteNumber)
        link.target = target
      }
    } else if (link.kind === 'statement') link.target = statements.get(link.key) ?? undefined
    else {
      const entry = library.get(link.key)
      if (entry && !bibliography.has(link.key)) {
        bibliography.set(link.key, { ...entry, pos: -1, label: `[${bibliography.size + 1}]`, anchor: `scholar-cite-${bibliography.size + 1}` })
      }
      link.target = bibliography.get(link.key)
    }
    if (link.target) {
      const group = backlinks.get(link.target.anchor)
      if (group) group.push(link)
      else backlinks.set(link.target.anchor, [link])
    }
  }
  return { footnotes, statements, footnoteNodes, statementNodes, library, bibliography, links, backlinks, bibProblems }
}

const indexes = new WeakMap<PMNode, { version: number; index: ReturnType<typeof buildIndex> }>()
export function scholarIndex(doc: PMNode) {
  const cached = indexes.get(doc)
  if (cached && cached.version === bibParserVersion) return cached.index
  const index = buildIndex(doc)
  indexes.set(doc, { version: bibParserVersion, index })
  return index
}

export function refLabel(link?: ScholarLink): string {
  return link?.target?.label ?? (link?.kind === 'footnote' ? '?' : link?.kind === 'statement' ? '引用？' : '[?]')
}
