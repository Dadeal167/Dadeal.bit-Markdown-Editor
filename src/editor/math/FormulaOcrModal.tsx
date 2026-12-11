import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { renderKatex } from '../tiptap/MathNode'
import { useEscapeClose } from '../useEscapeClose'
import {
  OCR_PROVIDER_PRESETS,
  loadFormulaOcrConfig,
  normalizeOcrImageDataUrl,
  presetFor,
  recognizeFormulaFromImage,
  saveFormulaOcrConfig,
  type FormulaOcrConfig,
  type OcrProviderId,
} from './formulaOcr'

interface Props {
  open: boolean
  initialImage?: Blob | null
  onClose(): void
  onApply(latex: string, mode: 'fill' | 'inline' | 'block'): void
}

export default function FormulaOcrModal({ open, initialImage, onClose, onApply }: Props) {
  const [config, setConfig] = useState<FormulaOcrConfig>(() => loadFormulaOcrConfig())
  const [settingsOpen, setSettingsOpen] = useState(() => !loadFormulaOcrConfig().apiKey && loadFormulaOcrConfig().provider !== 'custom')
  const [imageUrl, setImageUrl] = useState('')
  const [latex, setLatex] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEscapeClose(open && !busy, onClose)

  const runRecognize = useCallback(async (dataUrl: string, currentConfig: FormulaOcrConfig) => {
    if (!dataUrl) return
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      saveFormulaOcrConfig(currentConfig)
      const recognized = await recognizeFormulaFromImage(dataUrl, currentConfig, ctrl.signal)
      if (!ctrl.signal.aborted) setLatex(recognized)
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setError(err instanceof Error ? err.message : '识别失败，请检查配置或网络后重试。')
      }
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null
      setBusy(false)
    }
  }, [])

  const ingestFile = useCallback(async (file: Blob, autoRun: boolean) => {
    setError('')
    setCopied(false)
    try {
      const normalized = await normalizeOcrImageDataUrl(file)
      setImageUrl(normalized)
      if (autoRun && (config.apiKey.trim() || config.provider === 'custom')) {
        void runRecognize(normalized, config)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法读取这张图片。')
    }
  }, [config, runRecognize])

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      return
    }
    setError('')
    setCopied(false)
    if (initialImage) {
      void ingestFile(initialImage, true)
    }
  }, [open, initialImage, ingestFile])

  useEffect(() => {
    if (!open) return
    const onPaste = (event: ClipboardEvent) => {
      const items = [...(event.clipboardData?.items ?? [])]
      const imageItem = items.find((item) => item.type.startsWith('image/'))
      const file = imageItem?.getAsFile()
      if (!file) return
      event.preventDefault()
      event.stopPropagation()
      void ingestFile(file, true)
    }
    window.addEventListener('paste', onPaste, true)
    return () => window.removeEventListener('paste', onPaste, true)
  }, [open, ingestFile])

  const previewHtml = useMemo(() => (latex.trim() ? renderKatex(latex.trim(), true) : ''), [latex])
  const currentPreset = presetFor(config.provider)

  if (!open) return null

  return (
    <div
      className="zh-modal-mask"
      style={{ zIndex: 1200 }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div className="zh-modal zh-modal--ocr" role="dialog" aria-modal="true" aria-label="截图识别公式（OCR → LaTeX）">
        <div className="zh-modal__head">
          <span>
            截图识别公式（OCR → LaTeX）
            <span className="zh-modal__sub">直接 Ctrl+V 粘贴公式截图，自动转为可编辑 LaTeX</span>
          </span>
          <button type="button" className="zh-modal__close" onClick={onClose} disabled={busy} aria-label="关闭">
            ✕
          </button>
        </div>

        <div className="zh-modal__body">
          <div
            className="zh-ocr-drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const f = [...(e.dataTransfer?.files ?? [])].find((item) => item.type.startsWith('image/'))
              if (f) void ingestFile(f, true)
            }}
            onClick={() => fileInputRef.current?.click()}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void ingestFile(f, true)
                e.target.value = ''
              }}
            />
            {imageUrl ? (
              <img className="zh-ocr-thumb" src={imageUrl} alt="待识别公式截图" />
            ) : (
              <div className="zh-ocr-placeholder">
                <strong>按 Ctrl+V 粘贴公式截图</strong>
                <span>或点击此处选择图片 / 拖拽图片到框内</span>
              </div>
            )}
          </div>

          <div className="zh-zhihu__bed">
            <button
              type="button"
              className="zh-zhihu__bed-toggle"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((v) => !v)}
            >
              {settingsOpen ? '▾' : '▸'} 识别模型设置（{currentPreset.label}）
              <span className={`zh-zhihu__bed-dot${config.apiKey.trim() || config.provider === 'custom' ? ' zh-zhihu__bed-dot--on' : ''}`} />
            </button>
            {settingsOpen && (
              <div className="zh-zhihu__bed-body">
                <label className="zh-zhihu__field">
                  <span>服务商预设</span>
                  <select
                    className="zh-ocr-select"
                    value={config.provider}
                    onChange={(e) => {
                      const nextPreset = presetFor(e.target.value as OcrProviderId)
                      const next: FormulaOcrConfig = {
                        provider: nextPreset.id,
                        endpoint: nextPreset.endpoint,
                        model: nextPreset.defaultModel,
                        apiKey: config.apiKey,
                      }
                      setConfig(next)
                      saveFormulaOcrConfig(next)
                    }}
                  >
                    {OCR_PROVIDER_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </select>
                </label>
                <label className="zh-zhihu__field">
                  <span>API Key（仅存在本机浏览器，直连所选服务商）</span>
                  <input
                    type="password"
                    value={config.apiKey}
                    placeholder={currentPreset.keyHint}
                    onChange={(e) => setConfig({ ...config, apiKey: e.target.value })}
                    onBlur={() => saveFormulaOcrConfig(config)}
                  />
                </label>
                <label className="zh-zhihu__field">
                  <span>模型名称</span>
                  <input
                    type="text"
                    value={config.model}
                    placeholder={currentPreset.defaultModel}
                    onChange={(e) => setConfig({ ...config, model: e.target.value })}
                    onBlur={() => saveFormulaOcrConfig(config)}
                  />
                </label>
                <label className="zh-zhihu__field">
                  <span>接口地址</span>
                  <input
                    type="text"
                    value={config.endpoint}
                    placeholder={currentPreset.endpoint}
                    onChange={(e) => setConfig({ ...config, endpoint: e.target.value })}
                    onBlur={() => saveFormulaOcrConfig(config)}
                  />
                </label>
              </div>
            )}
          </div>

          <div className="zh-zhihu__export-btns" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="zh-pill zh-pill--primary"
              disabled={busy || !imageUrl}
              onClick={() => void runRecognize(imageUrl, config)}
            >
              {busy ? '正在识别公式…' : '开始识别公式'}
            </button>
            <button type="button" className="zh-pill" disabled={busy} onClick={() => fileInputRef.current?.click()}>
              更换截图
            </button>
            {latex.trim() && (
              <button
                type="button"
                className="zh-pill"
                onClick={() => {
                  void navigator.clipboard?.writeText(latex.trim()).then(() => setCopied(true)).catch(() => {})
                }}
              >
                {copied ? '已复制 LaTeX ✓' : '复制 LaTeX'}
              </button>
            )}
          </div>

          {busy && <div className="zh-zhihu__phase">正在识别图片中的数学公式…</div>}
          {error && <div className="zh-zhihu__result zh-zhihu__result--bad">{error}</div>}

          <label className="zh-zhihu__field" style={{ marginTop: 10 }}>
            <span>识别结果（可手动微调 LaTeX）</span>
            <textarea
              className="zh-input zh-ocr-latex"
              rows={3}
              value={latex}
              placeholder="识别后的 LaTeX 将显示在这里，例如 \int_0^1 x^2 \, dx = \frac{1}{3}"
              onChange={(e) => setLatex(e.target.value)}
            />
          </label>

          {previewHtml && (
            <div className="zh-ocr-preview" dangerouslySetInnerHTML={{ __html: previewHtml }} />
          )}
        </div>

        <div className="zh-modal__footer">
          <button type="button" className="zh-btn-plain" onClick={onClose} disabled={busy}>
            关闭
          </button>
          <button
            type="button"
            className="zh-btn-plain"
            disabled={busy || !latex.trim()}
            onClick={() => onApply(latex.trim(), 'fill')}
          >
            填入公式编辑器
          </button>
          <button
            type="button"
            className="zh-btn-solid"
            disabled={busy || !latex.trim()}
            onClick={() => onApply(latex.trim(), 'block')}
          >
            直接插入行间公式
          </button>
        </div>
      </div>
    </div>
  )
}
