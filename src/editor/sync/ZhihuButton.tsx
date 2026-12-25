import { useRef, type PointerEvent } from 'react'

interface Props {
  onClick(): void
  disabled?: boolean
  busy?: boolean
  label?: string
  busyLabel?: string
}

export function ZhihuButton({
  onClick,
  disabled = false,
  busy = false,
  label = '使用知乎登录',
  busyLabel = '正在前往知乎',
}: Props) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const phase = busy ? 'busy' : 'idle'

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const node = buttonRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const nx = ((event.clientX - rect.left) / Math.max(rect.width, 1) - 0.5) * 2
    const ny = ((event.clientY - rect.top) / Math.max(rect.height, 1) - 0.5) * 2
    node.style.setProperty('--zh-seal-x', `${(nx * 2.4).toFixed(2)}px`)
    node.style.setProperty('--zh-seal-y', `${(ny * 1.6).toFixed(2)}px`)
  }

  const handlePointerLeave = () => {
    const node = buttonRef.current
    if (!node) return
    node.style.setProperty('--zh-seal-x', '0px')
    node.style.setProperty('--zh-seal-y', '0px')
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      className="zh-zhihu-btn"
      data-phase={phase}
      data-busy={busy ? 'true' : undefined}
      disabled={disabled}
      aria-busy={busy}
      aria-live="polite"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={onClick}
    >
      <span className="zh-zhihu-btn__ink" aria-hidden="true" />
      <span className="zh-zhihu-btn__seal" aria-hidden="true">
        <span className="zh-zhihu-btn__halo" />
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
          <path
            d="M5.7 5.2c-.4 2-1.1 3.7-2 5.1l1.5 1c.5-.8 1-1.7 1.3-2.6h2.2v3.1H4.3v1.8h4.2c-.3 2.5-1.5 4.4-3.7 5.7l1.3 1.4c1.9-1.2 3.2-2.9 3.8-5l2.3 2.7 1.4-1.3-3-3.4c.1-.5.2-1 .2-1.5v-.6h2.7v-1.8h-2.7V8.7h2.4V7H7.1c.2-.6.3-1.2.4-1.8H5.7Zm8.4 1.6v12.5h1.8v-1.4h3v1.4h1.8V6.8h-6.6Zm4.8 9.3h-3V8.6h3v7.5Z"
            fill="currentColor"
          />
        </svg>
      </span>
      <span className="zh-zhihu-btn__labels">
        <span data-at={phase === 'idle' ? 'now' : 'past'} aria-hidden={busy}>
          {label}
        </span>
        <span data-at={phase === 'busy' ? 'now' : 'next'} aria-hidden={!busy}>
          <svg className="zh-zhihu-btn__spinner" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".28" strokeWidth="2.5" />
            <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
          {busyLabel}
        </span>
      </span>
    </button>
  )
}
