import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import * as actions from './editorActions'

interface Props {
  editor: Editor | null
  onEditPlot?(at: number): void
  onEditArtwork?(at: number): void
}

interface MenuTarget {
  /**
   * 被点的那张图在文档里的位置（点的时候算好，之后只认这个数字）。
   *
   * ⚠️ 别再存 DOM 元素本身（踩过）：加说明会把图片的 DOM 从 `<img>` 变成
   * `<figure><img>…</figure>`，节点 DOM 被重建，存下来的那个 `<img>` 立刻脱离文档 ——
   * 表现是"输入第一个字，菜单就自己关了"（用户："说明文字没法改"）。
   * 位置（`at`）不会因为改属性而变，所以每次用位置重新解析元素才是稳的。
   */
  at: number
  align: 'left' | 'center' | 'right'
  width: actions.ImageWidthValue
  caption: string
  left: number
  top: number
}

interface LightboxImage {
  src: string
  alt: string
  caption: string
  naturalWidth: number
  naturalHeight: number
}

/** 菜单打开时给图片加的高亮类名（样式在 index.css） */
const TARGET_CLASS = 'zh-img--target'

/**
 * 点到一张图片时，图片上方（放不下就下方）浮出一排图片操作：
 * 「左 / 居中 / 居右」+「图片说明」输入框（说明显示在图下面、居中）。
 *
 * 为什么要有它：图片的对齐和说明以前都没法设 —— 插进去就贴着左、光秃秃一张图。
 * 现在每张图单独设，设置跟着文档走（存在 Markdown 的 title 槽位里，见 SafeImage.ts），
 * 刷新、换电脑、导出 HTML / PDF 都一样。
 *
 * ⚠️ 为什么不按"选中的图片节点"来做（别改回去）：ProseMirror 是**按点击坐标**找最近的
 * 光标位置的，真鼠标点在图片上，选区会落到**旁边段落里的文字位置**上
 * （实测：点 400×300 的图片，selection 是 TextSelection、from 落在上一段；
 * 图片越细长越容易点偏）。试过在 handleClick 里强行设 NodeSelection，PM 随后的处理
 * 还会把它改回去。所以改成**以被点的那个元素为准**：点的时候立刻记下"哪张图、在哪个位置"，
 * 之后定位和改属性都只用这份记录 —— 跟 PM 的选区语义完全解耦。
 */
export default function ImageMenu({ editor, onEditPlot, onEditArtwork }: Props) {
  const [target, setTarget] = useState<MenuTarget | null>(null)
  const [lightbox, setLightbox] = useState<LightboxImage | null>(null)
  const [lightboxZoom, setLightboxZoom] = useState(1)
  /* 说明输入框里的草稿：跟着图片位置走（换一张图就换成那张图的说明） */
  const [draft, setDraft] = useState('')
  const draftFor = useRef<number | null>(null)
  const last = useRef<MenuTarget | null>(null)
  const marked = useRef<HTMLImageElement | null>(null)

  useEffect(() => {
    setLightboxZoom(1)
    if (!lightbox) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setLightbox(null)
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        setLightboxZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        setLightboxZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))
      } else if (event.key === '0') {
        event.preventDefault()
        setLightboxZoom(1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [lightbox])

  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom

    /**
     * 按**位置**把这张图当前的 DOM 找出来。
     *
     * ⚠️ 必须每次重新解析，不能存元素（踩过）：加/去说明会把图片的 DOM 在
     * `<img>` 与 `<figure><img><figcaption></figure>` 之间切换、节点 DOM 被重建，
     * 存下来的旧 `<img>` 会立刻脱离文档 —— 而"脱离文档"看起来就跟"图片被删了"一样，
     * 于是菜单自己关掉（表现：输入第一个字菜单就消失，说明改不下去）。
     */
    const imgAt = (at: number): HTMLImageElement | null => {
      try {
        const node = editor.view.nodeDOM(at)
        if (!(node instanceof HTMLElement)) return null
        if (node.tagName === 'IMG') return node as HTMLImageElement
        return node.querySelector('img')
      } catch {
        return null
      }
    }

    /** 从被点的 <img> 反查它在文档里的位置（带说明的图外面包了 figure，位置从 figure 上取） */
    const posOf = (el: HTMLElement): number | null => {
      for (const node of [el, el.parentElement]) {
        if (!node) continue
        try {
          const at = editor.view.posAtDOM(node, 0)
          if (actions.imageAlignAt(editor, at)) return at
        } catch {
          /* 试下一个 */
        }
      }
      return null
    }

    /** 记下"点到哪张图"，并顺手把它高亮出来 */
    const onClick = (event: MouseEvent) => {
      const el = (event.target as HTMLElement | null)?.closest?.('img')
      if (!el || !dom.contains(el)) {
        setTarget(null)
        return
      }
      const at = posOf(el as HTMLElement)
      if (at == null) {
        setTarget(null)
        return
      }
      const align = actions.imageAlignAt(editor, at)
      if (!align) {
        setTarget(null)
        return
      }
      const rect = el.getBoundingClientRect()
      const caption = actions.imageCaptionAt(editor, at) ?? ''
      const width = actions.imageWidthAt(editor, at) ?? 100
      if (draftFor.current !== at) {
        draftFor.current = at
        setDraft(caption)
      }
      setTarget({
        at,
        align,
        width,
        caption,
        left: Math.min(Math.max(rect.left, 12), Math.max(12, window.innerWidth - 560)),
        top: rect.top > 72 ? rect.top - 46 : rect.bottom + 8,
      })
    }

    const openLightboxFor = (img: HTMLImageElement, at: number) => {
      const node = editor.state.doc.nodeAt(at)
      const src = img.currentSrc || img.getAttribute('src') || String(node?.attrs.src ?? '')
      if (!src) return
      setLightbox({
        src,
        alt: String(node?.attrs.alt ?? img.alt ?? ''),
        caption: actions.imageCaptionAt(editor, at) ?? '',
        naturalWidth: img.naturalWidth || 0,
        naturalHeight: img.naturalHeight || 0,
      })
      setTarget(null)
    }

    const editGraphic = (at: number) => {
      const image = editor.state.doc.nodeAt(at)
      if (image?.type.name !== 'image') return false
      const edit = image.attrs.artworkProject ? onEditArtwork : image.attrs.plotState ? onEditPlot : undefined
      if (!edit) return false
      edit(at)
      setTarget(null)
      return true
    }

    const onDoubleClick = (event: MouseEvent) => {
      const image = (event.target as HTMLElement | null)?.closest?.('img')
      const at = image && dom.contains(image) ? posOf(image) : null
      if (at === null) return
      if (editGraphic(at)) {
        event.preventDefault()
      } else if (image instanceof HTMLImageElement) {
        event.preventDefault()
        openLightboxFor(image, at)
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.isComposing) return
      const { selection } = editor.state
      if (!(selection instanceof NodeSelection) || !editGraphic(selection.from)) return
      event.preventDefault()
      event.stopPropagation()
    }

    /** 位置会变（滚动 / 缩放 / 窗口大小 / 改说明导致 DOM 重建）—— 按位置重新量一次 */
    const reposition = () => {
      const cur = last.current
      if (!cur) return
      /* 图片可能被删掉/挪走：位置上的节点不再（或不再是那张）图片就收起菜单 */
      const align = actions.imageAlignAt(editor, cur.at)
      const img = align ? imgAt(cur.at) : null
      if (!align || !img) {
        setTarget(null)
        return
      }
      const rect = img.getBoundingClientRect()
      const next: MenuTarget = {
        ...cur,
        align,
        width: actions.imageWidthAt(editor, cur.at) ?? 100,
        caption: actions.imageCaptionAt(editor, cur.at) ?? '',
        left: Math.min(Math.max(rect.left, 12), Math.max(12, window.innerWidth - 560)),
        top: rect.top > 72 ? rect.top - 46 : rect.bottom + 8,
      }
      if (
        !last.current ||
        last.current.left !== next.left ||
        last.current.top !== next.top ||
        last.current.align !== next.align ||
        last.current.width !== next.width ||
        last.current.caption !== next.caption
      ) {
        setTarget(next)
      }
    }

    dom.addEventListener('click', onClick)
    dom.addEventListener('dblclick', onDoubleClick)
    dom.addEventListener('keydown', onKeyDown, true)
    editor.on('transaction', reposition)
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      dom.removeEventListener('click', onClick)
      dom.removeEventListener('dblclick', onDoubleClick)
      dom.removeEventListener('keydown', onKeyDown, true)
      editor.off('transaction', reposition)
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [editor, onEditPlot, onEditArtwork])

  /* 记住当前目标（给 reposition 用），并给图片加/摘高亮。
     高亮也按位置解析 —— 因为改说明会让 DOM 重建，旧元素上的类会跟着被丢掉。 */
  useEffect(() => {
    last.current = target
    if (!editor || !target) {
      if (marked.current) marked.current.classList.remove(TARGET_CLASS)
      marked.current = null
      return
    }
    let img: HTMLImageElement | null = null
    try {
      const node = editor.view.nodeDOM(target.at)
      img = node instanceof HTMLElement ? (node.tagName === 'IMG' ? (node as HTMLImageElement) : node.querySelector('img')) : null
    } catch {
      img = null
    }
    if (marked.current && marked.current !== img) marked.current.classList.remove(TARGET_CLASS)
    if (img) img.classList.add(TARGET_CLASS)
    marked.current = img
    return () => {
      img?.classList.remove(TARGET_CLASS)
    }
  }, [target, editor])

  const downloadLightboxImage = () => {
    if (!lightbox) return
    const mimeMatch = lightbox.src.match(/^data:image\/([a-z0-9+.-]+);/i)
    const rawExt = mimeMatch ? mimeMatch[1].toLowerCase().replace('jpeg', 'jpg').replace('svg+xml', 'svg') : ''
    const urlExt = !rawExt ? (lightbox.src.split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? 'png') : rawExt
    const ext = urlExt || 'png'
    const baseName = (lightbox.caption || lightbox.alt || 'image')
      .replace(/\.[^.]{1,5}$/, '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
      .trim() || 'image'
    const link = document.createElement('a')
    link.href = lightbox.src
    link.download = `${baseName}.${ext}`
    link.rel = 'noopener'
    link.click()
  }

  const lightboxPortal = lightbox ? createPortal(
    <div
      className="zh-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="查看原图"
      onClick={(event) => { if (event.target === event.currentTarget) setLightbox(null) }}
      onWheel={(event) => {
        event.preventDefault()
        const step = event.deltaY < 0 ? 0.2 : -0.2
        setLightboxZoom((z) => Math.max(0.5, Math.min(3, Math.round((z + step) * 100) / 100)))
      }}
    >
      <div className="zh-lightbox__card">
        <button type="button" className="zh-lightbox__close" aria-label="关闭原图预览" onClick={() => setLightbox(null)}>✕</button>
        <div className="zh-lightbox__stage">
          <img
            className="zh-lightbox__img"
            src={lightbox.src}
            alt={lightbox.alt}
            style={lightboxZoom === 1 ? undefined : { transform: `scale(${lightboxZoom})`, transformOrigin: 'center center' }}
          />
        </div>
        <div className="zh-lightbox__meta">
          {(lightbox.caption || lightbox.alt) && <span className="zh-lightbox__caption">{lightbox.caption || lightbox.alt}</span>}
          {lightbox.naturalWidth > 0 && lightbox.naturalHeight > 0 && (
            <span className="zh-lightbox__size">{lightbox.naturalWidth} × {lightbox.naturalHeight}</span>
          )}
          <div className="zh-lightbox__tools" role="group" aria-label="原图缩放与下载">
            <button
              type="button"
              className="zh-lightbox__btn"
              aria-label="缩小"
              disabled={lightboxZoom <= 0.5}
              onClick={() => setLightboxZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
            >
              −
            </button>
            <button
              type="button"
              className="zh-lightbox__btn zh-lightbox__zoom"
              title="点击重置 100%（滚轮或 ± 键可缩放）"
              onClick={() => setLightboxZoom(1)}
            >
              {Math.round(lightboxZoom * 100)}%
            </button>
            <button
              type="button"
              className="zh-lightbox__btn"
              aria-label="放大"
              disabled={lightboxZoom >= 3}
              onClick={() => setLightboxZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
            >
              +
            </button>
            <button
              type="button"
              className="zh-lightbox__btn"
              title="下载原图到本地"
              onClick={downloadLightboxImage}
            >
              下载原图
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  ) : null

  if (!editor || !target) return lightboxPortal
  const image = target.at < editor.state.doc.content.size ? editor.state.doc.nodeAt(target.at) : null
  const editGraphic = image?.attrs.artworkProject ? onEditArtwork : image?.attrs.plotState ? onEditPlot : undefined

  const buttons: { key: MenuTarget['align']; label: string; title: string }[] = [
    { key: 'left', label: '左', title: '靠左（默认，跟文字一起排）' },
    { key: 'center', label: '居中', title: '居中显示（单独占一行）' },
    { key: 'right', label: '居右', title: '靠右显示（单独占一行）' },
  ]
  const widths: { value: actions.ImageWidthValue; label: string; title: string }[] = [
    { value: 40, label: '40%', title: '小图（占正文宽 40%）' },
    { value: 65, label: '65%', title: '中图（占正文宽 65%）' },
    { value: 85, label: '85%', title: '大图（占正文宽 85%）' },
    { value: 100, label: '100%', title: '满宽（默认自适应）' },
  ]

  const openCurrentLightbox = () => {
    const img = marked.current
    const src = img?.currentSrc || img?.getAttribute('src') || String(image?.attrs.src ?? '')
    if (!src) return
    setLightbox({
      src,
      alt: String(image?.attrs.alt ?? img?.alt ?? ''),
      caption: target.caption,
      naturalWidth: img?.naturalWidth || 0,
      naturalHeight: img?.naturalHeight || 0,
    })
    setTarget(null)
  }

  return <>
    <div
      className={editGraphic ? 'zh-imgmenu zh-imgmenu--plot' : 'zh-imgmenu'}
      style={{ left: target.left, top: target.top }}
      /* 点按钮时不丢编辑器里的选区 —— 但**不能连输入框一起挡**：
         在容器上统一 preventDefault，输入框就拿不到焦点（用户："说明文字没法改"，
         点进去光标根本不出现）。实测踩过：这条 bug 我自己的套件没抓到，因为那里用
         `fill()` 直接赋值、绕过了鼠标焦点；现在套件里补了"真点进去 + 真打字"那条。 */
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest('input')) return
        e.preventDefault()
      }}
    >
      {editGraphic && <button type="button" className="zh-imgmenu__btn zh-imgmenu__plot"
        onClick={() => { editGraphic(target.at); setTarget(null) }}>编辑图形</button>}
      <button type="button" className="zh-imgmenu__btn" title="放大查看原图（普通图片也可双击）"
        onClick={openCurrentLightbox}>放大</button>
      <span className="zh-imgmenu__label">位置</span>
      {buttons.map((b) => (
        <button
          key={b.key}
          type="button"
          className={`zh-imgmenu__btn${target.align === b.key ? ' zh-imgmenu__btn--active' : ''}`}
          title={b.title}
          onClick={() => {
            actions.setImageAlign(editor, target.at, b.key)
            setTarget({ ...target, align: b.key })
          }}
        >
          {b.label}
        </button>
      ))}
      <span className="zh-imgmenu__label">宽度</span>
      {widths.map((w) => (
        <button
          key={w.value}
          type="button"
          className={`zh-imgmenu__btn${target.width === w.value ? ' zh-imgmenu__btn--active' : ''}`}
          title={w.title}
          onClick={() => {
            actions.setImageWidth(editor, target.at, w.value)
            setTarget({ ...target, width: w.value })
          }}
        >
          {w.label}
        </button>
      ))}
      <span className="zh-imgmenu__label zh-imgmenu__label--caption">说明</span>
      <input
        className="zh-imgmenu__input"
        type="text"
        value={draft}
        placeholder="图下面居中显示（可留空）"
        title="图片说明：显示在这张图下面、居中。留空就不显示。"
        onChange={(e) => {
          /* 边打边改：只动 caption 这一个属性，序列化有防抖，逐键不卡 */
          setDraft(e.target.value)
          actions.setImageCaption(editor, target.at, e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
        }}
      />
      {draft ? (
        <button
          type="button"
          className="zh-imgmenu__btn"
          title="清掉这张图的说明"
          onClick={() => {
            setDraft('')
            actions.setImageCaption(editor, target.at, '')
            setTarget({ ...target, caption: '' })
          }}
        >
          ✕
        </button>
      ) : null}
    </div>
    {lightboxPortal}
  </>
}
