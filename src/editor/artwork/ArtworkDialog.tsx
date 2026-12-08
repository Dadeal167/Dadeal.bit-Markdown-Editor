import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { readArtwork, readArtworkMessage, validArtworkRequest, type ArtworkImage } from './artworkTransfer'
import '../plots/plotDialog.css'
import './artworkDialog.css'

interface ArtworkDialogProps {
  onApply(artwork: ArtworkImage): string | undefined
  onClose(): void
}

export function ArtworkDialog({ onApply, onClose }: ArtworkDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const titleId = useId()
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const modal = dialog.current
    let ready = false
    let inserted = false
    const timer = window.setTimeout(() => setError('图片转公式加载超时。可以关闭窗口后重试。'), 12000)
    const receive = (event: MessageEvent<unknown>) => {
      const child = frame.current?.contentWindow
      if (!child || event.source !== child || event.origin !== location.origin || inserted) return
      const message = readArtworkMessage(event.data)
      if (message?.type === 'dadealbit:artwork:ready') {
        ready = true
        clearTimeout(timer)
        setError('')
        return
      }
      if (!ready) return
      if (message?.type === 'dadealbit:artwork:cancel') {
        onClose()
        return
      }
      if (message?.type !== 'dadealbit:artwork:image' || !validArtworkRequest(message.id)) return
      const artwork = readArtwork(message)
      const issue = artwork ? onApply(artwork) : '无法读取插图。请降低描图分辨率后重试。'
      child.postMessage({ type: 'dadealbit:artwork:received', id: message.id, error: issue }, location.origin)
      inserted = !issue
    }
    window.addEventListener('message', receive)
    modal?.showModal()
    return () => {
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      modal?.close()
    }
  }, [onApply, onClose])

  return <dialog ref={dialog} className="zh-modal zh-plot-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="zh-modal__head">
      <div id={titleId}>图片转公式</div>
      <button type="button" className="zh-modal__close" onClick={onClose}>关闭</button>
    </header>
    {error && <p role="alert" className="zh-plot-dialog__error">{error}</p>}
    <iframe ref={frame} title="图片转公式工作台" src="/image-to-formula/?embed=editor" />
  </dialog>
}

interface ArtworkPreviewProps extends ArtworkDialogProps {
  artwork: ArtworkImage
  documentTitle: string
}

export function ArtworkPreview({ artwork, documentTitle, onApply, onClose }: ArtworkPreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const modal = dialog.current
    modal?.showModal()
    return () => modal?.close()
  }, [])

  return <dialog ref={dialog} className="zh-modal zh-artwork-preview" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="zh-modal__head">
      <div id={titleId}>插入生成的配图</div>
      <button type="button" className="zh-modal__close" aria-label="关闭配图预览" onClick={onClose}>✕</button>
    </header>
    <div className="zh-modal__body">
      <p>插入到「{documentTitle || '未命名草稿'}」当前光标处。</p>
      <img src={artwork.png} alt={artwork.alt} />
      {error && <p role="alert">{error}</p>}
    </div>
    <footer className="zh-modal__foot">
      <button type="button" className="zh-btn" onClick={onClose}>取消</button>
      <button type="button" className="zh-btn zh-btn--primary"
        onClick={() => setError(onApply(artwork) ?? '')}>插入当前稿件</button>
    </footer>
  </dialog>
}

export function useIncomingArtwork(enabled: boolean) {
  const [incoming, setIncoming] = useState<ArtworkImage | null>(null)
  const [requestId] = useState(() => enabled ? new URL(location.href).searchParams.get('artwork') : null)
  const handled = useRef(false)

  useEffect(() => {
    const sender = window.opener as Window | null
    if (!enabled || !sender || !validArtworkRequest(requestId) || handled.current) return
    const receive = (event: MessageEvent<unknown>) => {
      if (event.source !== sender || event.origin !== location.origin || handled.current) return
      const message = readArtworkMessage(event.data)
      if (message?.type !== 'dadealbit:artwork:image' || message.id !== requestId) return
      const artwork = readArtwork(message)
      if (!artwork) {
        sender.postMessage({ type: 'dadealbit:artwork:received', id: requestId, error: '无法读取插图。' }, location.origin)
        return
      }
      handled.current = true
      const url = new URL(location.href)
      url.searchParams.delete('artwork')
      history.replaceState(history.state, '', url)
      setIncoming(artwork)
      sender.postMessage({ type: 'dadealbit:artwork:received', id: requestId }, location.origin)
    }
    window.addEventListener('message', receive)
    sender.postMessage({ type: 'dadealbit:artwork:ready', id: requestId }, location.origin)
    return () => window.removeEventListener('message', receive)
  }, [enabled, requestId])

  return [incoming, setIncoming] as const
}
