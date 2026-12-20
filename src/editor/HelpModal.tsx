import { displayKey, shortcuts } from './shortcuts'
import { useEscapeClose } from './useEscapeClose'

interface Props {
  open: boolean
  onClose(): void
  onOpenShortcuts(): void
}

/** 显示的动作清单；键位实时取自用户设置 */
const KEY_ROWS: [string, string][] = [
  ['bold', '加粗'],
  ['italic', '斜体'],
  ['clearFormat', '清除格式'],
  ['undo', '撤销'],
  ['redo', '重做'],
  ['h1', '一级标题'],
  ['h2', '二级标题'],
  ['bulletList', '无序列表'],
  ['orderedList', '有序列表'],
  ['quote', '引用'],
  ['codeBlock', '代码块'],
  ['formula', '插入公式'],
  ['table', '插入表格'],
  ['link', '插入链接'],
  ['image', '插入图片'],
  ['save', '保存 .md'],
  ['open', '打开 .md'],
  ['exportPdf', '存为 PDF'],
  ['newDoc', '新建文档'],
  ['docs', '我的文档'],
  ['markdownInput', '切换 Markdown 输入'],
  ['outline', '大纲'],
  ['commandPalette', '命令面板'],
  ['fullscreen', '全屏'],
  ...(__BUILD_MODE__ === 'effect' ? [['toolbarOrb', '显示悬浮球'] as [string, string]] : []),
  ...(__BUILD_MODE__ === 'effect' ? [['readingMode', '切换阅读模式'] as [string, string]] : []),
  ...(__BUILD_MODE__ === 'effect' ? [['tools', '搜索功能'] as [string, string]] : []),
  ['shortcuts', '快捷键设置'],
]

const TIPS: [string, string][] = [
  ...(__BUILD_MODE__ === 'effect' ? [[
    '工具栏显示', '在「界面」中选择顶部工具栏或透明悬浮球。悬浮球空闲 3 秒后隐藏，使用「显示悬浮球」快捷键重新显示（可在快捷键设置中修改）。点击悬浮球展开工具栏，点击正文收起；支持拖动和重置位置。',
  ] as [string, string]] : []),
  ['公式', '在「公式」面板选符号、写中文或截图 OCR；输入 { ( [ 自动配对括号（选中可包裹），直接粘贴 ChatGPT / DeepSeek 的 \\(...\\) 与 \\[...\\] 公式也会自动转成原生公式。'],
  ['编辑公式', '单击正文中的公式可就地微调、输入 \\ 实时补全命令、切换行内/行间或一键复制 LaTeX 源码。'],
  ['图片', '通过「图片」导入或 Ctrl+V 粘贴截图（大截图智能转高清 WebP 省空间）；点击图片可调 40%–100% 宽度，双击图片可弹出原图灯箱。'],
  ['表格与数据', '进入单元格可增删行列并切换左/中/右列对齐；粘贴多行制表符（TSV / 实验数据）文本会自动转为原生表格。'],
  ['代码块', '支持 Tab / Shift+Tab 缩进与反缩进，右上角可切换语法高亮语言、长行折行或一键复制代码。'],
  ['视频', '在「视频」中输入哔哩哔哩或 YouTube 链接。'],
  ['搜索与替换', '按 Ctrl+F 搜索当前或全部文档，支持区分大小写（Aa）及开启「含公式」批量替换公式内符号。'],
  ['拖入打开', '把本地 .md / .markdown 文件直接拖进编辑器窗口，即可在新标签页打开，不覆盖当前草稿。'],
  ['知识卡片', '在保存/导出菜单打开「高清长图 / 知识卡片」，支持一键复制 PNG 图片直接粘贴到聊天软件。'],
  ['状态栏', '选中正文时实时显示「已选 / 共字数」，点击字数可查看本次用时与写作目标。'],
  ['自动保存', '文档保存到当前浏览器，支持文件夹归类、版本历史和按需云端同步。'],
]

export default function HelpModal({ open, onClose, onOpenShortcuts }: Props) {
  useEscapeClose(open, onClose)

  if (!open) return null
  const bindings = shortcuts.bindings()
  return (
    <div className="zh-modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="zh-modal zh-modal--help" role="dialog" aria-modal="true" aria-label="快捷键与使用提示">
        <div className="zh-modal__head">
          <span>
            Dadealbit Markdown 编辑器
            <span className="zh-modal__sub">快捷键与使用说明</span>
          </span>
          <button type="button" className="zh-modal__close" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <div className="zh-modal__body">
          <div className="zh-help__section">
            快捷键
            <button type="button" className="zh-help__edit" onClick={onOpenShortcuts}>
              自定义…
            </button>
          </div>
          <div className="zh-help__grid">
            {KEY_ROWS.map(([id, label]) => (
              <div className="zh-help__row" key={id}>
                <code className={bindings[id] ? '' : 'zh-help__code--empty'}>{displayKey(bindings[id])}</code>
                <span>{label}</span>
              </div>
            ))}
            <div className="zh-help__row">
              <code>Tab / Shift+Tab</code>
              <span>列表 / 代码块缩进与反缩进</span>
            </div>
            <div className="zh-help__row">
              <code>Alt+↑ / Alt+↓</code>
              <span>上下移动当前段落 / 列表项 / 公式块</span>
            </div>
          </div>
          <div className="zh-help__section">使用说明</div>
          <div className="zh-help__grid">
            {TIPS.map(([k, v]) => (
              <div className="zh-help__row" key={k}>
                <code>{k}</code>
                <span>{v}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="zh-modal__footer">
          <button type="button" className="zh-btn-plain" onClick={onOpenShortcuts}>
            自定义快捷键
          </button>
          <button type="button" className="zh-btn-solid" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
