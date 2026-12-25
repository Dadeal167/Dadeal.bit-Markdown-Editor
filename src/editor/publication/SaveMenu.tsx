import { useLayoutEffect, useRef, useState } from 'react'
import { IconExport, IconSave } from '../icons'
import { useAnchoredMenu, useMenuDismiss } from '../useAnchoredMenu'

import { LATEX_EXPORT_LABEL, type SaveFormat } from './saveOptions'

const groupLabels = {
  markdown: 'Markdown 选项',
  web: '网页（.html）',
  zhihu: '发到知乎',
}

type SaveGroup = keyof typeof groupLabels

interface Props {
  onPick(format: SaveFormat): void
  onPreflight?(): void
  /** 菜单弹出方向：状态栏那个在底部，要往上弹 */
  direction?: 'down' | 'up'
  disabled?: boolean
  /** 显示成状态栏那种蓝色主按钮 */
  pill?: boolean
  /** 按钮文字（默认「保存」，状态栏那边保持原来的「保存 .md」） */
  label?: string
  localFileName?: string
}

export default function SaveMenu({ onPick, onPreflight, direction = 'down', disabled, pill, label = '保存', localFileName }: Props) {
  const [open, setOpen] = useState(false)
  const [group, setGroup] = useState<SaveGroup>()
  const [interactiveHtml, setInteractiveHtml] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useAnchoredMenu(open, ref, menu, direction)
  const fullEditor = __BUILD_MODE__ === 'effect'
  const onlineSimple = import.meta.env.MODE === 'online' && location.protocol !== 'file:'

  useLayoutEffect(() => {
    if (open) menu.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [open, group])

  useMenuDismiss(open, ref, () => setOpen(false), () => {
    if (group) return showGroup()
    if (menu.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true })
    setOpen(false)
  })

  function showGroup(next?: SaveGroup) {
    setGroup(next)
    setInteractiveHtml(false)
  }

  function pick(format: SaveFormat) {
    setOpen(false)
    onPick(format)
  }

  function action(format: SaveFormat, text: string, hint?: string) {
    return <button type="button" className={hint ? 'zh-menu__item zh-menu__item--tall' : 'zh-menu__item'}
      data-format={format} onClick={() => pick(format)}>
      <span className="zh-menu__row">{text}</span>
      {hint && <span className="zh-menu__hint">{hint}</span>}
    </button>
  }

  function choose(next: SaveGroup) {
    return <button type="button" className="zh-menu__item zh-save-group" data-save-group={next}
      onClick={() => showGroup(next)}>
      <span>{groupLabels[next]}</span><span aria-hidden="true">›</span>
    </button>
  }

  return (
    <div className={`zh-tb-wrap${pill ? ' zh-statusbar__save' : ''}`} ref={ref}>
      <button
        ref={trigger}
        type="button"
        className={pill ? 'zh-pill zh-pill--primary zh-save-pill' : 'zh-btn'}
        // 鼠标提示保持和按钮文字一致（有脚本按 title 定位按钮，别乱改）
        title={label}
        // 小三角是 CSS 伪元素，会被算进"无障碍名称"，所以这里显式声明成纯文字
        aria-label={label}
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          showGroup()
          setOpen((value) => !value)
        }}
        disabled={disabled}
      >
        {!pill && <IconSave />}
        {/* 文字和小三角必须在同一个行内盒子里：工具栏按钮是 flex-column（图标一行、文字一行），
            把小三角单独放会变成"第三行"，按钮就被撑高了（实测工具栏从 46px 变 53px）。
            小三角用 CSS 伪元素画，**不进 textContent** —— 有脚本按按钮文字定位，文字必须还是「保存」。 */}
        <span className={pill ? 'zh-save-pill__label' : 'zh-btn__label zh-btn__label--caret'}>{label}</span>
      </button>
      {open && (
        <div ref={menu} className={`zh-menu zh-menu--save${direction === 'up' ? ' zh-menu--up' : ''}`}>
          <div className="zh-menu__title">
            {group ? <button type="button" className="zh-save-back" onClick={() => showGroup()} aria-label="返回保存与导出">
              <span aria-hidden="true">‹</span> 返回
            </button> : <IconExport />}
            <span>{group ? groupLabels[group] : onlineSimple ? '导出' : '保存与导出'}</span>
          </div>
          {onlineSimple && !group ? <>
            {action('zhihu-draft', '发到知乎草稿箱', '已装专用拓展时自动写入 / 覆盖更新原草稿')}
            {action('wechat', '微信公众号排版复制', '公式自动转纯矢量 SVG，复制后直接粘贴')}
            {action('platform-copy', '跨平台分发复制', '一键适配掘金 / CSDN / 语雀 / 公众号 / 知乎')}
            {action('card-image', '高清长图 / 知识卡片', '2×/3× PNG 长图与 3:4 自动分页卡片')}
            {action('cloud-share', '生成公开分享链接', '生成只读链接发给他人免登录阅读')}
            {action('plain', 'Markdown（.md）')}
            {fullEditor && action('docx', 'Word（.docx）')}
            {action('pdf', 'PDF')}
            {fullEditor && choose('web')}
            {action('latex', LATEX_EXPORT_LABEL, '用 XeLaTeX 编译。含图片或参考文献时打包 ZIP。')}
          </> : <>
            {!group && <>
              {localFileName && action('local', '保存到原文件', localFileName)}
              {action('plain', '下载 Markdown（.md）')}
              {(fullEditor || localFileName) && choose('markdown')}
              {fullEditor && action('docx', 'Word（.docx）')}
              {action('pdf', 'PDF')}
              {choose('web')}
              {choose('zhihu')}
            </>}
            {group === 'markdown' && <>
              {fullEditor && action('zip', '连图片一起打包（ZIP）', '打包 Markdown 和本地图片，保留动图。')}
              {action('latex', LATEX_EXPORT_LABEL, '用 XeLaTeX 编译。含图片或参考文献时打包 ZIP。')}
              {localFileName && action('copy', '另存 Markdown 副本', '如有相对图片路径，请将副本存放在原文档所在文件夹。')}
            </>}
            {group === 'web' && <>
              {fullEditor && <label className="zh-save-option">
                <input type="checkbox" checked={interactiveHtml} onChange={(event) => setInteractiveHtml(event.target.checked)} />
                保留函数图交互
              </label>}
              {interactiveHtml ? action('interactive-html', '下载交互讲义（.html）') : action('html', '下载网页（.html）')}
              {action('card-image', '高清长图 / 知识卡片（PNG）', '生成 2×/3× 高清长图或 3:4 自动分页知识卡片')}
              {action('wechat', '微信公众号排版复制', '公式自动转纯矢量 SVG，直接粘贴进公众号后台')}
              {action('platform-copy', '跨平台分发复制（掘金 / CSDN / 语雀）', '自动展开自定义宏并适配各平台公式与目录语法')}
            </>}
            {group === 'zhihu' && <>
              {action('zhihu-draft', '存到知乎草稿箱', '通过浏览器扩展一键导入（无需本机助手），也兼容 Windows 助手。')}
              {action('zhihu-copy', '复制知乎格式并打开写作页', '零安装：一键复制排版与公式并打开知乎，过去按 Ctrl+V 即可。')}
              {action('zhihu', '导出知乎用 Markdown（.md）', '下载文件后，在知乎写作页选择「导入」。内嵌图片需要公开链接。')}
            </>}
          </>}
          {fullEditor && !group && onPreflight && <div className="zh-menu__group" style={{ borderTop: '1px solid var(--zh-line)', marginTop: 6, paddingTop: 4 }}>
            <button type="button" className="zh-menu__item" data-action="export-preflight" onClick={() => {
              setOpen(false)
              onPreflight()
            }}>导出前检查</button>
          </div>}
        </div>
      )}
    </div>
  )
}
