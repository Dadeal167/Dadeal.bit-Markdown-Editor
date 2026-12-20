import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { Editor } from '@tiptap/core'
import { docLabel, type Doc } from '../documents'
import { getMarkdown, setMarkdown } from '../editorActions'
import { renderSourcePreview } from './sourceReview'
import './splitView.css'

interface Props {
  active: boolean
  editor: Editor
  drafts: readonly Doc[]
  currentId: string
  ratio: number
  onResize: (ratio: number) => void
  onEdit: (id: string) => boolean
  onClose: () => void
  resolveAsset: (id: string, src: string) => Promise<Blob | null>
}

export default function SplitViewPane({ active, editor, drafts, currentId, ratio, onResize, onEdit, onClose, resolveAsset }: Props) {
  const [mode, setMode] = useState<'draft' | 'source'>('draft')
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState<{ id: string; md: string; html?: string }>()
  const [markdown, setMarkdownText] = useState('')
  const [editableSource, setEditableSource] = useState(false)
  const [feedback, setFeedback] = useState('')
  const source = useRef<HTMLTextAreaElement>(null)
  const applyingSource = useRef(false)
  const syncTimer = useRef<number | undefined>(undefined)
  const editableRef = useRef(false)
  editableRef.current = editableSource
  const pointer = useRef<{ id: number; x: number; ratio: number; width: number }>(null)
  const peers = drafts.filter((doc) => doc.id !== currentId)
  const target = peers.find((doc) => doc.id === selected) ?? peers[0]
  const targetId = target?.id
  const targetMd = target?.md

  useEffect(() => {
    if (!active || mode !== 'draft' || targetId === undefined || targetMd === undefined) return
    let generation = 0
    function refresh(id: string, md: string) {
      const request = ++generation
      void renderSourcePreview(editor, md, (src) => resolveAsset(id, src)).then(
        (html) => { if (generation === request) setPreview({ id, md, html }) },
        () => { if (generation === request) setPreview({ id, md }) },
      )
    }
    refresh(targetId, targetMd)
    const observer = new MutationObserver(() => refresh(targetId, targetMd))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => { generation++; observer.disconnect() }
  }, [active, mode, editor, targetId, targetMd, resolveAsset])

  useEffect(() => {
    if (!active || mode !== 'source') return
    let timer: number | undefined
    const refresh = () => {
      timer = undefined
      if (editor.isDestroyed || applyingSource.current) return
      if (editableRef.current && document.activeElement === source.current) return
      setMarkdownText(getMarkdown(editor))
    }
    const update = () => { timer ??= window.setTimeout(refresh, 200) }
    refresh()
    editor.on('update', update)
    return () => {
      editor.off('update', update)
      window.clearTimeout(timer)
      window.clearTimeout(syncTimer.current)
      syncTimer.current = undefined
    }
  }, [active, editor, currentId, mode])

  function applySourceNow(nextMd: string) {
    window.clearTimeout(syncTimer.current)
    syncTimer.current = undefined
    if (editor.isDestroyed || !editor.isEditable) return
    applyingSource.current = true
    try {
      setMarkdown(editor, nextMd, true)
      setFeedback('已同步到正文')
    } finally {
      applyingSource.current = false
    }
  }

  function handleSourceChange(nextMd: string) {
    setMarkdownText(nextMd)
    if (!editableSource) return
    window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => applySourceNow(nextMd), 320)
  }

  function resize(value: number) {
    onResize(Math.max(30, Math.min(70, Math.round(value))))
  }

  function startResize(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointer.current) return
    const width = event.currentTarget.parentElement?.clientWidth ?? 0
    if (width <= 12) return
    pointer.current = { id: event.pointerId, x: event.clientX, ratio, width: width - 12 }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveResize(event: PointerEvent<HTMLDivElement>) {
    const drag = pointer.current
    if (drag?.id === event.pointerId) resize(drag.ratio + (event.clientX - drag.x) * 100 / drag.width)
  }

  function endResize(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current?.id === event.pointerId) pointer.current = null
  }

  function keyResize(event: KeyboardEvent<HTMLDivElement>) {
    const values: Record<string, number> = { ArrowLeft: ratio - 2, ArrowRight: ratio + 2, Home: 30, End: 70 }
    if (!Object.hasOwn(values, event.key)) return
    event.preventDefault()
    resize(values[event.key])
  }

  async function copy() {
    const latest = editableSource ? markdown : getMarkdown(editor)
    if (!editableSource) setMarkdownText(latest)
    try {
      await navigator.clipboard.writeText(latest)
      setFeedback('已复制 Markdown 源码。')
    } catch {
      source.current?.focus()
      source.current?.select()
      setFeedback(document.execCommand('copy') ? '已复制 Markdown 源码。' : '已选中源码，可按 Ctrl+C 或 ⌘C 复制。')
    }
  }

  if (!active) return null
  const shown = preview?.id === targetId && preview?.md === targetMd ? preview : undefined
  return <>
    <div className="zh-split-divider" role="separator" aria-label="调整左栏宽度"
      aria-orientation="vertical" aria-valuemin={30} aria-valuemax={70} aria-valuenow={ratio}
      tabIndex={0} onKeyDown={keyResize} onPointerDown={startResize} onPointerMove={moveResize}
      onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize} />
    <aside className="zh-split-pane" aria-label="分屏对照">
      <div className="zh-split-controls" role="group" aria-label="分屏模式">
        <button type="button" aria-pressed={mode === 'draft'} onClick={() => setMode('draft')}>对照草稿</button>
        <button type="button" aria-pressed={mode === 'source'} onClick={() => { setFeedback(''); setMode('source') }}>Markdown 源码实时对照</button>
        <button type="button" className="zh-split-close" onClick={onClose}>关闭分屏</button>
      </div>
      {mode === 'draft' ? target ? <>
        <div className="zh-split-controls zh-split-drafts">
          <label>对照草稿 <select value={target.id} onChange={(event) => setSelected(event.target.value)}>
            {peers.map((doc) => <option key={doc.id} value={doc.id}>{docLabel(doc)}</option>)}
          </select></label>
          <button type="button" onClick={() => { if (onEdit(target.id)) setSelected(currentId) }}>在左侧编辑此草稿</button>
        </div>
        <h2 className="zh-split-title">{docLabel(target)}</h2>
        {shown?.html ? <iframe className="zh-split-document" title="对照草稿预览" sandbox="" srcDoc={shown.html} />
          : <p className="zh-split-empty" role="status">{shown ? '无法预览这篇草稿。' : '正在生成草稿预览…'}</p>}
      </> : <div className="zh-split-empty">
        <p>还没有其他草稿可供对照。新建一篇草稿后可在这里选择。</p>
        <button type="button" onClick={() => setMode('source')}>查看当前草稿源码</button>
      </div> : <>
        <div className="zh-split-controls">
          <button
            type="button"
            aria-pressed={editableSource}
            disabled={!editor.isEditable}
            title={editableSource ? '切回只读对照' : '允许在右侧直接编辑 Markdown 源码并实时同步到左侧正文'}
            onClick={() => {
              if (editableSource && syncTimer.current !== undefined) applySourceNow(markdown)
              setEditableSource((v) => !v)
              setFeedback('')
            }}
          >
            {editableSource ? '编辑源码中' : '编辑源码'}
          </button>
          <button type="button" onClick={() => void copy()}>复制源码</button>
          {feedback && <span role="status">{feedback}</span>}
        </div>
        <textarea ref={source} className="zh-split-document" aria-label="当前草稿 Markdown 源码"
          value={markdown} readOnly={!editableSource} spellCheck={false}
          onChange={(event) => handleSourceChange(event.target.value)}
          onBlur={() => { if (editableSource && syncTimer.current !== undefined) applySourceNow(markdown) }} />
      </>}
    </aside>
  </>
}
