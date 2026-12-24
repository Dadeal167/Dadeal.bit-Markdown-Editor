import { useEffect, type ReactNode } from 'react'
import './sidebarNav.css'

export type SidebarTab = 'library' | 'outline' | 'workspace' | 'zhihu'
const KEY = 'dadealbit-sidebar-nav-v1'
export const sidebarDrawer = () => matchMedia('(max-width: 1023px)').matches

export function loadSidebar(): SidebarTab | undefined {
  try {
    const tab = localStorage.getItem(KEY)
    if (tab === 'library' || tab === 'outline' || tab === 'workspace' || tab === 'zhihu') return tab
  } catch { /* Start with the sidebar closed. */ }
}

export function saveSidebar(tab?: SidebarTab) {
  try { localStorage.setItem(KEY, tab ?? '') } catch { /* Keep the setting in this tab. */ }
}

export default function SidebarNav({ tab, local, zhihu = false, onTab, onClose, children }: {
  tab: SidebarTab; local: boolean; zhihu?: boolean; onTab(tab: SidebarTab): void; onClose(): void; children: ReactNode
}) {
  const tabs: { id: SidebarTab; label: string }[] = [
    { id: 'library', label: '文档库' }, { id: 'outline', label: '大纲' },
    ...(local ? [{ id: 'workspace', label: '本地目录' } as const] : []),
    ...(zhihu ? [{ id: 'zhihu', label: '知乎' } as const] : []),
  ]
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (event.target instanceof Element && event.target.closest('dialog, .zh-modal-mask, .zh-menu, .zh-typomenu, .zh-fx, .zh-search, .zh-folder-picker')) return
      if (document.querySelector('dialog[open], .zh-modal-mask, .zh-menu, .zh-typomenu, .zh-fx:not([hidden]), .zh-search, .zh-editor-context, [data-flow-math], [data-slash-command-menu], [data-academic-assistant], .zh-folder-picker__options')) return
      onClose()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [onClose])
  return <>
    <button type="button" className="zh-sidebar-backdrop" aria-label="关闭导航抽屉" onClick={onClose} tabIndex={-1} />
    <aside className="zh-sidebar" aria-label="工作区导航">
      <div className="zh-sidebar__header">
        <div className="zh-sidebar__tabs" role="tablist" aria-label="工作区视图" onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const current = tabs.findIndex(({ id }) => id === tab)
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
            : (current + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
          onTab(tabs[next].id)
          event.currentTarget.querySelectorAll('button')[next]?.focus()
        }}>
          {tabs.map(({ id, label }) => <button key={id} id={'zh-sidebar-tab-' + id} role="tab" aria-controls="zh-sidebar-panel"
            aria-selected={id === tab} tabIndex={id === tab ? 0 : -1} type="button" onClick={() => onTab(id)}>{label}</button>)}
        </div>
        <button type="button" className="zh-sidebar__close" aria-label="收起导航栏" onClick={onClose}>×</button>
      </div>
      <div id="zh-sidebar-panel" className="zh-sidebar__body" role="tabpanel" aria-labelledby={'zh-sidebar-tab-' + tab}>{children}</div>
    </aside>
  </>
}
