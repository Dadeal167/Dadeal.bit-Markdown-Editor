import type { RefObject } from 'react'
import { LATEX_EXPORT_LABEL, type SaveFormat } from '../publication/saveOptions'
import { themeOptions, type WritingControl } from '../toolbar/appearance'
import type { ToolbarGroup, ToolbarItem, ToolbarModeControls } from '../toolbar/toolbarItems'
import type { EditorApi } from '../types'
import type { CommandItem } from './CommandMenu'

/** 同一动作可在宽屏外露、同时保留在菜单里。按稳定 ID 收录一次，保留两处的搜索词。 */
export function indexToolbar(groups: ToolbarGroup[]) {
  const index = new Map<string, CommandItem>()
  function visit(item: ToolbarItem, group: string) {
    const run = item.command?.run ?? item.onClick
    if (run) {
      const id = item.command?.id ?? item.key
      const existing = index.get(id)
      const keywords = [existing?.keywords, item.label, item.keywords].filter(Boolean).join(' ')
      index.set(id, { id, label: item.command?.label ?? item.label, group: item.section ?? group, keywords, run })
    }
    item.menu?.forEach((entry) => visit(entry, group))
  }
  groups.forEach(({ label, items }) => items.forEach((item) => visit(item, label)))
  return index
}

type Actions = ReadonlyMap<string, CommandItem>

/** 斜杠菜单仅规定顺序和短名称。在线版打开绘图工具，离线版插入可交互函数块。 */
export function slashCommands(actions: Actions, openOcr: () => void, insertWikiLink?: () => void) {
  const items: CommandItem[] = []
  const add = (id: string, label?: string) => {
    const entry = actions.get(id)
    if (entry) items.push({ ...entry, label: label ?? entry.label, group: '插入' })
  }
  add('formula')
  add('table')
  add('code')
  add('mermaid-diagram', '流程图')
  items.push({ id: 'ocr', label: '截图识公式', keywords: '图片识别 OCR 截图转 LaTeX', group: '插入', run: openOcr })
  add(actions.has('coordinate-plot') ? 'coordinate-plot' : 'handout-plot', '函数图')
  add('callout')
  add('tasks')
  add('image')
  add('link', '插入链接')
  if (insertWikiLink) items.push({ id: 'wiki-link', label: '双链', keywords: '草稿 笔记 双向引用 wikilink',
    group: '插入', run: insertWikiLink })
  add('h1')
  add('hr', '分页')
  return items
}

interface PaletteOptions {
  actions: Actions
  slash: readonly CommandItem[]
  writing: readonly WritingControl[]
  toolbar: RefObject<ToolbarModeControls | null>
  setTheme: EditorApi['setTheme']
  reading: boolean
  canShare: boolean
  onSave(format: SaveFormat): void
  onCreate(): void
  onEffects?(): void
}

const exportsList: readonly [SaveFormat, string, string][] = [
  ['wechat', '复制微信公众号排版', '微信 公众号 SVG'],
  ['card-image', '导出高清长图与知识卡片', '卡片 长图 PNG 海报 四季'],
  ['cloud-share', '生成公开分享链接', '分享 只读 链接 云端'],
  ['zhihu-copy', '复制知乎排版', '知乎 富文本'],
  ['zhihu-draft', '存到知乎草稿箱', '知乎 存草稿'],
  ['plain', '下载 Markdown（.md）', '保存 导出 md'],
  ['docx', '导出 Word', '报告 docx'],
  ['latex', LATEX_EXPORT_LABEL, 'tex XeLaTeX 论文 报告 BibTeX'],
  ['pdf', '导出 PDF', '打印 文档'],
]

const readOnlyCommands = new Set(['slide-deck', 'backlinks', 'knowledge-graph'])

export function paletteCommands({ actions, slash, writing, toolbar, setTheme, reading, canShare,
  onSave, onCreate, onEffects }: PaletteOptions): CommandItem[] {
  const themes = themeOptions.map(({ value, command, keywords }) => ({
    id: 'theme-' + value, label: command, keywords, group: '外观', run: () => setTheme(value),
  }))
  if (reading) return [...actions.values()].filter(({ id }) => readOnlyCommands.has(id)).concat(themes)

  const entries = new Map(actions)
  for (const item of slash) {
    const entry = entries.get(item.id)
    // 完整菜单名称和斜杠别名均可搜索，优先展示完整名称。
    entries.set(item.id, entry ? { ...entry, keywords: entry.keywords + ' ' + item.label } : item)
  }
  // 匹配分数相同时保留原有导出捷径的优先级（例如“卡片”优先导出知识卡片）。
  const commands: CommandItem[] = []
  commands.push({ id: 'new-document', label: '新建文档', group: '文档', keywords: '草稿 新标签页', run: onCreate })
  for (const [format, label, keywords] of exportsList) {
    if (format === 'cloud-share' && !canShare) continue
    commands.push({ id: format, label, keywords, group: '导出', run: () => onSave(format) })
  }
  commands.push(...entries.values(), ...themes)
  for (const { id, label, active, keywords, onClick } of writing) {
    commands.push({ id, label: (active === undefined ? '设置' : '切换') + label, keywords, group: '外观', run: onClick })
  }
  if (__BUILD_MODE__ === 'effect') {
    commands.push(
      { id: 'toolbar-bar', label: '切换顶部工具栏', keywords: '工具栏 顶部 bar', group: '外观',
        run: () => toolbar.current?.changeMode('bar') },
      { id: 'toolbar-orb', label: '切换透明悬浮球', keywords: '工具栏 悬浮球 orb', group: '外观',
        run: () => toolbar.current?.changeMode('orb') },
      { id: 'toolbar-orb-show', label: '显示悬浮球', group: '外观', run: () => {
        if (toolbar.current?.mode !== 'orb') toolbar.current?.changeMode('orb')
        toolbar.current?.revealOrb()
      } },
      { id: 'toolbar-orb-reset', label: '重置悬浮球位置', group: '外观', run: () => toolbar.current?.resetPosition() },
    )
    if (onEffects) commands.push({ id: 'effects', label: '打开动态壁纸与鼠标特效',
      keywords: '背景 Wallpaper Engine 材质', group: '外观', run: onEffects })
  }
  return commands
}
