import type { Editor } from '@tiptap/core'
import { DOMSerializer } from '@tiptap/pm/model'
import { ensureMathJaxSvg, renderTexToStandaloneSvg } from './mathjaxSvg'

export interface RenderedSnippetPng {
  blob: Blob
  dataUrl: string
  width: number
  height: number
}

const FONT_STACK = '-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif'
const MONO_STACK = '"SFMono-Regular",Consolas,Menlo,monospace'

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('无法生成 PNG 图片。'))
    }, 'image/png')
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片栅格化失败。'))
    img.src = src
  })
}

function parseSvgSize(svgEl: SVGSVGElement): { width: number; height: number } {
  const vb = svgEl.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
  if (vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    // MathJax uses ~1000 units per em; clamp to readable pixel scale (~26px per em)
    const widthEx = parseFloat(svgEl.getAttribute('width') || '')
    const heightEx = parseFloat(svgEl.getAttribute('height') || '')
    if (Number.isFinite(widthEx) && Number.isFinite(heightEx) && widthEx > 0 && heightEx > 0) {
      const pxPerUnit = svgEl.getAttribute('width')?.endsWith('ex') ? 11.5 : 22
      return {
        width: Math.max(24, Math.min(1800, Math.round(widthEx * pxPerUnit))),
        height: Math.max(20, Math.min(1200, Math.round(heightEx * pxPerUnit))),
      }
    }
    const aspect = vb[3] / vb[2]
    const w = Math.max(40, Math.min(1200, Math.round(vb[2] / 38)))
    return { width: w, height: Math.max(24, Math.round(w * aspect)) }
  }
  return { width: 320, height: 80 }
}

function renderTextFallbackCanvas(text: string, dark: boolean, transparent: boolean, scale: number): HTMLCanvasElement {
  const padX = 28
  const padY = 20
  const probe = document.createElement('canvas').getContext('2d')!
  const font = `600 22px ${MONO_STACK}`
  probe.font = font
  const lines = text.split('\n').slice(0, 12)
  const textW = Math.max(120, Math.min(960, Math.max(...lines.map((l) => probe.measureText(l).width))))
  const lineH = 34
  const w = Math.ceil(textW + padX * 2)
  const h = Math.ceil(lines.length * lineH + padY * 2)
  const canvas = document.createElement('canvas')
  canvas.width = w * scale
  canvas.height = h * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  if (!transparent) {
    ctx.fillStyle = dark ? '#161b26' : '#ffffff'
    ctx.beginPath()
    ctx.roundRect(0, 0, w, h, 14)
    ctx.fill()
  }
  ctx.font = font
  ctx.fillStyle = dark ? '#eef2ff' : '#182032'
  ctx.textBaseline = 'middle'
  lines.forEach((line, idx) => {
    ctx.fillText(line, padX, padY + idx * lineH + lineH / 2, w - padX * 2)
  })
  return canvas
}

/**
 * 将单个 LaTeX 公式渲染为 3× 高清透明 PNG（基于 MathJax 自包含纯矢量 SVG 栅格化，离线时平滑回退）
 */
export async function renderFormulaToPng(
  latex: string,
  display: boolean,
  opts: { scale?: number; dark?: boolean; transparent?: boolean } = {},
): Promise<RenderedSnippetPng> {
  const clean = latex.trim()
  if (!clean) throw new Error('公式内容为空。')
  const scale = opts.scale ?? 3
  const dark = opts.dark ?? false
  const transparent = opts.transparent ?? true
  const ink = dark ? '#f1f5ff' : '#161d2d'

  let svgMarkup = ''
  try {
    const mj = await ensureMathJaxSvg()
    svgMarkup = renderTexToStandaloneSvg(mj, clean, display, ink)
  } catch {
    svgMarkup = ''
  }

  if (svgMarkup) {
    const tpl = document.createElement('template')
    tpl.innerHTML = svgMarkup
    const svgEl = tpl.content.querySelector('svg')
    if (svgEl) {
      const { width, height } = parseSvgSize(svgEl)
      svgEl.setAttribute('width', `${width}px`)
      svgEl.setAttribute('height', `${height}px`)
      svgEl.style.color = ink
      const serialized = new XMLSerializer().serializeToString(svgEl)
      const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`
      try {
        const img = await loadImage(svgDataUrl)
        const padX = display ? 28 : 18
        const padY = display ? 22 : 14
        const outW = width + padX * 2
        const outH = height + padY * 2
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(outW * scale)
        canvas.height = Math.round(outH * scale)
        const ctx = canvas.getContext('2d')!
        ctx.scale(scale, scale)
        if (!transparent) {
          ctx.fillStyle = dark ? '#161b26' : '#ffffff'
          ctx.beginPath()
          ctx.roundRect(0, 0, outW, outH, 14)
          ctx.fill()
        }
        ctx.drawImage(img, padX, padY, width, height)
        const blob = await canvasToPngBlob(canvas)
        return { blob, dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height }
      } catch {
        // fall through to clean text fallback
      }
    }
  }

  const fallback = renderTextFallbackCanvas(clean, dark, transparent, scale)
  const blob = await canvasToPngBlob(fallback)
  return { blob, dataUrl: fallback.toDataURL('image/png'), width: fallback.width, height: fallback.height }
}

/**
 * 将编辑器当前选区（正文、公式、列表、代码、引用）渲染为 2× 高清 PNG 卡片
 */
export async function renderSelectionToPng(
  editor: Editor,
  opts: { scale?: number; dark?: boolean } = {},
): Promise<RenderedSnippetPng> {
  const { selection } = editor.state
  if (selection.empty) throw new Error('请先选中需要转成图片的内容。')
  const scale = opts.scale ?? 2
  const dark = opts.dark ?? document.documentElement.dataset.theme === 'dark'
  const ink = dark ? '#e5eaf5' : '#1f2937'
  const muted = dark ? '#98a6c0' : '#64748b'
  const cardBg = dark ? '#171c28' : '#ffffff'
  const border = dark ? '#2c364d' : '#dce4f2'
  const accent = dark ? '#60a5fa' : '#0066ff'
  const codeBg = dark ? '#202736' : '#f4f6fa'

  const fragment = DOMSerializer.fromSchema(editor.schema).serializeFragment(selection.content().content)
  const holder = document.createElement('div')
  holder.appendChild(fragment)

  // Convert any inline/block LaTeX nodes inside selection to standalone vector SVG
  const formulaNodes = [...holder.querySelectorAll('[data-latex]')]
  if (formulaNodes.length > 0) {
    let mj: Awaited<ReturnType<typeof ensureMathJaxSvg>> | null = null
    try { mj = await ensureMathJaxSvg() } catch { mj = null }
    for (const node of formulaNodes) {
      const latex = (node.getAttribute('data-latex') || node.textContent || '').trim()
      if (!latex) continue
      const display = node.hasAttribute('data-math-block') || node.tagName === 'DIV'
      const svgMarkup = mj ? renderTexToStandaloneSvg(mj, latex, display, ink) : ''
      const box = document.createElement(display ? 'div' : 'span')
      box.className = display ? 'db-snip-math-block' : 'db-snip-math-inline'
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

  // Strip external non-data images cleanly so canvas never taints
  for (const img of [...holder.querySelectorAll('img')]) {
    const src = img.getAttribute('src') || ''
    if (!src.startsWith('data:image/')) {
      const placeholder = document.createElement('span')
      placeholder.textContent = `[图片${img.alt ? `: ${img.alt}` : ''}]`
      img.replaceWith(placeholder)
    }
  }

  // Measure rendered box offscreen
  const cardWidth = 640
  const css = `
    * { box-sizing: border-box; }
    .db-snip-card {
      width: ${cardWidth}px;
      padding: 24px 28px 20px;
      border-radius: 16px;
      border: 1.5px solid ${border};
      background: ${cardBg};
      color: ${ink};
      font-family: ${FONT_STACK};
      font-size: 16px;
      line-height: 1.72;
      word-break: break-word;
    }
    .db-snip-card p { margin: 0 0 10px; }
    .db-snip-card p:last-child { margin-bottom: 0; }
    .db-snip-card h1, .db-snip-card h2, .db-snip-card h3 { margin: 0 0 10px; line-height: 1.38; font-weight: 700; }
    .db-snip-card h1 { font-size: 22px; }
    .db-snip-card h2 { font-size: 19px; border-left: 3.5px solid ${accent}; padding-left: 10px; }
    .db-snip-card h3 { font-size: 16.5px; }
    .db-snip-card blockquote { margin: 10px 0; padding: 8px 12px; border-left: 3px solid ${accent}; background: ${codeBg}; border-radius: 0 8px 8px 0; color: ${muted}; }
    .db-snip-card code { font-family: ${MONO_STACK}; font-size: 13.5px; background: ${codeBg}; padding: 1px 5px; border-radius: 4px; }
    .db-snip-card pre { margin: 10px 0; padding: 10px 12px; background: ${codeBg}; border-radius: 8px; white-space: pre-wrap; font-family: ${MONO_STACK}; font-size: 13px; }
    .db-snip-card pre code { background: transparent; padding: 0; }
    .db-snip-card ul, .db-snip-card ol { margin: 0 0 10px; padding-left: 22px; }
    .db-snip-card mark { padding: 0 3px; border-radius: 3px; }
    .db-snip-math-block { text-align: center; margin: 12px 0; }
    .db-snip-math-inline { display: inline-block; vertical-align: middle; margin: 0 2px; }
    .db-snip-foot { margin-top: 14px; padding-top: 8px; border-top: 1px solid ${border}; display: flex; justify-content: space-between; font-size: 11.5px; color: ${muted}; }
  `

  const measurer = document.createElement('div')
  measurer.style.cssText = 'position:fixed;left:-99999px;top:0;visibility:hidden;pointer-events:none'
  const styleEl = document.createElement('style')
  styleEl.textContent = css
  const cardEl = document.createElement('div')
  cardEl.className = 'db-snip-card'
  cardEl.innerHTML = `${holder.innerHTML}<div class="db-snip-foot"><span>Dadealbit 笔记片段</span><span>dadealbit.xyz</span></div>`
  measurer.append(styleEl, cardEl)
  document.body.append(measurer)
  const measuredH = Math.max(88, Math.min(2600, Math.ceil(cardEl.getBoundingClientRect().height)))
  measurer.remove()

  const pad = 16
  const totalW = cardWidth + pad * 2
  const totalH = measuredH + pad * 2
  const xhtml = new XMLSerializer().serializeToString(cardEl)
  const svgDoc = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">
    <foreignObject x="${pad}" y="${pad}" width="${cardWidth}" height="${measuredH}">
      <div xmlns="http://www.w3.org/1999/xhtml"><style>${css}</style>${xhtml}</div>
    </foreignObject>
  </svg>`

  try {
    const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgDoc)}`)
    const canvas = document.createElement('canvas')
    canvas.width = totalW * scale
    canvas.height = totalH * scale
    const ctx = canvas.getContext('2d')!
    ctx.scale(scale, scale)
    ctx.drawImage(img, 0, 0, totalW, totalH)
    const blob = await canvasToPngBlob(canvas)
    return { blob, dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height }
  } catch {
    const plain = editor.state.doc.textBetween(selection.from, selection.to, '\n').trim() || '选区片段'
    const fallback = renderTextFallbackCanvas(plain, dark, false, scale)
    const blob = await canvasToPngBlob(fallback)
    return { blob, dataUrl: fallback.toDataURL('image/png'), width: fallback.width, height: fallback.height }
  }
}

export async function copyPngOrDownload(blob: Blob, filename: string): Promise<'copied' | 'downloaded'> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      return 'copied'
    } catch {
      // fall back to download
    }
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename.endsWith('.png') ? filename : `${filename}.png`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
  return 'downloaded'
}
