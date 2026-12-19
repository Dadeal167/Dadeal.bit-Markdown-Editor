import { Cite } from '@citation-js/core'
import '@citation-js/plugin-bibtex'
import { SCHOLAR_KEY, type BibEntry } from './scholarIndex'

export function parseBibTeXFull(source: string): { entries: BibEntry[]; error?: string } {
  const text = (value: unknown) => Array.isArray(value) ? value.filter((item) => typeof item === 'string').join(' ')
    : typeof value === 'string' ? value : ''
  try {
    const list = source.trim() ? new Cite(source, { forceType: '@bibtex/text' }).data : []
    const entries = list.flatMap((item) => {
      const key = text(item.id)
      if (!SCHOLAR_KEY.test(key)) return []
      const title = text(item.title) || key
      const people = Array.isArray(item.author) ? item.author.map((person) =>
        text(person.literal) || [text(person.given), text(person.family)].filter(Boolean).join(' ')).filter(Boolean).join(', ') : ''
      const issued = item.issued as { 'date-parts'?: number[][] } | undefined
      const year = issued?.['date-parts']?.[0]?.[0]
      const publication = text(item['container-title']) || text(item.publisher)
      const doi = text(item.DOI)
      return [{ key, title, text: [people, title, publication, year?.toString(), doi ? `DOI ${doi}` : text(item.URL)].filter(Boolean).join('. ') }]
    })
    const result: { entries: BibEntry[]; error?: string } = { entries }
    if (list.length && entries.length !== list.length) result.error = '部分文献的引用键无法读取。'
    return result
  } catch {
    return { entries: [], error: 'BibTeX 文件无法解析。请检查文献条目格式。' }
  }
}
