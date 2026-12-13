import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'

type Point = [number, number]
type Stroke = Point[]
const maxStrokes = 120
const maxPoints = 140
const clamp = (value: number) => Math.max(0, Math.min(1, value))

function readStrokes(key: string): Stroke[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(value)) return []
    return value.slice(-maxStrokes).filter(Array.isArray).map((stroke: unknown[]) => stroke
      .slice(0, maxPoints)
      .filter((point): point is Point => Array.isArray(point) && point.length === 2 &&
        point.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate)))
      .map(([x, y]): Point => [clamp(x), clamp(y)]))
  } catch {
    return []
  }
}

export default function ScratchPad({ documentId, onClose }: { documentId: string; onClose(): void }) {
  const storageKey = 'dadealbit:scratch:' + documentId
  const [strokes, setStrokes] = useState(() => readStrokes(storageKey))
  const [saveFailed, setSaveFailed] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawing = useRef<{ pointer: number; points: Stroke } | null>(null)
  const saved = useRef(strokes)
  saved.current = strokes

  function draw() {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const { width, height } = element
    context.clearRect(0, 0, width, height)
    context.strokeStyle = document.documentElement.dataset.theme === 'dark' ? '#dde1e7' : '#24324d'
    context.fillStyle = context.strokeStyle
    context.lineWidth = Math.max(2, width / 180)
    context.lineCap = 'round'
    context.lineJoin = 'round'
    const active = drawing.current?.points
    for (const stroke of active ? [...saved.current, active] : saved.current) {
      const first = stroke[0]
      if (!first) continue
      context.beginPath()
      if (stroke.length === 1) {
        context.arc(first[0] * width, first[1] * height, context.lineWidth / 2, 0, Math.PI * 2)
        context.fill()
        continue
      }
      context.moveTo(first[0] * width, first[1] * height)
      for (const [x, y] of stroke.slice(1)) context.lineTo(x * width, y * height)
      context.stroke()
    }
  }

  useLayoutEffect(() => {
    const element = canvas.current!
    const resize = () => {
      const scale = Math.min(2, window.devicePixelRatio || 1)
      element.width = Math.max(1, Math.round(element.clientWidth * scale))
      element.height = Math.max(1, Math.round(element.clientHeight * scale))
      draw()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    const themeObserver = new MutationObserver(draw)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    resize()
    return () => { observer.disconnect(); themeObserver.disconnect() }
  }, [])
  useLayoutEffect(draw, [strokes])

  function save(next: Stroke[]) {
    setStrokes(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setSaveFailed(false)
    } catch {
      setSaveFailed(true)
    }
  }

  function pointFrom(event: PointerEvent<HTMLCanvasElement>): Point {
    const box = event.currentTarget.getBoundingClientRect()
    return [clamp((event.clientX - box.left) / box.width), clamp((event.clientY - box.top) / box.height)]
      .map((value) => Math.round(value * 10000) / 10000) as Point
  }

  return (
    <aside className="zh-scratch" aria-label="当前文档草稿纸">
      <header>
        <strong>草稿纸</strong>
        <button type="button" className="zh-btn-plain" onClick={onClose}>收起</button>
      </header>
      <canvas
        ref={canvas}
        aria-label="用鼠标或触屏在此涂画"
        onPointerDown={(event) => {
          if (event.button !== 0 || drawing.current || strokes.length >= maxStrokes) return
          drawing.current = { pointer: event.pointerId, points: [pointFrom(event)] }
          event.currentTarget.setPointerCapture(event.pointerId)
          draw()
        }}
        onPointerMove={(event) => {
          const active = drawing.current
          if (!active || active.pointer !== event.pointerId) return
          if (active.points.length >= maxPoints) active.points = active.points.filter((_, index) => index % 2 === 0)
          active.points.push(pointFrom(event))
          draw()
        }}
        onPointerUp={(event) => {
          const active = drawing.current
          if (!active || active.pointer !== event.pointerId) return
          drawing.current = null
          save([...strokes, active.points])
        }}
        onLostPointerCapture={() => {
          if (!drawing.current) return
          drawing.current = null
          draw()
        }}
      />
      <footer>
        <button type="button" className="zh-btn-plain" disabled={!strokes.length} onClick={() => save(strokes.slice(0, -1))}>撤销上一笔</button>
        <span role="status">{saveFailed ? '浏览器存储不可用，草稿目前仅保留在此面板。'
          : strokes.length >= maxStrokes ? '已达到 120 笔。可以撤销上一笔继续画。' : '跟随当前文档，仅保存在此浏览器。'}</span>
      </footer>
    </aside>
  )
}
