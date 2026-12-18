import type { ToolbarHandlers } from './toolbarItems'

export const themeOptions = [
  { value: 'light', label: '浅色', command: '切换浅色主题', keywords: '白天 亮色 light' },
  { value: 'dark', label: '深色', command: '切换深色主题', keywords: '夜间 暗色 dark' },
  { value: 'system', label: '跟随系统', command: '主题跟随系统', keywords: '自动 system' },
] as const

export interface WritingControl {
  id: string
  label: string
  keywords: string
  active?: boolean
  onClick(): void
}

export function writingControls(handlers: ToolbarHandlers): WritingControl[] {
  const items: WritingControl[] = [
    { id: 'typewriter', label: '打字机居中模式', keywords: '光标 居中 跟随 typewriter',
      active: handlers.typewriter, onClick: handlers.toggleTypewriterMode },
  ]
  if (__BUILD_MODE__ === 'effect') {
    items.push({ id: 'auto-fade-chrome', label: '打字自动渐隐顶底栏', keywords: '沉浸 顶栏 底栏',
      active: handlers.autoFadeChrome, onClick: handlers.toggleAutoFadeChrome })
  }
  if (handlers.toggleWritingFocus) {
    items.push({ id: 'writing-focus', label: '专注模式', keywords: '沉浸 focus',
      active: handlers.writingFocus, onClick: handlers.toggleWritingFocus })
  }
  items.push(
    { id: 'derivation-check', label: '自动检查推导', keywords: '推导检查',
      active: handlers.derivationCheck, onClick: handlers.toggleDerivationCheck },
    { id: 'writing-goal', label: '写作字数目标', keywords: '字数 进度 阅读 goal', onClick: handlers.openWritingGoal },
  )
  return items
}
