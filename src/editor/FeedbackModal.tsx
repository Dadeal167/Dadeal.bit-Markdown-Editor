import { useState } from 'react'
import { GitHubCat } from './github/GitHubCat'
import { useEscapeClose } from './useEscapeClose'
import {
  FEEDBACK_MAIL,
  FEEDBACK_SUBJECT,
  WEBMAIL_LINKS,
  feedbackBody,
  feedbackMailto,
} from './usageTime'

interface Props {
  onClose(): void
  /** 当前文档字数（状态栏那个数） */
  wordCount: number
  /** 本次使用时长（毫秒） */
  sessionMs: number
  /** 累计使用时长（毫秒） */
  totalMs: number
}

type CopyState = 'idle' | 'done' | 'fail'

/** GitHub 链接直接打开，邮件反馈只有用户主动复制或发起邮件时才离开编辑器。 */
export default function FeedbackModal({ onClose, wordCount, sessionMs, totalMs }: Props) {
  const [copied, setCopied] = useState<CopyState>('idle')
  const [mailCopied, setMailCopied] = useState(false)
  const stats = { wordCount, sessionMs, totalMs }
  // 仅在本次弹窗挂载时取一次统计快照，避免计时更新覆盖用户编辑。
  const [draft, setDraft] = useState(() => feedbackBody(stats))
  const [touched, setTouched] = useState(false)
  useEscapeClose(true, onClose)

  /* 编辑过的正文才拿去复制 / 发信；没编辑过时 draft 就是自动生成的那份 */
  const body = draft || feedbackBody(stats)
  const mailto = feedbackMailto(stats, body)

  const copyText = async (text: string, onDone: (ok: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text)
      onDone(true)
    } catch {
      /* 没有剪贴板权限（http 打开、或用户禁止）→ 退回选中文本让用户自己按 Ctrl+C */
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(ta)
        onDone(ok)
      } catch {
        onDone(false)
      }
    }
  }

  const copyAll = () =>
    copyText(body, (ok) => {
      setCopied(ok ? 'done' : 'fail')
      window.setTimeout(() => setCopied('idle'), 3000)
    })

  const copyMail = () =>
    copyText(FEEDBACK_MAIL, (ok) => {
      setMailCopied(ok)
      window.setTimeout(() => setMailCopied(false), 2500)
    })

  return (
    <div className="zh-modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="zh-modal zh-modal--feedback" role="dialog" aria-modal="true" aria-label="使用反馈">
        <div className="zh-modal__head">
          <span>
            使用反馈
            <span className="zh-modal__sub">{FEEDBACK_MAIL}</span>
          </span>
          <button type="button" className="zh-modal__close" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <div className="zh-modal__body">
          <nav className="zh-feedback__github" aria-label="GitHub 反馈">
            <GitHubCat href="https://github.com/Dadeal167/Dadeal.bit-Markdown-Editor/issues/new/choose">报告问题或建议功能</GitHubCat>
            <GitHubCat href="https://github.com/Dadeal167/Dadeal.bit-Markdown-Editor/discussions">加入讨论</GitHubCat>
          </nav>
          <div className="zh-zhihu__msg">
            也可以通过邮件反馈。下方正文可以编辑，默认只附字数和使用时长，<b>不会带上你的文档内容</b>。
          </div>

          <div className="zh-feedback__todo">
            <div className="zh-feedback__step">
              <span className="zh-feedback__num">1</span>
              <span>
                复制正文 →
                <button type="button" className="zh-btn-solid zh-feedback__copyall" onClick={copyAll}>
                  {copied === 'done' ? '已复制 ✅ 去邮箱粘贴' : copied === 'fail' ? '复制失败，请手动全选' : '复制反馈内容'}
                </button>
              </span>
            </div>
            <div className="zh-feedback__step">
              <span className="zh-feedback__num">2</span>
              <span>
                打开你常用的邮箱写信：
                {WEBMAIL_LINKS.map((l) => (
                  <a key={l.label} className="zh-feedback__maillink" href={l.url} target="_blank" rel="noreferrer">
                    {l.label}
                  </a>
                ))}
              </span>
            </div>
            <div className="zh-feedback__step">
              <span className="zh-feedback__num">3</span>
              <span>
                收件人填{' '}
                <button type="button" className="zh-feedback__addr" onClick={copyMail} title="点一下复制邮箱地址">
                  {FEEDBACK_MAIL}
                  <span className="zh-feedback__addrcopy">{mailCopied ? '已复制' : '复制'}</span>
                </button>
                ，标题填「{FEEDBACK_SUBJECT}」
              </span>
            </div>
          </div>

          <div className="zh-feedback__editrow">
            <span className="zh-feedback__edithint">
              {touched
                ? '已经按你改的这份走（复制和「用系统邮件发送」都是它）'
                : '正文可以自己改（改了之后，复制和「用系统邮件发送」都用你改过的这份）'}
            </span>
            <button
              type="button"
              className="zh-btn-plain zh-feedback__reset"
              title="把正文恢复成自动生成的那份（带你写的就去掉了，慎点）"
              onClick={() => {
                setDraft(feedbackBody(stats))
                setTouched(false)
              }}
            >
              恢复自动内容
            </button>
          </div>

          <textarea
            className="zh-feedback__body"
            rows={9}
            value={body}
            aria-label="反馈邮件内容（可编辑）"
            spellCheck={false}
            onChange={(e) => {
              setDraft(e.target.value)
              setTouched(true)
            }}
          />

          <div className="zh-feedback__alt">
            装过邮件客户端的话，也可以直接
            <a className="zh-feedback__mailto" href={mailto} onClick={onClose}>
              用系统邮件发送
            </a>
            （点了没反应就是没配邮件客户端，用上面那三步即可）
          </div>
        </div>
        <div className="zh-modal__footer">
          <button type="button" className="zh-btn-plain" onClick={onClose}>
            关闭
          </button>
          <button type="button" className="zh-btn-solid" onClick={copyAll}>
            {copied === 'done' ? '已复制 ✅' : copied === 'fail' ? '复制失败，请手动全选' : '复制反馈内容'}
          </button>
        </div>
      </div>
    </div>
  )
}
