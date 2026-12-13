import type { ReactNode } from 'react'
import type { EditorApi } from '../types'
import type { ScholarTab } from '../ScholarTools'
import { displayKey, shortcuts } from '../shortcuts'
import {
  IconClearFormat,
  IconBold,
  IconCommand,
  IconEdit,
  IconHeading,
  IconItalic,
  IconPlus,
  IconReading,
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
  IconTheme,
  IconUL,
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
  /** 自定义节点（表格里放下拉面板用），给了就直接渲染它 */
  render?: ReactNode
  /** 菜单项前面显示一个颜色小圆点（特效配色用），值是 "r,g,b" */
  swatch?: string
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

interface Options {
  api: EditorApi
  handlers: ToolbarHandlers
  mode: ToolbarMode
  changeMode(mode: ToolbarMode): void
  revealOrb(): void
  resetPosition(): void
  typographyMenu?: ReactNode
  saveMenu?: ReactNode
  effectPanel?: ReactNode
  onOpenEffects?: () => void
}

export function toolbarGroups({ api, handlers, mode, changeMode, revealOrb, resetPosition, typographyMenu,
  saveMenu, effectPanel, onOpenEffects }: Options): ToolbarItem[][] {
  const section = (name: string, items: ToolbarItem[]): ToolbarItem[] => items.map((item) => ({
    ...item, ...(__BUILD_MODE__ === 'effect' ? { section: name } : {}),
  }))
  const headings: ToolbarItem[] = [
    { key: 'h1', label: '一级标题', shortcut: 'h1', onClick: () => api.setHeading(1) },
    { key: 'h2', label: '二级标题', shortcut: 'h2', onClick: () => api.setHeading(2) },
    { key: 'h3', label: '三级标题', shortcut: 'h3', onClick: () => api.setHeading(3) },
    { key: 'p', label: '正文', shortcut: 'paragraph', onClick: () => api.setParagraph() },
  ]
  const lists: ToolbarItem[] = [
    { key: 'ul', label: '无序列表', shortcut: 'bulletList', onClick: () => api.toggleList() },
    { key: 'ol', label: '有序列表', shortcut: 'orderedList', onClick: () => api.toggleOrderedList() },
  ]
  const headingMenu: ToolbarItem = { key: 'h', label: '标题', icon: <IconHeading />, menu: headings }
  const listMenu: ToolbarItem = { key: 'list', label: '列表', icon: <IconUL />, menu: lists }
  const blockFormats: ToolbarItem[] = [
    { key: 'quote', label: '引用', shortcut: 'quote', keywords: '引用块 blockquote', icon: <IconQuote />, onClick: () => api.toggleQuote() },
    { key: 'code', label: '代码块', shortcut: 'codeBlock', icon: <IconCode />, onClick: () => api.toggleCodeBlock() },
    { key: 'clear', label: '清除格式', shortcut: 'clearFormat', icon: <IconClearFormat />, onClick: () => api.clearFormat() },
  ]
  const insert: ToolbarItem[] = [
    { key: 'image', label: '图片', shortcut: 'image', keywords: '插入图片 照片', icon: <IconImage />, onClick: handlers.pickImage },
    { key: 'math', label: '公式', shortcut: 'formula', keywords: '插入公式 LaTeX 数学', icon: <IconFormula />, onClick: handlers.openFormula },
    { key: 'table', label: '表格', shortcut: 'table', keywords: '插入表格', icon: <IconTable />, onClick: handlers.openTable },
    { key: 'link', label: '链接', shortcut: 'link', keywords: '插入链接 超链接', icon: <IconLink />, onClick: handlers.openLink },
    { key: 'video', label: '视频', keywords: '插入视频 bilibili YouTube', icon: <IconVideo />, onClick: handlers.openVideo },
    { key: 'hr', label: '分割线', icon: <IconHr />, onClick: () => api.insertHr() },
  ]
  const artwork: ToolbarItem[] = handlers.openArtwork ? [
    { key: 'image-to-formula', label: '图片转公式', keywords: '插图 描图 数学 Desmos',
      icon: <IconPlot />, onClick: handlers.openArtwork },
  ] : []
  const plot: ToolbarItem[] = handlers.openPlot ? [
    { key: 'coordinate-plot', label: '坐标绘图', keywords: '数学 函数 几何 图像', icon: <IconPlot />,
      onClick: handlers.openPlot },
  ] : []
  const theme: ToolbarItem[] = [
    { key: 'light', label: '浅色', onClick: () => api.setTheme('light'), active: api.theme === 'light' },
    { key: 'dark', label: '深色', onClick: () => api.setTheme('dark'), active: api.theme === 'dark' },
    { key: 'system', label: '跟随系统', onClick: () => api.setTheme('system'), active: api.theme === 'system' },
  ]
  const outline: ToolbarItem = { key: 'outline', label: '大纲', shortcut: 'outline', icon: <IconOutline />, onClick: () => api.toggleOutline() }
  const searchDocument: ToolbarItem = { key: 'search', label: '搜索', icon: <IconSearch />, keywords: '查找 查找替换 搜索正文', onClick: handlers.openSearch }
  const commandPalette: ToolbarItem = { key: 'command-palette', label: '命令面板', shortcut: 'commandPalette',
    icon: <IconCommand />, keywords: '命令 搜索文档 跳转章节', onClick: handlers.openCommandPalette }
  const readingMode: ToolbarItem[] = handlers.toggleReadingMode
    ? [{ key: 'reading-mode', label: '阅读模式', icon: <IconReading />,
      shortcut: 'readingMode', keywords: '只读 沉浸', onClick: handlers.toggleReadingMode }] : []
  const writingMode: ToolbarItem[] = handlers.toggleWritingFocus
    ? [{ key: 'writing-focus', label: handlers.writingFocus ? '退出专注模式' : '专注模式', onClick: handlers.toggleWritingFocus }] : []
  const fullscreen: ToolbarItem = { key: 'fullscreen', label: '全屏', shortcut: 'fullscreen', onClick: () => api.toggleFullscreen() }
  const openMarkdown: ToolbarItem = { key: 'open', label: '打开', icon: <IconOpen />, onClick: () => api.openMarkdownFile() }
  const openChoices: ToolbarItem[] = [
    ...(handlers.importMarkdownDraft ? [{ key: 'open-draft', label: '导入为浏览器草稿', onClick: handlers.importMarkdownDraft }] : []),
    ...(handlers.openOriginalMarkdown ? [{ key: 'open-original', label: '打开原文件（可写回）', onClick: handlers.openOriginalMarkdown }] : []),
    ...(handlers.openDocumentFolder ? [{ key: 'open-folder', label: '打开文档文件夹', onClick: handlers.openDocumentFolder }] : []),
    ...(handlers.importZhihuLink ? [{ key: 'open-zhihu-link', label: '从知乎链接导入', keywords: '知乎文章 回答 内容提取 网址', onClick: handlers.importZhihuLink }] : []),
  ]
  const fileActions: ToolbarItem[] = [
    openChoices.length ? { ...openMarkdown, menu: openChoices, splitLabel: '打开方式' } : openMarkdown,
    { key: 'save', label: '保存', render: saveMenu },
  ]
  const undoActions: ToolbarItem[] = [
    { key: 'undo', label: '撤销', icon: <IconUndo />, onClick: () => api.undo() },
    { key: 'redo', label: '重做', icon: <IconRedo />, onClick: () => api.redo() },
  ]
  const inlineFormats: ToolbarItem[] = [
    { key: 'bold', label: '加粗', keywords: '粗体 bold', icon: <IconBold />, onClick: () => api.toggleBold() },
    { key: 'italic', label: '斜体', keywords: '倾斜 italic', icon: <IconItalic />, onClick: () => api.toggleItalic() },
  ]
  const textFormats = [...inlineFormats, blockFormats[2]]
  const paragraphFormats = [...headings, ...lists, ...blockFormats.slice(0, 2)]
  const editMenu: ToolbarItem = {
    key: 'edit', label: '编辑', icon: <IconEdit />,
    menu: [
      ...section('编辑历史', undoActions),
      ...section('文字格式', textFormats),
      ...section('段落格式', paragraphFormats),
      ...section('输入', [
        { key: 'markdown-input', label: 'Markdown 输入', shortcut: 'markdownInput',
          active: handlers.markdownInput, onClick: handlers.toggleMarkdownInput },
      ]),
    ],
  }
  const typography: ToolbarItem[] = typographyMenu ? [{ key: 'typography', label: '字体', render: typographyMenu }] : []
  const appearance: ToolbarItem = { key: 'theme', label: '主题', icon: <IconTheme />, menu: theme }
  const toolbarModeItems: ToolbarItem[] = [
      { key: 'toolbar-bar', label: '顶部工具栏', active: mode === 'bar', onClick: () => changeMode('bar') },
      { key: 'toolbar-orb', label: '透明悬浮球', active: mode === 'orb', onClick: () => changeMode('orb') },
      ...(mode === 'orb' ? [
        { key: 'toolbar-orb-show', label: `显示悬浮球（${displayKey(shortcuts.bindings().toolbarOrb)}）`, onClick: revealOrb },
        { key: 'toolbar-orb-reset', label: '重置悬浮球位置', onClick: () => { resetPosition(); revealOrb() } },
      ] : []),
  ]
  const teachingTools = section('讲义与教学', [
    ...(handlers.openTeachingMode ? [{ key: 'teaching-mode', label: '板书讲课模式', keywords: '演示 讲义 幻灯片 红笔 激光笔', onClick: handlers.openTeachingMode }] : []),
    ...(handlers.openPracticeTools ? [{ key: 'practice-tools', label: '练习与错题本', keywords: '复习 错题 卡片', onClick: handlers.openPracticeTools }] : []),
    ...(handlers.openVariantTools ? [{ key: 'variant-tools', label: '参数化出题', keywords: '变式 一题多变 试卷', onClick: handlers.openVariantTools }] : []),
  ])
  const more: ToolbarItem = {
    key: 'more', label: __BUILD_MODE__ === 'effect' ? '工具' : '更多', title: '更多', icon: <IconMore />,
    searchable: __BUILD_MODE__ === 'effect',
    menu: [
      ...section('文档与工作区', [
        ...(handlers.openWorkspace ? [{ key: 'open-workspace', label: '本地工作区', keywords: '反向链接 文件树', onClick: handlers.openWorkspace }] : []),
        ...(handlers.openMarkdownSource ? [{ key: 'markdown-source', label: '编辑 Markdown 源码', keywords: '原文 校对 source', onClick: handlers.openMarkdownSource }] : []),
      ]),
      ...section('写作与学术', [
        ...(__BUILD_MODE__ === 'effect' && teachingTools.length
          ? [{ key: 'teaching-tools', label: '讲义与教学', menu: teachingTools }]
          : teachingTools),
        ...(handlers.insertLectureBlock ? [
          { key: 'handout-plot', label: '插入交互函数图', keywords: '坐标 绘图 参数 滑块', onClick: () => handlers.insertLectureBlock?.('dadealbit-plot') },
          { key: 'handout-quiz', label: '插入讲义填空', keywords: '答题 练习 自动判断', onClick: () => handlers.insertLectureBlock?.('dadealbit-quiz') },
        ] : []),
        ...(handlers.insertQuantityBlock ? [{ key: 'quantity-block', label: '插入单位计算', keywords: '物理 单位 量纲 计算', onClick: handlers.insertQuantityBlock }] : []),
        ...(handlers.toggleScratchPad ? [{ key: 'scratch-pad', label: '草稿纸', keywords: '手绘 涂画 打草稿', onClick: handlers.toggleScratchPad }] : []),
        ...(handlers.markEditionBlock ? [{ key: 'edition-block', label: '标记题目、提示、答案或解析', keywords: '分版 学生版 试题', onClick: handlers.markEditionBlock }] : []),
        ...(handlers.openEquationTools ? [{ key: 'equation-tools', label: '公式编号与引用', keywords: '交叉引用 编号 标签', onClick: handlers.openEquationTools }] : []),
        ...(handlers.openMacroDefinitions ? [{ key: 'latex-macros', label: 'LaTeX 宏定义', onClick: handlers.openMacroDefinitions }] : []),
        ...(handlers.insertMermaidDiagram ? [{ key: 'mermaid-diagram', label: '插入 Mermaid 图表', keywords: '流程图', onClick: handlers.insertMermaidDiagram }] : []),
        ...(handlers.openScholarTools ? [
          { key: 'footnotes', label: '脚注', onClick: () => handlers.openScholarTools?.('footnotes') },
          { key: 'citations', label: '参考文献', keywords: '引用 BibTeX 论文', onClick: () => handlers.openScholarTools?.('citations') },
          { key: 'statements', label: '数学结构块', keywords: '定理 证明 例题', onClick: () => handlers.openScholarTools?.('statements') },
          { key: 'statement-dependencies', label: '知识依赖', keywords: '定理 引理 循环引用 前置知识', onClick: () => handlers.openScholarTools?.('dependencies') },
        ] : []),
        ...(handlers.openObjectTools ? [{ key: 'object-tools', label: '图表题注与引用', onClick: handlers.openObjectTools }] : []),
      ]),
      ...section('检查与诊断', [
        ...(handlers.openAssetManager ? [{ key: 'asset-manager', label: '素材管理与断链修复', keywords: '本地图片 GIF 视频 重连 保存远程素材 离线 网络图片', onClick: handlers.openAssetManager }] : []),
        ...(handlers.openExportPreflight ? [{ key: 'export-preflight', label: '导出前检查', keywords: '预检 审校', onClick: handlers.openExportPreflight }] : []),
        { key: 'check-doc', label: '检查图片与公式（自动修复公式）', keywords: '公式修复 文档体检', onClick: handlers.checkDocument },
      ]),
      ...section('视图', [
        commandPalette,
        { key: 'slide-deck', label: '幻灯片演示模式', keywords: '演播 幻灯片 四季 放映 slides', onClick: handlers.openSlideDeck },
        { key: 'backlinks', label: '反向链接', keywords: '出链 双链 引用', onClick: handlers.openBacklinks },
        { key: 'knowledge-graph', label: '知识图谱', keywords: '草稿 关系 SVG', onClick: handlers.openKnowledgeGraph },
        { key: 'academic-assistant', label: 'AI 学术助手', keywords: 'AI 润色 推导 诊断', onClick: handlers.openAcademicAssistant },
        { key: 'split-view', label: '左右双栏分屏', keywords: '对照草稿 预览 双栏', active: handlers.splitView, onClick: handlers.toggleSplitView },
        { key: 'typewriter', label: '打字机居中模式', keywords: '光标 居中 跟随', active: handlers.typewriter, onClick: handlers.toggleTypewriterMode },
        { key: 'auto-fade-chrome', label: '打字自动渐隐顶底栏', keywords: '沉浸 顶栏 底栏', active: handlers.autoFadeChrome,
          onClick: handlers.toggleAutoFadeChrome },
        { key: 'writing-goal', label: '写作字数目标', keywords: '字数 进度 阅读', onClick: handlers.openWritingGoal },
        ...readingMode,
        ...(__BUILD_MODE__ === 'effect' ? [outline] : []),
        ...writingMode,
        fullscreen,
      ]),
      ...section('设置', [
        { key: 'derivation-check', label: '自动检查推导', keywords: '数学 等式 关闭 隐藏 提示', active: handlers.derivationCheck,
          onClick: handlers.toggleDerivationCheck },
        ...(__BUILD_MODE__ === 'effect' ? [
          ...(effectPanel && onOpenEffects ? [{ key: 'effects', label: '动态壁纸与鼠标特效', keywords: '背景 Wallpaper Engine 材质', onClick: onOpenEffects }] : []),
          ...theme.map((item) => ({ ...item, label: item.label + '主题' })),
          ...toolbarModeItems,
        ] : []),
        { key: 'shortcuts', label: '自定义快捷键', shortcut: 'shortcuts', onClick: handlers.openShortcuts },
      ]),
      ...section('帮助', [
        { key: 'help', label: '快捷键帮助', onClick: handlers.openHelp },
        { key: 'feedback', label: '使用反馈', keywords: '问题 功能建议 邮件 讨论', onClick: handlers.openFeedback },
        { key: 'math-diag', label: '导出公式诊断', onClick: handlers.exportMathDiag },
      ]),
    ],
  }
  const effects: ToolbarItem[] = __NO_MOUSE_EFFECT__ || !effectPanel ? []
    : [{ key: 'effect', label: '特效', render: effectPanel }]
  const topBar = (showOn: NonNullable<ToolbarItem['showOn']>, ...items: ToolbarItem[]) =>
    mode === 'bar' ? items.map((item) => ({ ...item, showOn })) : []
  const compactGroups: ToolbarItem[][] = [
    fileActions,
    [
      ...topBar('desktop', ...undoActions),
      editMenu, ...topBar('wide', headingMenu),
      ...topBar('desktop', ...inlineFormats), ...typography,
      ...topBar('wide', listMenu, ...blockFormats.slice(0, 2)),
    ],
    [
      ...insert.slice(0, 2), ...topBar('desktop', insert[2]), ...topBar('wide', insert[3], insert[4]),
      { key: 'insert', label: '插入', icon: <IconPlus />, menu: [...plot, ...artwork, ...insert.slice(2)] },
    ],
    [searchDocument, ...topBar('desktop', outline), ...topBar('wide', ...readingMode)],
    [more, ...effects],
  ]
  const pureGroups: ToolbarItem[][] = [
    fileActions,
    [...undoActions, blockFormats[2]],
    [headingMenu, ...inlineFormats, ...typography],
    [listMenu, blockFormats[0], insert[5], blockFormats[1]],
    [insert[0], insert[4], insert[3], insert[1], ...plot, ...artwork, insert[2]],
    [outline, searchDocument, appearance, ...effects, more],
  ]
  return __BUILD_MODE__ === 'effect' ? compactGroups : pureGroups
}
