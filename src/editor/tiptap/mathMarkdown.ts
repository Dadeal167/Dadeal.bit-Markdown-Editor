/**
 * Markdown ⇄ 数学节点的桥接：
 * - 导出：各节点的 markdown.serialize 先写成**标记字符**包起来的形式
 *   （`\u0002latex\u0002` / `\u0003latex\u0003`），由 finalizeMarkdown 统一换成 `$…$` / `$$…$$`；
 *   这样正文里用户自己写的字面 `$` 就能被安全转义成 `\$`，不会被误当成公式
 * - 导入：setMarkdown 先把 `\$` 保护起来（换成占位符）再交给解析器，
 *   公式注入只认真正的 `$…$`；解析完再把占位符还原成 `$`
 */

import { looksLikeLatex, splitInlineMathPunctuation } from '../math/rawMathText'
import { repairLatex } from '../math/latexRepair'
import { EMPTY_MACROS, type MathMacros } from '../math/documentMacros'
import { unescapeMarkdown } from '../zhihuMarkdown'

const BLOCK_RE = /^\$\$([\s\S]+?)\$\$$/
const INLINE_RE = /\$([^$\n]+)\$/

/** 序列化时用来包裹公式的标记字符（正文里不可能出现） */
export const MATH_INLINE_MARK = '\u0002'
export const MATH_BLOCK_MARK = '\u0003'
/** 导入时保护 `\$` 的占位符 */
const ESCAPED_DOLLAR = '\u0001'

/**
 * 造一个数学节点。
 *
 * 这里统一过一遍 repairLatex —— 公式进文档的路径有好几条
 * （markdown 的 `$…$`、知乎的 equation img、外面存好的 `data-latex`、
 * 解析后再从 `$$…$$` 兜一遍），以前只有前两条修，后面两条会漏。
 * 结果就是"同样的坏写法，走不同路径进来，有的修好有的还是红字"。
 * repairLatex 对本来就能渲染的公式是**原样返回**，所以在这里调是安全的。
 */
function mathElement(latex: string, display: boolean, macros: MathMacros): HTMLElement {
  const fixed = repairLatex(latex, display, macros)
  const el = document.createElement(display ? 'div' : 'span')
  if (display) el.setAttribute('data-math-block', 'true')
  else el.setAttribute('data-math-inline', 'true')
  el.setAttribute('data-latex', fixed)
  el.setAttribute('data-math-checked', '')
  el.textContent = fixed
  return el
}

function zhihuEquationSource(img: Element): string {
  const marked = img.matches('.ee_img, .eeimg, [eeimg="1"], [eeimg="2"]')
  const src = img.getAttribute('src') ?? ''
  let tex = ''
  if (src.includes('equation?')) {
    try {
      const url = new URL(src, 'https://www.zhihu.com/')
      if (/^https?:$/.test(url.protocol) && /^(?:www\.)?zhihu\.com$/.test(url.hostname) &&
          url.pathname === '/equation') {
        tex = /[?&]tex=([^&]*)/.exec(url.search)?.[1] ?? ''
        tex = decodeURIComponent(tex)
      }
    } catch { /* An invalid image URL may still have a marked LaTeX alt. */ }
  }
  return marked || tex ? (img.getAttribute('alt')?.trim() || tex.trim()) : ''
}

function isOnlyParagraphContent(formula: Element, paragraph: HTMLElement): boolean {
  for (let child = formula; child !== paragraph; child = child.parentElement!) {
    const siblings = Array.from(child.parentNode?.childNodes ?? [])
    if (siblings.some((node) => node !== child &&
        (node.nodeType === Node.TEXT_NODE ? node.textContent?.trim() : node instanceof Element && !node.matches('br')))) {
      return false
    }
  }
  return true
}

const CLIPBOARD_LINE_BOUNDARY = 'br, hr, p, div, blockquote, li, ul, ol, dl, dt, dd, figure, figcaption, ' +
  'section, article, table, thead, tbody, tr, td, th, pre, h1, h2, h3, h4, h5, h6, .katex-display, [data-math-block]'

function sharesClipboardLine(formula: Element): boolean {
  for (const side of ['previousSibling', 'nextSibling'] as const) {
    for (let part: Element | null = formula; part; part = part.parentElement) {
      let sibling = part[side]
      while (sibling) {
        const element = sibling instanceof Element ? sibling : null
        if (element?.matches(CLIPBOARD_LINE_BOUNDARY)) break
        if ((sibling.nodeType === Node.TEXT_NODE || element) && sibling.textContent?.trim()) return true
        if (element?.matches('img, svg, math, mjx-container, [data-tex], [data-math-inline]')) return true
        sibling = sibling[side]
      }
      if (sibling || part.parentElement?.matches(CLIPBOARD_LINE_BOUNDARY)) break
    }
  }
  return false
}

/** Convert the clipboard's source and visual layers into one editable formula before HTML parsing. */
export function normalizePastedMathHtml(html: string, getMacros: () => MathMacros): string {
  const hasHtmlMath = /ztext-math|katex|<(?:math|mjx-container)\b|eeimg|ee_img|equation\?/i.test(html)
  const hasBracketMath = html.includes('\\(') || html.includes('\\[')
  if (!hasHtmlMath && !hasBracketMath) return html
  const fragment = document.createElement('template')
  fragment.innerHTML = html
  const root = fragment.content
  let macros: MathMacros | undefined
  if (hasHtmlMath) {
    const candidates = root.querySelectorAll(
      '.ztext-math, .katex-display, .katex, math, mjx-container, img.ee_img, img.eeimg, img[eeimg], img[src*="equation?"]',
    )
    for (const candidate of candidates) {
      // If the outer wrapper was converted, its MathML and rendered children are already gone.
      if (!root.contains(candidate) || candidate.closest('code, pre, [data-math-inline], [data-math-block]')) continue
      const latex = candidate.tagName === 'IMG'
        ? zhihuEquationSource(candidate)
        : candidate.getAttribute('data-tex')?.trim() ||
          candidate.getAttribute('data-latex')?.trim() ||
          candidate.querySelector('annotation[encoding="application/x-tex" i]')?.textContent?.trim()
      if (!latex) continue
      const wantsBlock = candidate.matches('.katex-display, [display="block" i], [display="true" i], img[eeimg="2"]') ||
        candidate.matches('.ztext-math[data-block]:not([data-block="false"]):not([data-block="0"])')
      const paragraph = candidate.closest('p')
      // A quote can carry its text directly or inside a div, with no surrounding p.
      const display = wantsBlock && !sharesClipboardLine(candidate)
      const target = display && paragraph && isOnlyParagraphContent(candidate, paragraph) ? paragraph : candidate
      target.replaceWith(mathElement(latex, display, macros ??= getMacros()))
    }
  }
  if (hasBracketMath) {
    root.querySelectorAll('p').forEach((p) => {
      if (p.closest('code, pre') || p.querySelector('code, pre, [data-math-inline], [data-math-block]')) return
      const text = (p.textContent ?? '').trim()
      const m = /^\\\[([\s\S]+?)\\\]$/.exec(text)
      if (m && m[1].trim()) p.replaceWith(mathElement(m[1].trim(), true, macros ??= getMacros()))
    })
    const targets: Text[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node) {
      const el = (node as Text).parentElement
      const data = (node as Text).data
      if (el && !el.closest('code, pre, [data-math-inline], [data-math-block]') &&
          (data.includes('\\(') || data.includes('\\['))) {
        targets.push(node as Text)
      }
      node = walker.nextNode()
    }
    const bracketRe = /(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]|(?<!\\)\\\(([^\n]+?)(?<!\\)\\\)/g
    for (const t of targets) {
      const data = t.data
      bracketRe.lastIndex = 0
      let last = 0
      let m: RegExpExecArray | null
      let changed = false
      const frag = document.createDocumentFragment()
      while ((m = bracketRe.exec(data))) {
        const isBlock = m[1] !== undefined
        const raw = (m[1] ?? m[2] ?? '').trim()
        if (!raw || (!isBlock && isPureCjkText(raw))) continue
        changed = true
        if (m.index > last) frag.appendChild(document.createTextNode(data.slice(last, m.index)))
        if (isBlock) {
          frag.appendChild(mathElement(raw, true, macros ??= getMacros()))
        } else {
          const { latex, punctuation } = splitInlineMathPunctuation(raw)
          frag.appendChild(mathElement(latex, false, macros ??= getMacros()))
          if (punctuation) frag.appendChild(document.createTextNode(punctuation))
        }
        last = m.index + m[0].length
      }
      if (changed) {
        if (last < data.length) frag.appendChild(document.createTextNode(data.slice(last)))
        t.replaceWith(frag)
      }
    }
  }
  return macros ? fragment.innerHTML : html
}

/**
 * 序列化前：把"渲染不出来"的公式按修好的写法写出去。
 *
 * 为什么需要：界面渲染公式时会调 repairLatex（屏幕上看到的是修好的那份），
 * 但公式节点里存的仍然是源文件里的坏写法。于是出现"看到的是好的、存下来是坏的"：
 * 用户把 .md 拿到 Typedown / Typora / Word 里打开，就显示 Invalid Mathematical Formula。
 * 实测：`\left { x_{n}-y_{n} \right }`（少一个反斜杠，\left \right 配不上对）就是这么来的，
 * 直接存盘会把坏写法原样写回文件。
 *
 * 策略和 repairLatex 一致：**只动渲染不出来的公式**，能正常渲染的一个字符都不碰。
 */
export function repairMathInMarkdown(md: string, macros: MathMacros = EMPTY_MACROS): string {
  if (!md.includes(MATH_INLINE_MARK) && !md.includes(MATH_BLOCK_MARK)) return md
  const block = new RegExp(`${MATH_BLOCK_MARK}([\\s\\S]*?)${MATH_BLOCK_MARK}`, 'g')
  const inline = new RegExp(`${MATH_INLINE_MARK}([\\s\\S]*?)${MATH_INLINE_MARK}`, 'g')
  return md
    .replace(block, (_m, latex: string) => `${MATH_BLOCK_MARK}${repairLatex(latex, true, macros)}${MATH_BLOCK_MARK}`)
    .replace(inline, (_m, latex: string) => `${MATH_INLINE_MARK}${repairLatex(latex, false, macros)}${MATH_INLINE_MARK}`)
}

/**
 * 序列化收尾：把标记还原成 `$…$`，并把**其余的字面 `$` 转义**。
 * 顺序很重要：先转义裸 `$`，再把标记换成 `$`，否则会把自己的公式也转义掉。
 * 代码块 / 行内代码里的 `$` 不转义 —— 那里的 `\$` 会原样显示出来，把代码改坏
 *（实测：代码块里的 `"$x$"` 导出成 `"\$x\$"`，再导入进编辑器代码就变了）。
 *
 * ⚠️ 性能（别改回逐字符循环）：这两个函数以前是 `for (i…) out += …` 走完整篇。
 * 一份带照片的正文 Markdown 有 2MB+（base64 内嵌），每敲一个键走两遍 200 万次循环，
 * 实测每键 336ms、六成时间耗在 GC 上（`.probe/profile-typing.mjs` 的 CPU profile：
 * GC 11.1s / 60 键，codeMask 2.8s，finalizeMarkdown 1.0s，fixHardBreaks 1.0s）。
 * 现在改成：**没有 `$` 就整段跳过**、用带偏移量的 replace 只处理真正出现的字符。
 */
export function finalizeMarkdown(md: string): string {
  /* 没有 `$` 就不必算"代码区遮罩"（那是和整篇一样长的一张表），也不必走替换 */
  let withEscaped = md
  if (md.includes('$')) {
    /* 再省一层：没有代码记号（无 ` 无 ~）时遮罩必然全是 false，
       那张和正文一样长的表根本不用建 —— 照片内嵌的正文一张表 2MB 起 */
    const inCode = hasCodeMarkup(md) ? codeMask(md) : null
    withEscaped = md.replace(/\$/g, (ch: string, off: number) => (!inCode || !inCode[off] ? '\\$' : ch))
  }
  const out = fixHardBreaks(withEscaped)
    .replace(new RegExp(`${MATH_INLINE_MARK}([\\s\\S]*?)${MATH_INLINE_MARK}`, 'g'), (_m, latex: string) => `$${latex}$`)
    .replace(
      new RegExp(`${MATH_BLOCK_MARK}([\\s\\S]*?)${MATH_BLOCK_MARK}`, 'g'),
      (_m, latex: string) => `$$\n${latex}\n$$`,
    )
  return stripLeakedMarks(out, 'finalizeMarkdown')
}

/**
 * **标记字符泄漏的守门人** —— 导出 / 复制的结果里绝不允许出现控制字符。
 *
 * 为什么必须有（真实事故）：用户把编辑器内容 Ctrl+C 粘到记事本，拿到的文本里
 * **每个公式的定界符都变成了 U+0002**（他那边显示成"豆腐块" □，另一次粘贴里直接不可见，
 * 看起来就是"$ 全丢了、LaTeX 源码裸奔"）。逐字节取证他的文件：U+0002 出现 **332 次**，
 * 而那篇文档正好 **332 个 `$`** —— 精确吻合，说明 MATH_INLINE_MARK 流出去了。
 *
 * 平时 finalizeMarkdown 会把 `\u0002latex\u0002` 换成 `$latex$`，正常不该漏。
 * 但"不该漏"和"漏不了"是两回事：这条兜底把**任何**残留的控制字符清掉，
 * 而且**不依赖"我能复现那条路径"** —— 复现不了也挡得住。
 *
 * 清理策略：成对的标记按公式还原（公式不丢），剩下的孤立控制字符直接删掉
 *（它们在正文里没有任何正当用途）。清理时往控制台留一条痕迹：
 * 这是"本该不可能发生"的事，出过一次就该能被看到。
 */
export function stripLeakedMarks(md: string, where: string): string {
  if (!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(md)) return md
  const before = md
  const out = md
    /* 成对的先按公式还原 —— 这样即使走到这里，公式也没丢 */
    .replace(
      new RegExp(`${MATH_INLINE_MARK}([^${MATH_INLINE_MARK}${MATH_BLOCK_MARK}]*?)${MATH_INLINE_MARK}`, 'g'),
      (_m, tex: string) => `$${tex}$`,
    )
    .replace(
      new RegExp(`${MATH_BLOCK_MARK}([^${MATH_INLINE_MARK}${MATH_BLOCK_MARK}]*?)${MATH_BLOCK_MARK}`, 'g'),
      (_m, tex: string) => `$$\n${tex}\n$$`,
    )
    /* 剩下的孤立控制字符一律删掉 */
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  try {
    console.warn(`[公式标记守卫] ${where} 的输出里出现了控制字符，已清理（受影响 ${before.length - out.length} 字符）`)
  } catch {
    /* 控制台不可用就算了 */
  }
  return out
}

/**
 * 硬换行（Shift+Enter）的写法：把"反斜杠 + 换行"换成"两个空格 + 换行"。
 *
 * 为什么：prosemirror-markdown 默认把硬换行写成 `\` + 换行（CommonMark 两种写法之一），
 * 但不少软件不认这种写法 —— Typedown 就直接把那个反斜杠当普通字符显示出来，
 * 于是引用末尾会冒出一个莫名其妙的 `\`（用户截图反馈过）。
 * 两个空格 + 换行是另一种标准写法，各家都认。
 *
 * 只动"行尾单个反斜杠"的情况，而且：
 *   - 公式此时还包在占位符里（`\u0002…\u0002`），不会被碰到
 *   - 代码块里的反斜杠跳过（那是代码，不能改）
 *   - `\\`（用户真的要显示一个反斜杠）也不碰
 */
function fixHardBreaks(md: string): string {
  if (!md.includes('\\\n')) return md
  const inCode = hasCodeMarkup(md) ? codeMask(md) : null
  /* 逐字符循环改成"只处理真正出现的 `\`+换行"（偏移量用于看前一字符和代码区）。
     语义和以前完全一样：前一个字符也是反斜杠（`\\`，用户要显示一个反斜杠）不碰、
     代码区里的不碰。 */
  return md.replace(/\\\n/g, (m: string, off: number) => {
    if (md[off - 1] === '\\') return m
    if (inCode && inCode[off]) return m
    return '  \n'
  })
}

/**
 * 解析前：把 `\$` 藏起来，免得解析器把它变成 `$` 之后再被误认成公式。
 *
 * 注意：这个函数只在**公式外面**用得上（例如正文里的"原价 \$100"）。
 * 公式里面的 `$` 一律当收尾定界符，见 protectMathSpans —— 因为从各种导出工具
 * 出来的 .md 里，公式常常以 LaTeX 换行 `\\` 收尾再跟一个 `$`（写成 `\\$`），
 * 那个 `$` 是定界符而不是转义的美元号；以前把它吃掉，导致公式收不了尾、
 * 整篇的 $ 配对全部错位（实测：100 个公式只剩 83 个、正文残留 29 个 `$`）。
 */
export function protectEscapedDollars(md: string): string {
  return md.replace(/\\\$/g, ESCAPED_DOLLAR)
}

/**
 * 导入前的第一道预处理：把**被转义过的"公式原文"**恢复成正常公式。
 *
 * 为什么需要（真实数据）：用户机器上 `Desktop\zhihu\learning\` 那批文章里留着
 * 这样的化石 ——
 *     ...]=1\$ \$\n\n$cos\alpha sin\beta=\frac{1}{2}[...]\\$
 * 即"字面 `\$` 与真公式交叉出现"。这是 **$ 配对整体错位之后**留下的印记：
 * 公式没被认出来，导出/存盘时字面 `$` 就被转义成了 `\$`。
 *
 * 以前只有**导出到知乎**那条路认得这种写法（mdToZhihuMarkdown 里的 `\$` 分支），
 * 导入路径完全没有 —— 于是出现"导出到知乎能变成公式、在编辑器里打开却恢复不了"，
 * 用户文档里那些化石就一直躺着，正文里全是反斜杠。
 *
 * 判据与知乎那条路**共用** looksLikeFormula，保证两边行为一致。
 * 保守起见：只认同一行内成对、且内容确实像 LaTeX 的 `\$…\$`；
 * 行尾是 Markdown 硬换行的 `\\$` 不碰（那是定界符，交给 protectMathSpans）。
 */
export function recoverEscapedMath(md: string, looksLikeLatexFormula: (s: string) => boolean): string {
  if (!md.includes('\\$')) return md
  const inCode = hasCodeMarkup(md) ? codeMask(md) : null
  return md.replace(/\\\$([^$\n]{1,600}?)\\\$/g, (whole: string, rawBody: string, index: number) => {
    /* 行尾 `\\$`（LaTeX 换行再收尾）不是"转义公式原文"，让后面的扫描器去处理 */
    if (rawBody.endsWith('\\') || inCode?.[index] || inCode?.[index + whole.length - 1]) return whole
    const body = unescapeMarkdown(rawBody).replace(/\\{2,}/g, '\\')
    const { latex, punctuation } = splitInlineMathPunctuation(body)
    return looksLikeLatexFormula(latex) ? `$${latex}$${punctuation}` : whole
  })
}

/** 解析后：把占位符还原成真正的 `$` 字符（写进文档文字，不再是公式） */
export function restoreEscapedDollars(root: ParentNode): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const targets: Text[] = []
  let node = walker.nextNode()
  while (node) {
    if ((node as Text).data.includes(ESCAPED_DOLLAR)) targets.push(node as Text)
    node = walker.nextNode()
  }
  for (const t of targets) t.data = t.data.split(ESCAPED_DOLLAR).join('$')
}

/* ============================================================
 * 公式保护：Markdown 解析器（markdown-it）**不认识 $…$ 公式**，
 * 它会先把公式里的 Markdown 记号吃掉，例如
 *     $a*b*c$   →  $a<em>b</em>c$   （公式没了，b 变成斜体）
 * 反引号、方括号、`\\`（LaTeX 换行）同理。
 *
 * 做法：解析前把每个公式整段换成不会被打扰的占位符，解析完再还原成真正的公式节点。
 * ============================================================ */

/** 行内公式占位符：\u0004 序号 \u0004；块级公式用 \u0005 */
const INLINE_OPEN = '\u0004'
const BLOCK_OPEN = '\u0005'

export interface MathSpan {
  latex: string
  display: boolean
}

/** 本次解析里被保护的公式：protectMathSpans 收集，injectMathIntoDom 还原 */
let pendingSpans: MathSpan[] = []
let pendingMacros: MathMacros | undefined

/**
 * 整篇里有没有可能出现"代码区"（围栏 ``` / ~~~ 或行内 `…`）。
 *
 * 没有反引号也没有波浪号时，codeMask 必然是"全 false"，可以直接跳过 ——
 * 这一步很值：一张照片内嵌进正文后 Markdown 有 2MB+，
 * 以前每敲一个键都要为它建一张 200 万项的遮罩表（两次），GC 直接把打字拖死。
 */
function hasCodeMarkup(md: string): boolean {
  return md.includes('`') || md.includes('~')
}

/**
 * 标出"代码"占用的字符位置：围栏代码块（``` / ~~~）与行内代码（`…`）。
 * 代码里的 `$` 是代码，不能当公式去保护/还原
 * （实测：代码块里的 `"$不是公式$"` 被拆出去变成真公式，代码块直接断成两截）。
 *
 * ⚠️ 用 Uint8Array 而不是 boolean[]：同样 200 万项，一个是 2MB、一个是 17MB，
 * 而这两个函数以前**每个键**都要跑两遍（finalizeMarkdown + fixHardBreaks）——
 * 实测每键产生约 35MB 垃圾，GC 占掉 11.1 秒/60 键。另外行内代码改成用 indexOf
 * 找反引号，不再逐字符走长行（base64 图片那一行有 200 万字符）。
 */
export function codeMask(md: string): Uint8Array {
  const mask = new Uint8Array(md.length)
  let pos = 0
  let fence: string | null = null
  for (const line of md.split('\n')) {
    const trimmed = line.trimStart()
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fence) {
      for (let i = 0; i < line.length; i += 1) mask[pos + i] = 1
      if (fenceMatch && trimmed.startsWith(fence)) fence = null
    } else if (fenceMatch) {
      fence = fenceMatch[1]
      for (let i = 0; i < line.length; i += 1) mask[pos + i] = 1
    } else {
      // 行内代码：成对的反引号之间都算代码
      let i = line.indexOf('`')
      while (i >= 0) {
        const close = line.indexOf('`', i + 1)
        const end = close < 0 ? line.length : close + 1
        for (let j = i; j < end; j += 1) mask[pos + j] = 1
        i = close < 0 ? -1 : line.indexOf('`', end)
      }
    }
    pos += line.length + 1
  }
  return mask
}

/**
 * 把 Markdown 里的 $$…$$ / $…$ 换成占位符，同时把**公式外面**的 `\$` 保护起来。
 *
 * 一趟扫完的好处是"转义美元号"的判断能分场合：
 *  - 公式外面：`\$`（包括 `\\$` 里最后那个）是字面美元号 → 换成占位符
 *  - 公式里面：任何一个 `$` 都是收尾定界符，不看前面的反斜杠
 * 这样 `$a\\$` 能被正确识别成一个"以换行结尾"的公式，而"原价 \$100" 也不会变成公式。
 * 代码块 / 行内代码里的 `$` 一律不碰。
 */
export function protectMathSpans(md: string, macros?: MathMacros): { md: string; spans: MathSpan[] } {
  const protectedMath = replaceMathSpans(md)
  pendingSpans = protectedMath.spans
  pendingMacros = macros
  return protectedMath
}

function precedingBackslashes(text: string, index: number): number {
  let count = 0
  for (let k = index - 1; k >= 0 && text[k] === '\\'; k -= 1) count += 1
  return count
}

function isPureCjkText(text: string): boolean {
  return /^[\u4e00-\u9fff\s，。！？；：、（）【】《》“”‘’]+$/.test(text)
}

/** 文本里是否包含标准 `$...$` 或 ChatGPT / DeepSeek 常见的 `\(...\)` / `\[...\]` 公式语法 */
export function hasRawMathSyntax(md: string): boolean {
  return md.includes('$') || md.includes('\\(') || md.includes('\\[')
}

function findEscapedClose(md: string, start: number, closeChar: ']' | ')', limit: number, inCode: Uint8Array | null): number {
  let pos = md.indexOf(closeChar, start)
  while (pos >= 0 && pos < limit) {
    if ((!inCode || !inCode[pos]) && precedingBackslashes(md, pos) % 2 === 1) return pos
    pos = md.indexOf(closeChar, pos + 1)
  }
  return -1
}

export function replaceMathSpans(md: string): { md: string; spans: MathSpan[] } {
  const spans: MathSpan[] = []
  /* 没有代码记号就整段不用建遮罩表（照片内嵌的正文有 2MB+，省下这一趟很实在） */
  const inCode = hasCodeMarkup(md) ? codeMask(md) : null
  let out = ''
  let i = 0
  while (i < md.length) {
    const ch = md[i]
    if (inCode && inCode[i]) {
      out += ch
      i += 1
      continue
    }
    // 公式外面：\$ 是字面美元号，藏起来
    if (ch === '\\' && md[i + 1] === '$') {
      out += ESCAPED_DOLLAR
      i += 2
      continue
    }
    // AI 对话 / LaTeX 块级公式：\[ … \]（兼容单行与多行，跳过 \\\[ 之前的偶数反斜杠转义）
    if (ch === '\\' && md[i + 1] === '[' && precedingBackslashes(md, i) % 2 === 0) {
      const closeCharPos = findEscapedClose(md, i + 2, ']', md.length, inCode)
      if (closeCharPos > i + 2) {
        const latex = md.slice(i + 2, closeCharPos - 1).trim()
        // 列表首位的转义任务标记是字面文本，避免把 \[x\] 单独拆成公式块。
        const escapedTask = closeCharPos === i + 4 && /[xX]/.test(md[i + 2])
          && /\s|^$/.test(md.charAt(closeCharPos + 1))
          && /^(?:[ \t]*>[ \t]*)*[ \t]*(?:[-+*]|\d+[.)])[ \t]+$/.test(md.slice(md.lastIndexOf('\n', i - 1) + 1, i))
        if (latex && !escapedTask) {
          const idx = spans.push({ latex, display: true }) - 1
          const atLineStart = i === 0 || md[i - 1] === '\n'
          const afterPos = closeCharPos + 1
          const atLineEnd = afterPos >= md.length || md[afterPos] === '\n' || (md[afterPos] === '\r' && md[afterPos + 1] === '\n')
          const token = `${BLOCK_OPEN}${idx}${BLOCK_OPEN}`
          if (atLineStart && atLineEnd) {
            const prefix = out.length > 0 && !out.endsWith('\n\n') ? (out.endsWith('\n') ? '\n' : '\n\n') : ''
            const suffix = afterPos < md.length && !md.startsWith('\n\n', afterPos) && !md.startsWith('\r\n\r\n', afterPos) ? '\n' : ''
            out += `${prefix}${token}${suffix}`
          } else {
            out += token
          }
          i = afterPos
          continue
        }
      }
    }
    // AI 对话 / LaTeX 行内公式：\( … \)（同行内闭合）
    if (ch === '\\' && md[i + 1] === '(' && precedingBackslashes(md, i) % 2 === 0) {
      const lineEnd = md.indexOf('\n', i + 2)
      const closeCharPos = findEscapedClose(md, i + 2, ')', lineEnd < 0 ? md.length : lineEnd, inCode)
      if (closeCharPos > i + 2) {
        const raw = md.slice(i + 2, closeCharPos - 1)
        const { latex, punctuation } = splitInlineMathPunctuation(raw)
        if (latex.trim() && !isPureCjkText(latex.trim())) {
          const idx = spans.push({ latex, display: false }) - 1
          out += `${INLINE_OPEN}${idx}${INLINE_OPEN}${punctuation}`
          i = closeCharPos + 1
          continue
        }
      }
    }
    if (ch !== '$') {
      out += ch
      i += 1
      continue
    }
    // 块级公式优先：$$ … $$
    if (md.startsWith('$$', i)) {
      const end = md.indexOf('$$', i + 2)
      if (end > i) {
        const latex = md.slice(i + 2, end).trim()
        if (latex) {
          const idx = spans.push({ latex, display: true }) - 1
          out += `${BLOCK_OPEN}${idx}${BLOCK_OPEN}`
          i = end + 2
          continue
        }
      }
      out += '$$'
      i += 2
      continue
    }
    // 行内公式：同一行内再遇到一个 $ 就是收尾
    const end = md.indexOf('$', i + 1)
    const lineEnd = md.indexOf('\n', i + 1)
    if (end > i && (lineEnd < 0 || end < lineEnd)) {
      const { latex, punctuation } = splitInlineMathPunctuation(md.slice(i + 1, end))
      // 内容得"像公式"才算：否则"落单的 $ 和 $ 不成对"这种会变成 latex 是 ` 和 ` 的假公式
      if (latex.trim() && looksLikeLatex(latex)) {
        const idx = spans.push({ latex, display: false }) - 1
        out += `${INLINE_OPEN}${idx}${INLINE_OPEN}${punctuation}`
        i = end + 1
        continue
      }
    }
    out += '$'
    i += 1
  }
  return { md: out, spans }
}
/** 解析后：把占位符还原成数学节点（块级的还会把外层空段落去掉） */
export function restoreMathSpans(root: HTMLElement, spans: MathSpan[], macros: MathMacros = EMPTY_MACROS): void {
  if (!spans.length) return

  /* 还原前统一过一遍写法修复。
     为什么放在这里而不是只在 protectMathSpans 里修：载入路径有两条 ——
     markdown 那条（$…$ → 占位符）和 HTML 那条（外面存好的 data-latex 直接注入），
     两条都得修，否则同一段公式走哪条路进来结果不一样。
     repairLatex **只动渲染不出来的公式**，本来正常的原样返回。 */
  for (const span of spans) span.latex = repairLatex(span.latex, span.display, macros)

  // 先把"整段只有一个块级占位符"的段落换成块级公式
  root.querySelectorAll('p').forEach((p) => {
    const text = (p.textContent ?? '').trim()
    const m = new RegExp(`^${BLOCK_OPEN}(\\d+)${BLOCK_OPEN}$`).exec(text)
    if (!m) return
    const span = spans[Number(m[1])]
    if (span) p.replaceWith(mathElement(span.latex, true, macros))
  })

  // 剩下的按文本节点处理（行内 + 混在文字里的块级）
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const targets: Text[] = []
  let node = walker.nextNode()
  while (node) {
    const data = (node as Text).data
    // 代码块里的占位符不动（那是代码里的 $，不该变成公式）
    const inCode = !!(node as Text).parentElement?.closest('code, pre')
    if (!inCode && (data.includes(INLINE_OPEN) || data.includes(BLOCK_OPEN))) targets.push(node as Text)
    node = walker.nextNode()
  }
  const re = new RegExp(`${INLINE_OPEN}(\\d+)${INLINE_OPEN}|${BLOCK_OPEN}(\\d+)${BLOCK_OPEN}`, 'g')
  for (const t of targets) {
    const frag = document.createDocumentFragment()
    let last = 0
    let m: RegExpExecArray | null
    re.lastIndex = 0
    while ((m = re.exec(t.data))) {
      if (m.index > last) frag.appendChild(document.createTextNode(t.data.slice(last, m.index)))
      const span = spans[Number(m[1] ?? m[2])]
      if (span) frag.appendChild(mathElement(span.latex, span.display, macros))
      last = m.index + m[0].length
    }
    if (last < t.data.length) frag.appendChild(document.createTextNode(t.data.slice(last)))
    t.replaceWith(frag)
  }
}

/** 公式导入：把解析后的 DOM 里的 $...$ 文本转成数学节点元素（跳过代码块） */
export function injectMathIntoDom(root: HTMLElement): void {
  const macros = pendingMacros ?? EMPTY_MACROS
  const spans = pendingSpans
  pendingMacros = undefined
  pendingSpans = []
  // 0) 知乎公式标记：<img src="…/equation?tex=…" alt="LaTeX" eeimg="1|2">
  //    —— 打开"以前导出给知乎的 .md"（或别人从知乎导出的文件）时，公式就是这种 img 标记，
  //    不认出来的话公式全变成图片：不能编辑、也不能再导出（实测用户那篇 166 个公式全是这样）。
  //    知乎按 alt 读 LaTeX 原文；alt 丢了就退回从 tex 参数解出来。
  root.querySelectorAll('img').forEach((img) => {
    if (img.closest('code, pre')) return
    const latex = zhihuEquationSource(img)
    if (!latex) return
    const display = img.getAttribute('eeimg') === '2'
    // 块级公式：img 独占一段（或本身就在块级位置）时，整段换成块级公式；否则按行内插进文字里
    const holder = img.parentElement
    const alone = !holder || holder.tagName !== 'P' || isOnlyParagraphContent(img, holder)
    if (display && alone) (holder && holder.tagName === 'P' ? holder : img).replaceWith(mathElement(latex, true, macros))
    else img.replaceWith(mathElement(latex, false, macros))
  })

  // 1) 独占一段的块级公式：<p>$$…$$</p> → <div data-math-block>
  root.querySelectorAll('p').forEach((p) => {
    if (p.querySelector('code, pre')) return
    const text = (p.textContent ?? '').trim()
    const m = BLOCK_RE.exec(text)
    if (m) p.replaceWith(mathElement(m[1].trim(), true, macros))
  })

  // 2) 行内公式
  const targets: Text[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node) {
    const el = (node as Text).parentElement
    if (el && !el.closest('code, pre, [data-math-inline], [data-math-block]')) {
      if (INLINE_RE.test((node as Text).data)) targets.push(node as Text)
    }
    node = walker.nextNode()
  }

  for (const t of targets) {
    const parts = t.data.split(/(\$[^$\n]+\$)/g)
    if (parts.length < 2) continue
    const frag = document.createDocumentFragment()
    for (const part of parts) {
      const m = /^\$([^$\n]+)\$$/.exec(part)
      // 和导入那条路保持一致：内容得"像公式"才算，免得把"落单的 $ 和 $ 不成对"变成假公式
      if (m && looksLikeLatex(m[1])) frag.appendChild(mathElement(m[1], false, macros))
      else if (part) frag.appendChild(document.createTextNode(part))
    }
    t.replaceWith(frag)
  }

  // 公式都认完了，这时再把被保护的 \$ 还原成普通字符
  restoreEscapedDollars(root)
  // 以及把"受保护的公式占位符"还原成数学节点
  restoreMathSpans(root, spans, macros)
}
