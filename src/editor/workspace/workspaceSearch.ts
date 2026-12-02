import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { Doc } from '../documents'
import { getAlgebraExpressionKey } from '../math/algebra'
import { findMatches, searchableDocument, snippetOf } from '../search'
import type { WorkspaceFile } from './documentWorkspace'

export const WORKSPACE_SEARCH_LIMIT = 100
const diskDocuments = new WeakMap<WorkspaceFile, Doc>()
const formulaKeys = new WeakMap<PMNode, Set<string>>()

export interface WorkspaceSearchResult {
  file: WorkspaceFile
  query: string
  index: number | null
  snippet: string
  formula?: boolean
  equivalent?: boolean
}

const mathSyntax = /[+\-−‐²³⁰-⁹^*/×÷·⋅()（）{}$\\]/

export function workspaceFormulaMatcher(query: string) {
  // Ordinary text and single symbols continue to use the existing literal search.
  if (!mathSyntax.test(query)) return undefined
  const queryKey = getAlgebraExpressionKey(query)
  if (queryKey === null) return undefined
  return (node: PMNode) => {
    let keys = formulaKeys.get(node)
    if (!keys) {
      keys = new Set()
      const latex = String(node.attrs.latex ?? '')
      if (latex.length <= 640 && !/[<>≠≤≥]|\\(?:ne|neq|le|leq|ge|geq|approx)\b/.test(latex)) {
        const parts = latex.split(/[=＝]/)
        for (const part of parts) {
          const key = getAlgebraExpressionKey(part)
          if (key !== null) keys.add(key)
        }
      }
      formulaKeys.set(node, keys)
    }
    return keys.has(queryKey)
  }
}

function diskDocument(file: WorkspaceFile): Doc | undefined {
  if (!file.source) return
  let doc = diskDocuments.get(file)
  if (!doc) {
    doc = { id: file.path, title: file.handle.name, md: file.source.markdown, at: 0 }
    diskDocuments.set(file, doc)
  }
  return doc
}

export function searchWorkspace(editor: Editor, files: WorkspaceFile[], drafts: ReadonlyMap<string, Doc>, input: string) {
  const query = input.trim()
  const results: WorkspaceSearchResult[] = []
  if (!query) return { results, truncated: false }
  const term = query.normalize('NFKC').toLowerCase()
  const equivalentFormula = workspaceFormulaMatcher(query)
  for (const file of files) {
    const doc = drafts.get(file.path) ?? diskDocument(file)
    if (!doc) continue
    if ([file.path, doc.title].some((name) => name.normalize('NFKC').toLowerCase().includes(term))) {
      results.push({ file, query, index: null, snippet: doc.title })
    }
    const parsed = searchableDocument(editor, doc)
    const available = WORKSPACE_SEARCH_LIMIT + 1 - results.length
    if (parsed && available > 0) {
      for (const [index, match] of findMatches(parsed, query, available, true, equivalentFormula).entries()) {
        results.push({ file, query, index, snippet: snippetOf(match), formula: match.kind === 'formula', equivalent: match.equivalent })
      }
    }
    if (results.length > WORKSPACE_SEARCH_LIMIT) return { results: results.slice(0, WORKSPACE_SEARCH_LIMIT), truncated: true }
  }
  return { results, truncated: false }
}
