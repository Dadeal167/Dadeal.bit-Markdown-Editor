import { useId, useLayoutEffect, useRef, useState } from 'react'
import { IconSearch } from '../icons'
import { displayKey, shortcuts } from '../shortcuts'
import { useAnchoredMenu, useMenuDismiss } from '../useAnchoredMenu'
import type { ToolbarItem } from './toolbarItems'

export default function ToolbarButton({ item, open, onOpenChange, afterClick }: {
  item: ToolbarItem; open: boolean; onOpenChange(open: boolean): void; afterClick(): void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const splitButton = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const menuId = useId()
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(0)
  const queryWords = query.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const sections = new Map<string, ToolbarItem[]>()
  for (const entry of open ? item.menu ?? [] : []) {
    const label = entry.section ?? ''
    if (queryWords.length) {
      const text = `${entry.label} ${label} ${entry.keywords ?? ''}`.normalize('NFKC').toLowerCase()
      if (!queryWords.every((word) => text.includes(word))) continue
    }
    const entries = sections.get(label) ?? []
    entries.push(entry)
    sections.set(label, entries)
  }
  const commands = [...sections.values()].flat()
  const selected = commands[Math.min(current, commands.length - 1)]
  useAnchoredMenu(open, ref, menu)

  useLayoutEffect(() => {
    if (!open) {
      setQuery('')
      setCurrent(0)
    } else if (item.searchable) {
      if (menu.current) menu.current.scrollTop = 0
      search.current?.focus({ preventScroll: true })
    }
  }, [open, item.searchable])

  useMenuDismiss(open, ref, () => onOpenChange(false), () => {
    if (ref.current?.contains(document.activeElement)) {
      if (item.searchable) afterClick()
      else (splitButton.current ?? trigger.current)?.focus({ preventScroll: true })
    }
    onOpenChange(false)
  })

  const run = (command: ToolbarItem) => {
    onOpenChange(false)
    command.onClick?.()
    if (!item.splitLabel) afterClick()
  }

  const binding = item.key === 'command-palette' && shortcuts.bindings().commandPalette
  const title = binding ? item.label + '（' + displayKey(binding).replaceAll(' + ', '+') + '）' : item.title ?? item.label
  const dropdown = Boolean(item.menu && !item.splitLabel)
  const popupClass = item.searchable ? ' zh-menu--organized' : item.key === 'insert' ? ' zh-menu--insert' : ''

  return (
    <div className={item.splitLabel ? 'zh-tb-wrap zh-tb-wrap--split' : 'zh-tb-wrap'} ref={ref} data-toolbar-show-on={item.showOn}>
      <button
        ref={trigger}
        type="button"
        className={`zh-btn${item.active ? ' zh-btn--active' : ''}`}
        title={title}
        aria-label={item.label}
        aria-pressed={item.active}
        aria-expanded={dropdown ? open : undefined}
        aria-controls={dropdown && open ? menuId : undefined}
        // 阻止 mousedown 默认行为：保持编辑器焦点与选区不被抢走
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (dropdown) {
            onOpenChange(!open)
          } else {
            run(item)
          }
        }}
      >
        {item.icon}
        <span className={dropdown ? 'zh-btn__label zh-btn__label--caret' : 'zh-btn__label'}>{item.label}</span>
      </button>
      {item.splitLabel && <button type="button" className="zh-open-choices" ref={splitButton}
        title={item.splitLabel} aria-label={item.splitLabel} aria-expanded={open} aria-controls={open ? menuId : undefined}
        onMouseDown={(event) => event.preventDefault()} onClick={() => onOpenChange(!open)}>
        <span aria-hidden="true" />
      </button>}
      {item.menu && open && (
        <div id={menuId} ref={menu} className={'zh-menu' + popupClass}>
          {item.searchable && <div className="zh-command-search">
            <IconSearch />
            <input ref={search} type="search" aria-label="搜索功能"
              aria-description="方向键选择，Enter 执行，Esc 关闭"
              placeholder="搜索功能，例如大纲、源码、参考文献" value={query}
              onChange={(event) => { setQuery(event.target.value); setCurrent(0) }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || !selected) return
                if (event.key === 'Enter') { event.preventDefault(); run(selected); return }
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                event.preventDefault()
                const next = (commands.indexOf(selected) + (event.key === 'ArrowUp' ? -1 : 1) + commands.length) % commands.length
                setCurrent(next)
                menu.current?.querySelector(`[data-key="${commands[next].key}"]`)?.scrollIntoView({ block: 'nearest' })
              }} />
            {shortcuts.bindings().tools && <kbd>{displayKey(shortcuts.bindings().tools)}</kbd>}
          </div>}
          {item.searchable && !commands.length && <p className="zh-command-empty" role="status">没有匹配的功能。</p>}
          <div className={item.searchable ? 'zh-command-groups' : undefined}>
            {[...sections].map(([label, entries]) => (
              <div className="zh-menu__group" key={label} role="group" aria-label={label || undefined}>
                {label && <div className="zh-menu__section">{label}</div>}
                {entries.map((entry) => {
                  const shortcut = __BUILD_MODE__ === 'effect' && entry.shortcut && shortcuts.bindings()[entry.shortcut]
                  return (
                    <button key={entry.key} type="button" data-key={entry.key}
                      className={`zh-menu__item${entry.active ? ' zh-menu__item--on' : ''}`}
                      aria-pressed={entry.active} data-current={item.searchable && entry === selected || undefined}
                      onMouseDown={(event) => event.preventDefault()} onClick={() => run(entry)}>
                      <span>{entry.label}</span>
                      {shortcut && <kbd aria-hidden="true">{displayKey(shortcut)}</kbd>}
                      {entry.active && <span className="zh-menu__check" aria-hidden="true">✓</span>}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
