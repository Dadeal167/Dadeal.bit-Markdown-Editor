import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Selection } from '@tiptap/pm/state'
import type { Doc } from './documents'
import { documentHistory, restoreDocumentHistoryKey } from './tiptap/DocumentUndoRedo'

const SESSION_KEY = 'dadealbit-document-tabs'

function readTabs(): string[] {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? '[]')
    return Array.isArray(stored) ? [...new Set(stored.filter((id): id is string => typeof id === 'string'))] : []
  } catch { return [] }
}

interface DocumentView {
  top: number
  selection: ReturnType<Selection['toJSON']>
  doc: PMNode
  history: unknown
}

export function useDocumentTabs(enabled: boolean, docs: Doc[], currentId: string) {
  const [openIds, setOpenIds] = useState(() => enabled ? readTabs() : [])
  const views = useRef(new Map<string, DocumentView>())
  const ids = useMemo(() => {
    if (!enabled) return []
    const available = new Set(docs.filter((doc) => !doc.trashedAt).map((doc) => doc.id))
    const visible = openIds.filter((id) => available.has(id))
    return visible.includes(currentId) ? visible : [...visible, currentId]
  }, [currentId, docs, enabled, openIds])
  const sessionTabs = JSON.stringify(ids)

  useEffect(() => {
    if (!enabled) return
    setOpenIds((open) => open.includes(currentId) ? open : [...open, currentId])
  }, [currentId, enabled])
  useEffect(() => {
    if (!enabled) return
    try { sessionStorage.setItem(SESSION_KEY, sessionTabs) } catch { /* Tabs remain available in this page. */ }
  }, [enabled, sessionTabs])

  const capture = useCallback((id: string, editor: Editor | null) => {
    if (!enabled || !editor?.isInitialized || editor.isDestroyed) return
    const { state } = editor
    views.current.set(id, {
      top: window.scrollY, selection: state.selection.toJSON(), doc: state.doc, history: documentHistory(state),
    })
  }, [enabled])

  const restore = useCallback((id: string, editor: Editor) => {
    if (editor.isDestroyed) return
    const { state } = editor
    if (!enabled) {
      // 即使关闭标签页，切换文档时也要清空上篇撤销栈，防止 Ctrl+Z 串文档
      const resetTx = state.tr.setMeta(restoreDocumentHistoryKey, { history: undefined }).setMeta('addToHistory', false)
      editor.view.dispatch(resetTx)
      return
    }
    const view = views.current.get(id)
    // Only use stored steps when the restored document has the same structure and content.
    const history = view?.doc.eq(state.doc) ? view.history : undefined
    const transaction = state.tr.setMeta(restoreDocumentHistoryKey, { history }).setMeta('addToHistory', false)
    if (view && editor.isInitialized) {
      let selection: Selection
      try { selection = Selection.fromJSON(state.doc, view.selection) }
      catch { selection = Selection.atStart(state.doc) }
      transaction.setSelection(selection)
    }
    editor.view.dispatch(transaction)
    window.scrollTo({ top: view?.top ?? 0, behavior: 'instant' })
  }, [enabled])

  const close = useCallback((id: string) => {
    views.current.delete(id)
    setOpenIds((open) => open.filter((item) => item !== id))
  }, [])

  const closeMany = useCallback((targets: readonly string[]) => {
    const drop = new Set(targets)
    for (const id of drop) views.current.delete(id)
    setOpenIds((open) => open.filter((item) => !drop.has(item)))
  }, [])

  const reorder = useCallback((source: string, target: string, after: boolean) => {
    if (source === target || !ids.includes(source) || !ids.includes(target)) return
    const next = ids.filter(id => id !== source)
    next.splice(next.indexOf(target) + Number(after), 0, source)
    setOpenIds(next)
  }, [ids])

  return { ids, capture, restore, close, closeMany, reorder }
}
