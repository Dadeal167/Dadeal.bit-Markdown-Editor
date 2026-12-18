import type { Theme } from '../theme'
import { PAGE_BG_PRESETS, isDarkPaper, type PageBackground } from '../pageBackground'
import { displayKey, shortcuts } from '../shortcuts'
import { themeOptions, type WritingControl } from './appearance'
import type { ToolbarModeControls } from './toolbarItems'

export interface ThemeProps {
  pageBackground: PageBackground
  onPageBackgroundChange(next: PageBackground): void
  theme: Theme
  onThemeChange(theme: Theme): void
  onOpenEffects?(): void
}

export function ThemePanel({ pageBackground, onPageBackgroundChange, theme, onThemeChange, onOpenEffects }: ThemeProps) {
  return <>
    <div className="zh-typomenu__section">主题模式</div>
    <div className="zh-appearance-menu__segments" role="group" aria-label="主题模式">
      {themeOptions.map(({ value, label }) => (
        <button key={value} type="button" className="zh-appearance-menu__segment"
          aria-pressed={theme === value} onClick={() => onThemeChange(value)}>{label}</button>
      ))}
    </div>
    <div className="zh-typomenu__section">
      纸张背景
      {pageBackground.color && isDarkPaper(pageBackground.color) && (
        <span className="zh-typomenu__note">深色纸张使用浅色文字</span>
      )}
    </div>
    <div className="zh-typomenu__colors" data-bg-row>
      {PAGE_BG_PRESETS.map((p) => {
        const active = pageBackground.color === p.value
        const label = p.value ? `背景：${p.label}` : '背景：默认（跟随主题）'
        return (
          <button key={p.label} type="button"
            className={`zh-typomenu__swatch${p.value ? '' : ' zh-typomenu__swatch--auto'}${
              active ? ' zh-typomenu__swatch--on' : ''
            }`}
            style={p.value ? { background: p.value } : undefined}
            title={label} aria-label={label} aria-pressed={active}
            onClick={() => onPageBackgroundChange({ color: p.value })} />
        )
      })}
      <label className="zh-typomenu__custom" title="自定义背景色">
        <input type="color" aria-label="自定义背景色" value={pageBackground.color || '#fdf6e3'}
          onChange={(event) => onPageBackgroundChange({ color: event.currentTarget.value })} />
      </label>
      <button type="button" className="zh-typomenu__reset"
        onClick={() => onPageBackgroundChange({ color: '' })}>恢复默认</button>
    </div>
    {onOpenEffects && (
      <button type="button" className="zh-appearance-menu__action zh-appearance-menu__action--separated"
        onClick={onOpenEffects}>打开动态壁纸与鼠标特效</button>
    )}
  </>
}

export interface InterfaceProps {
  toolbarControls?: ToolbarModeControls
  writingControls: readonly WritingControl[]
  onOpenChange(open: boolean): void
}

export function InterfacePanel({ toolbarControls, writingControls, onOpenChange }: InterfaceProps) {
  const shortcut = shortcuts.bindings().toolbarOrb
  return <>
    {toolbarControls && (<>
      <div className="zh-typomenu__section">工具栏形态</div>
      <div className="zh-appearance-menu__segments" role="group" aria-label="工具栏形态">
        <button type="button" className="zh-appearance-menu__segment" aria-pressed={toolbarControls.mode === 'bar'}
          onClick={() => { if (toolbarControls.mode !== 'bar') toolbarControls.changeMode('bar') }}>顶部工具栏</button>
        <button type="button" className="zh-appearance-menu__segment" aria-pressed={toolbarControls.mode === 'orb'}
          onClick={() => { if (toolbarControls.mode !== 'orb') toolbarControls.changeMode('orb') }}>透明悬浮球</button>
      </div>
      {toolbarControls.mode === 'orb' && (
        <div className="zh-appearance-menu__actions">
          <button type="button" className="zh-appearance-menu__action" onClick={toolbarControls.revealOrb}
            aria-label="显示悬浮球"
            aria-description={shortcut ? displayKey(shortcut) : undefined}>
            显示悬浮球{shortcut && <kbd aria-hidden="true">{displayKey(shortcut)}</kbd>}
          </button>
          <button type="button" className="zh-appearance-menu__action" onClick={() => {
            toolbarControls.resetPosition()
            toolbarControls.revealOrb()
          }}>重置悬浮球位置</button>
        </div>
      )}
    </>)}
    <div className="zh-typomenu__section">写作界面</div>
    <div className="zh-appearance-menu__actions">
      {writingControls.map(({ label, active, onClick }) => (
        <button key={label} type="button" className="zh-appearance-menu__action" aria-pressed={active}
          onClick={() => {
            if (active === undefined) onOpenChange(false)
            onClick()
          }}>
          {label}
          {active !== undefined && <span className="zh-appearance-menu__switch" aria-hidden="true" />}
        </button>
      ))}
    </div>
  </>
}
