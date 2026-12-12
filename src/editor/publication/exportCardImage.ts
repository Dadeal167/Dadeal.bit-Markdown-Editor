import type { Editor } from '@tiptap/core'
import { buildExportBody } from '../editorActions'
import { exportDiagrams } from '../mermaidDiagrams'
import { ensureMathJaxSvg, renderTexToStandaloneSvg } from './mathjaxSvg'

export type CardThemeId = 'paper' | 'academic' | 'parchment' | 'night' | 'spring' | 'summer' | 'autumn' | 'winter'
export type CardLayoutMode = 'long' | 'cards'

export interface CardExportOptions {
  mode: CardLayoutMode
  theme: CardThemeId
  scale: 2 | 3
  watermark: boolean
}

export interface RenderedCardPage {
  index: number
  width: number
  height: number
  blob: Blob
  dataUrl: string
}

interface CardThemeSpec {
  id: CardThemeId
  label: string
  swatch: string
  season?: boolean
  outerBg: string
  cardBg: string
  cardBorder: string
  ink: string
  heading: string
  muted: string
  accent: string
  quoteBg: string
  codeBg: string
  codeBorder: string
  tableHeadBg: string
  tableBorder: string
}

export const CARD_THEMES: CardThemeSpec[] = [
  {
    id: 'paper',
    label: '雅白纸感',
    swatch: '#eef2f8',
    outerBg: '#eef2f8',
    cardBg: '#ffffff',
    cardBorder: '#dce4f2',
    ink: '#242938',
    heading: '#121826',
    muted: '#64748b',
    accent: '#3158d7',
    quoteBg: '#f4f7ff',
    codeBg: '#f6f8fa',
    codeBorder: '#e2e8f0',
    tableHeadBg: '#f3f6fc',
    tableBorder: '#d9e1f2',
  },
  {
    id: 'academic',
    label: '学术蓝调',
    swatch: '#bfd3ff',
    outerBg: '#dbe7ff',
    cardBg: '#fcfdff',
    cardBorder: '#bfd3ff',
    ink: '#1e293b',
    heading: '#172554',
    muted: '#475569',
    accent: '#2563eb',
    quoteBg: '#eff6ff',
    codeBg: '#f1f5f9',
    codeBorder: '#cbd5e1',
    tableHeadBg: '#e8f0fe',
    tableBorder: '#c5d7fb',
  },
  {
    id: 'parchment',
    label: '暖羊皮纸',
    swatch: '#e8d7bc',
    outerBg: '#ece2cf',
    cardBg: '#fdf9f0',
    cardBorder: '#dfd1b6',
    ink: '#31271c',
    heading: '#1f160d',
    muted: '#786652',
    accent: '#b45309',
    quoteBg: '#f7eedc',
    codeBg: '#f5ecdc',
    codeBorder: '#e1d2b8',
    tableHeadBg: '#f3e7d1',
    tableBorder: '#dccaa9',
  },
  {
    id: 'night',
    label: '暗夜极客',
    swatch: '#1c2740',
    outerBg: '#090d16',
    cardBg: '#141b2d',
    cardBorder: '#26334d',
    ink: '#dbe4f5',
    heading: '#f8fafc',
    muted: '#8da0c4',
    accent: '#60a5fa',
    quoteBg: '#1b2640',
    codeBg: '#0f1626',
    codeBorder: '#26334d',
    tableHeadBg: '#1b2640',
    tableBorder: '#2a3956',
  },
  {
    id: 'spring',
    label: '春 · 樱粉',
    swatch: '#F8C8DA',
    season: true,
    outerBg: 'linear-gradient(155deg, #F8C8DA 0%, #FFF9F6 100%)',
    cardBg: '#FFF9F6',
    cardBorder: '#F2BFD2',
    ink: '#35232e',
    heading: '#4a1d35',
    muted: '#7c5167',
    accent: '#862c55',
    quoteBg: '#FDF0F4',
    codeBg: '#FBF1F4',
    codeBorder: '#F0D0DC',
    tableHeadBg: '#FCEAF0',
    tableBorder: '#ECC5D4',
  },
  {
    id: 'summer',
    label: '夏 · 薄荷',
    swatch: '#A8DFD0',
    season: true,
    outerBg: 'linear-gradient(155deg, #A8DFD0 0%, #EAF8FF 100%)',
    cardBg: '#F5FCFF',
    cardBorder: '#A8DFD0',
    ink: '#1c3531',
    heading: '#103e36',
    muted: '#416e66',
    accent: '#185a4e',
    quoteBg: '#E6F7F2',
    codeBg: '#EBF6F5',
    codeBorder: '#BEE3D9',
    tableHeadBg: '#E2F4EF',
    tableBorder: '#B4DDD1',
  },
  {
    id: 'autumn',
    label: '秋 · 暖杏',
    swatch: '#F5CAA9',
    season: true,
    outerBg: 'linear-gradient(155deg, #F5CAA9 0%, #FFF4E5 100%)',
    cardBg: '#FFF9F0',
    cardBorder: '#EDBE9A',
    ink: '#39261b',
    heading: '#4d230d',
    muted: '#7d563f',
    accent: '#663115',
    quoteBg: '#FDF0DF',
    codeBg: '#FAF0E2',
    codeBorder: '#ECCAA8',
    tableHeadBg: '#FBEAD5',
    tableBorder: '#E7C29E',
  },
  {
    id: 'winter',
    label: '冬 · 冰蓝',
    swatch: '#C9DDF3',
    season: true,
    outerBg: 'linear-gradient(155deg, #C9DDF3 0%, #F8FBFF 100%)',
    cardBg: '#F8FBFF',
    cardBorder: '#BFD5EE',
    ink: '#1f2e40',
    heading: '#173352',
    muted: '#4d6988',
    accent: '#254e79',
    quoteBg: '#ECF4FC',
    codeBg: '#EFF5FC',
    codeBorder: '#C9DDF3',
    tableHeadBg: '#E7F0FA',
    tableBorder: '#C0D6EE',
  },
]

const FONT_STACK = '-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif'
const MONO_STACK = '"SFMono-Regular",Consolas,Menlo,monospace'

function themeById(id: CardThemeId): CardThemeSpec {
  return CARD_THEMES.find((t) => t.id === id) ?? CARD_THEMES[0]
}

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function fetchImageAsDataUrl(url: string): Promise<string | null> {
  if (url.startsWith('data:image/')) return url
  if (!/^https?:\/\//i.test(url)) return null
  try {
    const resp = await fetch(url, { mode: 'cors', credentials: 'omit' })
    if (!resp.ok) return null
    const blob = await resp.blob()
    const dataUrl = await blobToDataUrl(blob)
    return dataUrl.startsWith('data:image/') ? dataUrl : null
  } catch {
    return null
  }
}

/** 仅用于导出副本：把超大原图等比压缩到卡片所需分辨率，缩小 SVG 体积并避免内存/画布超限 */
async function optimizeCardImageDataUrl(dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith('data:image/') || dataUrl.startsWith('data:image/svg+xml') || dataUrl.length <= 160_000) {
    return dataUrl
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('decode failed'))
      el.src = dataUrl
    })
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!(w > 0 && h > 0)) return dataUrl
    const maxW = 1280
    const maxH = 1920
    const ratio = Math.min(1, maxW / w, maxH / h)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * ratio))
    canvas.height = Math.max(1, Math.round(h * ratio))
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const jpeg = canvas.toDataURL('image/jpeg', 0.86)
    return jpeg.length > 0 && jpeg.length < dataUrl.length ? jpeg : dataUrl
  } catch {
    return dataUrl
  }
}

async function waitForImages(root: ParentNode): Promise<void> {
  const imgs = [...root.querySelectorAll('img')]
  if (!imgs.length) return
  await Promise.all(
    imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve()
      return img.decode().catch(() => undefined)
    }),
  )
}

function cardStyleCss(t: CardThemeSpec): string {
  return `
    * { box-sizing: border-box; }
    .db-card-root { font-family: ${FONT_STACK}; color: ${t.ink}; font-size: 15px; line-height: 1.75; word-break: break-word; }
    .db-card-title { margin: 0 0 16px; font-size: 23px; font-weight: 700; line-height: 1.38; color: ${t.heading}; letter-spacing: -0.01em; }
    .db-card-bar { width: 38px; height: 3.5px; border-radius: 99px; background: ${t.accent}; margin: 0 0 16px; }
    .db-card-body h1 { margin: 18px 0 10px; font-size: 20px; font-weight: 700; line-height: 1.4; color: ${t.heading}; }
    .db-card-body h2 { margin: 16px 0 8px; font-size: 17.5px; font-weight: 700; line-height: 1.45; color: ${t.heading}; border-left: 3.5px solid ${t.accent}; padding-left: 9px; }
    .db-card-body h3, .db-card-body h4 { margin: 14px 0 8px; font-size: 15.5px; font-weight: 700; color: ${t.heading}; }
    .db-card-body p { margin: 0 0 12px; }
    .db-card-body ul, .db-card-body ol { margin: 0 0 12px; padding-left: 22px; }
    .db-card-body li { margin: 3px 0; }
    .db-card-body li[data-task-checked] { list-style: none; }
    .db-card-body .zh-task-mark { color: ${t.accent}; }
    .db-card-body blockquote { margin: 12px 0; padding: 10px 14px; border-left: 3.5px solid ${t.accent}; background: ${t.quoteBg}; border-radius: 0 8px 8px 0; color: ${t.muted}; }
    .db-card-body blockquote p:last-child { margin-bottom: 0; }
    .db-card-body .zh-alert-caption { margin-bottom: 4px; }
    .db-card-body .zh-alert-caption strong { color: ${t.accent}; }
    .db-card-body pre { margin: 12px 0; padding: 11px 13px; background: ${t.codeBg}; border: 1px solid ${t.codeBorder}; border-radius: 8px; font-family: ${MONO_STACK}; font-size: 12.5px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; overflow: hidden; }
    .db-card-body code { font-family: ${MONO_STACK}; font-size: 13px; background: ${t.codeBg}; border: 1px solid ${t.codeBorder}; padding: 1px 5px; border-radius: 4px; }
    .db-card-body pre code { border: none; padding: 0; background: transparent; font-size: 12.5px; }
    .db-card-body table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13.5px; }
    .db-card-body th { border: 1px solid ${t.tableBorder}; background: ${t.tableHeadBg}; color: ${t.heading}; padding: 7px 9px; text-align: left; font-weight: 700; }
    .db-card-body td { border: 1px solid ${t.tableBorder}; padding: 7px 9px; text-align: left; }
    .db-card-body img { max-width: 100%; height: auto; display: block; margin: 10px auto; border-radius: 6px; }
    .db-card-body hr { border: none; border-top: 1px solid ${t.cardBorder}; margin: 16px 0; }
    .db-card-body strong { color: ${t.heading}; font-weight: 700; }
    .db-card-body a { color: ${t.accent}; text-decoration: underline; }
    .db-math-block { text-align: center; margin: 12px 0; overflow: hidden; line-height: normal; }
    .db-math-inline { display: inline-block; vertical-align: middle; margin: 0 2px; line-height: normal; }
    .db-card-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 18px; padding-top: 10px; border-top: 1px solid ${t.cardBorder}; font-size: 11.5px; color: ${t.muted}; }
  `
}

async function prepareBodyBlocks(editor: Editor, theme: CardThemeSpec): Promise<HTMLElement[]> {
  const projected = await exportDiagrams(buildExportBody(editor, 'zhihu'), 'docx')
  const tpl = document.createElement('template')
  tpl.innerHTML = projected.html

  // 1. 将所有公式转为自包含纯矢量 SVG（彻底避免 foreignObject 外链字体丢失）
  const formulaNodes = [...tpl.content.querySelectorAll('[data-latex]')]
  if (formulaNodes.length > 0) {
    let mj: Awaited<ReturnType<typeof ensureMathJaxSvg>> | null = null
    try {
      mj = await ensureMathJaxSvg()
    } catch {
      mj = null
    }
    for (const node of formulaNodes) {
      const latex = (node.getAttribute('data-latex') ?? node.textContent ?? '').trim()
      if (!latex) continue
      const display = node.hasAttribute('data-math-block') || node.tagName === 'DIV'
      const svgMarkup = mj ? renderTexToStandaloneSvg(mj, latex, display, theme.ink) : ''
      const box = document.createElement(display ? 'div' : 'span')
      box.className = display ? 'db-math-block' : 'db-math-inline'
      if (svgMarkup) {
        box.innerHTML = svgMarkup
      } else {
        const code = document.createElement('code')
        code.textContent = latex
        box.appendChild(code)
      }
      node.replaceWith(box)
    }
  }

  // 2. 把外部图片转成 data URI，并对超大嵌入图做导出副本压缩，防止 canvas 污染或 SVG 体积爆炸
  for (const img of [...tpl.content.querySelectorAll('img')]) {
    if (img.closest('svg')) continue
    img.removeAttribute('srcset')
    img.removeAttribute('loading')
    const src = img.getAttribute('src') || ''
    const dataUrl = src.startsWith('data:image/') ? src : await fetchImageAsDataUrl(src)
    if (dataUrl && dataUrl.startsWith('data:image/')) {
      img.setAttribute('src', await optimizeCardImageDataUrl(dataUrl))
    } else {
      const note = document.createElement('div')
      note.style.cssText = `padding:8px 10px;border:1px dashed ${theme.cardBorder};border-radius:6px;font-size:12px;color:${theme.muted};text-align:center;margin:8px 0;`
      note.textContent = `〔外链图片${img.alt ? ` · ${img.alt}` : ''}〕`
      img.replaceWith(note)
    }
  }

  // 3. 拆分顶层块节点以便精准分页与测量
  const blocks: HTMLElement[] = []
  for (const child of [...tpl.content.childNodes]) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      blocks.push(child as HTMLElement)
    } else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
      const p = document.createElement('p')
      p.textContent = child.textContent.trim()
      blocks.push(p)
    }
  }
  return blocks
}

async function renderMarkupToPng(
  innerXhtml: string,
  css: string,
  width: number,
  height: number,
  scale: 2 | 3,
): Promise<{ blob: Blob; dataUrl: string; pixelWidth: number; pixelHeight: number }> {
  const safeHeight = Math.max(120, Math.min(24000, Math.ceil(height)))
  const safeXhtml = innerXhtml.replace(/&nbsp;/g, '&#160;')
  const svgDoc = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${safeHeight}" viewBox="0 0 ${width} ${safeHeight}">
  <foreignObject width="100%" height="100%" x="0" y="0">
    <div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${safeHeight}px;margin:0;padding:0;overflow:hidden;">
      <style><![CDATA[${css}]]></style>
      ${safeXhtml}
    </div>
  </foreignObject>
</svg>`

  const loadSvgImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('卡片图像渲染失败（SVG foreignObject 解码异常）'))
      el.src = src
    })

  // 关键：Chromium/Edge 对 blob: URL 的 SVG foreignObject 绘制到 Canvas 会触发 Tainted canvas 报错，
  // 必须始终使用 data:image/svg+xml;base64,...（通过原生 FileReader 编码，无大小限制且永不污染画布）。
  const svgDataUrl = await blobToDataUrl(new Blob([svgDoc], { type: 'image/svg+xml;charset=utf-8' }))
  const img = await loadSvgImage(svgDataUrl)

  const maxCanvasHeight = 16000
  const effectiveScale = safeHeight * scale > maxCanvasHeight ? Math.max(1, maxCanvasHeight / safeHeight) : scale
  const pixelWidth = Math.max(1, Math.round(width * effectiveScale))
  const pixelHeight = Math.max(1, Math.round(safeHeight * effectiveScale))

  const canvas = document.createElement('canvas')
  canvas.width = pixelWidth
  canvas.height = pixelHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 Canvas 2D 渲染')
  ctx.scale(effectiveScale, effectiveScale)
  ctx.drawImage(img, 0, 0, width, safeHeight)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('生成 PNG 失败，文章过长时建议改用「3:4 知识卡片」分页导出'))), 'image/png')
  })
  const dataUrl = await blobToDataUrl(blob)
  return { blob, dataUrl, pixelWidth, pixelHeight }
}

function serializeToXhtml(el: Element): string {
  return new XMLSerializer().serializeToString(el)
}

function buildPageContainer(
  theme: CardThemeSpec,
  width: number,
  minHeight: number | null,
  title: string | null,
  blocks: HTMLElement[],
  pageNo: number,
  totalPages: number,
  watermark: boolean,
): HTMLElement {
  const outer = document.createElement('div')
  outer.className = 'db-card-root'
  outer.style.cssText = `width:${width}px;${minHeight ? `min-height:${minHeight}px;` : ''}padding:22px;background:${theme.outerBg};display:flex;flex-direction:column;`

  const card = document.createElement('div')
  card.style.cssText = `flex:1;background:${theme.cardBg};border:1px solid ${theme.cardBorder};border-radius:16px;padding:28px 30px 22px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 8px 24px rgba(15,23,42,0.06);`

  const top = document.createElement('div')
  if (title) {
    const h = document.createElement('div')
    h.className = 'db-card-title'
    h.textContent = title
    const bar = document.createElement('div')
    bar.className = 'db-card-bar'
    top.appendChild(h)
    top.appendChild(bar)
  }
  const body = document.createElement('div')
  body.className = 'db-card-body'
  for (const b of blocks) body.appendChild(b.cloneNode(true))
  top.appendChild(body)
  card.appendChild(top)

  if (watermark || totalPages > 1) {
    const foot = document.createElement('div')
    foot.className = 'db-card-foot'
    const left = document.createElement('span')
    left.textContent = watermark ? '由 dadealbit.xyz 排版生成' : ''
    const right = document.createElement('span')
    right.textContent = totalPages > 1 ? `${pageNo} / ${totalPages}` : ''
    foot.appendChild(left)
    foot.appendChild(right)
    card.appendChild(foot)
  }

  outer.appendChild(card)
  return outer
}

/** 渲染高清长图或 3:4 自动分页知识卡片 PNG */
export async function renderDocumentCardImages(
  editor: Editor,
  title: string,
  options: CardExportOptions,
): Promise<RenderedCardPage[]> {
  const theme = themeById(options.theme)
  const blocks = await prepareBodyBlocks(editor, theme)
  if (!blocks.length) throw new Error('正文为空，请先输入内容后再导出图片。')

  const cleanTitle = title.trim() || '未命名笔记'
  const css = cardStyleCss(theme)

  // 使用离屏测量容器拿到精确排版高度（不切裂任何段落/公式/图片）
  const stage = document.createElement('div')
  stage.style.cssText = 'position:fixed;left:-99999px;top:0;pointer-events:none;visibility:hidden;z-index:-1;'
  const styleEl = document.createElement('style')
  styleEl.textContent = css
  stage.appendChild(styleEl)
  document.body.appendChild(stage)

  try {
    if (options.mode === 'long') {
      const width = 640
      const pageEl = buildPageContainer(theme, width, null, cleanTitle, blocks, 1, 1, options.watermark)
      stage.appendChild(pageEl)
      await waitForImages(pageEl)
      const measuredHeight = Math.max(320, Math.ceil(pageEl.getBoundingClientRect().height))
      const xhtml = serializeToXhtml(pageEl)
      const { blob, dataUrl, pixelWidth, pixelHeight } = await renderMarkupToPng(xhtml, css, width, measuredHeight, options.scale)
      return [{ index: 1, width: pixelWidth, height: pixelHeight, blob, dataUrl }]
    }

    // 3:4 知识卡片模式（540 × 720 逻辑像素 -> 2× 为 1080 × 1440，3× 为 1620 × 2160）
    const cardW = 540
    const cardH = 720
    const innerContentW = cardW - 44 - 60 // outer padding 22*2 + card padding 30*2
    const headerBudget = 92
    const footerBudget = options.watermark ? 48 : 36
    const maxBodyHFirst = cardH - 44 - 50 - headerBudget - footerBudget
    const maxBodyHNext = cardH - 44 - 50 - footerBudget

    const probe = document.createElement('div')
    probe.className = 'db-card-root db-card-body'
    probe.style.cssText = `width:${innerContentW}px;`
    stage.appendChild(probe)

    const groups: HTMLElement[][] = []
    let current: HTMLElement[] = []
    let currentH = 0

    for (const block of blocks) {
      probe.innerHTML = ''
      probe.appendChild(block.cloneNode(true))
      await waitForImages(probe)
      const bh = Math.ceil(probe.getBoundingClientRect().height) + 12
      const limit = groups.length === 0 ? maxBodyHFirst : maxBodyHNext
      if (current.length > 0 && currentH + bh > limit) {
        groups.push(current)
        current = [block]
        currentH = bh
      } else {
        current.push(block)
        currentH += bh
      }
    }
    if (current.length) groups.push(current)

    const pages: RenderedCardPage[] = []
    for (let i = 0; i < groups.length; i++) {
      const pageEl = buildPageContainer(
        theme,
        cardW,
        cardH,
        i === 0 ? cleanTitle : null,
        groups[i],
        i + 1,
        groups.length,
        options.watermark,
      )
      stage.appendChild(pageEl)
      await waitForImages(pageEl)
      const actualH = Math.max(cardH, Math.ceil(pageEl.getBoundingClientRect().height))
      const xhtml = serializeToXhtml(pageEl)
      pageEl.remove()
      const { blob, dataUrl, pixelWidth, pixelHeight } = await renderMarkupToPng(xhtml, css, cardW, actualH, options.scale)
      pages.push({
        index: i + 1,
        width: pixelWidth,
        height: pixelHeight,
        blob,
        dataUrl,
      })
    }
    return pages
  } finally {
    stage.remove()
    void escapeXmlText
  }
}

function safeFileStem(title: string): string {
  const clean = title.trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60)
  return clean || 'Dadealbit-笔记'
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export async function downloadCardPages(pages: RenderedCardPage[], title: string, mode: CardLayoutMode): Promise<void> {
  const stem = safeFileStem(title)
  if (pages.length === 1) {
    downloadBlobFile(pages[0].blob, `${stem}${mode === 'long' ? '-长图' : '-卡片'}.png`)
    return
  }
  const files: Record<string, Uint8Array> = {}
  for (const page of pages) {
    const buf = await page.blob.arrayBuffer()
    files[`${stem}-卡片-${String(page.index).padStart(2, '0')}.png`] = new Uint8Array(buf)
  }
  const { zipSync } = await import('fflate')
  const zipped = zipSync(files, { level: 0 })
  const zipBytes = new Uint8Array(zipped.byteLength)
  zipBytes.set(zipped)
  downloadBlobFile(new Blob([zipBytes], { type: 'application/zip' }), `${stem}-知识卡片(${pages.length}张).zip`)
}
