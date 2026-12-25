import { applyHighlight, highlights } from './tiptap/Highlight'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { convertSelectionToMath, editorViewport, FLOW_OVERLAYS, hasFlowOverlay, inlineMathText, placeEditorFloat, textSelection } from './flowInteractions'
import { IconBold, IconClearFormat, IconCode, IconFormula, IconItalic, IconLink, IconSpark, IconTypeface } from './icons'
import { TEXT_COLORS } from './typography'
import './flowPanels.css'

interface Props {
  editor: Editor
  onColor(color: string): boolean
  onClearColor(): boolean
  onLink(text: string): void
  onAcademic(): void
  onSpeak?(text: string): void
  onClearFormat(): void
}

function visibleSelection(editor: Editor) {
  const { state, view } = editor
  const { selection } = state
  if (!(selection instanceof TextSelection) || selection.empty) return null
  let code = false
  state.doc.nodesBetween(selection.from, selection.to, (node) => {
    if (node.type.spec.code) code = true
  })
  if (code) return null
  const anchor = view.domAtPos(selection.from, 1)
  const head = view.domAtPos(selection.to, -1)
  const bounds = editorViewport()
  const range = document.createRange()
  range.setStart(anchor.node, anchor.offset)
  range.setEnd(head.node, head.offset)
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0 &&
    rect.bottom > bounds.top && rect.top < bounds.bottom && rect.right > bounds.left && rect.left < bounds.right)
  if (!rects.length) return null
  return {
    left: Math.max(bounds.left, Math.min(...rects.map((rect) => rect.left))),
    right: Math.min(bounds.right, Math.max(...rects.map((rect) => rect.right))),
    top: Math.max(bounds.top, rects[0].top),
    bottom: Math.min(bounds.bottom, rects.at(-1)!.bottom),
  }
}

type ToolbarState = { bold: boolean; italic: boolean; code: boolean; math: boolean; academic: boolean }

export default function SelectionBubbleBar({ editor, onColor, onClearColor, onLink, onAcademic, onSpeak, onClearFormat }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const currentRect = useRef<ReturnType<typeof visibleSelection>>(null)
  const refreshPosition = useRef<() => void>(() => undefined)
  const [marks, setMarks] = useState<ToolbarState>()
  const [palette, setPalette] = useState<'ink' | 'highlight' | null>(null)
  const [snipState, setSnipState] = useState<'' | 'busy' | 'done'>('')

  useEffect(() => {
    const surface = editor.view.dom
    const controller = new AbortController()
    const capture = { capture: true, signal: controller.signal }
    const passive = { passive: true, signal: controller.signal }
    let frame = 0
    let pointer: number | null = null
    let suppressed = false
    let shown = false
    let observer: MutationObserver | undefined

    function hide() {
      currentRect.current = null
      if (!shown) return
      shown = false
      setMarks(undefined)
      setPalette(null)
    }
    function watching(active: boolean) {
      if (active && !observer) {
        observer = new MutationObserver(schedule)
        observer.observe(document.body, { subtree: true, childList: true, attributes: true,
          attributeFilter: ['hidden', 'open', 'aria-hidden'] })
      } else if (!active) {
        observer?.disconnect()
        observer = undefined
      }
    }
    function update() {
      frame = 0
      if (editor.isDestroyed) { hide(); return }
      const selection = editor.state.selection
      const eligible = editor.isEditable && !suppressed && pointer === null &&
        selection instanceof TextSelection && !selection.empty &&
        (editor.view.hasFocus() || Boolean(panel.current?.contains(document.activeElement)))
      watching(eligible)
      if (!eligible || hasFlowOverlay()) { hide(); return }
      let rect: ReturnType<typeof visibleSelection>
      try { rect = visibleSelection(editor) } catch { rect = null }
      if (!rect) { hide(); return }
      currentRect.current = rect
      shown = true
      const next = {
        bold: editor.isActive('bold'), italic: editor.isActive('italic'), code: editor.isActive('code'),
        math: Boolean(inlineMathText(editor)), academic: Boolean(textSelection(editor).trim()),
      }
      setMarks((old) => old && Object.keys(next).every((key) => old[key as keyof ToolbarState] === next[key as keyof ToolbarState]) ? old : next)
      if (panel.current) placeEditorFloat(panel.current, rect, false)
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update)
    }
    function suppress() { suppressed = true; hide() }
    function pointerEnd(event: PointerEvent) {
      if (pointer !== event.pointerId) return
      pointer = null
      schedule()
    }
    document.addEventListener('pointerdown', (event) => {
      if (!(event.target instanceof Node) || panel.current?.contains(event.target)) return
      if (surface.contains(event.target) && event.button === 0) {
        suppressed = false
        pointer = event.pointerId
        hide()
      } else suppress()
      schedule()
    }, capture)
    window.addEventListener('pointerup', pointerEnd, capture)
    window.addEventListener('pointercancel', pointerEnd, capture)
    window.addEventListener('blur', () => { pointer = null; suppress(); schedule() }, passive)
    window.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape' && shown && !hasFlowOverlay(FLOW_OVERLAYS)) {
        event.preventDefault()
        event.stopPropagation()
        if (panel.current?.contains(document.activeElement)) editor.view.focus()
        suppress()
      }
      if (!(event.target instanceof Node) || !surface.contains(event.target)) return
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'a') suppress()
      else if (event.shiftKey && /^(Arrow|Home|End|Page)/.test(event.key)) {
        suppressed = false
        schedule()
      } else if ((!event.altKey && !event.ctrlKey && !event.metaKey && event.key.length === 1) ||
        ['Backspace', 'Delete', 'Enter'].includes(event.key)) suppress()
    }, capture)
    surface.addEventListener('beforeinput', suppress, capture)
    surface.addEventListener('compositionstart', suppress, capture)
    document.addEventListener('focusin', schedule, passive)
    document.addEventListener('focusout', schedule, passive)
    window.addEventListener('scroll', schedule, { ...capture, passive: true })
    window.addEventListener('resize', schedule, passive)
    window.visualViewport?.addEventListener('resize', schedule, passive)
    window.visualViewport?.addEventListener('scroll', schedule, passive)
    const transaction = () => {
      if (shown || (!suppressed && pointer === null && !editor.state.selection.empty)) schedule()
    }
    editor.on('transaction', transaction)
    refreshPosition.current = schedule
    schedule()
    return () => {
      controller.abort()
      observer?.disconnect()
      cancelAnimationFrame(frame)
      editor.off('transaction', transaction)
    }
  }, [editor])

  useLayoutEffect(() => {
    if (!marks || !panel.current || !currentRect.current) return
    const element = panel.current
    placeEditorFloat(element, currentRect.current, false)
    const observer = new ResizeObserver(() => refreshPosition.current())
    observer.observe(element)
    return () => observer.disconnect()
  }, [marks, palette])

  if (!marks) return null
  return createPortal(<div className="zh-selection-bubble zh-editor-float" ref={panel} data-selection-bubble
    role="toolbar" aria-label="选区工具">
    <div className="zh-selection-bubble__actions">
      <button type="button" aria-label="加粗" title="加粗" aria-pressed={marks.bold} onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.chain().focus().toggleBold().run()}><IconBold /></button>
      <button type="button" aria-label="斜体" title="斜体" aria-pressed={marks.italic} onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.chain().focus().toggleItalic().run()}><IconItalic /></button>
      <button type="button" aria-label="行内代码" title="行内代码" aria-pressed={marks.code} onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.chain().focus().toggleCode().run()}><IconCode /></button>
      <button type="button" aria-label="文字颜色" title="文字颜色" aria-expanded={palette === 'ink'} onMouseDown={(event) => event.preventDefault()}
        onClick={() => setPalette(palette === 'ink' ? null : 'ink')}><IconTypeface /></button>
      <button type="button" aria-label="荧光笔" title="荧光笔" aria-expanded={palette === 'highlight'}
        onMouseDown={event => event.preventDefault()} onClick={() => setPalette(palette === 'highlight' ? null : 'highlight')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
          <path d="m9 11 9-9 4 4-9 9-4-4ZM9 11l-4 5 3 2 5-3M3 17l2-1 3 2H3Z" />
          <path d="M2 21h19" stroke="#e5b13b" strokeWidth="3" />
        </svg>
      </button>
      <button type="button" aria-label="链接" title="链接" onMouseDown={(event) => event.preventDefault()}
        onClick={() => onLink(textSelection(editor))}><IconLink /></button>
      <button type="button" aria-label="转为公式" title="转为公式" disabled={!marks.math} onMouseDown={(event) => event.preventDefault()}
        onClick={() => convertSelectionToMath(editor)}><IconFormula /></button>
      <button type="button" aria-label="AI 润色" title="AI 润色" disabled={!marks.academic} onMouseDown={(event) => event.preventDefault()}
        onClick={onAcademic}><IconSpark /></button>
      <button type="button" aria-label="复制选区为高清图片" title={snipState === 'done' ? '已复制选区 PNG 卡片' : '将选中内容复制为高清 PNG 图片卡片'}
        data-selection-copy-png disabled={!marks.academic || snipState === 'busy'}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (snipState === 'busy') return
          setSnipState('busy')
          void import('./publication/snippetPng')
            .then(async (m) => {
              const r = await m.renderSelectionToPng(editor)
              await m.copyPngOrDownload(r.blob, 'dadealbit-snippet.png')
              setSnipState('done')
            })
            .catch(() => setSnipState(''))
            .finally(() => window.setTimeout(() => setSnipState(''), 1800))
        }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {snipState === 'done'
            ? <path d="M5 13l4 4L19 7" />
            : <><rect x="3" y="4" width="18" height="16" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m21 15-4.5-4.5L7 20" /></>}
        </svg>
      </button>
      {onSpeak && (
        <button type="button" aria-label="朗读" title="让桌宠朗读选中文字" disabled={!marks.academic}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onSpeak(textSelection(editor))}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.5 8.5a5 5 0 0 1 0 7" />
            <path d="M18.8 5.8a9 9 0 0 1 0 12.4" />
          </svg>
        </button>
      )}
      <button type="button" aria-label="清除格式" title="清除格式" onMouseDown={(event) => event.preventDefault()}
        onClick={onClearFormat}><IconClearFormat /></button>
    </div>
    {palette === 'highlight' && <div className="zh-selection-bubble__colors" role="group" aria-label="荧光笔颜色">
      {highlights.map(({ id, name, color }) => <button key={id} type="button" title={name} aria-label={name}
        aria-pressed={editor.isActive('highlight', { shade: id })} onMouseDown={event => event.preventDefault()}
        onClick={() => { applyHighlight(editor, id); setPalette(null) }}>
        <span style={{ backgroundColor: color }} />
      </button>)}
      <button type="button" onMouseDown={event => event.preventDefault()}
        onClick={() => { applyHighlight(editor); setPalette(null) }}>清除高亮</button>
    </div>}
    {palette === 'ink' && <div className="zh-selection-bubble__colors" role="group" aria-label="常用文字颜色">
      {TEXT_COLORS.map(({ label, value }) => <button key={value} type="button" title={label} aria-label={label}
        onMouseDown={(event) => event.preventDefault()} onClick={() => { onColor(value); setPalette(null) }}>
        <span style={{ backgroundColor: value }} />
      </button>)}
      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { onClearColor(); setPalette(null) }}>清除颜色</button>
    </div>}
  </div>, document.body)
}
