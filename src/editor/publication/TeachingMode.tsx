import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import DOMPurify from 'dompurify'
import { initializeHandoutWidgets } from './interactiveHandout'
import { initializeHandoutGeometry } from './interactiveGeometry'

function divideSlides(html: string) {
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ADD_FORBID_CONTENTS: ['annotation'],
    FORBID_TAGS: ['iframe', 'style', 'script'],
    FORBID_ATTR: ['action', 'formaction'],
  })
  const pages: string[][] = []
  let slide: string[] = []
  for (const block of fragment.children) {
    if (slide.length && (block.matches('h1,h2,h3') || slide.length >= 8)) {
      pages.push(slide)
      slide = []
    }
    slide.push(block.outerHTML)
  }
  if (slide.length) pages.push(slide)
  return pages.length ? pages : [[]]
}

export default function TeachingMode({ title, html, onClose }: { title: string; html: string; onClose(): void }) {
  const [pages] = useState(() => divideSlides(html))
  const [page, setPage] = useState(0)
  const [revealed, setRevealed] = useState(1)
  const [tool, setTool] = useState<'off' | 'pen' | 'laser'>('off')
  const dialog = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const laser = useRef<HTMLSpanElement>(null)
  const drawing = useRef<number | null>(null)
  const blocks = pages[page]

  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    stage.current?.focus()
    return () => element.close()
  }, [])

  useLayoutEffect(() => {
    const element = canvas.current!
    const context = element.getContext('2d')
    if (!context) return
    const resize = () => {
      const scale = Math.min(2, window.devicePixelRatio || 1)
      element.width = Math.max(1, Math.round(element.clientWidth * scale))
      element.height = Math.max(1, Math.round(element.clientHeight * scale))
      context.setTransform(scale, 0, 0, scale, 0, 0)
      context.strokeStyle = '#bf1d36'
      context.lineCap = 'round'
      context.lineJoin = 'round'
      context.lineWidth = 3
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    return () => observer.disconnect()
  }, [page])

  useLayoutEffect(() => {
    const scroll = stage.current
    if (scroll) {
      initializeHandoutWidgets(scroll)
      initializeHandoutGeometry(scroll)
    }
    if (revealed > 1) scroll?.lastElementChild?.scrollIntoView({ block: 'nearest' })
  }, [page, revealed])

  function toSlide(next: number) {
    if (next < 0 || next >= pages.length) return
    setPage(next)
    setRevealed(1)
    if (stage.current) stage.current.scrollTop = 0
  }

  function nextStep() {
    if (revealed < blocks.length) setRevealed(revealed + 1)
    else toSlide(page + 1)
  }

  function togglePointerTool(next: 'pen' | 'laser') {
    if (laser.current) laser.current.hidden = true
    setTool(tool === next ? 'off' : next)
    stage.current?.focus({ preventScroll: true })
  }

  function pointerLocation(event: PointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    return [event.clientX - box.left, event.clientY - box.top] as const
  }

  return (
    <dialog className="zh-teaching" ref={dialog} aria-label="板书讲课模式" onCancel={(event) => { event.preventDefault(); onClose() }}
      onKeyDown={(event) => {
        if (event.target instanceof HTMLElement && event.target.matches('button, input, select, textarea, a')) return
        if (event.code === 'Space' || event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault()
          if (event.key === 'ArrowLeft') {
            if (revealed > 1) setRevealed(revealed - 1)
            else toSlide(page - 1)
          } else nextStep()
        }
      }}>
      <header>
        <strong>{title || '未命名讲义'}</strong>
        <span aria-live="polite">第 {page + 1} / {pages.length} 页</span>
        <button type="button" className="zh-btn-plain" onClick={onClose}>退出讲课</button>
      </header>
      <div className="zh-teaching__body" data-tool={tool}>
        <div className="zh-teaching__slide" tabIndex={-1} ref={stage}>
          {blocks.slice(0, revealed).map((html, index) => <div key={page + ':' + index} dangerouslySetInnerHTML={{ __html: html }} />)}
          {blocks.length === 0 && <p>当前文档没有正文。</p>}
        </div>
        <canvas ref={canvas} aria-hidden="true"
          onPointerDown={(event) => {
            if (tool !== 'pen' || event.button !== 0 || drawing.current !== null) return
            const context = event.currentTarget.getContext('2d')
            if (!context) return
            drawing.current = event.pointerId
            event.currentTarget.setPointerCapture(event.pointerId)
            const [x, y] = pointerLocation(event)
            context.beginPath()
            context.moveTo(x, y)
            context.lineTo(x + 0.1, y)
            context.stroke()
          }}
          onPointerMove={(event) => {
            const [x, y] = pointerLocation(event)
            if (tool === 'laser' && laser.current) {
              laser.current.hidden = false
              laser.current.style.transform = 'translate(' + x + 'px,' + y + 'px)'
            }
            if (drawing.current !== event.pointerId) return
            const context = event.currentTarget.getContext('2d')
            if (!context) return
            context.lineTo(x, y)
            context.stroke()
            context.beginPath()
            context.moveTo(x, y)
          }}
          onPointerLeave={() => { if (laser.current) laser.current.hidden = true }}
          onLostPointerCapture={() => { drawing.current = null }}
        />
        <span className="zh-teaching__laser" aria-hidden="true" ref={laser} hidden />
      </div>
      <footer>
        <button type="button" className="zh-btn-plain" disabled={page === 0} onClick={() => toSlide(page - 1)}>上一页</button>
        <button type="button" className="zh-btn-solid" disabled={page === pages.length - 1 && revealed >= blocks.length}
          onClick={() => { nextStep(); stage.current?.focus({ preventScroll: true }) }}>{revealed < blocks.length ? '下一步' : '下一页'}</button>
        <button type="button" className="zh-btn-plain" aria-pressed={tool === 'pen'} onClick={() => togglePointerTool('pen')}>红笔</button>
        <button type="button" className="zh-btn-plain" aria-pressed={tool === 'laser'} onClick={() => togglePointerTool('laser')}>激光笔</button>
        <button type="button" className="zh-btn-plain" onClick={() => {
          const context = canvas.current?.getContext('2d')
          if (context) context.clearRect(0, 0, context.canvas.width, context.canvas.height)
        }}>清除批注</button>
      </footer>
    </dialog>
  )
}
