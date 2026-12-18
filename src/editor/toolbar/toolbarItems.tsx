import type { ReactNode } from 'react'
import type { EditorApi } from '../types'
import type { ScholarTab } from '../ScholarTools'
import {
  IconAssistant,
  IconClearFormat,
  IconBold,
  IconCommand,
  IconEdit,
  IconHeading,
  IconItalic,
  IconPlus,
  IconCode,
  IconFormula,
  IconHr,
  IconImage,
  IconLink,
  IconMore,
  IconOpen,
  IconOutline,
  IconPlot,
  IconQuote,
  IconRedo,
  IconSearch,
  IconTable,
  IconSplit,
  IconUndo,
  IconVideo,
} from '../icons'

export interface ToolbarHandlers {
  openFormula(): void
  openTable(): void
  openLink(): void
  openVideo(): void
  openHelp(): void
  openShortcuts(): void
  /** 「更多 → 使用反馈」：打开反馈弹窗（里面能一键发邮件给作者） */
  openFeedback(): void
  /** 打开搜索框（工具栏「搜索」与 Ctrl+F 都走它） */
  openSearch(): void
  openCommandPalette(): void
  markdownInput: boolean
  toggleMarkdownInput(): void
  derivationCheck: boolean
  toggleDerivationCheck(): void
  pickImage(): void
  openPlot?: () => void
  openArtwork?: () => void
  /** 体检当前文档：图片打不开 / 公式渲染不出来 */
  checkDocument(): void
  importMarkdownDraft?: () => void
  importZhihuLink?: () => void
  openOriginalMarkdown?: () => void
  openDocumentFolder?: () => void
  openWorkspace?: () => void
  openMarkdownSource?: () => void
  toggleWritingFocus?: () => void
  toggleReadingMode?: () => void
  toggleScratchPad?: () => void
  openTeachingMode?: () => void
  openSlideDeck(): void
  openBacklinks(): void
  openKnowledgeGraph(): void
  openAcademicAssistant(): void
  toggleAcademicAssistant(): void
  academicAssistantOpen: boolean
  outlineOpen: boolean
  insertCallout?: () => void
  toggleTaskList?: () => void
  toggleSplitView(): void
  splitView: boolean
  toggleTypewriterMode(): void
  typewriter: boolean
  autoFadeChrome: boolean
  toggleAutoFadeChrome(): void
  openWritingGoal(): void
  openPracticeTools?: () => void
  openVariantTools?: () => void
  insertLectureBlock?: (language: 'dadealbit-plot' | 'dadealbit-quiz') => void
  insertQuantityBlock?: () => void
  markEditionBlock?: () => void
  openEquationTools?: () => void
  openObjectTools?: () => void
  openAssetManager?: () => void
  openExportPreflight?: () => void
  openMacroDefinitions?: () => void
  insertMermaidDiagram?: () => void
  openScholarTools?: (tab: ScholarTab) => void
  writingFocus?: boolean
  /** 公式不对时导出诊断包（每个公式存着的写法 + 操作历史），发给作者定位 */
  exportMathDiag(): void
}

export interface ToolbarItem {
  key: string
  label: string
  icon?: ReactNode
  /** 鼠标提示，缺省用 label */
  title?: string
  /** 自定义面板由 Toolbar 挂载，命令索引只需要可执行项。 */
  slot?: 'documents' | 'appearance' | 'save'
  /** 简短的工具栏文案与搜索面板中的完整指令可以不同。 */
  command?: { id?: string; label?: string; run?(): void }
  onClick?: () => void
  menu?: ToolbarItem[]
  splitLabel?: string
  active?: boolean
  section?: string
  keywords?: string
  shortcut?: string
  searchable?: boolean
  showOn?: 'desktop' | 'wide'
}

export type ToolbarMode = 'bar' | 'orb'

export interface ToolbarModeControls {
  mode: ToolbarMode
  changeMode(mode: ToolbarMode): void
  revealOrb(): void
  resetPosition(): void
}

export interface ToolbarGroup {
  label: string
  items: ToolbarItem[]
}

function topBar(showOn: NonNullable<ToolbarItem['showOn']>, ...items: ToolbarItem[]): ToolbarItem[] {
  return items.map((item) => ({ ...item, showOn }))
}

function section(name: string, items: ToolbarItem[]): ToolbarItem[] {
  return items.map((item) => ({ ...item, section: name }))
}

function formatting(api: EditorApi, handlers: ToolbarHandlers): ToolbarItem[] {
  const headings: ToolbarItem[] = [
    { key: 'h1', label: '一级标题', keywords: '章节 heading h1', shortcut: 'h1', onClick: () => api.setHeading(1) },
    { key: 'h2', label: '二级标题', shortcut: 'h2', onClick: () => api.setHeading(2) },
    { key: 'h3', label: '三级标题', shortcut: 'h3', onClick: () => api.setHeading(3) },
    { key: 'p', label: '正文', shortcut: 'paragraph', onClick: () => api.setParagraph() },
  ]
  const history: ToolbarItem[] = [
    { key: 'undo', label: '撤销', icon: <IconUndo />, onClick: () => api.undo() },
    { key: 'redo', label: '重做', icon: <IconRedo />, onClick: () => api.redo() },
  ]
  const inlineFormats: ToolbarItem[] = [
    { key: 'bold', label: '加粗', keywords: '粗体 bold', icon: <IconBold />, onClick: () => api.toggleBold() },
    { key: 'italic', label: '斜体', keywords: '倾斜 italic', icon: <IconItalic />, onClick: () => api.toggleItalic() },
  ]
  const format: ToolbarItem = {
    key: 'format', label: '格式', icon: <IconEdit />,
    menu: [
      ...section('编辑历史', history),
      ...section('文字格式', [
        ...inlineFormats,
        { key: 'clear', label: '清除格式', shortcut: 'clearFormat', icon: <IconClearFormat />, onClick: () => api.clearFormat() },
      ]),
      ...section('段落格式', [
        ...headings,
        { key: 'ul', label: '无序列表', shortcut: 'bulletList', onClick: () => api.toggleList() },
        { key: 'ol', label: '有序列表', shortcut: 'orderedList', onClick: () => api.toggleOrderedList() },
        { key: 'quote', label: '引用', shortcut: 'quote', keywords: '引用块 blockquote', icon: <IconQuote />, onClick: () => api.toggleQuote() },
        { key: 'code', label: '代码块', keywords: '程序 code', shortcut: 'codeBlock', icon: <IconCode />, onClick: () => api.toggleCodeBlock() },
      ]),
      ...section('输入', [
        { key: 'markdown-input', label: 'Markdown 输入', shortcut: 'markdownInput',
          active: handlers.markdownInput, onClick: handlers.toggleMarkdownInput },
      ]),
    ],
  }
  return [
    ...topBar('desktop', ...history),
    format,
    ...topBar('wide', { key: 'h', label: '标题', icon: <IconHeading />, menu: headings }, ...inlineFormats),
    { key: 'appearance', label: '外观', slot: 'appearance' },
  ]
}

function insertion(api: EditorApi, handlers: ToolbarHandlers): ToolbarItem[] {
  const formula: ToolbarItem = { key: 'math', label: '公式', command: { id: 'formula' }, shortcut: 'formula', keywords: '插入公式 LaTeX 数学',
    icon: <IconFormula />, onClick: handlers.openFormula }
  const image: ToolbarItem = { key: 'image', label: '图片', shortcut: 'image', keywords: '插入图片 照片 image',
    icon: <IconImage />, onClick: handlers.pickImage }
  const table: ToolbarItem = { key: 'table', label: '表格', shortcut: 'table', keywords: '插入表格 table',
    icon: <IconTable />, onClick: handlers.openTable }
  const scholar = handlers.openScholarTools
  const insert: ToolbarItem = {
    key: 'insert', label: '插入', icon: <IconPlus />,
    menu: [
      ...section('基础', [
        table,
        { key: 'link', label: '链接', shortcut: 'link', keywords: '插入链接 超链接 网址 link', icon: <IconLink />, onClick: handlers.openLink },
        { key: 'video', label: '视频', keywords: '插入视频 bilibili YouTube', icon: <IconVideo />, onClick: handlers.openVideo },
        { key: 'hr', label: '分割线', keywords: '分页 分隔线 幻灯片 slide break', icon: <IconHr />, onClick: () => api.insertHr() },
        ...(handlers.insertCallout ? [{ key: 'callout', label: '提示块', keywords: 'Callout TIP NOTE 警告 定理', onClick: handlers.insertCallout }] : []),
        ...(handlers.toggleTaskList ? [{ key: 'tasks', label: '任务清单', keywords: 'TODO 复选框 待办 checklist', onClick: handlers.toggleTaskList }] : []),
      ]),
      ...section('图表与绘图', [
        ...(handlers.openPlot ? [{ key: 'coordinate-plot', label: '坐标绘图', keywords: '数学 函数图 几何 图像 plot 曲线',
          icon: <IconPlot />, onClick: handlers.openPlot }] : []),
        ...(handlers.openArtwork ? [{ key: 'image-to-formula', label: '图片转公式', keywords: '插图 描图 数学 Desmos',
          icon: <IconPlot />, onClick: handlers.openArtwork }] : []),
        ...(handlers.insertMermaidDiagram ? [{ key: 'mermaid-diagram', label: 'Mermaid 图表', keywords: '插入 Mermaid 图表 流程图',
          onClick: handlers.insertMermaidDiagram }] : []),
      ]),
      ...section('讲义与学术', [
        ...(scholar ? [{ key: 'statements', label: '数学结构块', keywords: '定理 证明 例题', onClick: () => scholar('statements') }] : []),
        ...(handlers.markEditionBlock ? [{ key: 'edition-block', label: '分版标记（题干/提示/答案）',
          keywords: '标记题目、提示、答案或解析 分版 学生版 试题', onClick: handlers.markEditionBlock }] : []),
        ...(handlers.insertLectureBlock ? [
          { key: 'handout-plot', label: '交互函数图', keywords: '插入交互函数图 坐标 绘图 参数 滑块 plot 曲线', onClick: () => handlers.insertLectureBlock?.('dadealbit-plot') },
          { key: 'handout-quiz', label: '讲义填空', keywords: '插入讲义填空 答题 练习 自动判断', onClick: () => handlers.insertLectureBlock?.('dadealbit-quiz') },
        ] : []),
        ...(handlers.insertQuantityBlock ? [{ key: 'quantity-block', label: '单位计算', keywords: '插入单位计算 物理 单位 量纲 计算',
          onClick: handlers.insertQuantityBlock }] : []),
        ...(scholar ? [{ key: 'footnotes', label: '脚注', onClick: () => scholar('footnotes') }] : []),
      ]),
    ],
  }
  return [formula, image, ...topBar('desktop', table), insert]
}

function research(api: EditorApi, handlers: ToolbarHandlers) {
  const outline: ToolbarItem = { key: 'outline', label: '大纲', shortcut: 'outline', icon: <IconOutline />,
    active: handlers.outlineOpen, onClick: () => api.toggleOutline() }
  const commandPalette: ToolbarItem = { key: 'command-palette', label: '命令面板', shortcut: 'commandPalette',
    icon: <IconCommand />, keywords: '命令 搜索文档 跳转章节',
    command: { label: '命令面板', run: () => { requestAnimationFrame(handlers.openCommandPalette) } }, onClick: handlers.openCommandPalette }
  const splitView: ToolbarItem = { key: 'split-view', label: '左右双栏分屏', keywords: '对照草稿 预览 双栏 Markdown split',
    command: { label: '切换左右分屏（对照草稿 / 源码）' },
    icon: <IconSplit />, active: handlers.splitView, onClick: handlers.toggleSplitView }
  return { outline, commandPalette, splitView }
}

function moreMenu(api: EditorApi, handlers: ToolbarHandlers,
  { outline, commandPalette, splitView }: ReturnType<typeof research>): ToolbarItem {
  const scholar = handlers.openScholarTools
  return {
    key: 'more', label: '更多', icon: <IconMore />, searchable: true,
    menu: [
      ...section('演示与视图', [
        { key: 'slide-deck', label: '幻灯片演示模式', keywords: '演播 幻灯片 四季 放映 slides', onClick: handlers.openSlideDeck },
        ...(handlers.openTeachingMode ? [{ key: 'teaching-mode', label: '板书讲课模式', keywords: '演示 讲义 幻灯片 红笔 激光笔', onClick: handlers.openTeachingMode }] : []),
        ...(handlers.toggleReadingMode ? [{ key: 'reading-mode', label: '阅读模式', shortcut: 'readingMode',
          keywords: '只读 沉浸', onClick: handlers.toggleReadingMode }] : []),
        outline,
        { key: 'fullscreen', label: '全屏', shortcut: 'fullscreen', onClick: () => api.toggleFullscreen() },
        ...(handlers.toggleScratchPad ? [{ key: 'scratch-pad', label: '草稿纸', keywords: '手绘 涂画 打草稿', onClick: handlers.toggleScratchPad }] : []),
        commandPalette,
        splitView,
      ]),
      ...section('学术管理', [
        ...(handlers.openEquationTools ? [{ key: 'equation-tools', label: '公式编号与引用', keywords: '交叉引用 编号 标签', onClick: handlers.openEquationTools }] : []),
        ...(handlers.openMacroDefinitions ? [{ key: 'latex-macros', label: 'LaTeX 宏定义', onClick: handlers.openMacroDefinitions }] : []),
        ...(scholar ? [
          { key: 'citations', label: '参考文献', keywords: '引用 BibTeX 论文', onClick: () => scholar('citations') },
          { key: 'statement-dependencies', label: '知识依赖', keywords: '定理 引理 循环引用 前置知识', onClick: () => scholar('dependencies') },
        ] : []),
        ...(handlers.openObjectTools ? [{ key: 'object-tools', label: '图表题注与引用', onClick: handlers.openObjectTools }] : []),
        { key: 'backlinks', label: '反向链接', keywords: '出链 双链 引用 backlinks', onClick: handlers.openBacklinks },
        { key: 'knowledge-graph', label: '知识图谱', keywords: '草稿 关系 SVG graph', onClick: handlers.openKnowledgeGraph },
        ...(handlers.openPracticeTools ? [{ key: 'practice-tools', label: '练习与错题本', keywords: '复习 错题 卡片', onClick: handlers.openPracticeTools }] : []),
        ...(handlers.openVariantTools ? [{ key: 'variant-tools', label: '参数化出题', keywords: '变式 一题多变 试卷', onClick: handlers.openVariantTools }] : []),
      ]),
      ...section('源码与体检', [
        ...(handlers.openWorkspace ? [{ key: 'open-workspace', label: '本地工作区', keywords: '反向链接 文件树', onClick: handlers.openWorkspace }] : []),
        ...(handlers.openMarkdownSource ? [{ key: 'markdown-source', label: '编辑 Markdown 源码', keywords: '原文 校对 source', onClick: handlers.openMarkdownSource }] : []),
        ...(handlers.openAssetManager ? [{ key: 'asset-manager', label: '素材管理与断链修复', keywords: '本地图片 GIF 视频 重连 保存远程素材 离线 网络图片', onClick: handlers.openAssetManager }] : []),
        ...(handlers.openExportPreflight ? [{ key: 'export-preflight', label: '导出前检查', keywords: '预检 审校', onClick: handlers.openExportPreflight }] : []),
        { key: 'check-doc', label: '检查图片与公式（自动修复公式）', keywords: '公式修复 文档体检', onClick: handlers.checkDocument },
      ]),
      ...section('系统与帮助', [
        { key: 'shortcuts', label: '自定义快捷键', shortcut: 'shortcuts', onClick: handlers.openShortcuts },
        { key: 'help', label: '快捷键帮助', onClick: handlers.openHelp },
        { key: 'feedback', label: '使用反馈', keywords: '问题 功能建议 邮件 讨论', onClick: handlers.openFeedback },
        { key: 'math-diag', label: '导出公式诊断', onClick: handlers.exportMathDiag },
      ]),
    ],
  }
}

function navigation(api: EditorApi, handlers: ToolbarHandlers): ToolbarItem[] {
  const open: ToolbarItem = { key: 'open', label: '打开', icon: <IconOpen />, onClick: () => api.openMarkdownFile() }
  const openChoices: ToolbarItem[] = [
    ...(handlers.importMarkdownDraft ? [{ key: 'open-draft', label: '导入为浏览器草稿', onClick: handlers.importMarkdownDraft }] : []),
    ...(handlers.openOriginalMarkdown ? [{ key: 'open-original', label: '打开原文件（可写回）', onClick: handlers.openOriginalMarkdown }] : []),
    ...(handlers.openDocumentFolder ? [{ key: 'open-folder', label: '打开文档文件夹', onClick: handlers.openDocumentFolder }] : []),
    ...(handlers.importZhihuLink ? [{ key: 'open-zhihu-link', label: '从知乎链接导入', keywords: '知乎文章 回答 内容提取 网址', onClick: handlers.importZhihuLink }] : []),
  ]
  return [
    { key: 'documents', label: '文档', slot: 'documents' },
    openChoices.length ? { ...open, menu: openChoices, splitLabel: '打开方式' } : open,
  ]
}

/** 所有宽度共用这份动作表。仅渲染层按断点或悬浮球形态隐藏外露按钮。 */
export function toolbarGroups(api: EditorApi, handlers: ToolbarHandlers): ToolbarGroup[] {
  const tools = research(api, handlers)
  return [
    { label: '文档', items: navigation(api, handlers) },
    { label: '格式', items: formatting(api, handlers) },
    { label: '插入', items: insertion(api, handlers) },
    { label: '效率与研究', items: [
      { key: 'academic-assistant', label: 'AI 助手', icon: <IconAssistant />, keywords: 'AI 润色 诊断 学术',
        command: { label: '打开 AI 学术助手（润色 / 推导检查）', run: handlers.openAcademicAssistant },
        active: handlers.academicAssistantOpen, onClick: handlers.toggleAcademicAssistant },
      ...topBar('desktop', { ...tools.splitView, label: '分屏' }),
      { key: 'search', label: '搜索', icon: <IconSearch />, keywords: '查找 查找替换 搜索正文 内容 Ctrl F',
        command: { id: 'search-document', label: '查找和替换正文' }, onClick: handlers.openSearch },
      ...topBar('desktop', { ...tools.commandPalette, label: '命令' }),
      ...topBar('wide', tools.outline),
    ] },
    { label: '更多', items: [
      { key: 'save', label: '保存', slot: 'save' },
      moreMenu(api, handlers, tools),
    ] },
  ]
}
