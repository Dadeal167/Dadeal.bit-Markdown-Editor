import { useEffect, useId, useRef, useState } from 'react'
import type { DocFolder } from './documents'

export function FolderDot({ folder }: { folder?: DocFolder }) {
  return <span className="zh-folder-dot" data-color={folder?.color ?? 'slate'} aria-hidden="true" />
}

export default function FolderPicker({ folders, folderId, label, compact, onMove }: {
  folders: readonly DocFolder[]; folderId?: string; label: string; compact?: boolean; onMove(folderId?: string): void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const folder = folders.find(({ id }) => id === folderId)
  const name = folder?.name ?? '未分类'
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  return <div className={compact ? 'zh-folder-picker zh-folder-picker--compact' : 'zh-folder-picker'} ref={root}
    onKeyDown={(event) => {
      if (open && event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      }
    }} onBlur={(event) => {
      if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }}>
    <button type="button" className="zh-folder-picker__trigger" ref={trigger} title={compact ? name : label}
      aria-label={compact ? label + '：' + name : label} aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => setOpen(!open)}>
      {compact ? <><FolderDot folder={folder} /><span>{name}</span></> : '移动'}
    </button>
    {open && <div id={menuId} className="zh-folder-picker__options" role="group" aria-label="移到文件夹">
      {[undefined, ...folders].map((target) => <button type="button" key={target?.id ?? ''} title={target?.name}
        aria-pressed={target?.id === folder?.id} onClick={() => { onMove(target?.id); setOpen(false); trigger.current?.focus() }}>
        <FolderDot folder={target} /><span>{target?.name ?? '未分类'}</span>
      </button>)}
    </div>}
  </div>
}
