import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { KeyboardEvent } from 'react'

export interface OpenDocumentTab {
  id: string
  title: string
  pending: boolean
  description: string
}

export const documentTabId = (id: string) => 'zh-document-tab-' + encodeURIComponent(id)

interface Props {
  tabs: OpenDocumentTab[]
  currentId: string
  onSelect(id: string): boolean
  onClose(id: string): void
  onCloseOthers?(id: string): void
  onCloseRight?(id: string): void
  onDuplicate?(id: string): void
  onCreate(): void
  onReorder(source: string, target: string, after: boolean): void
}

export default function DocumentTabs({ tabs, currentId, onSelect, onClose, onCloseOthers, onCloseRight, onDuplicate, onCreate, onReorder }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const dragged = useRef<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; after: boolean }>()
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number }>()
  const menuRef = useRef<HTMLDivElement>(null)
  const endDrag = () => {
    dragged.current = null
    setDrop(undefined)
  }
  const currentTitle = tabs.find((tab) => tab.id === currentId)?.title

  useEffect(() => {
    if (!tabMenu) return
    const onDown = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      setTabMenu(undefined)
    }
    const onKey = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setTabMenu(undefined)
    }
    const dismiss = () => setTabMenu(undefined)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [tabMenu])

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!tabMenu || !menu) return
    const margin = 8
    menu.style.left = Math.max(margin, Math.min(tabMenu.x, window.innerWidth - menu.offsetWidth - margin)) + 'px'
    menu.style.top = Math.max(margin, Math.min(tabMenu.y, window.innerHeight - menu.offsetHeight - margin)) + 'px'
  }, [tabMenu])

  useLayoutEffect(() => {
    const strip = list.current
    const current = buttons.current.get(currentId)?.parentElement
    if (!strip || !current) return
    const bounds = strip.getBoundingClientRect()
    const target = current.getBoundingClientRect()
    if (target.left < bounds.left) strip.scrollLeft += target.left - bounds.left
    else if (target.right > bounds.right) strip.scrollLeft += target.right - bounds.right
  }, [currentId, currentTitle, tabs.length])

  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = tabs.length
    const next = event.key === 'ArrowLeft' ? (index - 1 + count) % count
      : event.key === 'ArrowRight' ? (index + 1) % count
        : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : undefined
    if (next === undefined) return
    event.preventDefault()
    const id = tabs[next].id
    if (onSelect(id)) buttons.current.get(id)?.focus({ preventScroll: true })
  }

  return <div className="zh-document-tabs">
    <div className="zh-document-tabs__list" role="tablist" aria-label="打开的文档" ref={list}>
      {tabs.map((tab, index) => {
        const current = currentId === tab.id
        return <div className="zh-document-tab" data-active={current || undefined} key={tab.id} role="presentation"
          data-drop={drop?.id === tab.id ? (drop.after ? 'after' : 'before') : undefined}
          onContextMenu={(event) => {
            event.preventDefault()
            setTabMenu({ id: tab.id, x: event.clientX, y: event.clientY })
          }}
          onMouseDown={event => { if (event.button === 1) event.preventDefault() }}
          onAuxClick={event => {
            if (event.button !== 1) return
            event.preventDefault()
            if (tabs.length > 1) onClose(tab.id)
          }}
          onDragOver={event => {
            if (!dragged.current) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            const bounds = event.currentTarget.getBoundingClientRect()
            const after = event.clientX >= bounds.left + bounds.width / 2
            if (dragged.current === tab.id) setDrop(undefined)
            else if (drop?.id !== tab.id || drop.after !== after) setDrop({ id: tab.id, after })
          }}
          onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined)
          }}
          onDrop={event => {
            if (!dragged.current) return
            event.preventDefault()
            if (drop?.id === tab.id) onReorder(dragged.current, tab.id, drop.after)
            endDrag()
          }}>
          <button type="button" role="tab" className="zh-document-tab__select" id={documentTabId(tab.id)}
            aria-controls="zh-document-panel" aria-selected={current} aria-description={tab.description}
            tabIndex={current ? 0 : -1} title={`${tab.title} · ${tab.description}`}
            ref={(button) => { if (button) buttons.current.set(tab.id, button); else buttons.current.delete(tab.id) }}
            onKeyDown={(event) => navigate(event, index)}
            draggable={tabs.length > 1}
            onDragStart={event => {
              dragged.current = tab.id
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('application/x-dadealbit-tab', tab.id)
            }}
            onDragEnd={endDrag}
            onClick={() => onSelect(tab.id)}>
            {tab.pending && <span className="zh-document-tab__pending" aria-hidden="true" />}
            <span className="zh-document-tab__title">{tab.title}</span>
          </button>
          {tabs.length > 1 && <button type="button" className="zh-document-tab__close" aria-label={`关闭「${tab.title}」标签页`}
            title="关闭标签页（也可用鼠标中键）" onMouseDown={(event) => event.preventDefault()} onClick={(event) => {
              const focused = event.currentTarget === document.activeElement
              onClose(tab.id)
              const nextFocus = tab.id === currentId ? tabs[index + 1]?.id ?? tabs[index - 1]?.id : currentId
              if (focused && nextFocus) buttons.current.get(nextFocus)?.focus({ preventScroll: true })
            }}>×</button>}
        </div>
      })}
    </div>
    <button type="button" className="zh-document-tab__add" title="新建文档标签页"
      aria-label="新建文档标签页" onMouseDown={(event) => event.preventDefault()} onClick={onCreate}>+</button>
    {tabMenu && (() => {
      const idx = tabs.findIndex((t) => t.id === tabMenu.id)
      if (idx < 0) return null
      const hasOthers = tabs.length > 1
      const hasRight = idx < tabs.length - 1
      return createPortal(
        <div
          ref={menuRef}
          className="zh-editor-context"
          role="menu"
          aria-label="标签页菜单"
          style={{ left: tabMenu.x, top: tabMenu.y }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {onDuplicate && (
            <button type="button" role="menuitem" onClick={() => { setTabMenu(undefined); onDuplicate(tabMenu.id) }}>
              创建副本
            </button>
          )}
          <button type="button" role="menuitem" disabled={!hasOthers} onClick={() => { setTabMenu(undefined); onClose(tabMenu.id) }}>
            关闭标签页
          </button>
          {onCloseOthers && (
            <button type="button" role="menuitem" disabled={!hasOthers} onClick={() => { setTabMenu(undefined); onCloseOthers(tabMenu.id) }}>
              关闭其他标签
            </button>
          )}
          {onCloseRight && (
            <button type="button" role="menuitem" disabled={!hasRight} onClick={() => { setTabMenu(undefined); onCloseRight(tabMenu.id) }}>
              关闭右侧标签
            </button>
          )}
        </div>,
        document.body,
      )
    })()}
  </div>
}
