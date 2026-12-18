import { useEffect, useRef, useState } from 'react'
import { readArtwork, readArtworkMessage, validArtworkRequest, type ArtworkImage } from './artworkTransfer'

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
