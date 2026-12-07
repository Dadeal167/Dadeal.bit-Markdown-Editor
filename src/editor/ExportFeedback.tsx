import { useEffect, useRef } from 'react'
import { createConfetti } from './toolbar/ui-library/confetti/confetti'

export type ExportEffect = 'export' | 'batch'

export default function ExportFeedback({ effect }: { effect: ExportEffect }) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const element = canvas.current
    if (!element?.getContext('2d')) return
    const particles = createConfetti(element)
    particles.fire({
      x: element.offsetWidth / 2,
      y: element.offsetHeight - 14,
      angle: -Math.PI / 2,
      spread: 2.1,
      speed: 270,
      pieces: 30,
      scale: 0.68,
    })
    return () => particles.dispose()
  }, [effect])

  return <>
    {effect === 'batch' && <canvas className="zh-export-confetti" ref={canvas} aria-hidden="true" />}
    <span className="zh-export-badge" data-export-badge aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="m3.75 8.25 2.65 2.65 5.85-5.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  </>
}
