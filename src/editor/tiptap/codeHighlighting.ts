import type { Editor } from '@tiptap/core'
import type { Plugin } from '@tiptap/pm/state'

type Highlighter = ReturnType<typeof import('lowlight').createLowlight>
let instance: Highlighter | undefined
let loading: Promise<Highlighter> | undefined
const pending = new WeakMap<Editor, Plugin>()

// Registration initializes decorations from the current document without creating a history step.
export const lowlight = {
  listLanguages: () => instance!.listLanguages(),
  registered: (name: string) => instance!.registered(name),
  highlight: (name: string, text: string) => instance!.highlight(name, text),
  highlightAuto: (text: string) => instance!.highlightAuto(text),
}

export function deferCodeHighlighting(editor: Editor, plugin: Plugin) {
  pending.set(editor, plugin)
}

export function enableCodeHighlighting(editor: Editor) {
  const plugin = pending.get(editor)
  if (!plugin) return
  pending.delete(editor)
  loading ??= import('lowlight').then(({ common, createLowlight }) => createLowlight(common))
  void loading.then(highlighter => {
    if (editor.isDestroyed) return
    instance = highlighter
    editor.registerPlugin(plugin)
  }, () => {
    // Keep plain code editable and allow a later mount to retry the chunk.
    loading = undefined
    if (!editor.isDestroyed) pending.set(editor, plugin)
  })
}
