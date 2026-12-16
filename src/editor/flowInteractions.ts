import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { TextSelection } from '@tiptap/pm/state'

export const FLOW_OVERLAYS = [
  'dialog[open]', '[role="dialog"]:not(dialog)', '.zh-modal-mask', '.zh-menu', '.zh-sidebar-backdrop', '.zh-folder-picker__options', '.zh-typomenu',
  '.zh-search', '.zh-editor-context', '[data-slash-command-menu]', '[data-academic-assistant]',
  '[data-flow-math]', '.zh-fx:not([hidden])', '.zh-tablemenu', '.zh-imgmenu',
].join(',')

export function hasFlowOverlay(selector = FLOW_OVERLAYS) {
  return Array.from(document.querySelectorAll<HTMLElement>(selector))
    .some((element) => !element.hidden && element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible')
}

export function textSelection(editor: Editor) {
  const { selection, doc } = editor.state
  if (!(selection instanceof TextSelection) || selection.empty) return ''
  return doc.textBetween(selection.from, selection.to, '\n')
}

export function inlineMathText(editor: Editor) {
  const { doc, selection } = editor.state
  if (!(selection instanceof TextSelection) || selection.empty ||
    !selection.$from.sameParent(selection.$to) || selection.$from.parent.type.name !== 'paragraph') return ''
  let embedded = false
  doc.nodesBetween(selection.from, selection.to, (node) => {
    if (node.isInline && !node.isText) embedded = true
  })
  const text = textSelection(editor)
  return embedded || !text.trim() ? '' : text
}

export function convertSelectionToMath(editor: Editor) {
  const latex = inlineMathText(editor)
  const { state, view } = editor
  if (!latex || !editor.isEditable || !state.schema.nodes.mathInline) return
  const node = state.schema.nodes.mathInline.create({ latex })
  const tr = closeHistory(state.tr).replaceSelectionWith(node, false)
  view.dispatch(tr)
  view.focus()
}

export async function copyPlainSelection(editor: Editor) {
  const { state, view } = editor
  if (state.selection.empty) return false
  const text = view.someProp('clipboardTextSerializer', (serialize) => serialize(state.selection.content(), view)) ??
    state.doc.textBetween(state.selection.from, state.selection.to, '\n')
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const field = document.createElement('textarea')
    field.value = text
    field.setAttribute('readonly', '')
    Object.assign(field.style, { position: 'fixed', inset: '0 auto auto 0', opacity: '0', pointerEvents: 'none' })
    document.body.append(field)
    field.select()
    try { return document.execCommand('copy') }
    catch { return false }
    finally {
      const restore = document.activeElement === field
      field.remove()
      if (restore && !editor.isDestroyed && editor.isEditable) editor.view.focus()
    }
  }
}

export function editorViewport() {
  const viewport = window.visualViewport
  const left = (viewport?.offsetLeft ?? 0) + 8
  const right = left + (viewport?.width ?? document.documentElement.clientWidth) - 16
  const top = (viewport?.offsetTop ?? 0) + 8
  const bottom = top + (viewport?.height ?? window.innerHeight) - 16
  const toolbar = document.querySelector('.zh-toolbar-dock--bar')?.getBoundingClientRect()
  const status = document.querySelector('.zh-statusbar')?.getBoundingClientRect()
  return { left, right, top: Math.max(top, (toolbar?.bottom ?? 0) + 4), bottom: Math.min(bottom, status?.top ?? bottom) }
}

export function placeEditorFloat(panel: HTMLElement, rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>, preferBelow: boolean) {
  const bounds = editorViewport()
  panel.style.maxWidth = Math.max(1, bounds.right - bounds.left) + 'px'
  panel.style.maxHeight = Math.max(1, bounds.bottom - bounds.top) + 'px'
  const width = panel.offsetWidth
  const height = panel.offsetHeight
  const above = Math.max(0, rect.top - bounds.top - 8)
  const below = Math.max(0, bounds.bottom - rect.bottom - 8)
  const flip = preferBelow ? below < height && above > below : above < height && below > above
  const opensBelow = preferBelow !== flip
  const left = (rect.left + rect.right - width) / 2
  const top = opensBelow ? rect.bottom + 8 : rect.top - 8 - height
  panel.style.left = Math.max(bounds.left, Math.min(left, bounds.right - width)) + 'px'
  panel.style.top = Math.max(bounds.top, Math.min(top, bounds.bottom - height)) + 'px'
  panel.dataset.side = opensBelow ? 'below' : 'above'
}
