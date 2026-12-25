import type { Editor } from '@tiptap/core'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useMediaQuery } from '../useMediaQuery'
import { IconFormula, IconImage, IconLink, IconTable } from '../icons'
import { resolveTheme, type Theme } from '../theme'
import type { ToolbarHandlers } from './toolbarItems'
import { LiquidStack } from './ui-library/liquid-plus/liquid-stack'
import './mobileInsertTools.css'

const INSERT_ACTIONS = [
  { id: 'table', label: '表格', command: 'openTable', Icon: IconTable },
  { id: 'image', label: '图片', command: 'pickImage', Icon: IconImage },
  { id: 'formula', label: '公式', command: 'openFormula', Icon: IconFormula },
  { id: 'link', label: '链接', command: 'openLink', Icon: IconLink },
] as const

const LIQUID_ACTIONS = INSERT_ACTIONS.map(({ id, label, Icon }) => ({ id, label, glyph: <Icon /> }))

type InsertHandlers = Pick<ToolbarHandlers, (typeof INSERT_ACTIONS)[number]['command']>
type Props = { handlers: InsertHandlers; theme: Theme; focusEditor(): void; editor?: Editor | null; onSaved?(): void }

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: { results: ArrayLike<{ isFinal?: boolean; 0?: { transcript?: string } }> }) => void) | null
  onerror: ((event: { error?: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
}

function getSpeechCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike
    webkitSpeechRecognition?: new () => SpeechRecognitionLike
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

function readPhotoAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('读取图片失败')))
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

export default function MobileInsertTools(props: Props) {
  const narrow = useMediaQuery('screen and (max-width: 600px)')
  const [quickOpen, setQuickOpen] = useState(() => {
    try { return new URLSearchParams(location.search).get('quick') === '1' } catch { return false }
  })
  return (
    <>
      {narrow && <InsertDock {...props} onOpenQuick={() => setQuickOpen(true)} />}
      {quickOpen && (
        <QuickCaptureSheet
          editor={props.editor}
          onSaved={props.onSaved}
          onClose={() => {
            setQuickOpen(false)
            props.focusEditor()
          }}
        />
      )}
    </>
  )
}

function QuickCaptureSheet({ editor, onSaved, onClose }: { editor?: Editor | null; onSaved?(): void; onClose(): void }) {
  const [text, setText] = useState('')
  const [withTime, setWithTime] = useState(true)
  const [listening, setListening] = useState(false)
  const [hint, setHint] = useState('')
  const recRef = useRef<SpeechRecognitionLike | null>(null)
  const photoInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      try { recRef.current?.stop() } catch { /* ignore */ }
    }
  }, [onClose])

  const toggleVoice = () => {
    if (listening) {
      try { recRef.current?.stop() } catch { /* ignore */ }
      setListening(false)
      return
    }
    const Ctor = getSpeechCtor()
    if (!Ctor) {
      setHint('当前浏览器暂不支持网页语音识别，可直接输入文字或点「拍照插图」。')
      return
    }
    setHint('')
    const rec = new Ctor()
    rec.lang = 'zh-CN'
    rec.continuous = true
    rec.interimResults = false
    rec.onresult = (event) => {
      let chunk = ''
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i]
        if (res.isFinal !== false && res[0]?.transcript) chunk += res[0].transcript
      }
      if (chunk.trim()) {
        setText((prev) => (prev.trim() ? `${prev.trim()}\n${chunk.trim()}` : chunk.trim()))
      }
    }
    rec.onerror = () => {
      setListening(false)
      setHint('未能启动麦克风语音识别，请检查麦克风权限后重试。')
    }
    rec.onend = () => setListening(false)
    recRef.current = rec
    try {
      rec.start()
      setListening(true)
    } catch {
      setHint('语音识别启动失败，请直接打字速记。')
    }
  }

  const insertPhoto = async (file: File) => {
    if (!editor) return
    try {
      const src = await readPhotoAsDataUrl(file)
      editor.chain().focus().setImage({ src, alt: file.name || '速记拍照' }).run()
      onSaved?.()
      setHint('已将拍照图片插入当前文稿。')
    } catch {
      setHint('读取图片失败，请重试。')
    }
  }

  const submitNote = () => {
    const clean = text.trim()
    if (!clean || !editor) return
    const now = new Date()
    const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const lines = clean.split(/\r?\n/).filter((l) => l.trim())
    const nodes: Record<string, unknown>[] = []
    if (withTime) {
      nodes.push({
        type: 'blockquote',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: `⏱ 速记 ${stamp}` }] }],
      })
    }
    for (const line of lines) {
      nodes.push({ type: 'paragraph', content: [{ type: 'text', text: line }] })
    }
    editor.chain().focus().insertContent(nodes).run()
    onSaved?.()
    setText('')
    onClose()
  }

  return (
    <div className="zh-modal-mask" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="zh-modal zh-mobile-quick" role="dialog" aria-modal="true" aria-label="移动端速记" data-mobile-quick-sheet>
        <div className="zh-modal__head">
          <span>快速速记 · 语音 / 拍照直插</span>
          <button type="button" className="zh-modal__close" aria-label="关闭速记" onClick={onClose}>✕</button>
        </div>
        <div className="zh-modal__body zh-mobile-quick__body">
          <textarea
            className="zh-mobile-quick__input"
            rows={4}
            autoFocus
            placeholder="随手记下灵感、课堂要点或公式想法…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="zh-mobile-quick__tools">
            <button
              type="button"
              className={`zh-btn-plain${listening ? ' is-recording' : ''}`}
              data-mobile-quick-voice
              onClick={toggleVoice}
            >
              {listening ? '● 停止语音' : '🎙 语音速记'}
            </button>
            <button
              type="button"
              className="zh-btn-plain"
              data-mobile-quick-photo
              onClick={() => photoInput.current?.click()}
            >
              📷 拍照 / 选图
            </button>
            <input
              ref={photoInput}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (file) void insertPhoto(file)
              }}
            />
            <label className="zh-mobile-quick__stamp">
              <input type="checkbox" checked={withTime} onChange={(e) => setWithTime(e.target.checked)} />
              <span>附带时间戳</span>
            </label>
          </div>
          {hint && <p className="zh-mobile-quick__hint" role="status">{hint}</p>}
        </div>
        <div className="zh-modal__footer">
          <button type="button" className="zh-btn-plain" onClick={onClose}>取消</button>
          <button type="button" className="zh-btn-solid" data-mobile-quick-submit disabled={!text.trim()} onClick={submitNote}>
            插入当前稿
          </button>
        </div>
      </div>
    </div>
  )
}

function InsertDock({ handlers, theme, focusEditor, onOpenQuick }: Props & { onOpenQuick(): void }) {
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)')
  const [open, setOpen] = useState(false)
  const [webglAvailable, setWebglAvailable] = useState(true)
  const [viewportHeight, setViewportHeight] = useState(() => window.visualViewport?.height ?? window.innerHeight)
  const dock = useRef<HTMLDivElement>(null)
  const focusMenu = useRef(false)
  const tone = theme === 'system' ? (systemDark ? 'dark' : 'light') : resolveTheme(theme)
  const animated = !reduceMotion && webglAvailable && viewportHeight >= 365

  useLayoutEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      setViewportHeight(viewport.height)
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      dock.current?.style.setProperty('--zh-mobile-keyboard-offset', `${offset}px`)
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [])

  useLayoutEffect(() => {
    if (!animated || !dock.current) return
    const canvas = dock.current.querySelector('canvas')
    const gl = canvas?.getContext('webgl', { premultipliedAlpha: true, antialias: false, alpha: true })
    if (!gl) setWebglAvailable(false)
    const onContextLoss = () => setWebglAvailable(false)
    canvas?.addEventListener('webglcontextlost', onContextLoss)
    return () => canvas?.removeEventListener('webglcontextlost', onContextLoss)
  }, [animated, tone])

  useLayoutEffect(() => {
    const root = dock.current
    if (!root || !animated) return
    const trigger = root.querySelector('button[aria-expanded]')
    trigger?.setAttribute('aria-label', open ? '收起快捷插入' : '快捷插入')
    trigger?.setAttribute('aria-haspopup', 'menu')
    root.querySelector('[role="menu"]')?.setAttribute('aria-label', '快捷插入')
  }, [animated, open])

  useLayoutEffect(() => {
    const root = dock.current
    if (!open) {
      focusMenu.current = false
      return
    }
    if (!root || !focusMenu.current) return
    const focusFirst = () => {
      const first = root.querySelector<HTMLButtonElement>(animated
        ? 'button[role="menuitem"][data-shown]'
        : 'button[role="menuitem"]')
      if (!first) return false
      focusMenu.current = false
      first.focus({ preventScroll: true })
      return true
    }
    if (focusFirst()) return
    const observer = new MutationObserver(() => { if (focusFirst()) observer.disconnect() })
    observer.observe(root, { subtree: true, attributes: true, attributeFilter: ['data-shown'] })
    return () => observer.disconnect()
  }, [animated, open])

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!dock.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      const root = dock.current
      if (root?.contains(document.activeElement)) {
        event.preventDefault()
        event.stopPropagation()
        root.querySelector<HTMLButtonElement>('button[aria-expanded]')?.focus({ preventScroll: true })
      }
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])

  const runInsertAction = (event: MouseEvent<HTMLDivElement>) => {
    const item = (event.target as Element).closest<HTMLButtonElement>('button[data-icon]')
    const action = INSERT_ACTIONS.find(({ id }) => id === item?.dataset.icon)
    if (!action) return
    setOpen(false)
    handlers[action.command]()
    focusEditor()
  }

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || !(event.target instanceof HTMLButtonElement)) return
    if (event.target.hasAttribute('aria-expanded') && ['Enter', ' ', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      focusMenu.current = !open
      setOpen(!open)
      return
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(animated
      ? 'button[role="menuitem"][data-shown]'
      : 'button[role="menuitem"]'))
    const current = items.indexOf(event.target)
    if (current < 0) return
    event.preventDefault()
    const step = event.key === 'ArrowUp' ? 1 : -1
    items[(current + step + items.length) % items.length]?.focus({ preventScroll: true })
  }

  return (
    <div ref={dock} className="zh-mobile-insert" data-tone={tone} data-mode={animated ? 'liquid' : 'static'}
      onMouseDown={(event) => { if ((event.target as Element).closest('button')) event.preventDefault() }}
      onClick={runInsertAction} onKeyDown={navigate}>
      <button
        type="button"
        className="zh-mobile-quick-fab"
        data-mobile-quick-note
        aria-label="打开移动端速记"
        onClick={(e) => { e.stopPropagation(); onOpenQuick() }}
      >
        速记
      </button>
      {animated ? <LiquidStack tone={tone} open={open} onOpenChange={setOpen} actions={LIQUID_ACTIONS} /> : <>
        {open && <div className="zh-mobile-insert__static-menu" role="menu" aria-label="快捷插入">
          {INSERT_ACTIONS.map(({ id, label, Icon }) => (
            <button key={id} type="button" role="menuitem" data-icon={id}>
              <span aria-hidden="true"><Icon /></span>{label}
            </button>
          ))}
        </div>}
        <button type="button" className="zh-mobile-insert__static-trigger" aria-expanded={open} aria-haspopup="menu"
          aria-label={open ? '收起快捷插入' : '快捷插入'} onClick={() => setOpen(!open)}>
          <span aria-hidden="true">{open ? '×' : '+'}</span>
        </button>
      </>}
    </div>
  )
}
