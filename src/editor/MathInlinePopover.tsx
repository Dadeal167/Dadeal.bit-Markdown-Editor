import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { applyLatexBracketKey } from './math/latexBrackets'
import type { LatexSuggestion } from './math/latexSuggest'
import { repairLatex, rendersOk } from './math/latexRepair'
import type { MathMacros } from './math/documentMacros'
import { renderKatex } from './tiptap/MathNode'
import { placeEditorFloat } from './flowInteractions'
import './flowPanels.css'

type LatexSuggestModule = typeof import('./math/latexSuggest')
let suggestModCache: LatexSuggestModule | null = null
let suggestModPromise: Promise<LatexSuggestModule> | null = null
function loadSuggestModule(): Promise<LatexSuggestModule> {
  if (suggestModCache) return Promise.resolve(suggestModCache)
  suggestModPromise ??= import('./math/latexSuggest').then((mod) => {
    suggestModCache = mod
    return mod
  })
  return suggestModPromise
}

interface Props {
  anchor: HTMLElement
  initialLatex: string
  initialDisplay: boolean
  macros: MathMacros
  onCommit(latex: string, display: boolean, focus: boolean): void
  onClose(focus: boolean): void
  onFull(latex: string, display: boolean, caret: number): void
}

export default function MathInlinePopover({ anchor, initialLatex, initialDisplay, macros, onCommit, onClose, onFull }: Props) {
  const [latex, setLatex] = useState(initialLatex)
  const [display, setDisplay] = useState(initialDisplay)
  const [copied, setCopied] = useState(false)
  const [pngState, setPngState] = useState<'' | 'busy' | 'copied' | 'downloaded' | 'err'>('')
  const [suggestMod, setSuggestMod] = useState<LatexSuggestModule | null>(() => suggestModCache)
  const [caret, setCaret] = useState(initialLatex.length)
  const [acIndex, setAcIndex] = useState(0)
  const [acDismissed, setAcDismissed] = useState(true)
  const copyTimer = useRef<number | undefined>(undefined)
  const pngTimer = useRef<number | undefined>(undefined)
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)

  useEffect(() => {
    if (suggestMod) return
    let active = true
    void loadSuggestModule().then((mod) => { if (active) setSuggestMod(mod) }).catch(() => {})
    return () => { active = false }
  }, [suggestMod])

  const suggestions = useMemo(
    () => (acDismissed || !suggestMod ? [] : suggestMod.suggestFor(latex, caret, 3)),
    [acDismissed, suggestMod, latex, caret],
  )
  const activeAc = suggestions.length ? Math.min(acIndex, suggestions.length - 1) : 0

  const acceptSuggestion = useCallback((s: LatexSuggestion) => {
    if (!suggestMod) return
    const start = suggestMod.commandStart(latex, caret)
    if (start < 0) return
    const next = latex.slice(0, start) + s.latex + latex.slice(caret)
    const brace = s.latex.indexOf('{}')
    const pos = brace >= 0 ? start + brace + 1 : start + s.latex.length
    flushSync(() => {
      setLatex(next)
      setCaret(pos)
      setAcDismissed(true)
      setAcIndex(0)
    })
    input.current?.focus({ preventScroll: true })
    input.current?.setSelectionRange(pos, pos)
  }, [suggestMod, latex, caret])

  const repaired = useMemo(() => repairLatex(latex, display, macros), [latex, display, macros])
  const html = useMemo(() => renderKatex(repaired, display, macros), [repaired, display, macros])
  const valid = repaired.trim() && rendersOk(repaired, display, macros)
  const latest = useRef({
    onCommit, onClose, dirty: false, repaired, display,
    hasSuggestions: false, dismissSuggestions: () => {},
  })
  const dirty = latex !== initialLatex || display !== initialDisplay
  latest.current = {
    onCommit, onClose, dirty, repaired, display,
    hasSuggestions: suggestions.length > 0,
    dismissSuggestions: () => setAcDismissed(true),
  }

  useLayoutEffect(() => {
    const element = panel.current
    if (!element) return
    const listeners = new AbortController()
    const capture = { capture: true, signal: listeners.signal }
    const passive = { passive: true, signal: listeners.signal }
    let frame = 0
    const position = () => {
      frame = 0
      if (!anchor.isConnected) { latest.current.onClose(false); return }
      placeEditorFloat(element, anchor.getBoundingClientRect(), true)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(position) }
    const observer = new ResizeObserver(schedule)
    observer.observe(element)
    observer.observe(anchor)
    window.addEventListener('scroll', schedule, { ...capture, passive: true })
    window.addEventListener('resize', schedule, passive)
    window.visualViewport?.addEventListener('scroll', schedule, passive)
    window.visualViewport?.addEventListener('resize', schedule, passive)
    document.addEventListener('pointerdown', (event) => {
      if (!(event.target instanceof Node) || element.contains(event.target) || anchor.contains(event.target)) return
      const current = latest.current
      if (!composing.current && current.dirty && current.repaired.trim()) current.onCommit(current.repaired, current.display, false)
      else current.onClose(false)
    }, capture)
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || composing.current) return
      event.preventDefault()
      event.stopPropagation()
      if (latest.current.hasSuggestions) latest.current.dismissSuggestions()
      else latest.current.onClose(true)
    }, capture)
    position()
    input.current?.focus({ preventScroll: true })
    input.current?.setSelectionRange(initialLatex.length, initialLatex.length)
    return () => {
      window.clearTimeout(copyTimer.current)
      window.clearTimeout(pngTimer.current)
      listeners.abort()
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [anchor, initialLatex])

  const copyLatex = async () => {
    const text = (repaired.trim() || latex.trim())
    if (!text) return
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      const area = document.createElement('textarea')
      area.value = text
      area.style.cssText = 'position:fixed;left:-9999px;top:0'
      document.body.append(area)
      try {
        area.select()
        ok = document.execCommand('copy')
      } catch { ok = false } finally { area.remove() }
    }
    if (ok) {
      setCopied(true)
      window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(false), 1500)
    }
    input.current?.focus({ preventScroll: true })
  }

  const copyFormulaPng = async () => {
    const text = (repaired.trim() || latex.trim())
    if (!text || pngState === 'busy') return
    setPngState('busy')
    try {
      const mod = await import('./publication/snippetPng')
      const rendered = await mod.renderFormulaToPng(text, display, {
        scale: 3,
        dark: document.documentElement.dataset.theme === 'dark',
        transparent: true,
      })
      const outcome = await mod.copyPngOrDownload(rendered.blob, 'dadealbit-formula.png')
      setPngState(outcome)
    } catch {
      setPngState('err')
    }
    window.clearTimeout(pngTimer.current)
    pngTimer.current = window.setTimeout(() => setPngState(''), 2000)
    input.current?.focus({ preventScroll: true })
  }

  const commit = () => {
    if (!repaired.trim() || composing.current) return
    if (dirty) onCommit(repaired, display, true)
    else onClose(true)
  }

  return createPortal(<div ref={panel} className="zh-inline-math-popover zh-editor-float" data-flow-math
    role="dialog" aria-label="公式快编">
    <div className="zh-inline-math-popover__header">
      <div role="group" aria-label="公式排版">
        <button type="button" className={`zh-mathmode__btn${!display ? ' zh-mathmode__btn--active' : ''}`} aria-pressed={!display} onClick={() => { setDisplay(false); input.current?.focus() }}>行内</button>
        <button type="button" className={`zh-mathmode__btn${display ? ' zh-mathmode__btn--active' : ''}`} aria-pressed={display} onClick={() => { setDisplay(true); input.current?.focus() }}>行间</button>
      </div>
      <button type="button" className="zh-btn-plain" disabled={!latex.trim()} title="复制当前公式的 LaTeX 源码"
        onClick={() => void copyLatex()}>{copied ? '已复制' : '复制'}</button>
      <button type="button" className="zh-btn-plain" data-math-copy-png disabled={!latex.trim() || pngState === 'busy'}
        title="复制为 3× 高清透明公式 PNG（可直接贴入微信 / PPT）"
        onClick={() => void copyFormulaPng()}>
        {pngState === 'busy' ? '出图…' : pngState === 'copied' ? '已复制图' : pngState === 'downloaded' ? '已存图' : pngState === 'err' ? '重试图' : '存图'}
      </button>
      <button type="button" className="zh-btn-plain" onClick={() => onFull(latex, display, input.current?.selectionStart ?? latex.length)}>完整面板</button>
      <button type="button" className="zh-btn-plain" aria-label="关闭公式快编" onClick={() => onClose(true)}>×</button>
    </div>
    <textarea ref={input} rows={1} value={latex} aria-label="LaTeX 源码" spellCheck={false} autoCapitalize="off"
      onChange={(event) => {
        setLatex(event.target.value)
        setCaret(event.target.selectionStart ?? event.target.value.length)
        setAcDismissed(false)
        setAcIndex(0)
      }}
      onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? latex.length)}
      onClick={(event) => setCaret(event.currentTarget.selectionStart ?? latex.length)}
      onCompositionStart={() => { composing.current = true }}
      onCompositionEnd={() => { composing.current = false }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (suggestions.length > 0) {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setAcIndex((i) => (i + 1) % suggestions.length)
            return
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault()
            setAcIndex((i) => (i - 1 + suggestions.length) % suggestions.length)
            return
          }
          if ((event.key === 'Enter' || event.key === 'Tab') && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault()
            acceptSuggestion(suggestions[activeAc])
            return
          }
        }
        if (event.key === 'Enter') {
          if (display ? (event.ctrlKey || event.metaKey) : !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault()
            commit()
            return
          }
        }
        const ta = event.currentTarget
        const bracket = applyLatexBracketKey(event, latex, ta.selectionStart ?? latex.length, ta.selectionEnd ?? latex.length)
        if (bracket) {
          event.preventDefault()
          flushSync(() => {
            setLatex(bracket.value)
            setCaret(bracket.selectionStart)
          })
          ta.setSelectionRange(bracket.selectionStart, bracket.selectionEnd)
        }
      }} />
    {suggestions.length > 0 && (
      <div className="zh-inline-math-ac" role="listbox" aria-label="LaTeX 补全建议">
        {suggestions.map((s, idx) => (
          <button
            key={s.cmd}
            type="button"
            role="option"
            aria-selected={idx === activeAc}
            className={`zh-inline-math-ac__item${idx === activeAc ? ' zh-inline-math-ac__item--on' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); acceptSuggestion(s) }}
            onMouseEnter={() => setAcIndex(idx)}
          >
            <span className="zh-inline-math-ac__face" dangerouslySetInnerHTML={{ __html: renderKatex(s.face, false) }} />
            <code className="zh-inline-math-ac__cmd">\{s.cmd}</code>
            <span className="zh-inline-math-ac__label">{s.label}</span>
          </button>
        ))}
      </div>
    )}
    <div className="zh-inline-math-popover__preview" aria-label="公式实时预览">
      {latex.trim() ? <span dangerouslySetInnerHTML={{ __html: html }} /> : '输入 LaTeX 后可预览'}
    </div>
    {!!latex.trim() && !valid && <p className="zh-inline-math-popover__hint" role="status">暂无法预览，请检查 LaTeX 命令和括号。</p>}
    <div className="zh-inline-math-popover__footer">
      <small>{display ? 'Ctrl/⌘ + Enter 保存' : 'Enter 保存 · Shift+Enter 换行'}</small>
      <button type="button" className="zh-btn-plain" onClick={() => onClose(true)}>取消</button>
      <button type="button" className="zh-btn-solid zh-btn-confirm" disabled={!latex.trim()} onClick={commit}>确定</button>
    </div>
  </div>, document.body)
}
