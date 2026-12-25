import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface PosterWorkItem {
  title: string
  likeCount: number
  favoriteCount: number
  typeLabel: string
}

export interface ZhihuPosterData {
  displayName: string
  headline?: string
  profileUrl?: string
  totalCount: number
  hasMore?: boolean
  totalLikes: number
  totalFavs: number
  topWorks: PosterWorkItem[]
}

interface Props {
  data: ZhihuPosterData
  onClose(): void
}

type PosterTheme = 'paper' | 'midnight' | 'zhihu'

const PALETTES: Record<
  PosterTheme,
  {
    label: string
    bg0: string
    bg1: string
    card: string
    cardBorder: string
    ink: string
    muted: string
    accent: string
    accentSoft: string
    rankBg: string
    rankFg: string
    tileBg: string
  }
> = {
  paper: {
    label: '纸墨浅色',
    bg0: '#f5f7fc',
    bg1: '#eaf0fb',
    card: '#ffffff',
    cardBorder: '#dce4f2',
    ink: '#182032',
    muted: '#5d687d',
    accent: '#0066ff',
    accentSoft: 'rgba(0, 102, 255, 0.10)',
    rankBg: 'rgba(0, 102, 255, 0.12)',
    rankFg: '#0052d9',
    tileBg: '#f6f8fd',
  },
  midnight: {
    label: '深海暗夜',
    bg0: '#0f131c',
    bg1: '#161e2e',
    card: '#1b2232',
    cardBorder: '#2a354d',
    ink: '#eef3ff',
    muted: '#99a6c2',
    accent: '#60a5fa',
    accentSoft: 'rgba(96, 165, 250, 0.16)',
    rankBg: 'rgba(59, 130, 246, 0.24)',
    rankFg: '#93c5fd',
    tileBg: '#141a27',
  },
  zhihu: {
    label: '知乎蓝调',
    bg0: '#0052d9',
    bg1: '#0a2a6b',
    card: 'rgba(255, 255, 255, 0.96)',
    cardBorder: 'rgba(255, 255, 255, 0.45)',
    ink: '#152036',
    muted: '#57647d',
    accent: '#0066ff',
    accentSoft: 'rgba(0, 102, 255, 0.11)',
    rankBg: 'rgba(0, 102, 255, 0.13)',
    rankFg: '#0050cc',
    tileBg: '#f3f7ff',
  },
}

function formatNum(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0'
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(Math.round(n))
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.closePath()
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (ctx.measureText(text.slice(0, mid) + '…').width <= maxWidth) lo = mid
    else hi = mid - 1
  }
  return text.slice(0, lo) + '…'
}

function drawPoster(canvas: HTMLCanvasElement, data: ZhihuPosterData, themeKey: PosterTheme, watermark: boolean) {
  const p = PALETTES[themeKey]
  const topWorks = data.topWorks.slice(0, 5)
  const W = 760
  const rowH = 56
  const H = 370 + Math.max(1, topWorks.length) * rowH + (watermark ? 54 : 30)
  const DPR = 2
  canvas.width = W * DPR
  canvas.height = H * DPR
  const ctx = canvas.getContext('2d')!
  ctx.scale(DPR, DPR)

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, p.bg0)
  bg.addColorStop(1, p.bg1)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  // Subtle decorative glow orbs
  const orb = ctx.createRadialGradient(W * 0.85, 60, 10, W * 0.85, 60, 260)
  orb.addColorStop(0, themeKey === 'zhihu' ? 'rgba(120, 195, 255, 0.32)' : p.accentSoft)
  orb.addColorStop(1, 'transparent')
  ctx.fillStyle = orb
  ctx.fillRect(0, 0, W, H)

  // Main surface card
  const pad = 34
  const cardX = pad
  const cardY = pad
  const cardW = W - pad * 2
  const cardH = H - pad * 2 - (watermark ? 28 : 0)
  ctx.save()
  ctx.shadowColor = themeKey === 'midnight' ? 'rgba(0,0,0,0.45)' : 'rgba(20,40,90,0.12)'
  ctx.shadowBlur = 28
  ctx.shadowOffsetY = 12
  roundRect(ctx, cardX, cardY, cardW, cardH, 24)
  ctx.fillStyle = p.card
  ctx.fill()
  ctx.restore()
  roundRect(ctx, cardX, cardY, cardW, cardH, 24)
  ctx.strokeStyle = p.cardBorder
  ctx.lineWidth = 1.5
  ctx.stroke()

  const innerX = cardX + 34
  const innerW = cardW - 68
  const fontBase = '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif'

  // Header: Blue Zhihu seal + Name + Headline
  const sealSize = 56
  const sealGrad = ctx.createLinearGradient(innerX, cardY + 34, innerX + sealSize, cardY + 34 + sealSize)
  sealGrad.addColorStop(0, '#1b7dff')
  sealGrad.addColorStop(1, '#0052d9')
  roundRect(ctx, innerX, cardY + 34, sealSize, sealSize, 16)
  ctx.fillStyle = sealGrad
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = `700 28px ${fontBase}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('知', innerX + sealSize / 2, cardY + 34 + sealSize / 2 + 1)

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = p.ink
  ctx.font = `700 26px ${fontBase}`
  ctx.fillText(truncateText(ctx, data.displayName || '知乎创作者', innerW - 190), innerX + 74, cardY + 60)

  // Badge pill on top right
  const badgeText = '知乎创作名片'
  ctx.font = `600 13px ${fontBase}`
  const bw = ctx.measureText(badgeText).width + 24
  roundRect(ctx, innerX + innerW - bw, cardY + 38, bw, 28, 14)
  ctx.fillStyle = p.accentSoft
  ctx.fill()
  ctx.fillStyle = p.accent
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(badgeText, innerX + innerW - bw / 2, cardY + 52)

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = p.muted
  ctx.font = `400 15px ${fontBase}`
  const bio = data.headline?.trim() || '在知乎持续记录思考与数理笔记'
  ctx.fillText(truncateText(ctx, bio, innerW - 78), innerX + 74, cardY + 86)

  // 3 KPI tiles
  const kpiY = cardY + 114
  const kpiGap = 14
  const kpiW = (innerW - kpiGap * 2) / 3
  const kpiH = 82
  const kpis = [
    { value: `${data.totalCount}${data.hasMore ? '+' : ''}`, label: '公开创作' },
    { value: formatNum(data.totalLikes), label: '累计获赞' },
    { value: formatNum(data.totalFavs), label: '累计收藏' },
  ]
  kpis.forEach((kpi, i) => {
    const kx = innerX + i * (kpiW + kpiGap)
    roundRect(ctx, kx, kpiY, kpiW, kpiH, 16)
    ctx.fillStyle = p.tileBg
    ctx.fill()
    ctx.strokeStyle = p.cardBorder
    ctx.lineWidth = 1
    ctx.stroke()

    ctx.textAlign = 'center'
    ctx.fillStyle = p.ink
    ctx.font = `700 28px ${fontBase}`
    ctx.fillText(kpi.value, kx + kpiW / 2, kpiY + 42)
    ctx.fillStyle = p.muted
    ctx.font = `500 13px ${fontBase}`
    ctx.fillText(kpi.label, kx + kpiW / 2, kpiY + 66)
  })

  // Top works section
  const secY = kpiY + kpiH + 34
  ctx.textAlign = 'left'
  ctx.fillStyle = p.muted
  ctx.font = `600 14px ${fontBase}`
  ctx.fillText('高赞代表作 TOP 5', innerX, secY)

  if (!topWorks.length) {
    ctx.fillStyle = p.muted
    ctx.font = `400 15px ${fontBase}`
    ctx.fillText('暂无公开知乎创作记录', innerX, secY + 34)
  } else {
    topWorks.forEach((work, i) => {
      const ry = secY + 16 + i * rowH
      roundRect(ctx, innerX, ry, innerW, 46, 12)
      ctx.fillStyle = p.tileBg
      ctx.fill()

      // Rank circle
      ctx.beginPath()
      ctx.arc(innerX + 24, ry + 23, 12, 0, Math.PI * 2)
      ctx.fillStyle = p.rankBg
      ctx.fill()
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = p.rankFg
      ctx.font = `700 13px ${fontBase}`
      ctx.fillText(String(i + 1), innerX + 24, ry + 24)

      // Title
      ctx.textAlign = 'left'
      ctx.fillStyle = p.ink
      ctx.font = `600 15px ${fontBase}`
      const metricText = `赞 ${formatNum(work.likeCount)}`
      const metricW = ctx.measureText(metricText).width + 24
      ctx.fillText(truncateText(ctx, work.title, innerW - 56 - metricW), innerX + 46, ry + 24)

      // Like count
      ctx.textAlign = 'right'
      ctx.fillStyle = p.accent
      ctx.font = `600 13.5px ${fontBase}`
      ctx.fillText(metricText, innerX + innerW - 14, ry + 24)
    })
  }

  // Footer inside card
  const footY = cardY + cardH - 22
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.fillStyle = p.muted
  ctx.font = `400 12.5px ${fontBase}`
  const now = new Date()
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const cleanUrl = data.profileUrl ? data.profileUrl.replace(/^https?:\/\//, '') : 'zhihu.com'
  ctx.fillText(truncateText(ctx, cleanUrl, innerW - 140), innerX, footY)
  ctx.textAlign = 'right'
  ctx.fillText(stamp, innerX + innerW, footY)

  // Optional outer watermark
  if (watermark) {
    ctx.textAlign = 'center'
    ctx.fillStyle = themeKey === 'zhihu' ? 'rgba(255,255,255,0.78)' : p.muted
    ctx.font = `500 12.5px ${fontBase}`
    ctx.fillText('Made with Dadealbit Markdown 编辑器 · dadealbit.xyz', W / 2, H - 14)
  }
}

export default function ZhihuPosterModal({ data, onClose }: Props) {
  const [theme, setTheme] = useState<PosterTheme>('paper')
  const [watermark, setWatermark] = useState(true)
  const [previewUrl, setPreviewUrl] = useState('')
  const [status, setStatus] = useState('')
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    drawPoster(canvas, data, theme, watermark)
    try {
      setPreviewUrl(canvas.toDataURL('image/png'))
    } catch {
      setPreviewUrl('')
    }
  }, [data, theme, watermark])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const downloadPng = () => {
    if (!previewUrl) return
    const safeName = (data.displayName || '知乎创作名片').replace(/[<>:"/\\|?*]+/g, '_').trim()
    const a = document.createElement('a')
    a.href = previewUrl
    a.download = `${safeName}-知乎创作名片.png`
    a.click()
    setStatus('已下载高清 PNG 创作名片。')
  }

  const copyPng = async () => {
    const canvas = canvasRef.current
    if (!canvas || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      setStatus('当前浏览器不支持直接复制图片，请点「下载高清 PNG」。')
      return
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) return
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setStatus('高清名片已复制到剪贴板，可直接粘贴到知乎想法或微信。')
    } catch {
      setStatus('剪贴板写入被拒绝，请点「下载高清 PNG」。')
    }
  }

  return createPortal(
    <div className="zh-modal-mask" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="zh-modal zh-zhihu-poster" role="dialog" aria-modal="true" aria-label="知乎创作名片导出" data-zhihu-poster-modal>
        <div className="zh-modal__head">
          <span>知乎创作名片海报</span>
          <button type="button" className="zh-modal__close" aria-label="关闭名片预览" onClick={onClose}>✕</button>
        </div>
        <div className="zh-modal__body zh-zhihu-poster__body">
          <div className="zh-zhihu-poster__controls">
            <div className="zh-zhihu-side__chips" role="group" aria-label="名片外观">
              {(Object.keys(PALETTES) as PosterTheme[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={theme === key}
                  className={`zh-zhihu-side__chip${theme === key ? ' is-active' : ''}`}
                  onClick={() => setTheme(key)}
                >
                  {PALETTES[key].label}
                </button>
              ))}
            </div>
            <label className="zh-zhihu-poster__toggle">
              <input type="checkbox" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />
              <span>底部附带 Dadealbit 署名</span>
            </label>
          </div>
          <canvas ref={canvasRef} hidden />
          {previewUrl && (
            <div className="zh-zhihu-poster__stage">
              <img src={previewUrl} alt="知乎创作名片预览" data-zhihu-poster-img />
            </div>
          )}
          {status && <p className="zh-zhihu-side__muted" role="status">{status}</p>}
        </div>
        <div className="zh-modal__footer">
          <button type="button" className="zh-btn-plain" onClick={onClose}>关闭</button>
          <button type="button" className="zh-btn-plain" onClick={() => void copyPng()}>复制图片</button>
          <button type="button" className="zh-btn-solid" data-zhihu-poster-download onClick={downloadPng}>下载高清 PNG</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
