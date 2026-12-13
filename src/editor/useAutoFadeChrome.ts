import { useLayoutEffect, type RefObject } from 'react'
import type { Editor } from '@tiptap/core'
import { FLOW_OVERLAYS, hasFlowOverlay } from './flowInteractions'

const KEY = 'dadealbit-auto-fade-chrome-v1'
const CHROME = '.zh-toolbar-dock--bar, .zh-statusbar'
const BLOCKERS = FLOW_OVERLAYS + ',[data-selection-bubble],.zh-outline,.zh-workspace,.zh-split-pane,.zh-scratch'

export function loadAutoFadeChrome() {
  try { return localStorage.getItem(KEY) === 'on' } catch { return false }
}

export function saveAutoFadeChrome(enabled: boolean) {
  try { localStorage.setItem(KEY, enabled ? 'on' : 'off') } catch { /* Settings remain active for this page. */ }
}

export function useAutoFadeChrome(root: RefObject<HTMLDivElement | null>, editor: Editor | null, enabled: boolean) {
  useLayoutEffect(() => {
    if (!root.current || !editor || !enabled) return
    const page = root.current
    const instance = editor
    const desktop = matchMedia('screen and (min-width: 900px) and (hover: hover) and (pointer: fine)')
    const listeners = new AbortController()
    const passive = { passive: true, signal: listeners.signal }
    let timer: number | undefined
    let nearChrome = false

    function reveal() {
      window.clearTimeout(timer)
      timer = undefined
      page.removeAttribute('data-chrome-faded')
    }

    function canFade() {
      return !instance.isDestroyed && instance.isEditable && desktop.matches && !nearChrome &&
        !page.hasAttribute('data-reading') && document.documentElement.dataset.toolbarMode === 'bar' &&
        instance.view.dom === document.activeElement && !instance.view.composing &&
        !document.querySelector(CHROME.split(', ').map((part) => part + ':hover').join(',')) && !hasFlowOverlay(BLOCKERS)
    }

    function schedule() {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = undefined
        if (canFade()) page.dataset.chromeFaded = 'true'
      }, 700)
    }

    function check() {
      if (page.hasAttribute('data-chrome-faded') && !canFade()) reveal()
    }

    const isEditorInput = (event: Event) => !editor.isDestroyed && event.target === editor.view.dom
    page.addEventListener('beforeinput', (event) => {
      if (event.isTrusted && !event.isComposing && isEditorInput(event) &&
        /^(insertText|insertParagraph|insertLineBreak|deleteContent)/.test(event.inputType)) schedule()
    }, passive)
    page.addEventListener('keydown', (event) => {
      if (event.isTrusted && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey &&
        isEditorInput(event) && ['Enter', 'Backspace', 'Delete'].includes(event.key)) schedule()
    }, passive)
    page.addEventListener('compositionstart', reveal, passive)
    window.addEventListener('pointermove', (event) => {
      const target = event.target instanceof Element && event.target.closest(CHROME)
      nearChrome = event.clientY <= 76 || event.clientY >= innerHeight - 64 || Boolean(target)
      if (nearChrome) reveal()
    }, passive)
    document.addEventListener('focusin', (event) => { if (!isEditorInput(event)) reveal() }, passive)
    window.addEventListener('blur', reveal, passive)
    desktop.addEventListener('change', reveal, passive)
    const observer = new MutationObserver(check)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['open', 'hidden', 'aria-hidden', 'data-reading'] })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-toolbar-mode'] })
    return () => { listeners.abort(); observer.disconnect(); reveal() }
  }, [root, editor, enabled])
}
