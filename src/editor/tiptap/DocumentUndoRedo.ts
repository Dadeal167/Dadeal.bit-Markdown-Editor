import { UndoRedo } from '@tiptap/extensions'
import { history } from '@tiptap/pm/history'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'

const historyKey = history().spec.key
export const restoreDocumentHistoryKey = new PluginKey<{ history: unknown }>('restoreDocumentHistory')

export function isDocumentHistoryTransaction(transaction: Transaction) {
  return Boolean((historyKey && transaction.getMeta(historyKey)) || transaction.getMeta(restoreDocumentHistoryKey))
}

export function documentHistory(state: EditorState): unknown {
  return historyKey?.getState(state)
}

export const DocumentUndoRedo = UndoRedo.extend({
  addProseMirrorPlugins() {
    const base = history(this.options)
    const field = base.spec.state
    if (!field) return [base]
    return [new Plugin({
      ...base.spec,
      state: {
        ...field,
        apply(transaction, value, previous, next) {
          const restore = transaction.getMeta(restoreDocumentHistoryKey)
          if (restore) return restore.history ?? field.init({ schema: next.schema }, next)
          return field.apply(transaction, value, previous, next)
        },
      },
    })]
  },
})
