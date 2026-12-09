import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { readArtwork, readArtworkMessage, validArtworkRequest, type ArtworkImage, type ArtworkProject } from './artworkTransfer'
import '../plots/plotDialog.css'
import './artworkDialog.css'

interface ArtworkDialogProps {
  onApply(artwork: ArtworkImage): string | undefined
  onClose(): void
}

export function ArtworkDialog({ project, onApply, onClose }: ArtworkDialogProps & { project?: ArtworkProject }) {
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
        if (project) child.postMessage({ type: 'dadealbit:artwork:init', project }, location.origin)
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
  }, [project, onApply, onClose])

  return <dialog ref={dialog} className="zh-modal zh-plot-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="zh-modal__head">
      <div id={titleId}>图片转公式</div>
      <button type="button" className="zh-modal__close" onClick={onClose}>关闭</button>
    </header>
    {error && <p role="alert" className="zh-plot-dialog__error">{error}</p>}
    <iframe ref={frame} title="图片转公式工作台" src={project ? "/image-to-formula/?embed=editor&edit=1" : "/image-to-formula/?embed=editor"} />
  </dialog>
}

interface ArtworkPreviewProps {
  artwork: ArtworkImage
  currentId: string
  drafts: ReadonlyArray<{ id: string; title: string; open: boolean }>
  onApply(artwork: ArtworkImage, targetId: string): string | undefined
  onClose(): void
}

export function ArtworkPreview({ artwork, currentId, drafts, onApply, onClose }: ArtworkPreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [selected, setSelected] = useState<string>()
  const target = selected === '' || drafts.some(draft => draft.id === selected) ? selected ?? currentId : currentId
  const [error, setError] = useState('')
  const existing = drafts.filter(draft => draft.open)
  const other = drafts.filter(draft => !draft.open)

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
      <label htmlFor={titleId + '-target'}>目标稿件</label>
      <select id={titleId + '-target'} className="zh-input" value={target}
        onChange={event => { setSelected(event.target.value); setError('') }}>
        {existing.length > 0 && <optgroup label="已打开的草稿">
          {existing.map(draft => <option key={draft.id} value={draft.id}>
            {draft.title || '未命名草稿'}{draft.id === currentId ? '（当前）' : ''}
          </option>)}
        </optgroup>}
        {other.length > 0 && <optgroup label="其他草稿">
          {other.map(draft => <option key={draft.id} value={draft.id}>{draft.title || '未命名草稿'}</option>)}
        </optgroup>}
        <option value="">新建草稿</option>
      </select>
      <img src={artwork.png} alt={artwork.alt} />
      {error && <p role="alert">{error}</p>}
    </div>
    <footer className="zh-modal__foot">
      <button type="button" className="zh-btn" onClick={onClose}>取消</button>
      <button type="button" className="zh-btn zh-btn--primary"
        onClick={() => setError(onApply(artwork, target) ?? '')}>
        {target === currentId ? '插入当前稿件' : target ? '插入所选稿件' : '新建稿件并插入'}
      </button>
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
