import { useCallback, useRef } from 'react'
import DOMPurify from 'dompurify'
import { useEditor } from '@tiptap/react'
import { Extension, type Editor } from '@tiptap/core'
import { DOMParser as PMDOMParser, Fragment, Slice, type Schema } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { CharacterCount, Placeholder } from '@tiptap/extensions'
import { TableKit } from '@tiptap/extension-table'
import { SafeImage } from './tiptap/SafeImage'
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight'
import { ReactNodeViewRenderer } from '@tiptap/react'
import CodeBlockView from './CodeBlockView'
import { deferCodeHighlighting, lowlight } from './tiptap/codeHighlighting'
import { Markdown } from 'tiptap-markdown'
import { MathBlock, MathInline } from './tiptap/MathNode'
import { VideoEmbed } from './tiptap/VideoNode'
import { Highlight } from './tiptap/Highlight'
import { TextColor } from './tiptap/TextColor'
import { DimColorFix } from './readableColors'
import { SearchHighlight } from './search'
import { DerivationCheck } from './tiptap/DerivationCheck'
import { WritingFocus } from './tiptap/WritingFocus'
import { ChapterManagement } from './tiptap/chapters'
import { FootnoteDefinition, MathStatement, ScholarReference } from './tiptap/ScholarNodes'
import { EquationNumbering } from './math/equationIndex'
import { ObjectNumbering, ObjectReference, objectReferenceText } from './tiptap/objectReferences'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { convertRawMath, escapeNonMathDollars } from './math/rawMathText'
import { hasRawMathSyntax, normalizePastedMathHtml, protectMathSpans, recoverEscapedMath, stripLeakedMarks } from './tiptap/mathMarkdown'
import { repairLatex } from './math/latexRepair'
import { documentMacros, markdownMacros, MACRO_LANGUAGE } from './math/documentMacros'
import { looksLikeFormula, stripExporterHeader } from './zhihuMarkdown'
import { AlignedTableCell, AlignedTableHeader, CaptionedTableView, MarkdownTable } from './tiptap/tableMarkdown'
import { DocumentUndoRedo } from './tiptap/DocumentUndoRedo'
import { MAX_IMAGE_FILE, getMarkdown, moveBlockBy, prepareImageDataUrl, setMarkdown } from './editorActions'
import { clipboardGifLink, clipboardGifSource, restoreClipboardGifSources } from './imageClipboard'
import { ReadingMode } from './tiptap/ReadingMode'
import { FrontMatter, GithubAlert, StarterKitWithTasks } from './tiptap/portableMarkdown'
import { SlashCommands, type SlashCommandMatch } from './commands/SlashCommands'

interface MarkdownStorage {
  parser?: { parse: (content: string, options?: { inline?: boolean }) => string }
}

/**
 * 复制成**纯文本**时，公式要写成 `$…$`，不能凭空消失。
 *
 * 为什么必须在这里修：ProseMirror 的默认纯文本序列化是
 *     slice.content.textBetween(0, slice.content.size, "\n\n")
 * 而 `textBetween` 对**没有 leafText 的原子节点**贡献空字符串 ——
 * `mathInline` / `mathBlock` / 图片都是原子节点，于是复制出来的纯文本里公式整个不见
 * （实测：`前面文字  后面文字`，连 `$` 都不剩）。粘到微信 / 记事本 / 聊天窗口
 * （只认纯文本的地方）公式就丢了。
 *
 * 为什么不在节点 spec 上加 `leafText`（更直觉的位置）：**TipTap 会静默丢弃它**，
 * 实测 schema 里根本没有 `leafText` 这个键，加了等于没加（复制结果一个字都没变）。
 * 所以只能走 ProseMirror 的 view prop。
 *
 * 只动「纯文本」这一份表示：`text/html` 那条路由节点的 renderHTML 负责，
 * 公式仍是带 data-latex 的真节点，粘回本编辑器不会退化成源码。
 */
function clipboardTextSerializer(slice: Slice, view: EditorView): string {
  const leaf = (node: PMNode): string => {
    const attrs = (node.attrs ?? {}) as Record<string, unknown>
    if (node.type.name === 'mathInline') {
      const latex = String(attrs.latex ?? '')
      return latex ? `$${latex}$` : ''
    }
    if (node.type.name === 'mathBlock') {
      const latex = String(attrs.latex ?? '')
      return latex ? `$$\n${latex}\n$$` : ''
    }
    if (node.type.name === 'objectReference') return objectReferenceText(view.state.doc, node.attrs.target)
    if (node.type.name === 'scholarReference') {
      const prefix = attrs.kind === 'footnote' ? '^' : attrs.kind === 'statement' ? '@stmt:' : '@'
      return `[${prefix}${attrs.key}]`
    }
    /* 图片等其它原子节点：退回 alt / src，至少不是一片空白 */
    return String(attrs.alt ?? attrs.src ?? '')
  }
  const { content } = slice
  /* 最后过一道"标记字符守卫"：用户实测 Ctrl+C 粘到记事本时，公式定界符曾变成
     U+0002（内部标记）—— 显示成豆腐块 □、或干脆不可见。见 mathMarkdown.stripLeakedMarks。 */
  return stripLeakedMarks(content.textBetween(0, content.size, '\n\n', leaf), 'copy')
}

/** Alt+↑ / Alt+↓ 上下移动当前段落 / 列表项 / 公式块 */
const BlockMoveShortcuts = Extension.create({
  name: 'blockMoveShortcuts',
  addKeyboardShortcuts() {
    return {
      'Alt-ArrowUp': () => moveBlockBy(this.editor, -1),
      'Alt-ArrowDown': () => moveBlockBy(this.editor, 1),
    }
  },
})

/** 代码块内 Tab / Shift+Tab 缩进与反缩进（单行插 2 空格，多行批量缩进，焦点不跑出代码块） */
function indentCodeBlock(editor: Editor, outdent: boolean): boolean {
  const { state, view } = editor
  const { selection } = state
  const { $from, $to } = selection
  if ($from.parent.type.name !== 'codeBlock' || !$from.sameParent($to)) return false
  const blockStart = $from.start()
  const text = $from.parent.textContent
  const relFrom = $from.parentOffset
  const relTo = $to.parentOffset

  if (!outdent && selection.empty) {
    view.dispatch(state.tr.insertText('  ', selection.from, selection.to))
    return true
  }

  const lineStart = relFrom === 0 ? 0 : text.lastIndexOf('\n', relFrom - 1) + 1
  const effectiveEnd = relTo > relFrom && text[relTo - 1] === '\n' ? relTo - 1 : relTo
  const starts: number[] = [lineStart]
  let idx = text.indexOf('\n', lineStart)
  while (idx >= 0 && idx < effectiveEnd) {
    starts.push(idx + 1)
    idx = text.indexOf('\n', idx + 1)
  }

  const tr = state.tr
  if (!outdent) {
    for (let i = starts.length - 1; i >= 0; i -= 1) {
      tr.insertText('  ', blockStart + starts[i])
    }
    const nextFrom = blockStart + relFrom + 2
    const nextTo = blockStart + relTo + starts.length * 2
    tr.setSelection(TextSelection.create(tr.doc, nextFrom, nextTo))
    view.dispatch(tr)
    return true
  }

  const removed: number[] = starts.map((pos) => {
    if (text[pos] === '\t') return 1
    let spaces = 0
    while (spaces < 2 && text[pos + spaces] === ' ') spaces += 1
    return spaces
  })
  const total = removed.reduce((sum, n) => sum + n, 0)
  if (total === 0) return true

  for (let i = starts.length - 1; i >= 0; i -= 1) {
    if (removed[i] > 0) tr.delete(blockStart + starts[i], blockStart + starts[i] + removed[i])
  }
  const firstCut = Math.min(removed[0], Math.max(0, relFrom - starts[0]))
  const lastIdx = starts.length - 1
  const beforeLast = total - removed[lastIdx]
  const lastCut = Math.min(removed[lastIdx], Math.max(0, relTo - starts[lastIdx]))
  const nextFrom = blockStart + Math.max(starts[0], relFrom - firstCut)
  const nextTo = blockStart + Math.max(nextFrom - blockStart, relTo - beforeLast - lastCut)
  tr.setSelection(TextSelection.create(tr.doc, nextFrom, nextTo))
  view.dispatch(tr)
  return true
}

/** 代码块 + 语言选择器（语言长在代码块自己头上；导出的是文档本身，不含这行 UI） */
const CodeBlockWithLang = CodeBlockLowlight.extend({
  addKeyboardShortcuts() {
    return {
      Tab: () => (this.editor.isActive('codeBlock') ? indentCodeBlock(this.editor, false) : false),
      'Shift-Tab': () => (this.editor.isActive('codeBlock') ? indentCodeBlock(this.editor, true) : false),
    }
  },
  addProseMirrorPlugins() {
    // The extension appends the syntax plugin after the standard code-block plugins.
    const plugins = this.parent?.() ?? []
    const syntax = plugins.pop()
    if (syntax) deferCodeHighlighting(this.editor, syntax)
    return plugins
  },
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView)
  },
}).configure({ lowlight })

interface Options {
  initialMarkdown: string
  /** Markdown 输入开关：开=输入 "# "、"- " 这类语法会自动转换；关=原样输入 */
  markdownInput: boolean
  onUpdate(markdown: string): void
  onReady?(editor: Editor): void
  captureImageTarget?(): { isCurrent(): boolean; save?(dataUrl: string): Promise<string | undefined> }
  onPasteLink?(editor: Editor, address: string, label?: string): boolean
  slash: {
    onChange(match: SlashCommandMatch | null): void
    onKeyDown(event: KeyboardEvent, match: SlashCommandMatch): boolean
  }
}

/**
 * 打字时"整篇序列化"的节奏 —— 这是本文件里最要紧的一段。
 *
 * **实测数据**（`.probe/profile-typing.mjs`：CDP CPU Profiler 打在真产物上，
 * file:// 打开桌面那份分享版，60 个键，中文逐字输入）：
 *
 * | 文档 | 每键主线程 JS | 长任务 |
 * |---|---|---|
 * | 1050 字（65 个行内公式） | 3.4ms | 0 次 |
 * | 1050 字 + 200 公式 | 24ms | 103 次（最长 152ms） |
 * | 20000 字（1209 公式） | 55ms | 82 次（最长 200ms） |
 * | **1050 字 + 一张作业照片** | **336ms** | **60 次（最长 636ms），GC 独占 11.1 秒** |
 *
 * 两个结论：
 *   1. 卡不卡和"多少字"关系不大 —— 和"整篇序列化一次有多贵"关系极大。
 *      一张照片进了正文（base64 内嵌，Markdown 直接 2MB+）就足够把打字拖到不能忍，
 *      而这正是学生最常干的事（拍一张作业照片插进来）。
 *   2. 以前**每敲一个键就整篇序列化一次**（onUpdate 要交 Markdown 给界面）。
 *      可界面真正需要这份字符串的时刻只有三处：自动保存、手动保存/导出、切文档 ——
 *      而这三处都是现取（`getMarkdown(ed)`），不依赖 onUpdate 交过什么。
 *      打字过程中的每一个中间态都序列化一遍，纯属白干：2MB 的正文一分钟能白干几百次。
 *
 * 现在：停下 MD_SETTLE_MS 之后再序列化一次；一直不停地打字时，最多 MD_MAX_WAIT_MS
 * 也要交一次（否则自动保存永远等不到那一交）。
 */
const MD_SETTLE_MS = 300
const MD_MAX_WAIT_MS = 1500

/**
 * 诊断计数：这次会话一共把整篇序列化了多少次（`window.__MD_SERIALIZE_COUNT__`）。
 *
 * 为什么留这个数：用户报"打字卡顿"时，第一个要回答的问题就是
 * **"打字过程中到底序列化了几次"** —— 一串一次、还是每键一次，病根完全不同。
 * 有它就能一句话下结论（连敲 20 个字只该交 1~2 次，改之前是 20 次），
 * 不用每次都靠 CPU profiler 反推。一次只加一个整数自增，代价可以忽略。
 */
function bumpSerializeCount(): void {
  try {
    const w = window as unknown as { __MD_SERIALIZE_COUNT__?: number }
    w.__MD_SERIALIZE_COUNT__ = (w.__MD_SERIALIZE_COUNT__ ?? 0) + 1
  } catch {
    /* 没有 window 就算了 */
  }
}

/** 将纯文本多行制表符数据（如终端/MATLAB/Python/TSV 表格）转为原生表格节点；非规整数据或缩进代码返回 null。 */
function parseTsvTable(text: string, schema: Schema) {
  if (!text.includes('\t')) return null
  const tableType = schema.nodes.table
  const rowType = schema.nodes.tableRow
  const headerType = schema.nodes.tableHeader
  const cellType = schema.nodes.tableCell
  const paragraphType = schema.nodes.paragraph
  if (!tableType || !rowType || !headerType || !cellType || !paragraphType) return null

  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (lines.length < 2 || lines.length > 200) return null
  if (/^\s*(?:```|~~~)/.test(lines[0])) return null

  const rows: string[][] = []
  let colCount = 0
  for (const line of lines) {
    if (!line.includes('\t')) return null
    const cells = line.split('\t')
    if (cells.length < 2 || cells.length > 20) return null
    if (!colCount) colCount = cells.length
    else if (cells.length !== colCount) return null
    rows.push(cells)
  }
  if (rows.every((row) => !row[0].trim())) return null
  if (!rows[0].some((cell) => cell.trim()) || !rows.slice(1).some((row) => row.some((cell) => cell.trim()))) return null

  const makeRow = (cells: string[], isHeader: boolean) => {
    const type = isHeader ? headerType : cellType
    return rowType.create(null, cells.map((raw) => {
      const value = raw.trim()
      return type.create(null, paragraphType.create(null, value ? schema.text(value) : undefined))
    }))
  }
  return tableType.create(null, rows.map((cells, index) => makeRow(cells, index === 0)))
}

function singleClipboardLink(html: string) {
  if (!/<a\s/i.test(html)) return undefined
  const template = document.createElement('template')
  template.innerHTML = html
  const links = template.content.querySelectorAll('a[href]')
  const label = links[0]?.textContent?.trim()
  if (links.length !== 1 || !label || label !== template.content.textContent?.trim()
      || template.content.querySelector('img, svg, math, table, video, audio, iframe, canvas')) return undefined
  const address = links[0].getAttribute('href')
  return address ? { address, label } : undefined
}

export function useMarkdownEditor({ initialMarkdown, markdownInput, onUpdate, onReady, captureImageTarget, onPasteLink, slash }: Options) {
  const editorRef = useRef<Editor | null>(null)
  /* 界面的 onUpdate 是每次渲染新建的闭包，而编辑器只建一次 —— 存进 ref 里拿最新的，
     否则会一直调用第一次渲染时那个（它捕获的 state 可能早就过期了） */
  const onUpdateRef = useRef(onUpdate)
  onUpdateRef.current = onUpdate
  const imageTargetRef = useRef(captureImageTarget)
  imageTargetRef.current = captureImageTarget
  const pasteLinkRef = useRef(onPasteLink)
  pasteLinkRef.current = onPasteLink
  const slashRef = useRef(slash)
  slashRef.current = slash
  /** 待办的那次"交 Markdown"；null = 没有待办 */
  const pendingTimer = useRef<number | null>(null)
  /** 这一轮"脏"是从什么时候开始的（用来算最大等待） */
  const dirtySince = useRef<number | null>(null)

  const emitMarkdown = useCallback((instance: Editor) => {
    bumpSerializeCount()
    try {
      onUpdateRef.current(getMarkdown(instance))
    } catch (e) {
      /* 序列化出岔子不能把编辑器一起带走：这次跳过，下次输入还会再来一遍 */
      try {
        console.error('[Markdown 序列化失败]', e)
      } catch {
        /* 控制台不可用就算了 */
      }
    }
  }, [])

  const scheduleEmit = useCallback(
    (instance: Editor) => {
      const now = Date.now()
      if (dirtySince.current === null) dirtySince.current = now
      if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current)
      /* 连续打字时，距离这一轮开始已经等了多久 → 剩下的最大等待时间 */
      const left = MD_MAX_WAIT_MS - (now - dirtySince.current)
      pendingTimer.current = window.setTimeout(
        () => {
          pendingTimer.current = null
          dirtySince.current = null
          emitMarkdown(instance)
        },
        Math.max(0, Math.min(MD_SETTLE_MS, left)),
      )
    },
    [emitMarkdown],
  )

  const cancelPending = useCallback(() => {
    if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current)
    pendingTimer.current = null
    dirtySince.current = null
  }, [])

  const insertImageFiles = useCallback(async (files: File[]) => {
    let failed = 0
    const target = imageTargetRef.current?.()
    for (const file of files) {
      if (target && !target.isCurrent()) return
      if (file.size > MAX_IMAGE_FILE) {
        window.alert('图片大小超过 12 MB。请压缩后重新插入。')
        continue
      }
      // 每一轮都重新取一次实例：等图片解码的这会儿，编辑器可能已经被重建了
      // （切「Markdown 输入」开关就会重建），拿旧的实例去插入是插不进去的
      const editor = editorRef.current
      if (!editor || editor.isDestroyed) {
        failed += 1
        continue
      }
      try {
        // 大图自动缩放到长边 1600px 再内嵌，避免 Markdown 体积失控
        const dataUrl = await prepareImageDataUrl(file)
        if (editor.isDestroyed || (target && !target.isCurrent())) return
        const localAsset = await target?.save?.(dataUrl)
        if (editor.isDestroyed || (target && !target.isCurrent())) return
        editor.chain().focus().setImage({ src: dataUrl, alt: file.name, ...(localAsset ? { localAsset } : {}) }).run()
      } catch {
        // 单张读不出来就跳过这一张，别把后面几张一起丢掉（以前是整批静默中断）
        failed += 1
      }
    }
    if (failed > 0) window.alert(`${failed} 张图片无法读取。请重新插入或使用其他图片。`)
  }, [])

  const editor = useEditor({
    extensions: [
      SlashCommands.configure({
        onChange: (match) => slashRef.current.onChange(match),
        onKeyDown: (event, match) => slashRef.current.onKeyDown(event, match),
      }),
      StarterKitWithTasks.configure({
        codeBlock: false,
        undoRedo: false,
        heading: { levels: __BUILD_MODE__ === 'effect' ? [1, 2, 3, 4, 5, 6] : [1, 2, 3] },
        // 链接要能直接点开（用户反馈"输出的网址点不动"）；
        // 想改文字就点到链接旁边用方向键，或再点「链接」按钮
        link: { openOnClick: true, autolink: true, linkOnPaste: true },
      }),
      DocumentUndoRedo,
      Placeholder.configure({ placeholder: '请输入正文' }),
      CharacterCount,
      // table 用我们自己的（修过"整格只有公式/图片时导出会丢"的序列化问题，并支持 GFM 列对齐）
      TableKit.configure({ table: false, tableCell: false, tableHeader: false }),
      AlignedTableCell,
      AlignedTableHeader,
      MarkdownTable.configure({ resizable: false, ...(__BUILD_MODE__ === 'effect' ? { View: CaptionedTableView } : {}) }),
      // 图片用我们自己的（修过"数字 alt 会让整篇存不下来"的坑）
      SafeImage.configure({ allowBase64: true }),
      CodeBlockWithLang,
      BlockMoveShortcuts,
      Markdown.configure({
        html: true,
        tightLists: true,
        linkify: true,
        breaks: false,
        // 粘贴跟随「Markdown 输入」开关：开着时把粘进来的 Markdown 直接转成排版好的正文
        // （学生从 ChatGPT / 别处复制一段带 ## 和 ** 的内容，不该原样堆一屏符号）
        transformPastedText: markdownInput,
        transformCopiedText: false,
      }),
      MathInline,
      MathBlock,
      DerivationCheck,
      VideoEmbed,
      TextColor, Highlight,
      // 深色主题下把"太暗的文字颜色"显示成主题文字色（decoration，不动文档内容）
      DimColorFix,
      // 搜索高亮：也是 decoration，搜完不会在文档里留下任何痕迹
      SearchHighlight,
      GithubAlert,
      ...(__BUILD_MODE__ === 'effect' ? [WritingFocus, EquationNumbering, ObjectNumbering, ObjectReference, ChapterManagement,
        ScholarReference, FootnoteDefinition, MathStatement, ReadingMode, FrontMatter] : []),
    ],
    // ⚠️ 初始内容**不能**交给 content: 直接解析 —— 那会绕过公式保护，
    //    $…$ 里的 \{ \} \% \# 会被 Markdown 的转义规则吃掉（实测：$\left \{ x \right \}$
    //    存盘再打开就变成 $\left { x \right }$，公式坏掉；重开几次越坏越多）。
    //    真正的载入在下面的 onCreate 里走 setMarkdown()（和「打开 .md」同一条路）。
    content: '',
    // Markdown 输入开关：TipTap 的输入规则只在建插件时读取这个选项，
    // 运行时改不了，所以切换开关时靠下面的 deps 重建编辑器（内容经 initialMarkdown 无缝衔接）
    enableInputRules: markdownInput,
    enablePasteRules: markdownInput,
    editorProps: {
      attributes: {
        class: 'zh-prose',
        spellcheck: 'false',
      },
      /**
       * 复制成**纯文本**时，公式要写成 `$…$`，不能凭空消失。
       *
       * 为什么必须在这里修：ProseMirror 的默认纯文本序列化是
       *     slice.content.textBetween(0, slice.content.size, "\n\n")
       * 而 `textBetween` 对**没有 leafText 的原子节点**贡献空字符串 ——
       * `mathInline` / `mathBlock` / 图片都是原子节点，于是复制出来的纯文本里
       * 公式整个不见（实测：`前面文字  后面文字`，连 `$` 都不剩）。
       * 粘到微信 / 记事本 / 聊天窗口（只认纯文本的地方）公式就丢了。
       *
       * 为什么不在节点 spec 上加 `leafText`（更直觉的位置）：**TipTap 会静默丢弃它**，
       * 实测 schema 里根本没有 `leafText` 这个键，加了等于没加。所以只能走 view prop。
       *
       * 只动「纯文本」这一份表示：`text/html` 那条路由 renderHTML 负责，
       * 公式仍是带 data-latex 的真节点，粘回本编辑器不会退化成源码。
       */
      clipboardTextSerializer,
      ...(__BUILD_MODE__ === 'effect' ? {
        transformPastedHTML(html: string, view: EditorView) {
          return restoreClipboardGifSources(normalizePastedMathHtml(html, () => documentMacros(view.state.doc).macros))
        },
      } : {}),
      handlePaste(_view, event, slice) {
        const html = event.clipboardData?.getData('text/html') ?? ''
        const text = event.clipboardData?.getData('text/plain') ?? ''
        const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
          f.type.startsWith('image/'),
        )
        const instance = editorRef.current
        if (!instance) return false

        // Windows can supply a static preview alongside the page's original GIF.
        let hasRichContent = false
        if (__BUILD_MODE__ === 'effect' && files.length && html) {
          hasRichContent = Boolean(slice.content.textBetween(0, slice.content.size, '', (node) =>
            node.type.name === 'mathInline' || node.type.name === 'mathBlock' ? '$' : '',
          ).trim())
          if (!hasRichContent && !(files.length === 1 && files[0].type === 'image/gif')) {
            slice.content.descendants((node) => {
              if (node.type.name === 'image' && clipboardGifSource(node.attrs.src)) hasRichContent = true
            })
          }
        }
        if (files.length > 0 && !hasRichContent) {
          if (__BUILD_MODE__ === 'effect' && files.length === 1 && files[0].type !== 'image/gif') {
            const src = clipboardGifLink(event.clipboardData, text)
            if (src && instance.commands.setImage({ src })) {
              event.preventDefault()
              return true
            }
          }
          event.preventDefault()
          void insertImageFiles(files)
          return true
        }

        if (!files.length && pasteLinkRef.current && !instance.state.selection.$from.parent.type.spec.code) {
          const link = html ? singleClipboardLink(html) : undefined
          const address = link?.address ?? text
          if (address && pasteLinkRef.current(instance, address, link?.label)) {
            event.preventDefault()
            return true
          }
        }

        /* ---- 0) 纯文本多行制表符表格（TSV / 实验数据 / 终端输出）直接转原生表格 ---- */
        if (!files.length && !html && markdownInput && !instance.state.selection.$from.parent.type.spec.code) {
          const tableNode = parseTsvTable(text, instance.schema)
          if (tableNode) {
            event.preventDefault()
            instance.view.dispatch(instance.state.tr.replaceSelection(new Slice(Fragment.from(tableNode), 0, 0)))
            if (hasRawMathSyntax(text)) {
              window.setTimeout(() => {
                const ed = editorRef.current
                if (ed && !ed.isDestroyed) convertRawMath(ed)
              }, 0)
            }
            return true
          }
        }

        /* ---- 1) 纯文本粘贴（从记事本 / AI 对话 / 别的编辑器复制 Markdown 源码）----
           默认那条路会把 `$a_1$` 解析成 `$a<em>1</em>$`，也会漏掉 ChatGPT/DeepSeek 的 `\(...\)` / `\[...\]`。
           这里自己接管：先把公式换成占位符再交给 Markdown 解析器（和「打开」一致）。 */
        if (!html && hasRawMathSyntax(text) && markdownInput) {
          const storage = instance.storage as unknown as { markdown?: MarkdownStorage }
          const parser = storage.markdown?.parser
          if (parser) {
            event.preventDefault()
            try {
              // 只把"看着像公式"的 $…$ 交给公式保护，其余美元号转义成字面 \$，
              // 免得粘一段"原价 $100，现价 $60"也变成公式。
              // 顺序：escapeNonMathDollars（裸 $ → \$）→ recoverEscapedMath（把
              // "被转义过的公式原文" \$\frac…\$ 恢复成正常公式）→ protectMathSpans（上占位符）。
              // 中间那步和「打开 .md」那条路**共用同一个函数** —— 否则会出现
              // "打开能救回来、粘贴救不回来"的不一致（踩过）。
              const macros = text.includes(MACRO_LANGUAGE) ? markdownMacros(text) : documentMacros(instance.state.doc).macros
              const { md, spans } = protectMathSpans(
                recoverEscapedMath(escapeNonMathDollars(stripExporterHeader(text)), looksLikeFormula), macros,
              )
              for (const span of spans) span.latex = repairLatex(span.latex, span.display, macros)
              // 解析出来的是 HTML（公式已经是 data-math-inline 节点），先用 DOMPurify 净化再经惰性 template 解析，彻底防粘贴 DOM XSS
              const rawHtml = parser.parse(md, { inline: true })
              const cleanHtml = DOMPurify.sanitize(rawHtml, {
                FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'style'],
              })
              const holder = document.createElement('template')
              holder.innerHTML = cleanHtml
              // 注意：不能走 commands.insertContent —— tiptap-markdown 把 insertContentAt
              // 改成了"再按 Markdown 解析一遍"，会把刚还原好的公式和美元号重新搅一遍
              const slice = PMDOMParser.fromSchema(instance.schema).parseSlice(holder.content, {
                preserveWhitespace: true,
                context: instance.state.selection.$from,
              })
              instance.view.dispatch(instance.state.tr.replaceSelection(slice))
            } catch {
              // 出岔子就把原文照常插进去，至少不丢内容
              instance.commands.insertContent(text)
            }
            return true
          }
        }

        /* ---- 2) 富文本粘贴（从网页 / 导出 HTML / Word 复制）----
           那些导出工具的 HTML 里公式本来就是纯文本 `$…$`，这条路不经过
           Markdown 解析，公式会原样留下。粘完扫一遍，把"原文公式"换成公式节点。
           要不要转换交给 convertRawMath 自己判断（它只动"看着像公式"的 `$…$`）——
           这里不再用"必须含 \ ^ _" 预筛，否则 `$x+y$` 这种公式会被漏掉。 */
        if (html || text.includes('$')) {
          window.setTimeout(() => {
            const ed = editorRef.current
            if (ed && !ed.isDestroyed) convertRawMath(ed)
          }, 0)
        }
        return false
      },
      handleDrop(_view, event) {
        const files = Array.from((event as DragEvent).dataTransfer?.files ?? []).filter((f) =>
          f.type.startsWith('image/'),
        )
        if (files.length === 0) return false
        event.preventDefault()
        void insertImageFiles(files)
        return true
      },
    },
    onCreate({ editor: instance }) {
      editorRef.current = instance
      /* 初始文档走 setMarkdown（= 打开 .md 那条路）：先把公式换成占位符再交给 Markdown 解析，
         解析完再还原成公式节点，顺手把坏写法修好。
         以前这里是 `content: initialMarkdown` 直接解析 —— 于是每次打开编辑器，
         公式里的 \{ \} \% \# 都会被 Markdown 的转义规则吃掉一层，越开越坏（用户报的正是这个）。 */
      if (initialMarkdown) setMarkdown(instance, initialMarkdown)
      onReady?.(instance)
    },
    onDestroy() {
      // 切换 Markdown 输入开关会重建编辑器：销毁时立刻清掉引用，
      // 否则重建的空档里点到工具栏按钮就会拿到已销毁的实例（报 reading 'commands'）
      editorRef.current = null
      /* 还压着一次没交出去的 Markdown：这里不能补交（编辑器正在销毁），
         但没有关系 —— 触发重建的那条路（切「Markdown 输入」开关）自己会
         用 actions.getMarkdown(ed) 现取一份存进 mdRef，内容不会丢。 */
      cancelPending()
    },
    onUpdate({ editor: instance }) {
      editorRef.current = instance
      /* ⚠️ 别在这里直接 getMarkdown —— 那是"整篇序列化"，一份带照片的正文
         （Markdown 2MB 以上）要几十到几百毫秒，每个键都做一次就是打字卡顿的根源。
         详见上面 MD_SETTLE_MS 那段实测数据。
         ⚠️ 但交给界面的必须是**收尾后**的 Markdown（editorActions.getMarkdown），
         不能给 storage.markdown.getMarkdown() 的原始输出 —— 原始输出里公式定界符
         还是内部标记 U+0002/U+0003（finalizeMarkdown 还没跑）。这个值会进 mdRef →
         1.2 秒后被自动保存写进存储：正常关页时 beforeunload 会用收尾版盖住，
         但**崩溃 / 强杀 / 断电**时不会 —— 于是下次打开正文里全是"豆腐块" □，
         公式退化成纯文本，再存盘反斜杠又被转义成 \\（用户 copy-test.txt 取证：
         U+0002 出现 332 次 = 那篇文档正好 332 个 $，就是这条路漏出去的）。 */
      scheduleEmit(instance)
    },
  }, [markdownInput])

  return editor
}
