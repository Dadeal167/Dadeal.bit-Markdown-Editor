import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { CARD_THEMES, type CardThemeId } from './exportCardImage'
import { slideThemeStyle, type SlideDeck } from './slideDeck'
import './slideDeck.css'

interface Props {
  deck: SlideDeck
  onClose(): void
}

function SlideContent({ deck, index }: { deck: SlideDeck; index: number }) {
  if (index > 0) {
    return <div className="zh-slide-deck__content" dangerouslySetInnerHTML={{ __html: deck.slides[index].html }} />
  }
  return (
    <div className="zh-slide-deck__cover">
      <h1>{deck.title}</h1>
      {deck.subtitle && <p>{deck.subtitle}</p>}
      <p className="zh-slide-deck__date">{deck.date}</p>
    </div>
  )
}

function fitPrintPages(container: HTMLElement) {
  container.dataset.measuring = ''
  try {
    for (const sheet of container.querySelectorAll<HTMLElement>('.zh-slide-deck__print-page')) {
      const content = sheet.firstElementChild as HTMLElement
      const scale = Math.min(1, sheet.clientWidth / content.scrollWidth, sheet.clientHeight / content.scrollHeight)
      if (scale > 0) content.style.setProperty('--slide-print-scale', String(scale))
    }
  } finally {
    delete container.dataset.measuring
  }
}

export default function SlideDeckModal({ deck, onClose }: Props) {
  const [page, setPage] = useState(0)
  const [theme, setTheme] = useState<CardThemeId>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'night' : 'paper',
  )
  const [overview, setOverview] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [notice, setNotice] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLElement>(null)
  const thumbnail = useRef<HTMLButtonElement>(null)
  const paletteButton = useRef<HTMLButtonElement>(null)
  const printDeck = useRef<HTMLDivElement>(null)
  const lastPage = deck.slides.length - 1
  const colors = slideThemeStyle(theme)
  const selectedTheme = CARD_THEMES.find((item) => item.id === theme) ?? CARD_THEMES[0]

  useLayoutEffect(() => {
    const element = dialog.current
    const fullscreenTarget = frame.current
    if (!element || !fullscreenTarget) return
    const syncFullscreen = () => setFullscreen(document.fullscreenElement === fullscreenTarget)
    const preparePrint = () => {
      if (printDeck.current) fitPrintPages(printDeck.current)
    }
    element.showModal()
    stage.current?.focus({ preventScroll: true })
    document.addEventListener('fullscreenchange', syncFullscreen)
    window.addEventListener('beforeprint', preparePrint)
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen)
      window.removeEventListener('beforeprint', preparePrint)
      if (document.fullscreenElement === fullscreenTarget) void document.exitFullscreen().catch(() => {})
      element.close()
    }
  }, [])

  useLayoutEffect(() => {
    if (overview) thumbnail.current?.focus()
    else if (stage.current) stage.current.scrollTop = 0
  }, [overview, page])

  const setSlide = (next: number) => setPage(Math.min(lastPage, Math.max(0, next)))

  function changeOverview(next: boolean) {
    setPaletteOpen(false)
    setOverview(next)
    if (!next) requestAnimationFrame(() => stage.current?.focus({ preventScroll: true }))
  }

  async function toggleFullscreen() {
    const target = frame.current
    if (!target) return
    setNotice('')
    try {
      if (document.fullscreenElement === target) await document.exitFullscreen()
      else if (typeof target.requestFullscreen === 'function') await target.requestFullscreen()
      else setNotice('当前浏览器无法进入全屏。')
    } catch {
      setNotice('当前浏览器无法切换全屏。')
    }
  }

  async function printSlides() {
    const container = printDeck.current
    if (!container || printing) return
    setPrinting(true)
    setNotice('')
    let timeout: number | undefined
    try {
      if (frame.current && document.fullscreenElement === frame.current) await document.exitFullscreen()
      await Promise.race([
        Promise.all(Array.from(container.querySelectorAll('img'), (img) => img.decode().catch(() => {}))),
        new Promise<void>((resolve) => { timeout = window.setTimeout(resolve, 1800) }),
      ])
      if (!container.isConnected) return
      fitPrintPages(container)
      window.print()
    } catch {
      setNotice('无法打开打印窗口。')
    } finally {
      window.clearTimeout(timeout)
      if (container.isConnected) setPrinting(false)
    }
  }

  function handleKey(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Escape') {
      event.preventDefault()
      if (paletteOpen) {
        setPaletteOpen(false)
        paletteButton.current?.focus()
        return
      }
      onClose()
      return
    }
    if (event.key.toLowerCase() === 'g' || event.key.toLowerCase() === 'f') {
      event.preventDefault()
      if (event.repeat) return
      if (event.key.toLowerCase() === 'g') changeOverview(!overview)
      else void toggleFullscreen()
      return
    }
    if (event.key === ' ' && event.target instanceof HTMLElement && event.target.closest('button, a[href]')) return
    switch (event.key) {
      case 'Home':
        setSlide(0)
        break
      case 'End':
        setSlide(lastPage)
        break
      case 'ArrowRight':
      case 'PageDown':
      case ' ':
        setSlide(page + 1)
        break
      case 'ArrowLeft':
      case 'PageUp':
        setSlide(page - 1)
        break
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <>
      <dialog className="zh-slide-deck" data-slide-deck data-slide-theme={theme} ref={dialog}
        aria-label="幻灯片演示模式" onKeyDown={handleKey}
        onCancel={(event) => { event.preventDefault(); onClose() }}>
        <div className="zh-slide-deck__frame" ref={frame} style={colors}>
          <header className="zh-slide-deck__toolbar">
            <strong className="zh-slide-deck__document" title={deck.title}>{deck.title}</strong>
            <div className="zh-slide-deck__actions">
              <div className="zh-slide-deck__palette" onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setPaletteOpen(false)
              }}>
                <button type="button" ref={paletteButton} aria-expanded={paletteOpen}
                  onClick={() => setPaletteOpen(!paletteOpen)}>
                  <span className="zh-slide-deck__swatch" style={{ background: selectedTheme.swatch }} aria-hidden="true" />
                  配色
                </button>
                {paletteOpen && (
                  <div className="zh-slide-deck__swatches" role="group" aria-label="幻灯片配色">
                    {CARD_THEMES.map((item) => (
                      <button key={item.id} type="button" aria-pressed={theme === item.id} onClick={() => {
                        setTheme(item.id)
                        setPaletteOpen(false)
                        paletteButton.current?.focus()
                      }}>
                        <span className="zh-slide-deck__swatch" style={{ background: item.swatch }} aria-hidden="true" />
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" aria-pressed={overview} aria-keyshortcuts="G" onClick={() => changeOverview(!overview)}>
                网格总览
              </button>
              <button type="button" aria-pressed={fullscreen} aria-keyshortcuts="F" onClick={() => void toggleFullscreen()}>
                {fullscreen ? '退出全屏' : '全屏'}
              </button>
              <button type="button" disabled={printing} onClick={() => void printSlides()}>
                {printing ? '准备打印' : '打印 / 导出 PDF 幻灯片'}
              </button>
              <button type="button" aria-keyshortcuts="Escape" onClick={onClose}>退出演播</button>
            </div>
          </header>

          {overview ? (
            <section className="zh-slide-deck__overview" aria-label="幻灯片总览">
              {deck.slides.map((slide, index) => (
                <div className="zh-slide-deck__thumbnail" key={index}>
                  <div className="zh-slide-deck__preview zh-slide-deck__paper" inert aria-hidden="true">
                    <SlideContent deck={deck} index={index} />
                  </div>
                  <button type="button" aria-label={`第 ${index + 1} 页 ${slide.title}`}
                    aria-current={page === index ? 'page' : undefined} ref={page === index ? thumbnail : undefined}
                    title={slide.title} onClick={() => { setSlide(index); changeOverview(false) }}>
                    <span>{index + 1}</span><span>{slide.title}</span>
                  </button>
                </div>
              ))}
            </section>
          ) : (
            <div className="zh-slide-deck__viewport">
              <article ref={stage} tabIndex={-1} className="zh-slide-deck__slide zh-slide-deck__paper"
                data-slide-page={page + 1} aria-label={deck.slides[page].title}>
                <SlideContent deck={deck} index={page} />
              </article>
            </div>
          )}

          <footer className="zh-slide-deck__controls">
            <button type="button" disabled={!page} onClick={() => setSlide(page - 1)}>上一页</button>
            <progress value={page + 1} max={lastPage + 1} aria-label="演播进度" />
            <span className="zh-slide-deck__number" role="status" aria-atomic="true">{page + 1} / {lastPage + 1}</span>
            <button type="button" disabled={page === lastPage} onClick={() => setSlide(page + 1)}>下一页</button>
          </footer>
          {notice && <p className="zh-slide-deck__notice" role="alert">{notice}</p>}
        </div>
      </dialog>
      {createPortal(
        <div id="zh-slide-deck-print" className="zh-slide-deck__print" ref={printDeck} style={colors} aria-hidden="true">
          {deck.slides.map((_, index) => (
            <article className="zh-slide-deck__print-page zh-slide-deck__paper" key={index}>
              <div className="zh-slide-deck__print-fit"><SlideContent deck={deck} index={index} /></div>
            </article>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}
