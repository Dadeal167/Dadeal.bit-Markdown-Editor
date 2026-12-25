import DOMPurify from 'dompurify'
import { getHTMLFromFragment, type Editor } from '@tiptap/core'
import { DOMParser as PMDOMParser, Fragment, type Node as PMNode } from '@tiptap/pm/model'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { TableMap } from '@tiptap/pm/tables'
import type { TableColumnAlign } from './tiptap/tableMarkdown'
import katex from 'katex'
import { explainVideoInput, isAllowedEmbedSrc, sanitizeEmbedSrc, toEmbedUrl, videoPageUrl } from './tiptap/VideoNode'
import {
  codeMask,
  finalizeMarkdown,
  protectMathSpans,
  recoverEscapedMath,
  repairMathInMarkdown,
  stripLeakedMarks,
} from './tiptap/mathMarkdown'
import { repairLatex, rendersOk } from './math/latexRepair'
import { documentMacros, EMPTY_MACROS, katexMacroOptions, markdownMacros, MACRO_LANGUAGE, type MathMacros } from './math/documentMacros'
import { editorEquations, equationNumberText, exportEquation } from './math/equationIndex'
import { equationLabels } from './math/equationSyntax'
import { projectObjectHtml } from './publication/exportObjects'
import { projectScholarHtml } from './publication/exportScholar'
import { expandDocumentMacros } from './math/expandDocumentMacros'
import { addDocumentContents } from './workspace/documentContents'
import { escapeMarkdownDestinations } from './tiptap/mdDestinations'
import { convertRawMath, countRawMath, escapeNonMathDollars, looksLikeLatex } from './math/rawMathText'
import { looksLikeFormula, stripExporterHeader } from './zhihuMarkdown'
import { DEFAULT_TYPOGRAPHY, typographyCss, type Typography } from './typography'
import { sniffImage } from '../shared/imageFormat'
import { projectStaticHandoutGraphs } from './publication/interactiveHandout'
import { markdownFrontMatter, prependMarkdownFrontMatter } from './markdownFrontMatter'
import { projectPortableBlocks } from './tiptap/portableMarkdown'
import type { InteractiveHandout } from './publication/interactiveHandout'

/** 正文里"还是原文的 $…$ 公式"：体检数量与一键转换（实现见 math/rawMathText.ts） */
export { convertRawMath, countRawMath }

/**
 * 光标停在文末时（例如文档最后一条是分割线），ProseMirror 给的是"选中了那个节点"的
 * NodeSelection——此时插入内容会把选中的节点**替换掉**（实测：插一个公式，分割线就没了）。
 * 插入前先把它收成普通光标，只追加、不删除。
 */
function collapseNodeSelection(editor: Editor): void {
  const { selection } = editor.state
  if (selection instanceof NodeSelection) {
    editor.commands.setTextSelection(selection.to)
  }
}

/* ============ 取 Markdown 源码 ============ */
export function getMarkdown(editor: Editor, doc = editor.state.doc): string {
  const storage = editor.storage as unknown as {
    markdown?: { serializer?: { serialize(document: typeof doc): string } }
  }
  const raw = storage.markdown?.serializer?.serialize(doc) ?? ''
  // 公式标记换回 $…$，其余字面 $ 转义。存之前把"渲染不出来"的公式按修好的写法写出去，
  //    存下来还是坏写法，拿别的软件打开就是 Invalid Mathematical Formula（实测用户踩到过）
  const body = finalizeMarkdown(repairMathInMarkdown(raw, documentMacros(doc).macros))
  let header = ''
  if (editor.schema.nodes.markdownFrontMatter) {
    doc.forEach((node) => {
      if (!header && node.type.name === 'markdownFrontMatter') header = String(node.attrs.source)
    })
  }
  return prependMarkdownFrontMatter(header, body)
}

export function setMarkdown(editor: Editor, md: string, retainImportedImages = false): { fixedMath: number } {
  // 0) 先救"被内部标记污染过的存档"：以前的版本会把未收尾的序列化结果
  //    （公式定界符还是 U+0002/U+0003）自动保存进存储 —— 崩溃后重开，正文里
  //    全是"豆腐块" □、公式退化成纯文本。守卫把成对标记还原成 $…$（公式不丢）、
  //    孤立控制字符删掉，正常文档原样返回（开头就 return，不花钱）。
  md = stripLeakedMarks(md, 'setMarkdown 载入')
  const header = editor.schema.nodes.markdownFrontMatter ? markdownFrontMatter(md) : ''
  if (header) md = md.slice(header.length)
  const macros = markdownMacros(md)
  // 顺序很重要：
  //   1) 一趟扫出公式：\$（公式外面）保护成占位符、$…$ / $$…$$ 整段换成占位符
  //      —— 否则 Markdown 解析器会先吃掉公式里的 * _ ` [ \\ 等记号
  //      （实测：$a*b*c$ 会变成 $a<em>b</em>c$，公式直接坏掉）
  //   2) 顺手把"写法坏了"的公式修好：很多导出工具会把公式里的反斜杠多写一层或少写一层
  //      （例如 `\left \\{ x \right \\}`、结尾多个 `\`），这种在编辑器里就是一行红字
  //   3) 解析完由 injectMathIntoDom 把占位符还原成数学节点
  const { md: protectedMd, spans } = protectMathSpans(
    recoverEscapedMath(stripExporterHeader(md), looksLikeFormula), macros,
  )
  let fixedMath = 0
  for (const span of spans) {
    const fixed = repairLatex(span.latex, span.display, macros)
    if (fixed !== span.latex) {
      span.latex = fixed
      fixedMath += 1
    }
  }
  // 3.5) 把 `](…)` 里会破坏语法的字符转义掉 —— 路径里有空格时，
  //      `![说明](assets/文章 名/img.gif)` 整段会变成**普通文字**，图一张都建不出来，
  //      而且因为没建出图片节点，"图片打不开 → 选文件夹修复"的提示也不会出现。
  //      放在公式保护**之后**：公式已经换成占位符，不会误伤公式里的 `](`。
  //      （用户实测：知乎导出的文件夹名带空格 —— 详见 mdDestinations.ts 顶部注释）
  const embedded = new Map<string, string>()
  if (retainImportedImages) {
    editor.state.doc.descendants((node) => {
      if (node.type.name !== 'image' || !node.attrs.localAsset) return
      embedded.set(String(node.attrs.localAsset), String(node.attrs.src))
    })
  }
  const metadata = header ? `<div data-markdown-front-matter="${encodeURIComponent(header)}"></div>\n\n` : ''
  editor.commands.setContent(metadata + escapeMarkdownDestinations(protectedMd))
  if (embedded.size) {
    const transaction = editor.state.tr
    for (const image of collectBrokenImages(editor)) {
      const src = embedded.get(image.src)
      const node = transaction.doc.nodeAt(image.pos)
      if (src && node) transaction.setNodeMarkup(image.pos, undefined, { ...node.attrs, src, localAsset: image.src })
    }
    if (transaction.docChanged) editor.view.dispatch(transaction.setMeta('addToHistory', false))
  }
  // 4) 再把**节点里存着的**写法也修一遍：上面那步修的是"解析用的占位符"，
  //    而文档里存的 LaTeX 才是所有导出路径（HTML / PDF / 知乎 / 存盘）用的那份。
  //    以前屏幕上是修好的、导出却还是坏写法，就是这个缺口（用户截图：导出的 HTML 里出现
  //    `ParseError: KaTeX parse error …` 红框）。
  const healed = repairAllMath(editor)
  return { fixedMath: fixedMath + healed }
}

/**
 * Alt+↑ / Alt+↓ 上下移动当前段落、公式块、代码块或列表项（支持多块选区，单次事务一步 Ctrl+Z 撤销）。
 */
export function moveBlockBy(editor: Editor, direction: -1 | 1): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const { state, view } = editor
  const { selection } = state
  const { $from, $to } = selection
  const shared = $from.sharedDepth($to.pos)

  let parentDepth = 0
  for (let d = shared; d >= 1; d -= 1) {
    const name = $from.node(d).type.name
    if (name === 'listItem' || name === 'taskItem') {
      parentDepth = d - 1
      break
    }
  }

  const parent = $from.node(parentDepth)
  if (parent.childCount < 2) return true

  const startIdx = $from.index(parentDepth)
  const endIdx = selection instanceof NodeSelection && parentDepth === 0 ? startIdx : $to.index(parentDepth)
  if (startIdx < 0 || endIdx < startIdx || endIdx >= parent.childCount) return false
  if (direction === -1 && startIdx === 0) return true
  if (direction === 1 && endIdx === parent.childCount - 1) return true

  const parentContentStart = parentDepth === 0 ? 0 : $from.start(parentDepth)
  const offsets: number[] = []
  let acc = parentContentStart
  for (let i = 0; i < parent.childCount; i += 1) {
    offsets.push(acc)
    acc += parent.child(i).nodeSize
  }

  const movingNodes = Fragment.fromArray(
    Array.from({ length: endIdx - startIdx + 1 }, (_, k) => parent.child(startIdx + k)),
  )
  const movingStart = offsets[startIdx]
  const movingEnd = offsets[endIdx] + parent.child(endIdx).nodeSize
  const relAnchor = selection.anchor - movingStart
  const relHead = selection.head - movingStart

  const tr = state.tr
  let newStart: number
  if (direction === -1) {
    const sibling = parent.child(startIdx - 1)
    const siblingStart = offsets[startIdx - 1]
    tr.replaceWith(siblingStart, movingEnd, movingNodes.append(Fragment.from(sibling)))
    newStart = siblingStart
  } else {
    const sibling = parent.child(endIdx + 1)
    const siblingEnd = offsets[endIdx + 1] + sibling.nodeSize
    tr.replaceWith(movingStart, siblingEnd, Fragment.from(sibling).append(movingNodes))
    newStart = movingStart + sibling.nodeSize
  }

  if (selection instanceof NodeSelection) {
    tr.setSelection(NodeSelection.create(tr.doc, newStart))
  } else {
    const maxPos = tr.doc.content.size
    const nextAnchor = Math.max(0, Math.min(maxPos, newStart + relAnchor))
    const nextHead = Math.max(0, Math.min(maxPos, newStart + relHead))
    tr.setSelection(TextSelection.create(tr.doc, nextAnchor, nextHead))
  }
  view.dispatch(tr.scrollIntoView())
  return true
}

/**
 * 将一段 Markdown（可含 `$...$` / `$$...$$` / `\(...\)` / `\[...\]` 公式与列表/代码块）
 * 作为原生节点插入正文。若当前存在选区且 `afterSelection` 为 true，则插在选区所在块之后，
 * 避免覆盖用户选中的原句/原定理；全过程单次事务，支持 `Ctrl+Z` 一步撤销。
 */
export function insertMarkdownFragment(
  editor: Editor,
  rawMarkdown: string,
  opts: { afterSelection?: boolean } = {},
): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const text = rawMarkdown.trim()
  if (!text) return false
  const storage = editor.storage as unknown as {
    markdown?: { parser?: { parse: (content: string, options?: { inline?: boolean }) => string } }
  }
  const parser = storage.markdown?.parser
  try {
    if (parser) {
      const macros = text.includes(MACRO_LANGUAGE) ? markdownMacros(text) : documentMacros(editor.state.doc).macros
      const { md, spans } = protectMathSpans(
        recoverEscapedMath(escapeNonMathDollars(stripExporterHeader(text)), looksLikeFormula),
        macros,
      )
      for (const span of spans) span.latex = repairLatex(span.latex, span.display, macros)
      const rawHtml = parser.parse(escapeMarkdownDestinations(md), { inline: false })
      const cleanHtml = DOMPurify.sanitize(rawHtml, {
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'style'],
      })
      const holder = document.createElement('template')
      holder.innerHTML = cleanHtml
      const slice = PMDOMParser.fromSchema(editor.schema).parseSlice(holder.content, { preserveWhitespace: true })
      if (slice.size > 0) {
        const { selection } = editor.state
        const isMultiOrSpecialBlock = slice.content.childCount > 1 ||
          (slice.content.firstChild !== null && slice.content.firstChild.type.name !== 'paragraph')
        const inEmptyPara = selection.empty && selection.$from.parent.isTextblock && selection.$from.parent.content.size === 0
        const tr = editor.state.tr
        if ((opts.afterSelection && !selection.empty) || (!inEmptyPara && isMultiOrSpecialBlock)) {
          const insertPos = selection.$to.depth >= 1 ? selection.$to.after(1) : selection.to
          tr.insert(insertPos, slice.content)
          const endPos = Math.min(tr.doc.content.size, insertPos + slice.content.size)
          tr.setSelection(TextSelection.near(tr.doc.resolve(endPos), -1))
        } else {
          tr.replaceSelection(slice)
        }
        editor.view.dispatch(tr.scrollIntoView())
        return true
      }
    }
  } catch {
    /* 解析失败时退回纯文本追加，不丢失回答 */
  }
  const { selection } = editor.state
  if (opts.afterSelection && !selection.empty) {
    const insertPos = selection.$to.depth >= 1 ? selection.$to.after(1) : selection.to
    const para = editor.schema.nodes.paragraph?.create(null, editor.schema.text(text))
    if (para) {
      editor.view.dispatch(editor.state.tr.insert(insertPos, para).scrollIntoView())
      return true
    }
  }
  return editor.commands.insertContent(text)
}

/* ============ 公式体检 / 一键修复 ============ */
function mathNodes(editor: Editor): { pos: number; latex: string; display: boolean }[] {
  const out: { pos: number; latex: string; display: boolean }[] = []
  editor.state.doc.descendants((node, pos) => {
    const name = node.type.name
    if (name !== 'mathInline' && name !== 'mathBlock') return
    out.push({ pos, latex: String(node.attrs.latex ?? ''), display: name === 'mathBlock' })
  })
  return out
}

/** 文档里所有公式（按出现顺序，给"通用 .md"把公式换成图片用）
 *
 *  这里返回的是 repairLatex 之后的写法 —— 和界面上看到的一致
 *  （界面上渲染时也是先修再渲染）。否则文件里会出现"图片是红的错误公式、
 *  但 alt 里是修好的原文"这种自相矛盾的结果。 */
export function listMath(editor: Editor): { latex: string; display: boolean }[] {
  const { macros } = documentMacros(editor.state.doc)
  return mathNodes(editor).map((m) => ({ latex: repairLatex(m.latex, m.display, macros), display: m.display }))
}

/**
 * 公式体检，**两个数分开报**：
 *   stored    —— 节点里**存着**的写法就渲染不出来（需要修，多半修得好）
 *   unfixable —— 自动修过之后**仍然**渲染不出来（只能手动改）
 *
 * 为什么必须分开：以前只报"修过之后还坏不坏"这一个数，于是留下一个死角 ——
 * 像 `&lt;` 这种"存着是坏的、但 repairLatex 修得好"的公式会被数成 0，
 * 提示条不显示、那个真正会修的「一键修复公式」按钮也跟着不出现。
 * 结果是：屏幕上明明有红字，却找不到任何修复入口；
 * 菜单里那个「检查图片与公式」又只检查不修 —— 点十次也没用。
 * （实测：节点里存 `f'(x)&lt;0`，countBrokenMath 报 0，提示条不显示。）
 */
export function scanMathIssues(editor: Editor): { stored: number; unfixable: number } {
  const { macros } = documentMacros(editor.state.doc)
  let stored = 0
  let unfixable = 0
  for (const m of mathNodes(editor)) {
    if (!m.latex.trim()) continue
    if (!rendersOk(m.latex, m.display, macros)) stored += 1
    if (!rendersOk(repairLatex(m.latex, m.display, macros), m.display, macros)) unfixable += 1
  }
  return { stored, unfixable }
}

/** 还有几个公式渲染不出来（修过之后仍然不行的，才算"修不了"） */
export function countBrokenMath(editor: Editor): number {
  return scanMathIssues(editor).unfixable
}

/**
 * 调试口：把"公式修复"这件事本身暴露出来，给自动化测试用。
 *
 * 为什么需要：安全网那条铁律（"修不好就一个字都不许改"）必须在**函数层面**验证 ——
 * 光看界面看不出"某段公式在被修复时有没有被改坏"。
 * 以前没有这个口，于是"修复反而破坏公式"这类 bug 一路绿灯跑到用户面前
 * （用户实测：点了修复公式之后，所有命令的反斜杠被吃掉，公式变成一堆源码）。
 * 只读、不改文档，暴露出去没有副作用。
 */
export function exposeRepairDebugHooks(): void {
  const w = window as unknown as Record<string, unknown>
  w.__REPAIR_LATEX__ = (tex: string, display = false) => repairLatex(String(tex ?? ''), !!display)
  w.__RENDERS_OK__ = (tex: string, display = false) => rendersOk(String(tex ?? ''), !!display)
  /* 导入管道的三段，逐步暴露 —— 用来定位"公式在哪一步失去了身份"。
     背景：源文件里的 `*`（本该是 `_`）会被 Markdown 解析器吃成 <em>，
     于是 $…$ 被切断、整段 LaTeX 变正文（用户截图：图2/图3）。
     光看界面无法判断是"没认出来"还是"认出来了又还原失败"，所以把每步都摊开。
     全部只读，不改文档。 */
  w.__LOOKS_LIKE_LATEX__ = (s: string) => looksLikeLatex(String(s ?? ''))
  w.__ESCAPE_NON_MATH_DOLLARS__ = (md: string) => escapeNonMathDollars(String(md ?? ''))
  w.__PROTECT_MATH_SPANS__ = (md: string) => {
    const { md: out, spans } = protectMathSpans(String(md ?? ''))
    return { md: out, spans }
  }
  /* 整条打开链（打开 .md / 初始文档都走它）—— 用来对"真实文件"逐步复现 */
  w.__SET_MARKDOWN__ = (editor: unknown, md: string) =>
    setMarkdown(editor as Editor, String(md ?? ''))
  /* 标记字符守卫本体：给它一段带控制字符的文本，看它能不能清干净、且不丢公式。
     为什么单独暴露：用户实测复制出来的文本里每个公式定界符都变成了 U+0002
     （显示成豆腐块 / 直接不可见），但我复现不出那条路径 ——
     那就直接测守卫本身，不依赖能不能复现。 */
  w.__STRIP_LEAKED_MARKS__ = (md: string, where = 'probe') => stripLeakedMarks(String(md ?? ''), where)
  /* 序列化收尾本体（finalizeMarkdown）：给它一段 Markdown，看它把标记还原成 `$…$`、
     把公式外面的字面 `$` 转义成 `\$`、代码区里的 `$` 一个都不碰。
     为什么单独暴露：用户实测"输入的字多了之后打字卡顿"，最后查出真凶之一是
     这个函数的**逐字符循环 + 整篇长度的遮罩表**（照片内嵌的正文 2MB 起，
     每敲一个键建两张 200 万项的 boolean 数组）。这类"开销随正文长度爆炸"的
     退化，只有把它单独拿出来、喂一段大字符串计时，才测得准 ——
     在界面上打字只能看到"卡"，看不到是谁在花时间。只读、不改文档。 */
  w.__FINALIZE_MARKDOWN__ = (md: string) => finalizeMarkdown(String(md ?? ''))
  w.__CODE_MASK__ = (md: string) => codeMask(String(md ?? ''))
  /* 链接目标转义本体（escapeMarkdownDestinations）：给它一段 Markdown，
      看它有没有把 `](路径 带空格)` 这种"会退化成普通文字"的目标修好，
      同时**不碰**标题里的空格、不碰代码块、不二次编码。只读、不改文档。
      为什么单列一个口：这条守卫的作用点在"导入前的字符串"上，
      在界面上只能看到"图没出来"，看不出是哪一步没生效。 */
  w.__ESCAPE_MD_DESTS__ = (md: string) => escapeMarkdownDestinations(String(md ?? ''))
}

/** 把文档里写法有问题的公式逐个修好（用于修早先存下来的旧文档），返回修好的个数 */
export function repairAllMath(editor: Editor): number {
  const { macros } = documentMacros(editor.state.doc)
  const targets = mathNodes(editor)
    .map((m) => ({ ...m, fixed: repairLatex(m.latex, m.display, macros) }))
    .filter((m) => m.fixed !== m.latex)
  if (!targets.length) return 0
  const { tr } = editor.state
  for (const t of targets) {
    const node = tr.doc.nodeAt(t.pos)
    if (node) tr.setNodeMarkup(t.pos, undefined, { ...node.attrs, latex: t.fixed })
  }
  editor.view.dispatch(tr)
  return targets.length
}

/* ============ 基础排版 ============ */
export const undo = (e: Editor) => e.chain().focus().undo().run()
export const redo = (e: Editor) => e.chain().focus().redo().run()
export const clearFormat = (e: Editor) => e.chain().focus().unsetAllMarks().clearNodes().run()
export const toggleBold = (e: Editor) => e.chain().focus().toggleBold().run()
export const toggleItalic = (e: Editor) => e.chain().focus().toggleItalic().run()
export const setHeading = (e: Editor, level: 1 | 2 | 3) => e.chain().focus().toggleHeading({ level }).run()
export const setParagraph = (e: Editor) => e.chain().focus().setParagraph().run()
export const toggleList = (e: Editor) => e.chain().focus().toggleBulletList().run()
export const toggleOrderedList = (e: Editor) => e.chain().focus().toggleOrderedList().run()
export const toggleQuote = (e: Editor) => e.chain().focus().toggleBlockquote().run()
export const insertHr = (e: Editor) => e.chain().focus().setHorizontalRule().run()
export const toggleCodeBlock = (e: Editor) => e.chain().focus().toggleCodeBlock().run()

/* ============ 插入类 ============ */
export function insertTable(editor: Editor, rows: number, cols: number): void {
  collapseNodeSelection(editor)
  editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run()
}

export function insertImage(editor: Editor, src: string, alt = ''): void {
  collapseNodeSelection(editor)
  editor.chain().focus().setImage({ src, alt }).run()
}

export function insertLink(editor: Editor, text: string, href: string): void {
  collapseNodeSelection(editor)
  const { from, to } = editor.state.selection
  if (from !== to) {
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
    return
  }
  editor
    .chain()
    .focus()
    .insertContent({
      type: 'text',
      text: text || href,
      marks: [{ type: 'link', attrs: { href } }],
    })
    .run()
}

export function insertMathInline(editor: Editor, latex: string): void {
  collapseNodeSelection(editor)
  editor.chain().focus().insertMathInline(latex).run()
}

export function insertMathBlock(editor: Editor, latex: string): void {
  collapseNodeSelection(editor)
  editor.chain().focus().insertMathBlock(latex).run()
}

/**
 * 改一个已有公式（内容 + 排版）。
 *
 * `display`：true=行间（独占一行）、false=行内、不传=只改内容、排版不动。
 * 返回 false = **这个位置上已经不是公式了**（位置失效）——
 * 调用方据此改成"当新公式插入"，别把用户刚改好的内容静默丢掉（历史上丢过一次）。
 */
export function updateMathAt(editor: Editor, pos: number, latex: string, display?: boolean): boolean {
  return editor.chain().focus().updateMathAt(pos, latex, display).run()
}

/* ============ 图片对齐（每张图单独设：左 / 居中 / 居右） ============
   节点属性 `align` 落在图片节点上，**持久化靠 Markdown 的 title 槽位**（见 SafeImage.ts
   顶部的说明）。对外只暴露"按位置读"和"按位置写"两个函数。

   ⚠️ 为什么按**位置**而不是按"当前选中的图片"：ProseMirror 是按点击坐标找最近光标位置的，
   真鼠标点在图片上，选区落在**旁边段落里**（实测：selection 变成 TextSelection、from 落在
   上一段），所以"选中图片"这件事在 PM 里根本不可靠（详见 ImageMenu.tsx 的说明）。
   位置由菜单在"点到哪张图"时算好，之后只管这一个数字。 */

export type ImageAlignValue = 'left' | 'center' | 'right'

/**
 * 按位置取图片节点，**取不到就返回 null**（绝不抛异常）。
 *
 * ⚠️ 为什么要包 try：`doc.nodeAt(pos)` 对越界位置是**抛 RangeError** 的
 * （实测：菜单开着的时候整篇被替换/删短，菜单里记的旧位置就出界，
 * `Position 5 outside of fragment` 直接把一次输入搞崩）。位置失效属于正常情况
 * （用户换了文档、删了图），"什么都不做"才是对的。
 */
function imageNodeAt(editor: Editor, at: number): PMNode | null {
  try {
    if (!Number.isFinite(at) || at < 0 || at > editor.state.doc.content.size) return null
    const node = editor.state.doc.nodeAt(at)
    return node && node.type.name === 'image' ? node : null
  } catch {
    return null
  }
}

/** 读某个位置上的图片对齐（那个位置上不是图片就返回 null） */
export function imageAlignAt(editor: Editor, at: number): ImageAlignValue | null {
  const node = imageNodeAt(editor, at)
  if (!node) return null
  const raw = String(node.attrs.align ?? 'left')
  return raw === 'center' || raw === 'right' ? raw : 'left'
}

/**
 * 设置某个位置上的图片对齐。
 *
 * 只改 `align` 这一个属性（src / alt / title 一个字都不动），所以：
 *   · 图片本身不会被重新编码、也不会走一遍 Markdown 转义（历史上图片/公式被搅坏的路都不经过这里）
 *   · 左对齐时序列化器**不写 title 哨兵**，等于回到老文档那种最朴素的形式
 * 返回 false = 那个位置上已经不是图片了（比如用户刚把图删了）——
 * 这时什么都不做，绝不去改旁边的节点。
 */
export function setImageAlign(editor: Editor, at: number, align: ImageAlignValue): boolean {
  const node = imageNodeAt(editor, at)
  if (!node) return false
  if (String(node.attrs.align ?? 'left') === align) return true
  editor.view.dispatch(editor.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, align }))
  return true
}

export type ImageWidthValue = 40 | 65 | 85 | 100

/** 读某个位置上的图片显示宽度档位（默认 100%，不是图片返回 null） */
export function imageWidthAt(editor: Editor, at: number): ImageWidthValue | null {
  const node = imageNodeAt(editor, at)
  if (!node) return null
  const raw = Number(node.attrs.displayWidth)
  return raw === 40 || raw === 65 || raw === 85 ? raw : 100
}

/** 设置图片显示宽度档位（40% / 65% / 85% / 100%，100% 清空哨兵回到默认） */
export function setImageWidth(editor: Editor, at: number, width: ImageWidthValue): boolean {
  const node = imageNodeAt(editor, at)
  if (!node) return false
  const next = width === 100 ? null : width
  if ((node.attrs.displayWidth ?? null) === next) return true
  editor.view.dispatch(editor.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, displayWidth: next }))
  return true
}

/** 读某个位置上的图片说明（那个位置上不是图片就返回 null） */
export function imageCaptionAt(editor: Editor, at: number): string | null {
  const node = imageNodeAt(editor, at)
  if (!node) return null
  return String(node.attrs.caption ?? '')
}

/**
 * 设置某个位置上的图片说明（显示在图下面、居中）。
 *
 * 只改 `caption` 这一个属性；说明写在 Markdown 的 title 槽位里（`=|说明文字`，
 * 见 SafeImage.ts），所以刷新、换电脑、导出 HTML / PDF 都跟着走。
 * 说明**留空**时序列化器什么都不写 —— 图片回到最朴素的老写法。
 */
export function setImageCaption(editor: Editor, at: number, caption: string): boolean {
  const node = imageNodeAt(editor, at)
  if (!node) return false
  const next = String(caption ?? '')
  if (String(node.attrs.caption ?? '') === next) return true
  editor.view.dispatch(editor.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, caption: next }))
  return true
}

/** 插入视频：支持 B 站（BV/av 号）与 YouTube 链接 */
export function insertVideo(editor: Editor, input: string): boolean {
  const embed = toEmbedUrl(input)
  if (!embed) return false
  collapseNodeSelection(editor)
  editor
    .chain()
    .focus()
    .insertContent({ type: 'videoEmbed', attrs: { src: embed.src, kind: embed.kind } })
    .run()
  return true
}

/* ============ 公式防呆提示（温和的橙色提醒，绝不报错） ============ */
export function friendlyMathHint(latex: string): string | null {
  const t = latex.trim()
  if (!t) return '请输入公式。'
  if (/\\frac\s*\{\s*\}\s*\{/.test(t)) return '请输入分数的分子。'
  if (/\\frac\s*\{[^{}]*\}\s*\{\s*\}/.test(t)) return '分母还是空的，记得补上分母（分母不能为 0）'
  const open = (t.match(/\{/g) ?? []).length
  const close = (t.match(/\}/g) ?? []).length
  if (open !== close) return '花括号不匹配。请检查公式。'
  if (/[+\-*/]\s*$/.test(t)) return '末尾运算符缺少操作数。'
  return null
}

/* ============ 表格结构编辑（光标在表格里时生效） ============ */
export function addRowBefore(e: Editor): void {
  e.chain().focus().addRowBefore().run()
}

export function addRowAfter(e: Editor): void {
  e.chain().focus().addRowAfter().run()
}

export function addColumnBefore(e: Editor): void {
  e.chain().focus().addColumnBefore().run()
}

export function addColumnAfter(e: Editor): void {
  e.chain().focus().addColumnAfter().run()
}

export function deleteRow(e: Editor): void {
  e.chain().focus().deleteRow().run()
}

export function deleteColumn(e: Editor): void {
  e.chain().focus().deleteColumn().run()
}

export function mergeCells(e: Editor): void {
  e.chain().focus().mergeCells().run()
}

export function splitCell(e: Editor): void {
  e.chain().focus().splitCell().run()
}

export function deleteTable(e: Editor): void {
  e.chain().focus().deleteTable().run()
}

export function currentColumnAlign(editor: Editor): TableColumnAlign | null {
  const { $from } = editor.state.selection
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d)
    if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
      const value = node.attrs.align
      return value === 'left' || value === 'center' || value === 'right' ? value : null
    }
  }
  return null
}

/** 一次事务设置光标所在列的全体单元格对齐方式，支持单步撤销。 */
export function setColumnAlign(editor: Editor, align: TableColumnAlign | null): void {
  const { state } = editor
  const { $from } = state.selection
  let tableDepth = -1
  let cellDepth = -1
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name
    if (cellDepth < 0 && (name === 'tableCell' || name === 'tableHeader')) cellDepth = d
    if (name === 'table') {
      tableDepth = d
      break
    }
  }
  if (tableDepth < 0 || cellDepth < 0) return
  const tableNode = $from.node(tableDepth)
  const tableStart = $from.start(tableDepth)
  const cellPos = $from.before(cellDepth)
  const map = TableMap.get(tableNode)
  const rect = map.findCell(cellPos - tableStart)
  const tr = state.tr
  const seen = new Set<number>()
  for (let row = 0; row < map.height; row++) {
    for (let col = rect.left; col < rect.right; col++) {
      const offset = map.map[row * map.width + col]
      if (seen.has(offset)) continue
      seen.add(offset)
      const absPos = tableStart + offset
      const cell = tr.doc.nodeAt(absPos)
      if (!cell || (cell.type.name !== 'tableCell' && cell.type.name !== 'tableHeader')) continue
      if (cell.attrs.align === align) continue
      tr.setNodeMarkup(absPos, undefined, { ...cell.attrs, align })
    }
  }
  if (tr.docChanged) editor.view.dispatch(tr)
  editor.commands.focus()
}

/** 当前表格的 DOM 元素（用来定位浮动操作条） */
export function currentTableElement(editor: Editor): HTMLTableElement | null {
  if (!editor.isActive('table')) return null
  try {
    const at = editor.view.domAtPos(editor.state.selection.from)
    const node = at.node as Node
    const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement
    return el?.closest('table') ?? null
  } catch {
    return null
  }
}

/** 表格规模（几行几列） */
export function tableSize(editor: Editor): { rows: number; cols: number } {
  const table = currentTableElement(editor)
  if (!table) return { rows: 0, cols: 0 }
  const rows = table.querySelectorAll('tr').length
  const cols = table.querySelector('tr')?.children.length ?? 0
  return { rows, cols }
}

/* ============ 大纲导航 ============ */
export function getOutline(editor: Editor): { level: number; text: string; pos: number }[] {
  const out: { level: number; text: string; pos: number }[] = []
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      out.push({ level: Number(node.attrs.level ?? 1), text: node.textContent || '（空标题）', pos })
    }
  })
  return out
}

export function gotoPos(editor: Editor, pos: number): void {
  editor.chain().focus().setTextSelection(pos + 1).scrollIntoView().run()
}

/* ============ 文件读写（浏览器可用形态：选择文件 / 触发另存为） ============ */
export function pickFile(accept: string, onFile: (file: File) => void): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.onchange = () => {
    const f = input.files?.[0]
    if (f) onFile(f)
  }
  input.click()
}

export function readFileAsText(file: File): Promise<string> {
  return file.text()
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/* ============ 图片：自动压缩后再内嵌（不打包桌面壳时，这是唯一能控制 .md 体积的办法） ============ */
export const MAX_IMAGE_FILE = 12 * 1024 * 1024 // 原文件上限 12MB
const IMAGE_MAX_EDGE = 1600 // 长边缩到 1600px
const JPEG_QUALITY = 0.85
const WEBP_QUALITY = 0.86
const SMALL_FILE_BYTES = 160 * 1024 // 小图（≤160KB）原样保留
const KEEP_PNG_CHARS = 240 * 1024 // 缩放后极小 PNG 仍无损保留，较大截图优先转高清 WebP 省 50%–70% 空间

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片解码失败'))
    img.src = src
  })
}

/**
 * 数一数 GIF 有几帧（纯字节解析，不依赖 canvas）。
 *
 * 为什么要它：**canvas 只能画出第一帧** —— 动图丢进 canvas 再 toDataURL，动画就没了
 * （实测：450KB 的两帧 GIF 插进文档后变成 `image/jpeg`、只剩 1 帧；
 * 93KB 的那张因为走"小图原样返回"才侥幸保住）。用户报的正是"动图没法正常显示"。
 *
 * 判据只看"是不是 1 帧"：不是 1 帧（含解析不出来）就按动图处理，原样保留 —— 宁可文件大点，
 * 也不能把用户的动图压成一张静止图。静态 GIF（1 帧）照旧压缩，不浪费体积。
 */
function countGifFrames(buf: Uint8Array): number {
  try {
    if (buf.length < 13) return 0
    /* GIF87a / GIF89a */
    if (!(buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38)) return 0
    let p = 6
    const flags = buf[p + 4]
    p += 7
    if (flags & 0x80) p += 3 * (1 << ((flags & 7) + 1)) // 全局色表
    let frames = 0
    while (p < buf.length) {
      const b = buf[p]
      if (b === 0x3b) break // 结束符
      if (b === 0x21) {
        /* 扩展块：21 <label> <子块…> 00 */
        p += 2
        while (p < buf.length && buf[p] !== 0) p += 1 + buf[p]
        p += 1
        continue
      }
      if (b === 0x2c) {
        /* 图像描述符：2C <left2><top2><w2><h2><flags1> [局部色表] <lzwMin1> <子块…> 00 */
        frames += 1
        if (frames > 1) return frames
        const lf = buf[p + 9]
        p += 10
        if (lf & 0x80) p += 3 * (1 << ((lf & 7) + 1))
        p += 1
        while (p < buf.length && buf[p] !== 0) p += 1 + buf[p]
        p += 1
        continue
      }
      break // 结构对不上就不猜了
    }
    return frames
  } catch {
    return 0
  }
}

export function isAnimatedEmbeddedImage(src: string): boolean {
  const prefix = /^data:image\/(?:gif|a?png|webp);base64,/i.exec(src)
  if (!prefix) return false
  try {
    const decoded = atob(src.slice(prefix[0].length))
    const bytes = new Uint8Array(decoded.length)
    for (let i = 0; i < decoded.length; i += 1) bytes[i] = decoded.charCodeAt(i)
    const format = sniffImage(bytes)
    return format?.ext === 'gif' ? countGifFrames(bytes) > 1 : Boolean(format?.animated)
  } catch { return false }
}

/**
 * 把选中的图片处理成可直接内嵌的 data URL：
 * 小图原样；大图等比缩到长边 1600px；PNG 缩放后仍然偏大就转 JPEG。
 *
 * ⚠️ **动图一律不碰**（GIF 且不止一帧）—— canvas 重编码会把动画压成一张静止图。
 */
export async function prepareImageDataUrl(file: File): Promise<string> {
  const header = new Uint8Array(await file.slice(0, 32).arrayBuffer())
  let format = sniffImage(header)
  let bytes: Uint8Array | undefined
  if (format?.ext === 'gif' || format?.ext === 'png') {
    bytes = new Uint8Array(await file.arrayBuffer())
    format = sniffImage(bytes)
  }
  const mime = format?.mime ?? file.type
  let original: string
  try {
    original = await readFileAsDataUrl(mime !== file.type ? new File([file], file.name, { type: mime }) : file)
  } catch (e) {
    // 把"读不出来"变成一句能看懂的话（FileReader 的原始报错对用户没意义）
    throw new Error(`图片读不出来（${file.name}）`, { cause: e })
  }
  if (file.size <= SMALL_FILE_BYTES) return original
  /* 动图先放行：只有"确实只有 1 帧的 GIF"才允许走下面的压缩 */
  if (format?.animated || (format?.ext === 'gif' && (!bytes || countGifFrames(bytes) !== 1))) return original
  try {
    const img = await loadImage(original)
    const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(img.width, img.height))
    const width = Math.max(1, Math.round(img.width * scale))
    const height = Math.max(1, Math.round(img.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return original
    ctx.drawImage(img, 0, 0, width, height)
    const hasAlpha = mime !== 'image/jpeg' && (() => {
      try {
        const data = ctx.getImageData(0, 0, width, height).data
        for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true
      } catch { /* ignore */ }
      return false
    })()
    const candidates: string[] = [original]
    if (mime === 'image/png') {
      const png = canvas.toDataURL('image/png')
      if (png.length <= KEEP_PNG_CHARS) return png
      candidates.push(png)
    }
    const webp = canvas.toDataURL('image/webp', WEBP_QUALITY)
    if (webp.startsWith('data:image/webp;')) candidates.push(webp)
    if (!hasAlpha) {
      const jpeg = canvas.toDataURL('image/jpeg', JPEG_QUALITY)
      if (jpeg.startsWith('data:image/jpeg;')) candidates.push(jpeg)
    }
    return candidates.reduce((best, item) => (item.length < best.length ? item : best))
  } catch {
    return original
  }
}

/* ============================================================
 * 图片：把"打不开的图片"修好
 *
 * 为什么会出现打不开：很多导出工具（包括知乎导出、以及各种"网页转 Markdown"工具）
 * 会把图片存成旁边的 assets/xxx.jpg，正文里写相对路径。而编辑器是一个单独打开的
 * 本地网页，浏览器出于安全限制**不允许它去读旁边的文件夹**，所以图片一定是裂的。
 * 修法：让用户把那个导出文件夹（或几张图片）选进来，按文件名对上，压缩后内嵌成 data URL。
 * ============================================================ */

export interface BrokenImage {
  pos: number
  src: string
  name: string
}

export interface EmbedResult {
  /** 成功内嵌的张数 */
  fixed: number
  /** 在选中的文件里没找到的图片名 */
  missing: string[]
  /** 文件太大（超过 12MB）跳过的 */
  skipped: string[]
}

/** 从 src 里取出文件名（去掉路径、查询串、URL 编码） */
export function imageFileName(src: string): string {
  let s = src.split(/[?#]/)[0]
  try {
    s = decodeURIComponent(s)
  } catch {
    /* 编码坏了就按原样比 */
  }
  const parts = s.split(/[\\/]/)
  return (parts[parts.length - 1] || '').toLowerCase()
}

/** 文档里"打不开"的图片：src 既不是网址也不是内嵌数据，而是本地相对路径 */
export function collectBrokenImages(editor: Editor): BrokenImage[] {
  const out: BrokenImage[] = []
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'image') return
    const src = String(node.attrs.src ?? '')
    if (!src || /^(https?:|data:|blob:)/i.test(src)) return
    out.push({ pos, src, name: imageFileName(src) })
  })
  return out
}

/** 同名文件有多张时，优先选路径能对上的那张（选整个文件夹时会带 webkitRelativePath） */
function matchFile(list: File[], src: string): File | null {
  if (!list.length) return null
  if (list.length === 1) return list[0]
  let s = src.split(/[?#]/)[0]
  try {
    s = decodeURIComponent(s)
  } catch {
    /* 忽略 */
  }
  s = s.replace(/^\.\//, '')
  const hit = list.find((f) => {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath
    return rel ? rel.endsWith(s) : false
  })
  return hit ?? list[0]
}

/**
 * 把用户选的图片（可以整个文件夹一起选）按文件名配到文档里，替换掉打不开的相对路径。
 * 图片会先压缩再以 data URL 内嵌，这样以后关掉浏览器、换台电脑打开都还在。
 */
export async function embedImages(editor: Editor, files: File[] | ((src: string) => Promise<File | null>),
  preserveSource = false, isActive: () => boolean = () => true): Promise<EmbedResult> {
  const pool = new Map<string, File[]>()
  for (const f of Array.isArray(files) ? files : []) {
    if (f.type && !f.type.startsWith('image/')) continue
    const key = f.name.toLowerCase()
    const list = pool.get(key)
    if (list) list.push(f)
    else pool.set(key, [f])
  }

  const missing: string[] = []
  const skipped: string[] = []
  const updates = new Map<string, string>()

  for (const broken of collectBrokenImages(editor)) {
    if (updates.has(broken.src)) continue
    const file = Array.isArray(files) ? matchFile(pool.get(broken.name) ?? [], broken.src) : await files(broken.src)
    if (!file) {
      missing.push(broken.name)
      continue
    }
    if (file.size > MAX_IMAGE_FILE) {
      skipped.push(file.name)
      continue
    }
    try { updates.set(broken.src, await prepareImageDataUrl(file)) }
    catch { skipped.push(file.name) }
  }

  let fixed = 0
  if (updates.size && !editor.isDestroyed && isActive()) {
    // 收集位置在前、改属性在后：setNodeMarkup 只换属性不改文档结构，位置不会漂
    const { tr } = editor.state
    for (const image of collectBrokenImages(editor)) {
      const embedded = updates.get(image.src)
      const node = tr.doc.nodeAt(image.pos)
      if (embedded && node) {
        tr.setNodeMarkup(image.pos, undefined, { ...node.attrs, src: embedded, localAsset: preserveSource ? image.src : '' })
        fixed += 1
      }
    }
    editor.view.dispatch(tr)
  }

  return { fixed, missing, skipped }
}

/** 选文件（可选多选 / 选整个文件夹） */
export function pickFiles(
  opts: { accept: string; multiple?: boolean; directory?: boolean },
  onFiles: (files: File[]) => void,
): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = opts.accept
  if (opts.multiple || opts.directory) input.multiple = true
  if (opts.directory) {
    // 非标准但 Chrome / Edge 都支持：选一个文件夹
    input.setAttribute('webkitdirectory', '')
    input.setAttribute('directory', '')
  }
  input.onchange = () => {
    const list = input.files ? Array.from(input.files) : []
    if (list.length) onFiles(list)
  }
  input.click()
}

export function downloadText(name: string, content: string, type: string): void {
  downloadBlob(name, new Blob([content], { type }))
}

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  // 必须先挂进文档再点：游离的 <a> 在某些浏览器上点不动（下载会静默失败）
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 导出用：把公式渲染成浏览器原生 MathML（不依赖任何 CSS/字体，离线打开也正常显示） */
export function renderMathml(latex: string, display: boolean, macros: MathMacros = EMPTY_MACROS): string {
  if (!latex.trim()) return ''
  try {
    return katex.renderToString(latex, { throwOnError: false, displayMode: display, output: 'mathml', ...katexMacroOptions(macros) })
  } catch {
    return `<code>${escapeHtml(latex)}</code>`
  }
}

/**
 * 把编辑器 HTML 里的公式节点与视频节点替换成导出用的形态：
 * 公式 → MathML；视频 → iframe（NodeView 不会出现在 getHTML 里，只有 data 属性）
 */
export function buildExportBody(editor: Editor, format: 'document' | 'zhihu' | 'interactive' = 'document', contentsTitle?: string, content = editor.state.doc): string {
  const raw = getHTMLFromFragment(content.content, editor.schema)
  const doc = new DOMParser().parseFromString(`<div id="__export_root">${raw}</div>`, 'text/html')
  const root = doc.getElementById('__export_root')
  if (!root) return raw
  const { macros } = documentMacros(content)
  projectPortableBlocks(root, format === 'zhihu')
  if (__BUILD_MODE__ === 'effect') {
    for (const code of root.querySelectorAll(`pre > code.language-${MACRO_LANGUAGE}`)) code.parentElement?.remove()
  }
  if (__BUILD_MODE__ === 'effect') projectObjectHtml(root, content, format === 'zhihu')
  if (format !== 'zhihu' && contentsTitle !== undefined) addDocumentContents(root, content, contentsTitle)

  // 导出前先按"修好的写法"渲染：文档里存的 LaTeX 可能是坏写法（例如 `\left { x \right }`
  // 少一个反斜杠）—— 屏幕上显示时会先修再渲染，导出这条路径以前**没修**，
  // 于是导出的 HTML/PDF 里出现 `ParseError: KaTeX parse error …` 红框（用户截图反馈过）。
  const equations = editorEquations(editor, content)
  root.querySelectorAll('[data-math-inline],[data-math-block]').forEach((el, position) => {
    const entry = equations.entries[position]
    if (!entry) return
    const math = exportEquation(equations, entry)
    if (math.ref) {
      const label = equationNumberText(math.target?.number ?? '??', math.ref.parentheses)
      if (format !== 'zhihu' && math.target?.number && !/[\\{}^_]/.test(label)) {
        const link = doc.createElement('a')
        link.href = '#equation-' + encodeURIComponent(math.ref.label)
        link.textContent = label
        el.replaceWith(link)
      } else if (format === 'zhihu' || !/[\\{}^_]/.test(label)) {
        el.replaceWith(doc.createTextNode(label))
      } else {
        const holder = doc.createElement('span')
        holder.innerHTML = renderMathml(math.latex, false, macros)
        el.replaceWith(holder)
      }
      return
    }

    const latex = repairLatex(math.latex, entry.display, macros)
    if (format === 'zhihu') {
      const expanded = expandDocumentMacros(latex, macros)
      el.setAttribute('data-latex', expanded.latex)
      el.textContent = expanded.latex
      if (expanded.unresolved) el.setAttribute('data-zhihu-macro-unresolved', '')
      if (math.number) {
        const number = doc.createElement('p')
        number.textContent = equationNumberText(math.number, math.parentheses)
        el.after(number)
      }
      return
    }
    const holder = doc.createElement(entry.display ? 'div' : 'span')
    if (entry.display) holder.style.margin = '16px 0'
    holder.innerHTML = renderMathml(latex, entry.display, macros)
    for (const label of new Set(equationLabels(entry.latex))) {
      const target = equations.byLabel.get(label)
      if (target?.pos !== entry.pos || !target.number) continue
      const anchor = doc.createElement('span')
      anchor.id = 'equation-' + label
      holder.prepend(anchor)
    }
    if (math.number) {
      const number = doc.createElement('span')
      number.className = 'equation-export-number'
      const label = equationNumberText(math.number, math.parentheses)
      if (/[\\{}^_]/.test(label)) number.innerHTML = '&ensp;' + renderMathml(label, false, macros)
      else number.textContent = '\u2002' + label
      holder.append(number)
    }
    el.replaceWith(holder)
  })
  if (__BUILD_MODE__ === 'effect') projectScholarHtml(root, content, format === 'zhihu')
  if (format === 'zhihu') {
    root.querySelectorAll('[data-video-src]').forEach((el) => {
      const rawSrc = el.getAttribute('data-video-src') ?? ''
      const src = sanitizeEmbedSrc(rawSrc)
      const kind = el.getAttribute('data-video-kind') === 'youtube' ? 'YouTube 视频' : 'B 站视频'
      const pageUrl = src ? videoPageUrl(src) : null
      if (!pageUrl) {
        el.remove()
        return
      }
      const p = doc.createElement('p')
      p.setAttribute('data-video-src', src)
      p.append(doc.createTextNode(`${kind}：`))
      const link = doc.createElement('a')
      link.href = pageUrl
      link.textContent = pageUrl
      p.append(link)
      el.replaceWith(p)
    })
    return root.innerHTML
  }
  root.querySelectorAll('[data-video-src]').forEach((el) => {
    const rawSrc = el.getAttribute('data-video-src') ?? ''
    const src = sanitizeEmbedSrc(rawSrc)
    if (!src || !isAllowedEmbedSrc(src)) {
      el.remove()
      return
    }
    const frame = doc.createElement('div')
    frame.setAttribute('style', 'position:relative;width:100%;padding-top:56.25%;margin:16px 0')
    const iframe = doc.createElement('iframe')
    iframe.setAttribute('src', src)
    iframe.setAttribute('title', '嵌入视频')
    iframe.setAttribute('allowfullscreen', 'true')
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation')
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
    iframe.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;border:0')
    frame.appendChild(iframe)
    const pageUrl = videoPageUrl(src)
    if (pageUrl) {
      const link = doc.createElement('a')
      link.href = pageUrl
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = '在网页打开视频'
      el.replaceWith(frame, link)
    } else {
      el.replaceWith(frame)
    }
  })
  return format === 'document' ? projectStaticHandoutGraphs(root.innerHTML) : root.innerHTML
}

/** 导出网页时额外带上的外观（背景纸色、自己装的字体） */
export interface ExportAppearance {
  /** 由 pageBackground.pageBackgroundCss() 生成；空串 = 没设过背景 */
  backgroundCss?: string
  /** 由 customFonts.fontEmbedCss() 生成；空串 = 没用到自装字体 / 太大没嵌 */
  fontFaceCss?: string
  interactive?: InteractiveHandout
}

/** 导出 HTML（公式为 MathML，无外部依赖，离线可看） */
export function buildStandaloneHtml(
  title: string,
  bodyHtml: string,
  typography?: Typography,
  appearance: ExportAppearance = {},
): string {
  const safe = escapeHtml(title)
  const interactive = appearance.interactive
  const scriptNonce = interactive
    ? Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, '0')).join('')
    : ''
  const interactiveHead = interactive
    ? `<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${scriptNonce}'; base-uri 'none'; object-src 'none'; form-action 'none'">`
    : ''
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
${interactiveHead}
<title>${safe}</title>
<style>
${appearance.fontFaceCss ?? ''}body{margin:32px auto;padding:0 24px;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#191b1f}
${typographyCss(typography ?? DEFAULT_TYPOGRAPHY)}
/* 用户选的纸色放在基础样式**后面**：同优先级下后者生效，正好覆盖上面的白底深字 */
${appearance.backgroundCss ?? ''}
pre{background:#f6f6f6;padding:12px;border-radius:6px;overflow:auto}
blockquote{color:#8491a5;border-left:3px solid #d3d3d3;padding-left:12px}
img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ebeced;padding:6px 10px}
/* 带说明的图片：图 + 图下面居中的说明（和编辑器里同一套结构） */
figure{margin:0 0 1em;max-width:100%}
figure[data-align="center"]{margin-left:auto;margin-right:auto;width:fit-content}
figure[data-align="right"]{margin-left:auto;width:fit-content}
figure[data-width]>img{width:100%;height:auto}
figcaption,table>caption{text-align:center;color:#8491a5;font-size:.9em;line-height:1.5}
figcaption{margin-top:6px}table>caption{padding-bottom:6px}
.document-contents{border-bottom:1px solid currentColor;padding:0 0 1em;margin:0 0 1.5em}
.document-contents__title{font-weight:700;margin:.4em 0}
.document-contents__item{margin:.15em 0}.document-contents__item--h2{margin-inline-start:1.5em}.document-contents__item--h3{margin-inline-start:3em}
[data-scholar-statement]{border-inline-start:3px solid #8491a5;margin:1em 0;padding:.35em .85em}
.document-footnotes,.document-bibliography{border-top:1px solid #c3cbd3;margin-top:1.7em}
math{font-family:'Latin Modern Math','STIX Two Math','Cambria Math',serif}
/* 长公式不许撑破页面：导出的文件里没法像编辑器那样量宽度缩放（那是 JS 干的），
   所以这里给一个兜底 —— 太宽就在公式自己那一行里横向滚动，正文列宽不变 */
math{max-width:100%}
math[display="block"]{display:block;max-width:100%;overflow-x:auto;overflow-y:hidden}
${interactive?.css ?? ''}
</style>
</head>
<body>
<h1>${safe || '未命名文档'}</h1>
${interactive?.html ?? bodyHtml}
${interactive ? `<script nonce="${scriptNonce}">${interactive.script}</script>` : ''}
</body>
</html>`
}

/** 导出 PDF：走浏览器打印（离线可用，打印样式只保留正文） */
export function printDocument(): void {
  window.print()
}

export function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void document.documentElement.requestFullscreen()
}

export { explainVideoInput, toEmbedUrl }
