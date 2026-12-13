import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { Selection } from '@tiptap/pm/state'
import { editionBlockLabels, type EditionBlockKind } from './publication/editions'
import { insertEditionBlock, removeEditionBlock, selectedEditionBlock } from './tiptap/EditionBlock'
import { convertSelectionToMath, copyPlainSelection, inlineMathText, textSelection } from './flowInteractions'

export default function EditorContextMenu({ editor, openFormula, openLink, openTable, openAcademic, editionActions, feedback }: {
  editor: Editor
  openFormula(): void
  openLink(): void
  openTable(): void
  openAcademic(): void
  editionActions: boolean
  feedback(message: string): void
}) {
  const [anchor, setAnchor] = useState<{ x: number; y: number }>()
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const { view } = editor
    const isEditableTarget = (target: EventTarget | null) =>
      editor.isEditable && target instanceof Element && !target.closest('[contenteditable="false"]')
    const onContextMenu = (event: MouseEvent) => {
      if (!isEditableTarget(event.target)) return
      event.preventDefault()
      const position = view.posAtCoords({ left: event.clientX, top: event.clientY })
      const { doc, selection } = editor.state
      if (position && (selection.empty || position.pos < selection.from || position.pos > selection.to)) {
        view.dispatch(editor.state.tr.setSelection(Selection.near(doc.resolve(position.pos))))
      }
      setAnchor({ x: event.clientX, y: event.clientY })
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      if (!isEditableTarget(event.target) || event.isComposing) return
      event.preventDefault()
      const { left, bottom } = view.coordsAtPos(editor.state.selection.head)
      setAnchor({ x: left, y: bottom })
    }
    view.dom.addEventListener('contextmenu', onContextMenu)
    view.dom.addEventListener('keydown', onKeyDown)
    return () => {
      view.dom.removeEventListener('contextmenu', onContextMenu)
      view.dom.removeEventListener('keydown', onKeyDown)
    }
  }, [editor])

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!anchor || !menu) return
    const margin = 8
    menu.style.left = Math.max(margin, Math.min(anchor.x, window.innerWidth - menu.offsetWidth - margin)) + 'px'
    menu.style.top = Math.max(margin, Math.min(anchor.y, window.innerHeight - menu.offsetHeight - margin)) + 'px'
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })

    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !menu.contains(event.target)) setAnchor(undefined)
    }
    const dismiss = () => setAnchor(undefined)
    window.addEventListener('pointerdown', dismissOutside, true)
    window.addEventListener('scroll', dismissOutside, true)
    window.addEventListener('resize', dismiss)
    editor.on('update', dismiss)
    return () => {
      window.removeEventListener('pointerdown', dismissOutside, true)
      window.removeEventListener('scroll', dismissOutside, true)
      window.removeEventListener('resize', dismiss)
      editor.off('update', dismiss)
    }
  }, [anchor, editor])

  if (!anchor || !editor.isEditable) return null
  const close = () => {
    setAnchor(undefined)
    editor.view.focus()
  }
  const item = (label: string, action: () => void, disabled = false) =>
    <button key={label} type="button" role="menuitem" tabIndex={-1} disabled={disabled}
      onClick={() => { close(); action() }}>{label}</button>

  return createPortal(<div ref={menuRef} className="zh-editor-context" role="menu" aria-label="编辑器右键菜单"
    onContextMenu={(event) => event.preventDefault()}
    onKeyDown={(event) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        close()
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      const current = items.findIndex((button) => button === document.activeElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    }}>
    {item('撤销', () => editor.commands.undo(), !editor.can().undo())}
    {item('重做', () => editor.commands.redo(), !editor.can().redo())}
    <hr role="separator" />
    {item('加粗', () => editor.commands.toggleBold())}
    {item('斜体', () => editor.commands.toggleItalic())}
    {item('行内代码', () => editor.commands.toggleCode())}
    {item('复制纯文本', () => {
      void copyPlainSelection(editor).then((ok) => feedback(ok ? '已复制纯文本。' : '无法写入剪贴板，可按 Ctrl+C 或 ⌘C 复制。'))
    }, editor.state.selection.empty)}
    <hr role="separator" />
    {item('插入公式', openFormula)}
    {item('转为行内公式', () => convertSelectionToMath(editor), !inlineMathText(editor))}
    {item('插入链接', openLink)}
    {item('插入表格', openTable)}
    {item('AI 学术助手（润色 / 检查）', openAcademic, !textSelection(editor).trim())}
    {editionActions && <><hr role="separator" />
    {(Object.keys(editionBlockLabels) as EditionBlockKind[]).map((kind) =>
      item('标记为' + editionBlockLabels[kind], () => {
        if (!insertEditionBlock(editor, kind, true)) feedback('无法标记所选内容。请从正文中选择段落。')
      }))}
    {selectedEditionBlock(editor) !== undefined && item('转为正文', () => { removeEditionBlock(editor) })}
    </>}
  </div>, document.body)
}
