import { parseBibTeX, SCHOLAR_KEY } from './scholarIndex'

export type CitationStyle = 'gbt7714' | 'ieee'

export interface ResolvedCitation {
  key: string
  entryType: 'article' | 'inproceedings' | 'misc'
  title: string
  authors: string[]
  venue?: string
  year?: string
  volume?: string
  issue?: string
  pages?: string
  doi?: string
  arxiv?: string
  url?: string
  bibtex: string
}

const DOI_RE = /(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/i
const ARXIV_URL_RE = /https?:\/\/arxiv\.org\/(?:abs|pdf)\/((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)(?:\.pdf)?/i
const ARXIV_ID_RE = /^(?:arxiv:\s*)?((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)$/i

export function detectCitationQuery(raw: string):
  | { kind: 'bibtex'; value: string }
  | { kind: 'arxiv'; value: string }
  | { kind: 'doi'; value: string }
  | null {
  const text = raw.trim()
  if (!text) return null
  if (/^@[a-zA-Z]+\s*\{/.test(text)) return { kind: 'bibtex', value: text }
  const arxivUrl = ARXIV_URL_RE.exec(text)
  if (arxivUrl) return { kind: 'arxiv', value: arxivUrl[1] }
  const arxivId = ARXIV_ID_RE.exec(text)
  if (arxivId) return { kind: 'arxiv', value: arxivId[1] }
  const doi = DOI_RE.exec(text)
  if (doi) return { kind: 'doi', value: doi[1].replace(/[.,;)\]]+$/, '') }
  return null
}

function cleanText(value: string | undefined | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

function escapeBibValue(value: string): string {
  return value.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
}

function makeCiteKey(authors: string[], year: string | undefined, title: string, fallback: string): string {
  const firstAuthor = (authors[0] || '').trim()
  const surnameRaw = firstAuthor.includes(',')
    ? firstAuthor.split(',')[0]
    : firstAuthor.split(/\s+/).at(-1) || ''
  const surname = surnameRaw.replace(/[^A-Za-z0-9]/g, '').toLowerCase()
  const word = (title.match(/[A-Za-z]{3,}/)?.[0] || '').toLowerCase()
  const yr = (year || '').replace(/\D/g, '').slice(0, 4)
  const candidate = [surname || fallback.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toLowerCase(), yr, word]
    .filter(Boolean)
    .join('')
    .slice(0, 42)
  return SCHOLAR_KEY.test(candidate) ? candidate : `ref${Date.now().toString(36)}`
}

export function buildBibTeXFromRecord(rec: Omit<ResolvedCitation, 'bibtex'>): string {
  const fields: [string, string | undefined][] = [
    ['title', rec.title],
    ['author', rec.authors.length ? rec.authors.join(' and ') : undefined],
    [rec.entryType === 'inproceedings' ? 'booktitle' : 'journal', rec.venue],
    ['year', rec.year],
    ['volume', rec.volume],
    ['number', rec.issue],
    ['pages', rec.pages],
    ['doi', rec.doi],
    ['eprint', rec.arxiv],
    ['archivePrefix', rec.arxiv ? 'arXiv' : undefined],
    ['url', rec.url],
  ]
  const body = fields
    .filter(([, v]) => Boolean(v && v.trim()))
    .map(([k, v]) => `  ${k} = {${escapeBibValue(v!)}}`)
    .join(',\n')
  return `@${rec.entryType}{${rec.key},\n${body}\n}`
}

function formatAuthorGBT(name: string): string {
  const clean = name.trim()
  if (/[\u4e00-\u9fff]/.test(clean)) return clean
  if (clean.includes(',')) {
    const [last, rest] = clean.split(',').map((s) => s.trim())
    const initials = (rest || '').split(/\s+/).filter(Boolean).map((p) => p[0].toUpperCase()).join(' ')
    return [last, initials].filter(Boolean).join(' ')
  }
  const parts = clean.split(/\s+/).filter(Boolean)
  if (parts.length <= 1) return clean
  const last = parts.pop()!
  const initials = parts.map((p) => p[0].toUpperCase()).join(' ')
  return `${last} ${initials}`
}

function formatAuthorIEEE(name: string): string {
  const clean = name.trim()
  if (/[\u4e00-\u9fff]/.test(clean)) return clean
  if (clean.includes(',')) {
    const [last, rest] = clean.split(',').map((s) => s.trim())
    const initials = (rest || '').split(/\s+/).filter(Boolean).map((p) => `${p[0].toUpperCase()}.`).join(' ')
    return [initials, last].filter(Boolean).join(' ')
  }
  const parts = clean.split(/\s+/).filter(Boolean)
  if (parts.length <= 1) return clean
  const last = parts.pop()!
  const initials = parts.map((p) => `${p[0].toUpperCase()}.`).join(' ')
  return `${initials} ${last}`
}

export function formatCitation(rec: ResolvedCitation, style: CitationStyle, index?: number): string {
  const prefix = typeof index === 'number' ? `[${index}] ` : ''
  if (style === 'ieee') {
    const formattedAuthors = rec.authors.map(formatAuthorIEEE)
    const authorPart =
      formattedAuthors.length > 3
        ? `${formattedAuthors.slice(0, 3).join(', ')}, et al.`
        : formattedAuthors.length === 2
          ? `${formattedAuthors[0]} and ${formattedAuthors[1]}`
          : formattedAuthors.join(', ')
    const pubParts = [
      rec.venue,
      rec.volume ? `vol. ${rec.volume}` : '',
      rec.issue ? `no. ${rec.issue}` : '',
      rec.pages ? `pp. ${rec.pages}` : '',
      rec.year,
    ].filter(Boolean).join(', ')
    const tail = rec.doi
      ? `doi: ${rec.doi}.`
      : rec.arxiv && !rec.venue?.includes(rec.arxiv)
        ? `arXiv:${rec.arxiv}.`
        : rec.url && !rec.arxiv
          ? `${rec.url}.`
          : ''
    return `${prefix}${[authorPart, `"${rec.title},"` , pubParts ? `${pubParts}.` : '', tail].filter(Boolean).join(' ')}`.trim()
  }

  // GB/T 7714-2015
  const formattedAuthors = rec.authors.map(formatAuthorGBT)
  const isCjk = formattedAuthors.some((a) => /[\u4e00-\u9fff]/.test(a))
  const authorPart =
    formattedAuthors.length > 3
      ? `${formattedAuthors.slice(0, 3).join(', ')}, ${isCjk ? '等' : 'et al'}`
      : formattedAuthors.join(', ')
  const typeTag = rec.entryType === 'inproceedings' ? '[C]' : (rec.entryType === 'misc' && rec.arxiv) ? '[EB/OL]' : '[J]'
  const volIssue = rec.volume ? (rec.issue ? `${rec.volume}(${rec.issue})` : rec.volume) : ''
  const yearVol = [rec.year, volIssue].filter(Boolean).join(', ')
  const locator = [yearVol, rec.pages].filter(Boolean).join(': ')
  const venuePart = rec.venue || (rec.arxiv ? `arXiv:${rec.arxiv}` : '')
  const tail = rec.doi ? `DOI:${rec.doi}.` : rec.url ? `${rec.url}.` : ''
  return `${prefix}${[authorPart ? `${authorPart}.` : '', `${rec.title}${typeTag}.`, venuePart ? `${venuePart},` : '', locator ? `${locator}.` : '', tail].filter(Boolean).join(' ')}`.trim()
}

async function fetchCrossrefDoi(doi: string, signal: AbortSignal): Promise<ResolvedCitation> {
  const endpoint = `https://api.crossref.org/works/${encodeURIComponent(doi)}`
  const resp = await fetch(endpoint, { headers: { Accept: 'application/json' }, credentials: 'omit', signal })
  if (!resp.ok) throw new Error(`未找到该 DOI（HTTP ${resp.status}），请检查编号是否正确。`)
  const data = (await resp.json()) as { message?: Record<string, unknown> }
  const msg = data.message
  if (!msg || typeof msg !== 'object') throw new Error('Crossref 返回的文献数据为空。')

  const titleList = Array.isArray(msg.title) ? msg.title : []
  const title = cleanText(typeof titleList[0] === 'string' ? titleList[0] : doi)
  const authorRaw = Array.isArray(msg.author) ? msg.author : []
  const authors = authorRaw
    .map((a) => {
      if (!a || typeof a !== 'object') return ''
      const rec = a as Record<string, unknown>
      const given = typeof rec.given === 'string' ? rec.given.trim() : ''
      const family = typeof rec.family === 'string' ? rec.family.trim() : ''
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      return family && given ? `${family}, ${given}` : family || name || given
    })
    .filter(Boolean)

  const container = Array.isArray(msg['container-title']) ? msg['container-title'][0] : undefined
  const venue = typeof container === 'string' ? cleanText(container) : undefined
  const issued = (msg.issued ?? msg.published ?? msg.created) as { 'date-parts'?: number[][] } | undefined
  const yearNum = issued?.['date-parts']?.[0]?.[0]
  const year = typeof yearNum === 'number' && Number.isFinite(yearNum) ? String(yearNum) : undefined
  const typeStr = typeof msg.type === 'string' ? msg.type : ''
  const entryType: ResolvedCitation['entryType'] = typeStr.includes('proceedings') ? 'inproceedings' : venue ? 'article' : 'misc'
  const volume = typeof msg.volume === 'string' ? cleanText(msg.volume) : undefined
  const issue = typeof msg.issue === 'string' ? cleanText(msg.issue) : undefined
  const pages = typeof msg.page === 'string' ? cleanText(msg.page) : undefined
  const cleanDoi = typeof msg.DOI === 'string' ? cleanText(msg.DOI) : doi
  const url = `https://doi.org/${cleanDoi}`
  const key = makeCiteKey(authors, year, title, cleanDoi)
  const base: Omit<ResolvedCitation, 'bibtex'> = {
    key,
    entryType,
    title,
    authors,
    venue,
    year,
    volume,
    issue,
    pages,
    doi: cleanDoi,
    url,
  }
  return { ...base, bibtex: buildBibTeXFromRecord(base) }
}

async function fetchArxivId(arxivId: string, signal: AbortSignal): Promise<ResolvedCitation> {
  const endpoint = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`
  const resp = await fetch(endpoint, { credentials: 'omit', signal })
  if (!resp.ok) throw new Error(`无法读取 arXiv 元数据（HTTP ${resp.status}）。`)
  const xmlText = await resp.text()
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml')
  const entry = doc.querySelector('entry')
  const title = cleanText(entry?.querySelector('title')?.textContent)
  if (!entry || !title || /^error$/i.test(title)) {
    throw new Error(`未在 arXiv 找到论文 ${arxivId}，请检查编号。`)
  }
  const authors = [...entry.querySelectorAll('author > name')]
    .map((el) => cleanText(el.textContent))
    .filter(Boolean)
  const published = cleanText(entry.querySelector('published')?.textContent)
  const year = published.slice(0, 4) || undefined
  const journalRef = cleanText(entry.querySelector('journal_ref')?.textContent)
  const doi = cleanText(entry.querySelector('doi')?.textContent) || undefined
  const cleanId = arxivId.replace(/^arxiv:/i, '').trim()
  const url = `https://arxiv.org/abs/${cleanId}`
  const key = makeCiteKey(authors, year, title, `arxiv${cleanId}`)
  const base: Omit<ResolvedCitation, 'bibtex'> = {
    key,
    entryType: journalRef ? 'article' : 'misc',
    title,
    authors,
    venue: journalRef || `arXiv preprint arXiv:${cleanId}`,
    year,
    doi,
    arxiv: cleanId,
    url,
  }
  return { ...base, bibtex: buildBibTeXFromRecord(base) }
}

export async function lookupCitation(rawInput: string, signal?: AbortSignal): Promise<ResolvedCitation[]> {
  const detected = detectCitationQuery(rawInput)
  if (!detected) {
    throw new Error('请输入有效的 DOI（如 10.1038/...）、arXiv 编号（如 1706.03762）或 BibTeX 条目。')
  }
  if (detected.kind === 'bibtex') {
    const parsed = parseBibTeX(detected.value)
    if (parsed.error || !parsed.entries.length) {
      throw new Error(parsed.error || '无法解析粘贴的 BibTeX 条目，请检查大括号和字段格式。')
    }
    return parsed.entries.map((entry) => ({
      key: entry.key,
      entryType: 'misc',
      title: entry.title,
      authors: [],
      venue: entry.text,
      bibtex: detected.value.trim(),
    }))
  }

  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 9000)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const one = detected.kind === 'doi'
      ? await fetchCrossrefDoi(detected.value, controller.signal)
      : await fetchArxivId(detected.value, controller.signal)
    return [one]
  } catch (err) {
    if (controller.signal.aborted && !signal?.aborted) {
      throw new Error('文献元数据查询超时，请检查网络或直接粘贴 BibTeX。')
    }
    throw err
  } finally {
    window.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
