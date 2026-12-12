import { useLayoutEffect } from 'react'
import type { Editor } from '@tiptap/core'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import { isDocumentHistoryTransaction } from './DocumentUndoRedo'

const STORAGE_KEY = 'dadealbit-typewriter-v1'
const MANUAL_COOLDOWN = 1200
const TARGET_HEIGHT = 0.45
const DEAD_ZONE = 28
const SMOOTH_DURATION = 220
const NAVIGATION_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])
const EDIT_KEYS = new Set(['Enter', 'Backspace', 'Delete'])
const INPUT_TYPES = new Set(['insertText', 'insertParagraph', 'insertLineBreak', 'deleteContentBackward', 'deleteContentForward'])
const BLOCKING_UI = 'dialog[open], [role="dialog"]:not(dialog), .zh-modal-mask, .zh-menu, .zh-search, .zh-editor-context, [data-slash-command-menu], [data-academic-assistant]'

export function loadTypewriterMode() {
  try { return localStorage.getItem(STORAGE_KEY) === 'on' }
  catch { return false }
}

export function saveTypewriterMode(enabled: boolean) {
  try { localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off') }
  catch { /* The setting remains active for this session. */ }
}

function attachTypewriter(editor: Editor) {
  const view = editor.view
  const surface = view.dom
  const listeners = new AbortController()
  const signal = listeners.signal
  const capture = { capture: true, signal }
  const passive = { passive: true, signal }
  const media = matchMedia('(prefers-reduced-motion: reduce)')
  const screen = matchMedia('screen')
  const pointers = new Set<number>()
  let composing = false
  let compositionSettlesAt = 0
  let manualUntil = 0
  let intent: { kind: 'edit' | 'move'; until: number } | undefined
  let frame = 0
  let anim: { frame: number; start: number; from: number; to: number; expected: number } | undefined
  let ownInstant: { top: number; timer: number } | undefined

  function available() {
    return !editor.isDestroyed && editor.isEditable && document.activeElement === surface && screen.matches &&
      !document.hidden && !composing && !view.composing && performance.now() >= compositionSettlesAt &&
      performance.now() >= manualUntil && !pointers.size &&
      ![...document.querySelectorAll(BLOCKING_UI)].some((element) => element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility === 'visible')
  }

  function clearOwnInstant() {
    if (ownInstant) window.clearTimeout(ownInstant.timer)
    ownInstant = undefined
  }

  function rememberInstant(top: number) {
    clearOwnInstant()
    ownInstant = { top, timer: window.setTimeout(clearOwnInstant, 120) }
  }

  function stopScroll() {
    if (anim) cancelAnimationFrame(anim.frame)
    anim = undefined
  }

  function cancel() {
    intent = undefined
    cancelAnimationFrame(frame)
    frame = 0
    stopScroll()
    clearOwnInstant()
  }

  function centerCaret() {
    frame = 0
    const selection = view.state.selection
    if (!available() || !(selection instanceof TextSelection) || !selection.empty) return
    const viewport = window.visualViewport
    const center = (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) * TARGET_HEIGHT
    let delta: number
    try {
      const caret = view.coordsAtPos(selection.head)
      delta = (caret.top + caret.bottom) / 2 - center
    } catch { return }
    if (Math.abs(delta) <= DEAD_ZONE) return
    const doc = document.scrollingElement
    if (!doc) return
    const last = window.scrollY
    const target = Math.max(0, Math.min(last + delta, doc.scrollHeight - doc.clientHeight))
    if (Math.abs(last - target) < 1) return
    stopScroll()
    if (media.matches) {
      rememberInstant(target)
      window.scrollTo({ top: target, behavior: 'instant' })
      return
    }
    const start = performance.now()
    const current = { frame: 0, start, from: last, to: target, expected: last }
    anim = current
    const tick = (now: number) => {
      if (anim !== current) return
      if (!available()) { stopScroll(); return }
      const progress = Math.min(1, Math.max(0, (now - current.start) / SMOOTH_DURATION))
      const eased = 1 - (1 - progress) ** 3
      const next = current.from + (current.to - current.from) * eased
      current.expected = next
      rememberInstant(next)
      window.scrollTo({ top: next, behavior: 'instant' })
      if (progress < 1) current.frame = requestAnimationFrame(tick)
      else anim = undefined
    }
    current.frame = requestAnimationFrame(tick)
  }

  function mark(kind: 'edit' | 'move') {
    if (available() && view.state.selection.empty) intent = { kind, until: performance.now() + 180 }
  }

  function onTransaction({ transaction }: { transaction: Transaction }) {
    const replacesDocument = transaction.steps.some((step) => step instanceof ReplaceStep &&
      step.from === 0 && step.to === transaction.before.content.size)
    const next = view.state.selection
    if (isDocumentHistoryTransaction(transaction) || transaction.getMeta('preventUpdate') || replacesDocument || !next.empty) {
      cancel()
      return
    }
    if (!intent || performance.now() > intent.until) {
      if (transaction.docChanged || transaction.selectionSet) cancel()
      return
    }
    const matches = intent.kind === 'edit' ? transaction.docChanged
      : transaction.selectionSet && !transaction.docChanged && transaction.getMeta('pointer') !== true
    if (!matches) return
    intent = undefined
    if (!frame) frame = requestAnimationFrame(centerCaret)
  }

  function manualScroll() {
    manualUntil = performance.now() + MANUAL_COOLDOWN
    cancel()
  }

  function onScroll() {
    const top = window.scrollY
    if (anim && available() && Math.abs(top - anim.expected) <= 3) return
    if (ownInstant && available() && Math.abs(top - ownInstant.top) <= 3) return
    manualScroll()
  }

  surface.addEventListener('keydown', (event) => {
    if (!event.isTrusted) return
    if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey && NAVIGATION_KEYS.has(event.key)) {
      cancel()
    } else if (NAVIGATION_KEYS.has(event.key)) mark('move')
    else if (EDIT_KEYS.has(event.key)) mark('edit')
  }, capture)
  surface.addEventListener('beforeinput', (event) => {
    if (!event.isTrusted) return
    if (!event.isComposing && INPUT_TYPES.has(event.inputType)) mark('edit')
    else cancel()
  }, capture)
  surface.addEventListener('compositionstart', () => { composing = true; cancel() }, capture)
  surface.addEventListener('compositionend', () => {
    composing = false
    compositionSettlesAt = performance.now() + 80
    cancel()
  }, capture)
  surface.addEventListener('blur', () => { composing = false; cancel() }, capture)
  document.addEventListener('pointerdown', (event) => { pointers.add(event.pointerId); cancel() }, capture)
  for (const event of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(event, (pointer) => pointers.delete(pointer.pointerId), capture)
  }
  window.addEventListener('blur', () => { pointers.clear(); cancel() }, { signal })
  window.addEventListener('wheel', manualScroll, { ...capture, passive: true })
  window.addEventListener('touchmove', manualScroll, { ...capture, passive: true })
  window.addEventListener('scroll', onScroll, passive)
  document.addEventListener('visibilitychange', cancel, { signal })
  editor.on('transaction', onTransaction)
  return () => {
    listeners.abort()
    editor.off('transaction', onTransaction)
    cancel()
  }
}

export function useTypewriterMode(editor: Editor | null, active: boolean, documentId: string) {
  useLayoutEffect(() => {
    if (!active || !editor) return
    let disconnect: (() => void) | undefined
    const stop = () => { disconnect?.(); disconnect = undefined }
    const connect = () => { disconnect ??= attachTypewriter(editor) }
    if (!editor.isDestroyed) connect()
    editor.on('mount', connect)
    editor.on('unmount', stop)
    return () => {
      editor.off('mount', connect)
      editor.off('unmount', stop)
      stop()
    }
  }, [editor, active, documentId])
}
