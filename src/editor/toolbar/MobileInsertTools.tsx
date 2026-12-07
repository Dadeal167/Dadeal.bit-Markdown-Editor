import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { IconFormula, IconImage, IconLink, IconTable } from '../icons'
import { resolveTheme, type Theme } from '../theme'
import type { ToolbarHandlers } from './toolbarItems'
import { LiquidStack } from './ui-library/liquid-plus/liquid-stack'
import './mobileInsertTools.css'

const INSERT_ACTIONS = [
  { icon: 'camera', label: '表格', command: 'openTable', Icon: IconTable },
  { icon: 'photo', label: '图片', command: 'pickImage', Icon: IconImage },
  { icon: 'voice', label: '公式', command: 'openFormula', Icon: IconFormula },
  { icon: 'file', label: '链接', command: 'openLink', Icon: IconLink },
] as const

function renderInsertIcon(key: string) {
  const action = INSERT_ACTIONS.find(({ icon }) => icon === key)
  return action ? <action.Icon /> : null
}

type InsertHandlers = Pick<ToolbarHandlers, (typeof INSERT_ACTIONS)[number]['command']>
type Props = { handlers: InsertHandlers; theme: Theme; focusEditor(): void }

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])
  return matches
}

export default function MobileInsertTools(props: Props) {
  return useMediaQuery('screen and (max-width: 600px)') ? <InsertDock {...props} /> : null
}

function InsertDock({ handlers, theme, focusEditor }: Props) {
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)')
  const [open, setOpen] = useState(false)
  const [webglAvailable, setWebglAvailable] = useState(true)
  const [viewportHeight, setViewportHeight] = useState(() => window.visualViewport?.height ?? window.innerHeight)
  const dock = useRef<HTMLDivElement>(null)
  const focusMenu = useRef(false)
  const tone = theme === 'system' ? (systemDark ? 'dark' : 'light') : resolveTheme(theme)
  const animated = !reduceMotion && webglAvailable && viewportHeight >= 365

  useLayoutEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      setViewportHeight(viewport.height)
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      dock.current?.style.setProperty('--zh-mobile-keyboard-offset', `${offset}px`)
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [])

  useLayoutEffect(() => {
    if (!animated || !dock.current) return
    const canvas = dock.current.querySelector('canvas')
    const gl = canvas?.getContext('webgl', { premultipliedAlpha: true, antialias: false, alpha: true })
    if (!gl) setWebglAvailable(false)
    const onContextLoss = () => setWebglAvailable(false)
    canvas?.addEventListener('webglcontextlost', onContextLoss)
    return () => canvas?.removeEventListener('webglcontextlost', onContextLoss)
  }, [animated, tone])

  useLayoutEffect(() => {
    const root = dock.current
    if (!root || !animated) return
    const trigger = root.querySelector('button[aria-expanded]')
    trigger?.setAttribute('aria-label', open ? '收起快捷插入' : '快捷插入')
    trigger?.setAttribute('aria-haspopup', 'menu')
    root.querySelector('[role="menu"]')?.setAttribute('aria-label', '快捷插入')
    for (const action of INSERT_ACTIONS) {
      const button = root.querySelector<HTMLButtonElement>(`button[data-icon="${action.icon}"]`)
      if (!button) continue
      button.setAttribute('aria-label', action.label)
      button.dataset.insertLabel = action.label
    }
  }, [animated, open])

  useLayoutEffect(() => {
    const root = dock.current
    if (!open) {
      focusMenu.current = false
      return
    }
    if (!root || !focusMenu.current) return
    const focusFirst = () => {
      const first = root.querySelector<HTMLButtonElement>(animated
        ? 'button[role="menuitem"][data-shown]'
        : 'button[role="menuitem"]')
      if (!first) return false
      focusMenu.current = false
      first.focus({ preventScroll: true })
      return true
    }
    if (focusFirst()) return
    const observer = new MutationObserver(() => { if (focusFirst()) observer.disconnect() })
    observer.observe(root, { subtree: true, attributes: true, attributeFilter: ['data-shown'] })
    return () => observer.disconnect()
  }, [animated, open])

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!dock.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      const root = dock.current
      if (root?.contains(document.activeElement)) {
        event.preventDefault()
        event.stopPropagation()
        root.querySelector<HTMLButtonElement>('button[aria-expanded]')?.focus({ preventScroll: true })
      }
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])

  const runInsertAction = (event: MouseEvent<HTMLDivElement>) => {
    const item = (event.target as Element).closest<HTMLButtonElement>('button[data-icon]')
    const action = INSERT_ACTIONS.find(({ icon }) => icon === item?.dataset.icon)
    if (!action) return
    setOpen(false)
    handlers[action.command]()
    focusEditor()
  }

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || !(event.target instanceof HTMLButtonElement)) return
    if (event.target.hasAttribute('aria-expanded') && ['Enter', ' ', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      focusMenu.current = !open
      setOpen(!open)
      return
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(animated
      ? 'button[role="menuitem"][data-shown]'
      : 'button[role="menuitem"]'))
    const current = items.indexOf(event.target)
    if (current < 0) return
    event.preventDefault()
    const step = event.key === 'ArrowUp' ? 1 : -1
    items[(current + step + items.length) % items.length]?.focus({ preventScroll: true })
  }

  return (
    <div ref={dock} className="zh-mobile-insert" data-tone={tone} data-mode={animated ? 'liquid' : 'static'}
      onMouseDown={(event) => { if ((event.target as Element).closest('button')) event.preventDefault() }}
      onClick={runInsertAction} onKeyDown={navigate}>
      {animated ? <LiquidStack tone={tone} open={open} onOpenChange={setOpen} renderActionIcon={renderInsertIcon} /> : <>
        {open && <div className="zh-mobile-insert__static-menu" role="menu" aria-label="快捷插入">
          {INSERT_ACTIONS.map(({ icon, label, Icon }) => (
            <button key={icon} type="button" role="menuitem" data-icon={icon}>
              <span aria-hidden="true"><Icon /></span>{label}
            </button>
          ))}
        </div>}
        <button type="button" className="zh-mobile-insert__static-trigger" aria-expanded={open} aria-haspopup="menu"
          aria-label={open ? '收起快捷插入' : '快捷插入'} onClick={() => setOpen(!open)}>
          <span aria-hidden="true">{open ? '×' : '+'}</span>
        </button>
      </>}
    </div>
  )
}
