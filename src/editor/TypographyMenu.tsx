import { useEffect, useId, useRef, useState } from 'react'
import { IconTheme } from './icons'
import TypographyPanel, { type TypographyProps } from './toolbar/TypographyPanel'
import { useAnchoredMenu, useMenuDismiss } from './useAnchoredMenu'
import { ThemePanel, InterfacePanel, type ThemeProps, type InterfaceProps } from './toolbar/AppearancePanels'
import './appearanceMenu.css'

interface Props extends TypographyProps, ThemeProps, InterfaceProps {
  open: boolean
}

const appearanceTabs = [
  { key: 'type', label: '排版' },
  { key: 'theme', label: '主题与背景' },
  { key: 'interface', label: '界面' },
] as const
type AppearanceTab = typeof appearanceTabs[number]['key']

export default function TypographyMenu(props: Props) {
  const { open, onOpenChange } = props
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useAnchoredMenu(open, ref, menu)
  const id = useId()
  const [tab, setTab] = useState<AppearanceTab>('type')

  const switchTab = (next: AppearanceTab) => {
    setTab(next)
    if (menu.current) menu.current.scrollTop = 0
  }

  useEffect(() => {
    if (!open) setTab('type')
  }, [open])
  useMenuDismiss(open, ref, () => onOpenChange(false), () => {
    if (menu.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true })
    onOpenChange(false)
  })

  return (
    <div className="zh-tb-wrap" ref={ref}>
      <button
        ref={trigger}
        type="button"
        className={`zh-btn${open ? ' zh-btn--active' : ''}`}
        aria-label="外观"
        title="外观（排版 / 主题与背景 / 界面）"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onOpenChange(!open)}
      >
        <IconTheme />
        <span className="zh-btn__label">外观</span>
      </button>

      {open && (
        <div id={id} className="zh-typomenu zh-appearance-menu" ref={menu}>
          <div className="zh-appearance-menu__tabs" role="tablist" aria-label="外观"
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const index = appearanceTabs.findIndex(({ key }) => key === tab)
              const step = event.key === 'ArrowLeft' ? -1 : 1
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? appearanceTabs.length - 1
                : (index + step + appearanceTabs.length) % appearanceTabs.length
              switchTab(appearanceTabs[next].key)
              event.currentTarget.querySelectorAll('button')[next]?.focus({ preventScroll: true })
            }}>
            {appearanceTabs.map(({ key, label }) => (
              <button key={key} id={`${id}-${key}-tab`} type="button" role="tab"
                className="zh-appearance-menu__segment" aria-selected={tab === key} tabIndex={tab === key ? 0 : -1}
                aria-controls={`${id}-${key}`} onClick={() => switchTab(key)}>{label}</button>
            ))}
          </div>
          <div id={`${id}-type`} className="zh-appearance-menu__pane" role="tabpanel"
            aria-labelledby={`${id}-type-tab`} hidden={tab !== 'type'}>
            <TypographyPanel {...props} />
          </div>
          <div id={`${id}-theme`} className="zh-appearance-menu__pane" role="tabpanel"
            aria-labelledby={`${id}-theme-tab`} hidden={tab !== 'theme'}>
            <ThemePanel {...props} />
          </div>
          <div id={`${id}-interface`} className="zh-appearance-menu__pane" role="tabpanel"
            aria-labelledby={`${id}-interface-tab`} hidden={tab !== 'interface'}>
            <InterfacePanel {...props} />
          </div>
        </div>
      )}
    </div>
  )
}
