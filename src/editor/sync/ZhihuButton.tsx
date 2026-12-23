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
  busyLabel = '正在前往知乎…',
}: Props) {
  const buttonRef = useRef<HTMLButtonElement>(null)

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const node = buttonRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 100
    const y = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * 100
    node.style.setProperty('--zh-btn-x', `${x.toFixed(1)}%`)
    node.style.setProperty('--zh-btn-y', `${y.toFixed(1)}%`)
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      className="zh-zhihu-btn"
      data-busy={busy ? 'true' : undefined}
      disabled={disabled}
      aria-busy={busy}
      onPointerMove={handlePointerMove}
      onClick={onClick}
    >
      <span className="zh-zhihu-btn__glow" aria-hidden="true" />
      <span className="zh-zhihu-btn__sheen" aria-hidden="true" />
      <span className="zh-zhihu-btn__badge" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <path
            d="M5.7 5.2c-.4 2-1.1 3.7-2 5.1l1.5 1c.5-.8 1-1.7 1.3-2.6h2.2v3.1H4.3v1.8h4.2c-.3 2.5-1.5 4.4-3.7 5.7l1.3 1.4c1.9-1.2 3.2-2.9 3.8-5l2.3 2.7 1.4-1.3-3-3.4c.1-.5.2-1 .2-1.5v-.6h2.7v-1.8h-2.7V8.7h2.4V7H7.1c.2-.6.3-1.2.4-1.8H5.7Zm8.4 1.6v12.5h1.8v-1.4h3v1.4h1.8V6.8h-6.6Zm4.8 9.3h-3V8.6h3v7.5Z"
            fill="currentColor"
          />
        </svg>
      </span>
      <span className="zh-zhihu-btn__label">{busy ? busyLabel : label}</span>
      <span className="zh-zhihu-btn__trail" aria-hidden="true">
        {busy ? (
          <svg className="zh-zhihu-btn__spinner" width="16" height="16" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".28" strokeWidth="2.4" />
            <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        ) : (
          <svg className="zh-zhihu-btn__arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12h14" />
            <path d="m13 6 6 6-6 6" />
          </svg>
        )}
      </span>
    </button>
  )
}
