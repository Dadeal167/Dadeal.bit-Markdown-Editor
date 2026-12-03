import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { IconSearch } from '../icons'
import { displayKey, shortcuts } from '../shortcuts'
import { useAnchoredMenu } from '../useAnchoredMenu'
import type { ToolbarItem } from './toolbarItems'

export default function ToolbarButton({ item, open, onOpenChange, afterClick }: {
  item: ToolbarItem; open: boolean; onOpenChange(open: boolean): void; afterClick(): void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const splitButton = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const menuId = useId()
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(0)
  const [submenuKey, setSubmenuKey] = useState<string>()
  const queryWords = query.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const submenu = item.menu?.find((entry) => entry.key === submenuKey)
  const entries = submenu?.menu ?? item.menu ?? []
  const candidates = queryWords.length && !submenu
    ? entries.flatMap((entry) => [entry, ...(entry.menu ?? [])])
    : entries
  const matching = (open ? candidates : []).filter((entry) => {
    const text = `${entry.label} ${entry.section ?? ''} ${entry.keywords ?? ''}`.normalize('NFKC').toLowerCase()
    return queryWords.every((word) => text.includes(word))
  })
  const sections = [...new Set(matching.map((entry) => entry.section ?? ''))].map((label) => ({
    label, items: matching.filter((entry) => (entry.section ?? '') === label),
  }))
  const commands = sections.flatMap((section) => section.items)
  const selected = commands[Math.min(current, commands.length - 1)]
  useAnchoredMenu(open, ref, menu)

  const showSubmenu = useCallback((key?: string) => {
    setSubmenuKey(key)
    setQuery('')
    setCurrent(0)
  }, [])

  useLayoutEffect(() => {
    if (!open) showSubmenu()
    else if (item.searchable) {
      if (menu.current) menu.current.scrollTop = 0
      search.current?.focus({ preventScroll: true })
    }
  }, [open, item.searchable, showSubmenu, submenuKey])

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onOpenChange(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      if (ref.current?.contains(document.activeElement)) {
        if (submenuKey) {
          e.preventDefault()
          showSubmenu()
          return
        }
        if (item.searchable) afterClick()
        else splitButton.current?.focus({ preventScroll: true })
      }
      onOpenChange(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [afterClick, item.searchable, onOpenChange, open, showSubmenu, submenuKey])

  const run = (command: ToolbarItem) => {
    if (command !== item && command.menu) {
      showSubmenu(command.key)
      return
    }
    onOpenChange(false)
    command.onClick?.()
    if (!item.splitLabel) afterClick()
  }

  return (
    <div className={item.splitLabel ? 'zh-tb-wrap zh-tb-wrap--split' : 'zh-tb-wrap'} ref={ref} data-toolbar-show-on={item.showOn}>
      <button
        type="button"
        className={`zh-btn${item.active ? ' zh-btn--active' : ''}`}
        title={item.title ?? item.label}
        aria-expanded={item.menu && !item.splitLabel ? open : undefined}
        // 阻止 mousedown 默认行为：保持编辑器焦点与选区不被抢走
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (item.menu && !item.splitLabel) {
            onOpenChange(!open)
          } else {
            run(item)
          }
        }}
      >
        {item.icon}
        <span className="zh-btn__label">{item.label}</span>
      </button>
      {item.splitLabel && <button type="button" className="zh-open-choices" ref={splitButton}
        title={item.splitLabel} aria-label={item.splitLabel} aria-expanded={open} aria-controls={open ? menuId : undefined}
        onMouseDown={(event) => event.preventDefault()} onClick={() => onOpenChange(!open)}>
        <span aria-hidden="true" />
      </button>}
      {item.menu && open && (
        <div id={menuId} ref={menu} className={`zh-menu${item.searchable ? ' zh-menu--organized' : ''}`}>
          {submenu && <div className="zh-menu__title">
            <button type="button" className="zh-btn-plain" aria-label="返回工具"
              onClick={() => showSubmenu()}>返回</button>
            <span>{submenu.label}</span>
          </div>}
          {item.searchable && <div className="zh-command-search">
            <IconSearch />
            <input ref={search} type="search" aria-label="搜索功能"
              aria-description={submenu ? '方向键选择，Enter 执行，Esc 返回工具' : '方向键选择，Enter 执行，Esc 关闭'}
              placeholder={submenu ? `搜索${submenu.label}` : '搜索功能，例如公式、分版、Word'} value={query}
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
          {item.searchable && !matching.length && <p className="zh-command-empty" role="status">没有匹配的功能。</p>}
          <div className={item.searchable && !submenu ? 'zh-command-groups' : undefined}>
          {sections.map((section) => <div className="zh-menu__group" key={section.label} role="group"
            aria-label={section.label || undefined}>
            {section.label && section.label !== submenu?.label && <div className="zh-menu__section">{section.label}</div>}
            {section.items.map((m) => (
            <button
              key={m.key}
              type="button"
              className={`zh-menu__item${m.active ? ' zh-menu__item--on' : ''}`}
              data-key={m.key}
              aria-pressed={m.active}
              data-current={item.searchable && m === selected || undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => run(m)}
            >
              {m.swatch && <span className="zh-menu__swatch" style={{ background: `rgb(${m.swatch})` }} />}
              <span>{m.label}</span>
              {__BUILD_MODE__ === 'effect' && m.shortcut && shortcuts.bindings()[m.shortcut] &&
                <kbd aria-hidden="true">{displayKey(shortcuts.bindings()[m.shortcut])}</kbd>}
              {m.menu && <span className="zh-menu__check" aria-hidden="true">›</span>}
              {m.active && <span className="zh-menu__check">✓</span>}
            </button>
          ))}
          </div>)}
          </div>
        </div>
      )}
    </div>
  )
}
