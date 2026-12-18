import { Fragment, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { useToolbarOrb } from './useToolbarOrb'
import { displayKey, shortcuts, TOOLBAR_ORB_REVEAL_EVENT, TOOLBAR_TOOLS_EVENT } from './shortcuts'
import ToolbarButton from './toolbar/ToolbarButton'
import type { ToolbarGroup, ToolbarMode, ToolbarModeControls } from './toolbar/toolbarItems'

interface Props {
  focusEditor(): void
  groups: ToolbarGroup[]
  /** 插在最前面的自定义按钮（文档列表） */
  extraLeading?: ReactNode
  typographyMenu?: (toolbarControls?: ToolbarModeControls) => ReactNode
  toolbarControlsRef?: RefObject<ToolbarModeControls | null>
  /** 由外观面板打开的特效设置 */
  effectPanel?: ReactNode
  /** 保存与导出入口 */
  saveMenu?: ReactNode
  onDismissPanels?(): void
  panelsOpen?: boolean
  documentTabs?: ReactNode
}

const TOOLBAR_MODE_KEY = 'dadealbit-toolbar-mode-v1'

function loadToolbarMode(): ToolbarMode {
  try { return __BUILD_MODE__ === 'effect' && localStorage.getItem(TOOLBAR_MODE_KEY) === 'orb' ? 'orb' : 'bar' }
  catch { return 'bar' }
}

export default function Toolbar({ focusEditor, groups, extraLeading, typographyMenu, toolbarControlsRef, effectPanel, saveMenu,
  onDismissPanels, panelsOpen, documentTabs }: Props) {
  const [mode, setMode] = useState(loadToolbarMode)
  const [expanded, setExpanded] = useState(false)
  const [orbVisible, setOrbVisible] = useState(true)
  const [orbActivity, setOrbActivity] = useState(0)
  const [openMenu, setOpenMenu] = useState<string>()
  const dock = useRef<HTMLDivElement>(null)
  const toolbarRow = useRef<HTMLDivElement>(null)
  const orb = useRef<HTMLButtonElement>(null)
  const dismissPanels = useRef(onDismissPanels)
  dismissPanels.current = onDismissPanels
  const collapse = useCallback((focusOrb = false) => {
    setExpanded(false)
    setOpenMenu(undefined)
    dismissPanels.current?.()
    if (focusOrb) requestAnimationFrame(() => orb.current?.focus({ preventScroll: true }))
  }, [])
  const { resetPosition, dragging, pressing, style: orbStyle, ...orbEvents } = useToolbarOrb(mode === 'orb', orb, collapse,
    () => expanded ? collapse() : setExpanded(true))
  const revealOrb = useCallback(() => { setOrbVisible(true); setOrbActivity((value) => value + 1) }, [])

  useEffect(() => {
    if (mode === 'orb') revealOrb()
  }, [mode, revealOrb])

  useEffect(() => {
    if (mode !== 'orb' || expanded || dragging || pressing || !orbVisible) return
    const timer = window.setTimeout(() => {
      // 键盘焦点仍在按钮上时保留它，避免 Tab / Enter 操作中途丢失焦点。
      if (document.activeElement !== orb.current) setOrbVisible(false)
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [mode, expanded, dragging, pressing, orbVisible, orbActivity])

  useEffect(() => {
    if (__BUILD_MODE__ !== 'effect') return
    document.documentElement.dataset.toolbarMode = mode
    return () => { delete document.documentElement.dataset.toolbarMode }
  }, [mode])

  useEffect(() => {
    const row = toolbarRow.current
    const panel = row?.parentElement
    if (!row || !panel || mode !== 'bar') return
    const update = () => {
      panel.toggleAttribute('data-scroll-more', row.scrollWidth - row.clientWidth - row.scrollLeft > 2)
    }
    const updateShadow = () => {
      const scrolled = window.scrollY > 4
      if (panel.hasAttribute('data-page-scrolled') !== scrolled) panel.toggleAttribute('data-page-scrolled', scrolled)
    }
    const observer = new ResizeObserver(update)
    observer.observe(row)
    for (const group of row.children) observer.observe(group)
    row.addEventListener('scroll', update, { passive: true })
    window.addEventListener('scroll', updateShadow, { passive: true })
    update()
    updateShadow()
    return () => {
      observer.disconnect()
      row.removeEventListener('scroll', update)
      window.removeEventListener('scroll', updateShadow)
      panel.removeAttribute('data-scroll-more')
      panel.removeAttribute('data-page-scrolled')
    }
  }, [mode])

  useEffect(() => {
    if (mode !== 'orb' || !expanded) return
    const outside = (event: PointerEvent) => {
      if (!dock.current?.contains(event.target as Node)) collapse()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented ||
        document.querySelector('dialog[open], .zh-modal-mask, .zh-search')) return
      if (dock.current?.querySelector('.zh-menu, .zh-docmenu, .zh-typomenu, .zh-fx:not([hidden])')) return
      event.preventDefault()
      event.stopPropagation()
      collapse(true)
    }
    document.addEventListener('pointerdown', outside)
    // 子菜单先处理 Escape，下一次 Escape 收起工具栏。
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [collapse, expanded, mode])

  const changeMode = useCallback((next: ToolbarMode) => {
    dismissPanels.current?.()
    setMode(next)
    setExpanded(false)
    setOpenMenu(undefined)
    try { localStorage.setItem(TOOLBAR_MODE_KEY, next) } catch { /* 当前会话仍可切换。 */ }
  }, [])

  useEffect(() => {
    if (__BUILD_MODE__ !== 'effect') return
    const show = () => {
      if (mode !== 'orb') changeMode('orb')
      revealOrb()
    }
    window.addEventListener(TOOLBAR_ORB_REVEAL_EVENT, show)
    return () => window.removeEventListener(TOOLBAR_ORB_REVEAL_EVENT, show)
  }, [changeMode, mode, revealOrb])

  const toolbarControls = { mode, changeMode, revealOrb, resetPosition }
  useImperativeHandle(toolbarControlsRef, () => toolbarControls, [mode, changeMode, revealOrb, resetPosition])

  useEffect(() => {
    if (mode === 'orb' && panelsOpen) setExpanded(true)
  }, [mode, panelsOpen])

  useEffect(() => {
    if (__BUILD_MODE__ !== 'effect') return
    const openTools = () => {
      dismissPanels.current?.()
      if (mode === 'orb') setExpanded(true)
      setOpenMenu('more')
    }
    window.addEventListener(TOOLBAR_TOOLS_EVENT, openTools)
    return () => window.removeEventListener(TOOLBAR_TOOLS_EVENT, openTools)
  }, [mode])

  const panels = {
    documents: extraLeading,
    appearance: typographyMenu?.(__BUILD_MODE__ === 'effect' ? toolbarControls : undefined),
    save: saveMenu,
  }

  return (
    <div ref={dock} className={`zh-toolbar-dock zh-toolbar-dock--${mode}`}>
      {mode === 'orb' && <button ref={orb} type="button" className="zh-toolbar-orb"
        style={orbStyle} data-dragging={dragging || undefined} {...orbEvents}
        data-idle-hidden={!orbVisible && !expanded || undefined} aria-hidden={!orbVisible && !expanded || undefined}
        tabIndex={orbVisible || expanded ? 0 : -1}
        onPointerMove={(event) => { orbEvents.onPointerMove(event); revealOrb() }}
        onPointerDown={(event) => { orbEvents.onPointerDown(event); revealOrb() }}
        onPointerUp={(event) => { orbEvents.onPointerUp(event); revealOrb() }}
        onFocus={revealOrb} onBlur={revealOrb}
        title={`${expanded ? '收起工具栏' : '展开工具栏'} · 空闲 3 秒后隐藏，${displayKey(shortcuts.bindings().toolbarOrb)} 显示`}
        aria-label={expanded ? '收起工具栏' : '展开工具栏'}
        aria-description="点击展开或收起工具栏，拖动调整位置；空闲 3 秒后隐藏，可用快捷键重新显示。"
        aria-expanded={expanded} aria-controls="zh-main-toolbar"
        onMouseDown={(event) => event.preventDefault()}>
        <span aria-hidden="true" className="zh-toolbar-orb__mark"><i /><i /><i /><i /></span>
      </button>}
      <div id="zh-main-toolbar" className="zh-toolbar" hidden={mode === 'orb' && !expanded}
        role="region" aria-label="编辑工具栏">
      {mode === 'orb' && <div className="zh-toolbar__head">
        <strong>编辑工具栏</strong>
        <button type="button" className="zh-btn-plain" onMouseDown={(event) => event.preventDefault()}
          onClick={() => collapse(true)} aria-label="收起编辑工具栏">收起 ✕</button>
      </div>}
      <div className="zh-toolbar__inner" ref={toolbarRow}>
        {groups.map(({ label, items }) => (
          <div className="zh-toolbar__group" key={label}>
            {items.map((item) => {
              if (mode === 'orb' && item.showOn) return null
              const key = item.key + ':' + expanded
              if (item.slot) return <Fragment key={item.slot === 'save' ? key : item.key}>{panels[item.slot]}</Fragment>
              return <ToolbarButton key={key} item={item} open={openMenu === item.key}
                onOpenChange={(open) => setOpenMenu((previous) => open ? item.key : previous === item.key ? undefined : previous)}
                afterClick={focusEditor} />
            })}
          </div>
        ))}
      </div>
      {effectPanel}
      </div>
      {documentTabs}
    </div>
  )
}
