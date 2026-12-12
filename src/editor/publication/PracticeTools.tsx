import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import DOMPurify from 'dompurify'
import { listPracticeReviews, updatePracticeReview } from '../docStore'
import { downloadText } from '../editorActions'
import { projectImportedImages } from '../localMarkdownFile'
import { buildPracticeCards, scheduleReview, type PracticeCard, type PracticeReview, type ReviewAction } from './practiceCards'
import './practiceTools.css'

type Face = Pick<PracticeCard, 'label' | 'questionHtml' | 'hintHtml' | 'answerHtml'>
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

function CardMarkup({ html }: { html: string }) {
  const safe = useMemo(() => DOMPurify.sanitize(html, {
    ADD_FORBID_CONTENTS: ['annotation'],
    FORBID_TAGS: ['form', 'iframe', 'style', 'video', 'audio'],
    FORBID_ATTR: ['href', 'id', 'name', 'srcset', 'style', 'target'],
  }), [html])
  return <div className="zh-practice__markup" dangerouslySetInnerHTML={{ __html: safe }} />
}

function CardFace({ card }: { card: Face }) {
  return (
    <article className="zh-practice__face">
      <h3>{card.label}</h3>
      <CardMarkup html={card.questionHtml} />
      {card.hintHtml && <details><summary>查看提示</summary><CardMarkup html={card.hintHtml} /></details>}
      {card.answerHtml && <details><summary>查看答案和解析</summary><CardMarkup html={card.answerHtml} /></details>}
    </article>
  )
}

function plainHeading(value: string) {
  return value.replace(/\s+/g, ' ').replace(/[\\#*_\[\]<>\x60+~$]/g, '\\$&')
}

export default function PracticeTools({ editor, documentId, title, onClose }: {
  editor: Editor
  documentId: string
  title: string
  onClose(): void
}) {
  const [set] = useState(() => buildPracticeCards(editor, editor.state.doc))
  const [mode, setMode] = useState<'cards' | 'review'>('cards')
  const [current, setCurrent] = useState(0)
  const [reviews, setReviews] = useState<PracticeReview[]>([])
  const [selected, setSelected] = useState<string>()
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [now, setNow] = useState(Date.now)
  const dialog = useRef<HTMLDialogElement>(null)
  const source = title.trim() || '未命名文档'

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  useEffect(() => {
    let active = true
    listPracticeReviews().then((items) => {
      if (active) { setReviews(items); setLoadStatus('ready') }
    }).catch(() => {
      if (active) setLoadStatus('failed')
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const card = set.cards[current]
  const makeId = (cardId: string) => JSON.stringify([documentId, cardId])
  const added = card && reviews.some((item) => item.id === makeId(card.id))
  const due = reviews.filter((item) => item.due <= now)
  const filtered = [...(showAll ? reviews : due)].sort((left, right) => left.due - right.due)
  const review = filtered.find((item) => item.id === selected) ?? filtered[0]

  async function mark(item: PracticeReview, action: ReviewAction) {
    setBusy(true)
    setFeedback('')
    try {
      const next = await updatePracticeReview(item.id, (previous) => scheduleReview(item, action, previous))
      setReviews((current) => [...current.filter((value) => value.id !== next.id), next])
      setNow(Date.now())
      setFeedback(action === 'add' ? '已加入错题本，可立即复习。'
        : '下次复习时间为 ' + dateFormat.format(next.due) + '。')
    } catch {
      setFeedback('错题本无法保存，请检查此浏览器的本地存储。')
    } finally {
      setBusy(false)
    }
  }

  function exportSheet() {
    const body = set.cards.map((item) => '## ' + plainHeading(item.label) + '\n\n' + item.questionMarkdown).join('\n\n')
    const markdown = ['# ' + plainHeading(source) + ' · 练习卷', set.macroMarkdown, body].filter(Boolean).join('\n\n') + '\n'
    downloadText(source + ' - 练习卷.md', projectImportedImages(markdown, false), 'text/markdown;charset=utf-8')
    setFeedback('已导出 ' + set.cards.length + ' 道练习题。')
  }

  return (
    <dialog className="zh-modal zh-practice" aria-label="练习与错题本" ref={dialog}
      onCancel={(event) => { event.preventDefault(); onClose() }}>
      <header className="zh-modal__head">
        练习与错题本
        <button type="button" className="zh-modal__close" aria-label="关闭练习与错题本" onClick={onClose}>✕</button>
      </header>
      <div className="zh-modal__body">
        <div className="zh-practice__modes" role="group" aria-label="学习方式">
          <button type="button" className="zh-btn-plain" aria-pressed={mode === 'cards'} onClick={() => setMode('cards')}>当前讲义练习</button>
          <button type="button" className="zh-btn-plain" aria-pressed={mode === 'review'} onClick={() => setMode('review')}>
            错题本{loadStatus === 'ready' && due.length > 0 ? ' · ' + due.length + ' 道待复习' : ''}
          </button>
        </div>
        {loadStatus === 'failed' && <p role="status">暂时无法读取错题本。仍可练习和导出题目。</p>}
        {mode === 'cards' ? (
          card ? <>
            <CardFace key={card.id} card={card} />
            <div className="zh-practice__controls">
              <button type="button" className="zh-btn-plain" disabled={current === 0} onClick={() => setCurrent(current - 1)}>上一题</button>
              <span aria-live="polite">{current + 1} / {set.cards.length}</span>
              <button type="button" className="zh-btn-plain" disabled={current + 1 === set.cards.length} onClick={() => setCurrent(current + 1)}>下一题</button>
              <button type="button" className="zh-btn-plain" disabled={busy || added || loadStatus !== 'ready'} onClick={() => {
                const { label, questionHtml, hintHtml, answerHtml } = card
                void mark({ id: makeId(card.id), source, label, questionHtml, hintHtml, answerHtml, stage: 0, due: Date.now() }, 'add')
              }}>{added ? '已加入错题本' : '做错了，加入错题本'}</button>
            </div>
          </> : <p>将题目放进「例题」结构块，或插入讲义填空，即可生成练习。例题里的提示、答案和解析会单独显示。</p>
        ) : <>
          <div className="zh-practice__controls">
            <button type="button" className="zh-btn-plain" aria-pressed={showAll} onClick={() => setShowAll(!showAll)}>
              {showAll ? '只看待复习' : '查看全部错题'}
            </button>
            <span aria-live="polite">{due.length} 道待复习，共 {reviews.length} 道</span>
          </div>
          {review ? <>
            {filtered.length > 1 && <label className="zh-practice__choice">
              选择题目
              <select className="zh-input" value={review.id} onChange={(event) => setSelected(event.target.value)}>
                {filtered.map((item) => <option key={item.id} value={item.id}>{item.source} · {item.label}</option>)}
              </select>
            </label>}
            <CardFace key={review.id} card={review} />
            <p className="zh-practice__source">{review.source} · 下次复习 {dateFormat.format(review.due)}</p>
            {review.due <= now && <div className="zh-practice__controls">
              <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => void mark(review, 'again')}>还没记住</button>
              <button type="button" className="zh-btn-solid" disabled={busy} onClick={() => void mark(review, 'remembered')}>记住了</button>
            </div>}
          </> : <p>{loadStatus === 'loading' ? '正在读取错题本…' : reviews.length ? '暂时没有到期的错题。' : '错题本里还没有题目。'}</p>}
        </>}
        {feedback && <p role="status">{feedback}</p>}
      </div>
      {mode === 'cards' && set.cards.length > 0 && <footer className="zh-modal__footer">
        <button type="button" className="zh-btn-solid" onClick={exportSheet}>导出练习卷（.md）</button>
      </footer>}
    </dialog>
  )
}
