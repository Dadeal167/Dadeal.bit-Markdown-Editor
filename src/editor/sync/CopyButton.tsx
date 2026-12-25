import { useEffect, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, MouseEvent, Ref } from 'react'
import styles from './CopyButton.module.css'

export interface CopyButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'children' | 'onCopy'> {
  /** The text written to the clipboard. */
  value: string
  /** The resting label. */
  label?: string
  /** Shown and announced after a successful copy. */
  copiedLabel?: string
  /** Shown and announced when the browser refuses the copy. */
  failedLabel?: string
  /** How long the result stays before the button reverts, in milliseconds. */
  timeout?: number
  /** Compact height variant for dense toolbars/headers. */
  compact?: boolean
  /** Called with the value after it reaches the clipboard. */
  onCopy?: (value: string) => void
  ref?: Ref<HTMLButtonElement>
}

export function CopyButton({
  value,
  label = '复制链接',
  copiedLabel = '已复制',
  failedLabel = '复制失败',
  timeout = 1800,
  compact = false,
  onCopy,
  onClick,
  className,
  ref,
  ...props
}: CopyButtonProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const run = useRef(0)

  useEffect(
    () => () => {
      run.current += 1
      clearTimeout(timer.current)
    },
    [],
  )

  const copy = async (event: MouseEvent<HTMLButtonElement>) => {
    onClick?.(event)
    if (event.defaultPrevented) return
    const id = ++run.current
    let copied = true
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value)
      } else {
        const area = document.createElement('textarea')
        area.value = value
        area.setAttribute('readonly', '')
        area.style.cssText = 'position:fixed;opacity:0;pointer-events:none;left:-9999px'
        document.body.appendChild(area)
        area.select()
        copied = document.execCommand('copy')
        area.remove()
      }
    } catch {
      copied = false
    }
    if (id !== run.current) return
    clearTimeout(timer.current)
    setStatus(copied ? 'copied' : 'failed')
    if (copied) onCopy?.(value)
    timer.current = setTimeout(() => setStatus('idle'), timeout)
  }

  return (
    <span className={styles.root}>
      <button
        ref={ref}
        type="button"
        {...props}
        className={[styles.button, compact ? styles.compact : '', className].filter(Boolean).join(' ')}
        data-status={status}
        onClick={(event) => {
          void copy(event)
        }}
      >
        <svg
          className={styles.icon}
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <g className={styles.sheets}>
            <rect x="5.5" y="5.5" width="8" height="8" rx="2" />
            <path d="M10.5 5.5v-1a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h1" />
          </g>
          <path className={styles.check} d="M3.5 8.5l3 3 6-7" pathLength={1} />
          <path className={styles.cross} d="M4.5 4.5l7 7M11.5 4.5l-7 7" pathLength={1} />
        </svg>
        <span className={styles.morph}>
          <span className={styles.word} data-active={status === 'idle' || undefined} aria-hidden={status !== 'idle'}>
            {label}
          </span>
          <span className={styles.word} data-active={status === 'copied' || undefined} aria-hidden={status !== 'copied'}>
            {copiedLabel}
          </span>
          <span className={styles.word} data-active={status === 'failed' || undefined} aria-hidden={status !== 'failed'}>
            {failedLabel}
          </span>
        </span>
      </button>
      <span className={styles.srOnly} role="status" aria-live="polite">
        {status === 'copied' ? copiedLabel : status === 'failed' ? failedLabel : ''}
      </span>
    </span>
  )
}

export interface ShareLinkBarProps {
  value: string
  ariaLabel?: string
  label?: string
  copiedLabel?: string
  failedLabel?: string
  disabled?: boolean
  onCopy?: (value: string) => void
}

export function ShareLinkBar({
  value,
  ariaLabel = '分享链接',
  label = '复制链接',
  copiedLabel = '已复制',
  failedLabel = '复制失败',
  disabled = false,
  onCopy,
}: ShareLinkBarProps) {
  return (
    <div className={styles.bar} data-share-link-bar>
      <input
        type="text"
        className={styles.url}
        value={value}
        title={value}
        aria-label={ariaLabel}
        readOnly
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => event.currentTarget.select()}
      />
      <CopyButton
        value={value}
        label={label}
        copiedLabel={copiedLabel}
        failedLabel={failedLabel}
        disabled={disabled}
        onCopy={onCopy}
      />
    </div>
  )
}
