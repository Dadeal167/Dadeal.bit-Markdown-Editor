import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconSearch } from '../icons'
import './commandMenu.css'

export interface CommandItem {
  id: string
  label: string
  group: string
  keywords?: string
  description?: string
  badge?: string
  run(): void
}

const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase()

function termScore(field: string, word: string): number {
  if (field === word) return 0
  const start = field.indexOf(word)
  if (start === 0) return 1
  if (start > 0) return 4 + Math.min(start, 12)
  // Ordered characters support queries such as “函图” for “插入函数图”.
  let cursor = -1
  let first = -1
  for (const char of word) {
    cursor = field.indexOf(char, cursor + 1)
    if (cursor === -1) return Infinity
    if (first === -1) first = cursor
  }
  return 26 + Math.min(first + (cursor - first + 1 - word.length) * 2, 28)
}

/** Return the displayed order, so keyboard navigation uses the same ranking as the menu. */
export function filterCommandItems(items: readonly CommandItem[], query: string): CommandItem[] {
  const terms = normalize(query).split(/\s+/u).filter(Boolean)
  const groups = new Map<string, { best: number; entries: { item: CommandItem; score: number }[] }>()
  for (const item of items) {
    let score = 0
    if (terms.length) {
      const label = normalize(item.label)
      const aliases = normalize(item.keywords ?? '').split(/[\s,，/]+/u).filter(Boolean)
      const group = normalize(item.group)
      score = terms.reduce((total, term) => total + Math.min(
        termScore(label, term),
        ...aliases.map((alias) => 6 + termScore(alias, term)),
        14 + termScore(group, term),
      ), 0)
    }
    if (!Number.isFinite(score)) continue
    const bucket = groups.get(item.group) ?? { best: score, entries: [] }
    bucket.best = Math.min(bucket.best, score)
    bucket.entries.push({ item, score })
    groups.set(item.group, bucket)
  }
  return [...groups.values()].sort((a, b) => a.best - b.best)
    .flatMap(({ entries }) => entries.sort((a, b) => a.score - b.score).map(({ item }) => item))
}

interface ListProps {
  items: readonly CommandItem[]
  selectedIndex: number
  listId: string
  label: string
  onSelect(item: CommandItem): void
}

function CommandList({ items, selectedIndex, listId, label, onSelect }: ListProps) {
  const list = useRef<HTMLDivElement>(null)
  const selected = useRef<HTMLDivElement>(null)
  const groups = new Map<string, { item: CommandItem; index: number }[]>()
  items.forEach((item, index) => {
    const group = groups.get(item.group) ?? []
    group.push({ item, index })
    groups.set(item.group, group)
  })

  useLayoutEffect(() => {
    const container = list.current
    const option = selected.current
    if (!container || !option) return
    const top = option.offsetTop
    const bottom = top + option.offsetHeight
    if (top < container.scrollTop) container.scrollTop = top
    else if (bottom > container.scrollTop + container.clientHeight) container.scrollTop = bottom - container.clientHeight
  }, [items, selectedIndex])

  return <div ref={list} id={listId} className="zh-commands__list" role="listbox" aria-label={label}>
    {[...groups].map(([group, entries]) => <div key={group} role="group" aria-label={group || undefined}>
      {group && <div className="zh-commands__group" aria-hidden="true">{group}</div>}
      {entries.map(({ item, index }) => <div key={item.id} id={`${listId}-${index}`} role="option"
        ref={index === selectedIndex ? selected : undefined}
        className="zh-commands__option" aria-selected={index === selectedIndex}
        onMouseDown={(event) => event.preventDefault()} onClick={() => onSelect(item)}>
        <span className="zh-commands__label">{item.label}</span>
        {item.description && <span className="zh-commands__description">{item.description}</span>}
        {item.badge && <span className="zh-commands__badge" title={item.badge}>{item.badge}</span>}
      </div>)}
    </div>)}
  </div>
}

const filters = ['全部', '文档', '命令', '章节'] as const
const kind = (item: CommandItem) => item.id.startsWith('doc:') ? 1 : item.id.startsWith('heading:') ? 3 : 2
const frequent = ['new-document', 'formula', 'search-document', 'markdown-source', 'pdf', 'split-view', 'typewriter']

export function CommandPalette({ items, onClose }: { items: readonly CommandItem[]; onClose(): void }) {
  const titleId = useId()
  const listId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(0)
  const [index, setIndex] = useState(0)
  const normalized = normalize(query)
  const prefix = normalized.startsWith('>') ? 2 : normalized.startsWith('@') ? 3 : 0
  const activeFilter = prefix || filter
  const term = prefix ? normalized.slice(1) : normalized
  const matching = useMemo(() => {
    if (!term.trim() && !activeFilter) {
      const recent = items.filter((item) => kind(item) === 1).slice(0, 6)
      return [...recent, ...frequent.flatMap((id) => items.filter((item) => item.id === id))]
    }
    return filterCommandItems(activeFilter ? items.filter((item) => kind(item) === activeFilter) : items, term)
  }, [items, activeFilter, term])
  const active = Math.min(index, matching.length - 1)
  const chooseFilter = (value: number) => {
    setFilter(value)
    if (prefix) setQuery(term.trimStart())
    setIndex(0)
    input.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    const viewport = window.visualViewport
    const updateViewport = () => {
      if (!viewport) return
      element.style.setProperty('--zh-command-viewport-top', `${viewport.offsetTop}px`)
      element.style.setProperty('--zh-command-viewport-height', `${viewport.height}px`)
    }
    updateViewport()
    viewport?.addEventListener('resize', updateViewport)
    viewport?.addEventListener('scroll', updateViewport)
    element.showModal()
    input.current?.focus({ preventScroll: true })
    return () => {
      viewport?.removeEventListener('resize', updateViewport)
      viewport?.removeEventListener('scroll', updateViewport)
      element.close()
    }
  }, [])

  const close = () => {
    dialog.current?.close()
    onClose()
  }
  const select = (command: CommandItem) => {
    close()
    command.run()
  }

  return createPortal(<dialog className="zh-commands zh-commands--palette" data-command-palette ref={dialog}
    aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); close() }}
    onClick={(event) => { if (event.target === event.currentTarget) close() }}>
    <div className="zh-commands__inner">
      <header className="zh-commands__header">
        <h2 id={titleId}>全局命令面板</h2>
        <button type="button" className="zh-commands__close" onClick={close}>关闭</button>
      </header>
      <div className="zh-commands__search">
        <span aria-hidden="true"><IconSearch /></span>
        <input ref={input} type="text" role="combobox" aria-label="搜索文档、标题或命令" aria-expanded="true"
          aria-autocomplete="list" aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          placeholder="搜索文档、标题或命令" value={query}
          onChange={(event) => { setQuery(event.target.value); setIndex(0) }}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing && event.altKey && !event.ctrlKey && !event.metaKey && /^[1-4]$/.test(event.key)) {
              event.preventDefault()
              chooseFilter(Number(event.key) - 1)
              return
            }
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              if (!matching.length) return
              event.preventDefault()
              const step = event.key === 'ArrowUp' ? -1 : 1
              setIndex((active + step + matching.length) % matching.length)
            } else if (event.key === 'Enter' && active >= 0) {
              event.preventDefault()
              select(matching[active])
            }
          }} />
      </div>
      <div className="zh-commands__filters" role="group" aria-label="筛选搜索结果">
        {filters.map((label, value) => <button key={label} type="button" aria-pressed={activeFilter === value}
          onClick={() => chooseFilter(value)}>{label}</button>)}
      </div>
      <CommandList items={matching} selectedIndex={active} listId={listId} label="搜索结果" onSelect={select} />
      {!matching.length && <p className="zh-commands__empty" role="status">没有匹配的文档、标题或命令。</p>}
      <footer className="zh-commands__footer">↑ ↓ 选择 · Alt + 1–4 筛选 · &gt; 命令 · @ 章节</footer>
    </div>
  </dialog>, document.body)
}

interface SlashCommandMenuProps {
  items: readonly CommandItem[]
  query: string
  anchor: { left: number; top: number; bottom: number }
  selectedIndex: number
  onSelect(item: CommandItem): void
  listId?: string
}

export function SlashCommandMenu({ items, query, anchor, selectedIndex, onSelect, listId }: SlashCommandMenuProps) {
  const id = useId()
  const popup = useRef<HTMLDivElement>(null)
  const matching = useMemo(() => filterCommandItems(items, query), [items, query])
  const { left, top, bottom } = anchor

  useLayoutEffect(() => {
    const panel = popup.current
    if (!panel) return
    const viewport = window.visualViewport
    const position = () => {
      const margin = 8
      const minX = (viewport?.offsetLeft ?? 0) + margin
      const minY = (viewport?.offsetTop ?? 0) + margin
      const maxY = minY + (viewport?.height ?? window.innerHeight) - margin * 2
      const availableWidth = (viewport?.width ?? window.innerWidth) - margin * 2
      const width = Math.min(344, availableWidth)
      const above = Math.max(0, top - minY - margin)
      const below = Math.max(0, maxY - bottom - margin)
      const list = panel.firstElementChild
      const desiredHeight = Math.min(344, Math.max(list?.scrollHeight ?? 0, 42) + 10)
      const openAbove = below < desiredHeight && above > below
      const height = Math.min(desiredHeight, openAbove ? above : below)
      Object.assign(panel.style, {
        left: `${Math.min(Math.max(minX, left), minX + availableWidth - width)}px`,
        top: `${openAbove ? Math.max(minY, top - margin - height) : Math.max(minY, bottom + margin)}px`,
        width: `${width}px`, maxHeight: `${height}px`,
        visibility: height > 0 ? 'visible' : 'hidden',
      })
    }
    position()
    window.addEventListener('resize', position)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      window.removeEventListener('resize', position)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [left, top, bottom, matching])

  return createPortal(<div ref={popup} className="zh-commands zh-commands--slash" data-slash-command-menu>
    <CommandList items={matching} selectedIndex={selectedIndex} listId={listId ?? id} label="斜杠指令" onSelect={onSelect} />
    {!matching.length && <p className="zh-commands__empty" role="status">没有匹配的斜杠指令。</p>}
  </div>, document.body)
}
