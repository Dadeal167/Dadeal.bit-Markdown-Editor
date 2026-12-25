import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { downloadText } from '../editorActions'
import { useEscapeClose } from '../useEscapeClose'
import { adaptMarkdownForPlatform, PLATFORM_SPECS, type TargetPlatform } from './platformExport'

interface Props {
  editor: Editor
  title: string
  onFlash(message: string): void
  onClose(): void
}

export default function PlatformCopyModal({ editor, title, onFlash, onClose }: Props) {
  useEscapeClose(true, onClose)
  const [platform, setPlatform] = useState<TargetPlatform>('juejin')
  const [includeTitle, setIncludeTitle] = useState(true)
  const [expandMacros, setExpandMacros] = useState(true)
  const [juejinFrontmatter, setJuejinFrontmatter] = useState(false)
  const [csdnToc, setCsdnToc] = useState(true)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  const spec = PLATFORM_SPECS.find((p) => p.id === platform) ?? PLATFORM_SPECS[0]
  const adapted = useMemo(
    () =>
      platform === 'wechat'
        ? null
        : adaptMarkdownForPlatform(editor, title, platform, {
            includeTitle,
            expandMacros,
            juejinFrontmatter,
            csdnToc,
          }),
    [editor, title, platform, includeTitle, expandMacros, juejinFrontmatter, csdnToc],
  )

  const copyNow = async () => {
    if (busy) return
    setBusy(true)
    setStatus('')
    try {
      if (platform === 'wechat') {
        const { copyForWechatOfficialAccount } = await import('./wechatExport')
        const res = await copyForWechatOfficialAccount(editor, title)
        setStatus(res.text)
        if (res.ok) onFlash(res.text)
        return
      }
      if (!adapted) return
      await navigator.clipboard.writeText(adapted.markdown)
      const msg = `已复制适配「${spec.label}」的 Markdown（${adapted.formulaCount} 个公式${adapted.macrosExpanded ? `，已展开 ${adapted.macrosExpanded} 处自定义宏` : ''}）。`
      setStatus(msg)
      onFlash(msg)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '复制到剪贴板失败，可点击「下载适配 .md」。')
    } finally {
      setBusy(false)
    }
  }

  const downloadNow = () => {
    if (!adapted) return
    const safeTitle = (title.trim() || '未命名文档').replace(/[<>:"/\\|?*]+/g, '_')
    downloadText(`${safeTitle}-${spec.label}.md`, adapted.markdown, 'text/markdown;charset=utf-8')
    setStatus(`已下载适配「${spec.label}」的 Markdown 文件。`)
  }

  return createPortal(
    <div className="zh-modal-mask" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section
        className="zh-modal zh-platform-modal"
        role="dialog"
        aria-modal="true"
        aria-label="跨平台一键分发复制"
        data-platform-copy-modal
      >
        <div className="zh-modal__head">
          <span>跨平台一键分发复制</span>
          <button type="button" className="zh-modal__close" aria-label="关闭跨平台分发" onClick={onClose}>✕</button>
        </div>
        <div className="zh-modal__body zh-platform-modal__body">
          <div className="zh-platform-tabs" role="tablist" aria-label="目标平台">
            {PLATFORM_SPECS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={platform === item.id}
                className={`zh-platform-tab${platform === item.id ? ' is-active' : ''}`}
                data-platform-tab={item.id}
                onClick={() => { setPlatform(item.id); setStatus('') }}
              >
                <span>{item.label}</span>
                <small>{item.badge}</small>
              </button>
            ))}
          </div>

          <p className="zh-platform-hint">{spec.hint}</p>

          {platform !== 'wechat' && adapted && (
            <>
              <div className="zh-platform-options">
                <label>
                  <input type="checkbox" checked={includeTitle} onChange={(e) => setIncludeTitle(e.target.checked)} />
                  包含文档标题（H1）
                </label>
                <label>
                  <input type="checkbox" checked={expandMacros} onChange={(e) => setExpandMacros(e.target.checked)} />
                  自动展开个人 / 文档 LaTeX 宏
                </label>
                {platform === 'juejin' && (
                  <label>
                    <input type="checkbox" checked={juejinFrontmatter} onChange={(e) => setJuejinFrontmatter(e.target.checked)} />
                    附带掘金主题 Frontmatter
                  </label>
                )}
                {platform === 'csdn' && (
                  <label>
                    <input type="checkbox" checked={csdnToc} onChange={(e) => setCsdnToc(e.target.checked)} />
                    文首插入 CSDN 目录 @[TOC]
                  </label>
                )}
              </div>

              <div className="zh-platform-stats" data-platform-stats>
                <span>公式：{adapted.formulaCount} 处</span>
                <span>宏展开：{adapted.macrosExpanded} 处</span>
                <span>字符：{adapted.markdown.length}</span>
                {adapted.localImageCount > 0 && (
                  <span className="zh-platform-warn">
                    含 {adapted.localImageCount} 张本地内嵌图片（粘贴后请在目标平台补传或改用图床）
                  </span>
                )}
              </div>

              <pre className="zh-platform-preview" data-platform-preview>
                {adapted.markdown.slice(0, 1800) + (adapted.markdown.length > 1800 ? '\n…（已截断预览，复制时输出全文）' : '')}
              </pre>
            </>
          )}

          {status && <p className="zh-platform-status" role="status">{status}</p>}
        </div>
        <div className="zh-modal__footer">
          <button type="button" className="zh-btn-plain" onClick={onClose}>关闭</button>
          {spec.supportsDownload && (
            <button type="button" className="zh-btn-plain" data-platform-download-btn onClick={downloadNow}>
              下载适配 .md
            </button>
          )}
          <button type="button" className="zh-btn-solid" data-platform-copy-btn disabled={busy} onClick={() => void copyNow()}>
            {busy ? '正在生成…' : platform === 'wechat' ? '一键复制公众号矢量排版' : `复制到「${spec.label}」`}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  )
}
