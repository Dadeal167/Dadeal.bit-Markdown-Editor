import { useLayoutEffect, useRef, useState } from 'react'
import { isSavedPlot, type SavedPlot } from './plotState'
import './plotDialog.css'

interface Props {
  initialState: string | null
  expression?: string
  onApply(plot: SavedPlot): string | undefined
  onClose(): void
}

export default function PlotDialog({ initialState, expression, onApply, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const modal = dialog.current
    modal?.showModal()
    let ready = false
    let saved = false
    const timer = window.setTimeout(() => setError('绘图工具加载超时。请关闭窗口后重试。'), 12000)
    const receive = (event: MessageEvent<unknown>) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow ||
          !event.data || typeof event.data !== 'object' || saved) return
      const message = event.data as Record<string, unknown>
      if (message.type === 'dadealbit:plot:ready') {
        if (ready) return
        ready = true
        window.clearTimeout(timer)
        setError('')
        frame.current?.contentWindow?.postMessage({ type: 'dadealbit:plot:init', state: initialState, expression }, location.origin)
      } else if (ready && message.type === 'dadealbit:plot:save') {
        const issue = isSavedPlot(message) ? onApply(message) : '无法读取这张图的作图数据。请重试。'
        if (issue) setError(issue)
        else saved = true
      } else if (ready && message.type === 'dadealbit:plot:cancel') {
        onClose()
      }
    }
    window.addEventListener('message', receive)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('message', receive)
      modal?.close()
    }
  }, [initialState, expression, onApply, onClose])

  const themeParam = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'

  return (
    <dialog ref={dialog} className="zh-modal zh-plot-dialog" aria-labelledby="zh-plot-title"
      onCancel={(event) => { event.preventDefault(); onClose() }}>
      <header className="zh-modal__head">
        <div id="zh-plot-title">坐标绘图</div>
        <button type="button" className="zh-modal__close" onClick={onClose}>关闭</button>
      </header>
      {error && <p role="alert" className="zh-plot-dialog__error">{error}</p>}
      <iframe ref={frame} title="坐标绘图工具" src={`/plot/?embed=1&theme=${themeParam}`} />
    </dialog>
  )
}
