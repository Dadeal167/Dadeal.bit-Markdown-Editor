import { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { useEscapeClose } from '../useEscapeClose'
import {
  CARD_THEMES,
  downloadBlobFile,
  downloadCardPages,
  renderDocumentCardImages,
  type CardExportOptions,
  type CardLayoutMode,
  type CardThemeId,
  type RenderedCardPage,
} from './exportCardImage'

interface Props {
  open: boolean
  editor: Editor | null
  title: string
  onClose(): void
}

export default function ExportCardModal({ open, editor, title, onClose }: Props) {
  const [mode, setMode] = useState<CardLayoutMode>('long')
  const [theme, setTheme] = useState<CardThemeId>('paper')
  const [scale, setScale] = useState<2 | 3>(2)
  const [watermark, setWatermark] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copyNotice, setCopyNotice] = useState('')
  const [copiedPage, setCopiedPage] = useState<number | null>(null)
  const [pages, setPages] = useState<RenderedCardPage[]>([])
  const seqRef = useRef(0)
  const copyTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  async function copyCardImage(page: RenderedCardPage) {
    setCopyNotice('')
    if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      setCopyNotice('当前浏览器环境不支持直接复制图片，请点击「下载 PNG」。')
      return
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': page.blob })])
      setCopiedPage(page.index)
      window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopiedPage(null), 1800)
    } catch {
      setCopyNotice('复制图片被浏览器拦截（离线 file:// 环境受限），请改用「下载 PNG」。')
    }
  }

  useEscapeClose(open && !busy, onClose)

  useEffect(() => {
    if (!open || !editor) return
    const seq = ++seqRef.current
    setBusy(true)
    setError('')
    const opts: CardExportOptions = { mode, theme, scale, watermark }
    void renderDocumentCardImages(editor, title, opts)
      .then((rendered) => {
        if (seq === seqRef.current) setPages(rendered)
      })
      .catch((err) => {
        if (seq === seqRef.current) {
          setPages([])
          setError(err instanceof Error ? err.message : '生成图片失败，请重试。')
        }
      })
      .finally(() => {
        if (seq === seqRef.current) setBusy(false)
      })
  }, [open, editor, title, mode, theme, scale, watermark])

  if (!open) return null

  return (
    <div
      className="zh-modal-mask"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div className="zh-modal zh-modal--card-export" role="dialog" aria-modal="true" aria-label="导出高清长图与知识卡片">
        <div className="zh-modal__head">
          <span>
            导出高清图片 / 知识卡片
            <span className="zh-modal__sub">纯本地矢量公式渲染，适合小红书、朋友圈、学习群分享</span>
          </span>
          <button type="button" className="zh-modal__close" onClick={onClose} disabled={busy} aria-label="关闭">
            ✕
          </button>
        </div>

        <div className="zh-modal__body">
          <div className="zh-card-controls">
            <div className="zh-card-group">
              <span className="zh-card-label">版式</span>
              <button
                type="button"
                className={mode === 'long' ? 'zh-pill zh-pill--primary' : 'zh-pill'}
                onClick={() => setMode('long')}
              >
                高清长图
              </button>
              <button
                type="button"
                className={mode === 'cards' ? 'zh-pill zh-pill--primary' : 'zh-pill'}
                onClick={() => setMode('cards')}
              >
                3:4 知识卡片（自动分页）
              </button>
            </div>

            <div className="zh-card-group">
              <span className="zh-card-label">配色</span>
              {CARD_THEMES.filter((t) => !t.season).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={theme === t.id ? 'zh-pill zh-pill--primary zh-card-theme-btn' : 'zh-pill zh-card-theme-btn'}
                  onClick={() => setTheme(t.id)}
                >
                  <span className="zh-card-swatch" style={{ background: t.swatch }} aria-hidden="true" />
                  {t.label}
                </button>
              ))}
            </div>

            <div className="zh-card-group">
              <span className="zh-card-label">四季</span>
              {CARD_THEMES.filter((t) => t.season).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={theme === t.id ? 'zh-pill zh-pill--primary zh-card-theme-btn' : 'zh-pill zh-card-theme-btn'}
                  onClick={() => setTheme(t.id)}
                >
                  <span className="zh-card-swatch" style={{ background: t.swatch }} aria-hidden="true" />
                  {t.label}
                </button>
              ))}
            </div>

            <div className="zh-card-group">
              <span className="zh-card-label">清晰度</span>
              <button
                type="button"
                className={scale === 2 ? 'zh-pill zh-pill--primary' : 'zh-pill'}
                onClick={() => setScale(2)}
              >
                2× 高清
              </button>
              <button
                type="button"
                className={scale === 3 ? 'zh-pill zh-pill--primary' : 'zh-pill'}
                onClick={() => setScale(3)}
              >
                3× 超清
              </button>
              <label className="zh-card-check">
                <input type="checkbox" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />
                <span>底部显示 dadealbit.xyz 标注</span>
              </label>
            </div>
          </div>

          {busy && <div className="zh-zhihu__phase">正在渲染矢量公式与高清卡片…</div>}
          {error && <div className="zh-zhihu__result zh-zhihu__result--bad">{error}</div>}
          {copyNotice && <div className="zh-zhihu__result zh-zhihu__result--bad" role="status">{copyNotice}</div>}

          {!busy && pages.length > 0 && (
            <div className="zh-card-preview-list">
              {pages.map((page) => (
                <figure key={page.index} className="zh-card-preview-item">
                  <img src={page.dataUrl} alt={`导出预览第 ${page.index} 页`} />
                  <figcaption>
                    <span>第 {page.index}/{pages.length} 张 · {page.width}×{page.height}px</span>
                    <div className="zh-card-preview-actions">
                      <button
                        type="button"
                        className="zh-zhihu__ext-btn"
                        onClick={() => void copyCardImage(page)}
                      >
                        {copiedPage === page.index ? '已复制 ✓' : '复制图片'}
                      </button>
                      <button
                        type="button"
                        className="zh-zhihu__ext-btn"
                        onClick={() => downloadBlobFile(page.blob, `${(title.trim() || '笔记').replace(/[\\/:*?"<>|]+/g, '_')}-${page.index}.png`)}
                      >
                        单张下载 PNG
                      </button>
                    </div>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </div>

        <div className="zh-modal__footer">
          <button type="button" className="zh-btn-plain" onClick={onClose} disabled={busy}>
            关闭
          </button>
          {pages.length === 1 && (
            <button
              type="button"
              className="zh-btn-plain"
              disabled={busy}
              onClick={() => void copyCardImage(pages[0])}
            >
              {copiedPage === pages[0].index ? '已复制图片 ✓' : '复制图片'}
            </button>
          )}
          <button
            type="button"
            className="zh-btn-solid"
            disabled={busy || pages.length === 0}
            onClick={() => void downloadCardPages(pages, title, mode)}
          >
            {pages.length > 1 ? `打包下载全部 ${pages.length} 张（ZIP）` : '下载高清 PNG'}
          </button>
        </div>
      </div>
    </div>
  )
}
