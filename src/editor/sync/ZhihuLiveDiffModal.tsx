import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useEscapeClose } from '../useEscapeClose'
import { versionChanges, type VersionChange } from '../workspace/versionChanges'

interface Props {
  liveTitle: string
  liveMarkdown: string
  localTitle: string
  localMarkdown: string
  sourceUrl: string
  onApplyHunk(nextMarkdown: string): void
  onPublishDraft(): void
  onClose(): void
}

function preview(text: string): string {
  const compact = text.replace(/data:[^;\s]+;base64,[A-Za-z0-9+/=]+/g, '〔内嵌图片〕')
  if (compact.length > 16000) return compact.slice(0, 8000) + '\n…\n' + compact.slice(-8000)
  return compact || '（空）'
}

export default function ZhihuLiveDiffModal({
  liveTitle,
  liveMarkdown,
  localTitle,
  localMarkdown,
  sourceUrl,
  onApplyHunk,
  onPublishDraft,
  onClose,
}: Props) {
  useEscapeClose(true, onClose)
  const [currentMd, setCurrentMd] = useState(localMarkdown)
  const [feedback, setFeedback] = useState('')
  const changes = useMemo(() => versionChanges(liveMarkdown, currentMd), [liveMarkdown, currentMd])
  const differentTitle = liveTitle.trim() && localTitle.trim() && liveTitle.trim() !== localTitle.trim()

  const applyOne = (change: VersionChange) => {
    const next = currentMd.slice(0, change.start) + change.oldText + currentMd.slice(change.end)
    setCurrentMd(next)
    onApplyHunk(next)
    setFeedback('已采用知乎线上该段内容并同步到本地修订稿。')
  }

  const applyAll = () => {
    if (!window.confirm('用知乎线上原文覆盖当前本地修订稿的正文？原本地内容仍可在撤销历史中找回。')) return
    setCurrentMd(liveMarkdown)
    onApplyHunk(liveMarkdown)
    setFeedback('已将当前本地稿同步为知乎线上最新全文。')
  }

  return createPortal(
    <div className="zh-modal-mask" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section
        className="zh-modal zh-modal--source"
        role="dialog"
        aria-modal="true"
        aria-label="知乎线上原文与本地修订稿对比"
        data-zhihu-live-diff-modal
      >
        <div className="zh-modal__head">
          <span>知乎线上原文 vs 本地修订稿</span>
          <button type="button" className="zh-modal__close" aria-label="关闭原文对比" onClick={onClose}>✕</button>
        </div>
        <div className="zh-modal__body">
          <div className="zh-zhihu-side__source" style={{ marginBottom: 10 }}>
            <span className="zh-zhihu-side__pill">
              {changes === null
                ? '差异较大（全文重排）'
                : changes.length === 0 && !differentTitle
                  ? '两版完全一致'
                  : `共 ${changes.length + (differentTitle ? 1 : 0)} 处差异`}
            </span>
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="zh-zhihu-side__link-btn">
              打开知乎原文 ↗
            </a>
            <button type="button" className="zh-zhihu-side__link-btn" onClick={applyAll}>
              采用线上全文
            </button>
          </div>

          <div className="zh-version-columns">
            <strong>知乎线上原文（最新抓取）</strong>
            <strong>当前本地修订稿</strong>
          </div>

          {differentTitle && (
            <div className="zh-version-change">
              <div className="zh-version-columns">
                <pre aria-label="知乎线上标题">{preview(liveTitle)}</pre>
                <pre aria-label="本地标题">{preview(localTitle)}</pre>
              </div>
            </div>
          )}

          {changes === null && (
            <div className="zh-version-change">
              <div className="zh-version-columns">
                <pre aria-label="知乎线上全文">{preview(liveMarkdown)}</pre>
                <pre aria-label="本地修订全文">{preview(currentMd)}</pre>
              </div>
            </div>
          )}

          {changes?.length === 0 && !differentTitle && (
            <p role="status">当前本地稿件与知乎线上最新原文正文完全一致，无需同步。</p>
          )}

          {changes?.map((change, idx) => (
            <div className="zh-version-change" key={`${change.start}-${change.end}-${idx}`} data-zhihu-diff-hunk>
              <div className="zh-version-columns">
                <pre aria-label="知乎线上段落">{preview(change.oldText)}</pre>
                <pre aria-label="本地修订段落">{preview(change.currentText)}</pre>
              </div>
              <button type="button" className="zh-btn-plain" data-zhihu-diff-apply onClick={() => applyOne(change)}>
                采用线上此段
              </button>
            </div>
          ))}

          {feedback && <p role="status">{feedback}</p>}
        </div>
        <div className="zh-modal__footer">
          <button type="button" className="zh-btn-plain" onClick={onClose}>关闭</button>
          <button
            type="button"
            className="zh-btn-solid"
            data-zhihu-diff-publish
            onClick={() => {
              onClose()
              onPublishDraft()
            }}
          >
            确认无误 → 发知乎草稿箱
          </button>
        </div>
      </section>
    </div>,
    document.body,
  )
}
