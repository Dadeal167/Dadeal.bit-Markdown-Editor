import { mergeAttributes } from '@tiptap/core'
import { Image } from '@tiptap/extension-image'
import { decodePlotTitle } from '../plots/plotState'
import { decodeArtworkTitle } from '../artwork/artworkTransfer'
import { decodeObjectCaption, figureMarker, objectId } from './objectMarkup'

/**
 * 图片对齐：怎么写进 Markdown（**这是这套做法的关键，别随手改**）
 *
 * 需求：每张图单独设「左 / 居中 / 居右」。难点只有一个 —— 文档是**存成 Markdown** 的
 * （IndexedDB 里存的是 `md` 字段），所以对齐信息必须能从 `.md` 里读回来，
 * 否则"设好居中、刷新一下又变回左边"。
 *
 * 两条路，选了后者：
 *   · HTML 标签形态 `<img src="…" data-align="center">`：语义最正，但那是**给 Markdown
 *     引入一种新写法**，要同时照顾公式保护、表格转义、知乎导出好几条路 —— 正是历史上
 *     最容易出鬼的地方（图片/公式被 Markdown 解析器搅坏就是这么来的）。
 *   · 标准 Markdown 图片语法里的 **title 槽位**（`![alt](src "=c")`）：合法 Markdown，
 *     走的是**已有的**解析与序列化代码（title 本来就读写得好好的），不引入新形态。
 *     代价：别的软件里悬停会把这串哨兵当提示文字显示出来（纯观感问题；
 *     本项目没有让用户编辑 title 的入口，所以不会跟真实标题打架）。
 *
 * 哨兵格式（title 槽位）：
 *   `=c` / `=r`            对齐（居中 / 居右），左对齐不写
 *   `=|说明文字`           图片下面那行**居中说明**
 *   `=c|说明文字`          对齐 + 说明同时有
 *   `=c 真实标题`          老写法（空格分隔）仍然当"标题"处理，不显示成说明 —— 向后兼容
 */
const ALIGN_CENTER = '=c'
const ALIGN_RIGHT = '=r'
const LOCAL_ASSET = /^\[dadealbit-asset:([^\]\s]+)\](?: )?/
const PLOT = /^\[dadealbit-plot:([^\]\s]+)\](?: )?/

const ARTWORK = /^\[dadealbit-artwork:([^\]\s]+)\](?: )?/

function readImageTitle(value: string | null) {
  let title = value ?? ''
  let source = ''
  const marker = LOCAL_ASSET.exec(title)
  if (marker) {
    try {
      source = decodeURIComponent(marker[1])
      title = title.slice(marker[0].length)
    } catch { /* 保留原有标题 */ }
  }
  const figure = __BUILD_MODE__ === 'effect' ? figureMarker.exec(title) : null
  const id = objectId(figure?.[1], 'fig')
  if (figure && id) title = title.slice(figure[0].length)
  const plot = PLOT.exec(title)
  if (plot) title = title.slice(plot[0].length)
  const artwork = ARTWORK.exec(title)
  return {
    source, title: artwork ? title.slice(artwork[0].length) : title, plot: plot?.[1], artwork: artwork?.[1], id,
    caption: figure && id ? decodeObjectCaption(figure[2]) : undefined,
  }
}

export type ImageAlign = 'left' | 'center' | 'right'
export type ImageWidthPreset = 40 | 65 | 85 | 100

export function normalizeImageWidth(raw: unknown): 40 | 65 | 85 | null {
  const n = Number(raw)
  return n === 40 || n === 65 || n === 85 ? n : null
}

/** 从 title 里拆出"对齐 + 宽度档位 + 真实标题 + 图片说明" */
export function decodeImageTitle(raw: string | null | undefined): {
  align: ImageAlign
  width: 40 | 65 | 85 | null
  title: string
  caption: string
} {
  const t = String(raw ?? '')
  if (!t.startsWith('=')) return { align: 'left', width: null, title: t, caption: '' }
  let rest = t.slice(1)
  let align: ImageAlign = 'left'
  if (rest.startsWith('c')) {
    align = 'center'
    rest = rest.slice(1)
  } else if (rest.startsWith('r')) {
    align = 'right'
    rest = rest.slice(1)
  }
  let width: 40 | 65 | 85 | null = null
  const widthMatch = /^w(40|65|85)(?=$|\s|\|)/.exec(rest)
  if (widthMatch) {
    width = Number(widthMatch[1]) as 40 | 65 | 85
    rest = rest.slice(widthMatch[0].length)
  }
  /* `|` 后面是**说明文字**（显示在图下面） */
  if (rest.startsWith('|')) return { align, width, title: '', caption: rest.slice(1) }
  /* 空标记（`=` / `=c` / `=cw65`）或老的"空格 + 标题"写法 */
  return { align, width, title: rest.replace(/^\s+/, ''), caption: '' }
}

/** 拼回 title（左对齐、满宽且没有说明时返回空串 = 不写 title，老文档逐字节不变） */
export function encodeImageTitle(align: ImageAlign, title: string, caption = '', width: number | null = null): string {
  const w = normalizeImageWidth(width)
  const alignCode = align === 'center' ? ALIGN_CENTER : align === 'right' ? ALIGN_RIGHT : '='
  const marker = w ? `${alignCode}w${w}` : alignCode
  const body = String(title ?? '')
  const cap = String(caption ?? '').trim()
  if (cap) return `${marker}|${cap}`
  if (body) return marker === '=' ? body : `${marker} ${body}`
  return marker === '=' ? '' : marker
}

/** 居中的内联样式（编辑器里、导出的 HTML / PDF 里都用它，三处一致） */
function alignStyle(align: ImageAlign, width: 40 | 65 | 85 | null = null): string | null {
  const parts: string[] = []
  if (align === 'center') parts.push('display:block;margin-left:auto;margin-right:auto')
  else if (align === 'right') parts.push('display:block;margin-left:auto')
  if (width) parts.push(`width:${width}%`)
  return parts.length ? parts.join(';') : null
}

function imageElement(el: HTMLElement): HTMLElement {
  return el.tagName === 'FIGURE' ? el.querySelector(':scope > img') ?? el : el
}

/**
 * 图片节点：修两个实测踩到的坑（别改回去）
 *
 * 1) 数字 alt 会把"存盘"整个搞崩
 *    Tiptap 解析 HTML 属性时有一层自动转换（@tiptap/core 的 fromString）：值长得像数字
 *    就变成 number。于是 `<img alt="18">`（知乎公式标记里到处都是这种，比如"第 18 题"）
 *    解析后 alt 是**数字** 18；而 markdown 序列化器对 alt 调 .replace() 直接抛
 *    `TypeError: e.replace is not a function` —— 结果是整篇文档存不下来、也导不出去。
 *    实测：用户那篇 166 个公式的文章导入后就是这个状态。
 *    这里给 alt/title 自己写 parseHTML（Tiptap 只在"没写 parseHTML"时才做那层转换），
 *    拿到的永远是字符串。
 *
 * 2) 兜底：序列化时一律按字符串处理
 *    就算以后有别的路径塞进来非字符串属性（粘贴、脚本、旧文档），也不会再让存盘炸掉。
 */
export const SafeImage = Image.extend({
  parseHTML() {
    const image = this.parent?.() ?? []
    if (__BUILD_MODE__ !== 'effect') return image
    return [{
      tag: 'figure.zh-figure',
      getAttrs: (el) => {
        const img = imageElement(el)
        const src = img.getAttribute('src')
        if (!src || (!this.options.allowBase64 && src.startsWith('data:'))) return false
        return { src, width: img.getAttribute('width'), height: img.getAttribute('height') }
      },
    }, ...image]
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      alt: { default: null, parseHTML: (el: HTMLElement) => imageElement(el).getAttribute('alt') },
      /* title 里可能藏着对齐/说明哨兵：解析时就拆干净，节点里存的是**真实标题** */
      title: {
        default: null,
        parseHTML: (el: HTMLElement) => decodeImageTitle(readImageTitle(imageElement(el).getAttribute('title')).title).title || null,
      },
      localAsset: {
        default: '',
        rendered: false,
        parseHTML: (el: HTMLElement) => readImageTitle(imageElement(el).getAttribute('title')).source,
      },
      artworkProject: {
        default: null,
        rendered: false,
        parseHTML: (el: HTMLElement) => decodeArtworkTitle(readImageTitle(imageElement(el).getAttribute('title')).artwork) ?? null,
      },
      plotState: {
        default: '',
        rendered: false,
        parseHTML: (el: HTMLElement) => decodePlotTitle(readImageTitle(imageElement(el).getAttribute('title')).plot),
      },
      ...(__BUILD_MODE__ === 'effect' ? { objectId: {
        default: '',
        rendered: false,
        parseHTML: (el: HTMLElement) => objectId(el.closest('figure')?.getAttribute('data-dadealbit-object'), 'fig') ||
          readImageTitle(imageElement(el).getAttribute('title')).id,
      } } : {}),
      align: {
        default: 'left' as ImageAlign,
        /* 两条来源都要认：`data-align`（我们导出的 HTML 再粘回来）和 title 哨兵（Markdown 存盘） */
        parseHTML: (el: HTMLElement) => {
          const raw = el.getAttribute('data-align') ?? el.closest('figure')?.getAttribute('data-align')
          if (raw === 'center' || raw === 'right' || raw === 'left') return raw as ImageAlign
          return decodeImageTitle(readImageTitle(imageElement(el).getAttribute('title')).title).align
        },
        /* 左对齐（默认）**什么属性都不加** —— 保证老文档、老导出逐字节不变 */
        renderHTML: (attrs: Record<string, unknown>) => {
          const align = (attrs.align ?? 'left') as ImageAlign
          return align === 'left' ? {} : { 'data-align': align }
        },
      },
      displayWidth: {
        default: null as 40 | 65 | 85 | null,
        parseHTML: (el: HTMLElement) => {
          const raw = el.getAttribute('data-width') ?? el.closest('figure')?.getAttribute('data-width')
          const fromAttr = normalizeImageWidth(raw)
          if (fromAttr) return fromAttr
          return decodeImageTitle(readImageTitle(imageElement(el).getAttribute('title')).title).width
        },
        renderHTML: (attrs: Record<string, unknown>) => {
          const width = normalizeImageWidth(attrs.displayWidth)
          return width ? { 'data-width': String(width) } : {}
        },
      },
      /* 图片下面那行**居中说明**（用户："说明的文字就放在图片下面居中"）。
         存的地方还是 Markdown 的 title 槽位（`=|说明文字`），所以刷新、换电脑、
         导出 HTML / PDF 都跟着走；留空时**什么都不写**，老文档逐字节不变。 */
      caption: {
        default: '',
        parseHTML: (el: HTMLElement) => {
          /* 我们导出的 HTML 是 <figure><img><figcaption>说明</figcaption></figure> */
          const stored = readImageTitle(imageElement(el).getAttribute('title'))
          const figure = el.closest('figure')
          if (__BUILD_MODE__ === 'effect' && figure?.hasAttribute('data-dadealbit-object')) {
            return figure.getAttribute('data-caption') ?? ''
          }
          const fromFigure = figure?.querySelector('figcaption')?.textContent
          if (fromFigure != null) return fromFigure.trim()
          return stored.caption ?? decodeImageTitle(stored.title).caption
        },
      },
    }
  },

  /**
   * DOM 结构：没说明就是一张光图（和以前一模一样）；有说明才包一层 `<figure>`，
   * 图下面跟一个 `<figcaption>`（说明）。
   *
   * 为什么不把说明画成"正文里的一段文字"：那样它会变成文档内容 —— 用户一删就没了、
   * 存进 .md 也会混进正文。挂在图片节点自己身上，它才是"这张图的说明"。
   */
  renderHTML({ node, HTMLAttributes }) {
    const caption = String((node.attrs as Record<string, unknown>).caption ?? '').trim()
    const align = ((node.attrs as Record<string, unknown>).align ?? 'left') as ImageAlign
    const displayWidth = normalizeImageWidth((node.attrs as Record<string, unknown>).displayWidth)
    const boxStyle = alignStyle(align, displayWidth)
    const id = objectId(node.attrs.objectId, 'fig')
    const attrs = { ...(HTMLAttributes as Record<string, unknown>) }
    delete attrs.caption
    if (boxStyle) attrs.style = boxStyle
    if (!caption && !id) return ['img', mergeAttributes(this.options.HTMLAttributes, attrs)]
    /* 对齐与宽度样式挪到 figure 上：说明跟着图一起居中/靠右并保持同宽 */
    const { style, 'data-align': dataAlign, 'data-width': dataWidth, ...imgAttrs } = attrs
    const figAttrs: Record<string, unknown> = { class: 'zh-figure' }
    if (id) {
      figAttrs['data-dadealbit-object'] = id
      figAttrs['data-caption'] = caption
    }
    if (dataAlign) figAttrs['data-align'] = dataAlign
    if (dataWidth) figAttrs['data-width'] = dataWidth
    if (style) figAttrs.style = style
    return [
      'figure',
      figAttrs,
      ['img', mergeAttributes(this.options.HTMLAttributes, imgAttrs)],
      ['figcaption', { class: id ? 'zh-caption zh-object-caption' : 'zh-caption' }, caption],
    ]
  },

  addStorage() {
    const parent = (this.parent?.() ?? {}) as { markdown?: Record<string, unknown> }
    return {
      ...parent,
      markdown: {
        ...(parent.markdown ?? {}),
        // 和 prosemirror-markdown 的默认实现保持一致，只是把属性强制成字符串再拼
        serialize(
          state: {
            write: (s: string) => void
            esc: (s: string) => string
            closeBlock?: (n: unknown) => void
            inTable?: boolean
          },
          node: { attrs: Record<string, unknown> },
        ) {
          const src = String(node.attrs.src ?? '')
          const alt = node.attrs.alt == null ? '' : String(node.attrs.alt)
          const title = node.attrs.title == null ? '' : String(node.attrs.title)
          const caption = node.attrs.caption == null ? '' : String(node.attrs.caption)
          const width = normalizeImageWidth(node.attrs.displayWidth)
          /* 对齐 + 宽度 + 说明都写进 title 槽位（左对齐、满宽且无说明 = 不写，老文档逐字节不变） */
          const properties = encodeImageTitle((node.attrs.align ?? 'left') as ImageAlign, title, caption, width)
          const source = String(node.attrs.localAsset ?? '')
          const marker = source ? `[dadealbit-asset:${encodeURIComponent(source)}]` : ''
          const id = objectId(node.attrs.objectId, 'fig')
          const figure = id ? `[dadealbit-figure:${id}:${encodeURIComponent(caption)}]` : ''
          const plotState = String(node.attrs.plotState ?? '')
          const plot = plotState ? `[dadealbit-plot:${encodeURIComponent(plotState)}]` : ''
          const alignment = id ? encodeImageTitle((node.attrs.align ?? 'left') as ImageAlign, title, '', width) : properties
          const artwork = node.attrs.artworkProject
            ? '[dadealbit-artwork:' + encodeURIComponent(JSON.stringify(node.attrs.artworkProject)) + ']' : ''
          const outTitle = [marker, figure, plot, artwork, alignment].filter(Boolean).join(' ')
          const escapedTitle = outTitle.replace(/["\\]/g, '\\$&')
          state.write(
            `![${state.esc(alt)}](${src.replace(/[()]/g, '\\$&')}${escapedTitle ? ` "${escapedTitle}"` : ''})`,
          )
          // 块级图片后面必须空一行，否则会被粘到下一个块上。
          // 实测（用户文件）：图片后面紧跟的引用会变成 `![](图)> 引用…`，
          // 那个 `>` 就不再是引用了，整段显示成一行乱码。
          // 表格单元格里不能这么做（会切坏表格）。
          if (!state.inTable) state.closeBlock?.(node)
        },
      },
    }
  },
})
