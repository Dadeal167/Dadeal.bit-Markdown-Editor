import { useEffect, useState } from 'react'
import DOMPurify from 'dompurify'
import { cloudConfig } from './cloudConfig'
import './cloudSync.css'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VIEW_POLICY = "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"

interface Snapshot { title: string; html: string }

async function loadSnapshot(token: string, signal: AbortSignal): Promise<Snapshot | null> {
  if (!cloudConfig || !UUID.test(token)) return null
  const response = await fetch(cloudConfig.url + '/rest/v1/rpc/read_markdown_share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: cloudConfig.publishableKey },
    body: JSON.stringify({ p_token: token }),
    signal,
    credentials: 'omit',
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('无法读取讲义。')
  const [snapshot] = await response.json()
  if (typeof snapshot?.title !== 'string' || typeof snapshot.html !== 'string') return null
  const documentElement = DOMPurify.sanitize(snapshot.html, {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    FORBID_TAGS: ['base', 'meta', 'script', 'frame', 'iframe', 'object', 'embed', 'form'],
  })
  if (!(documentElement instanceof Element)) throw new Error('无法读取讲义。')
  // Keep table-of-contents and equation links inside the sandboxed document.
  for (const link of documentElement.querySelectorAll('a[href^="#"]')) {
    link.setAttribute('href', 'about:srcdoc' + link.getAttribute('href'))
  }
  const head = '<head><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta http-equiv="Content-Security-Policy" content="' + VIEW_POLICY + '">'
  return { title: snapshot.title, html: '<!doctype html>' + documentElement.outerHTML.replace('<head>', head) }
}

export default function SharedDocument({ token }: { token: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void loadSnapshot(token, controller.signal).then(setSnapshot).catch(() => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => controller.abort()
  }, [token, attempt])

  return <main className="zh-shared">
    <header><a href="./">Dadealbit 编辑器</a><span>只读讲义</span></header>
    {error ? <div className="zh-shared-message" role="alert">无法读取讲义。
      <button type="button" onClick={() => { setError(false); setAttempt(attempt + 1) }}>重试</button>
    </div> : snapshot ? <iframe title={snapshot.title || '只读讲义'} sandbox="" referrerPolicy="no-referrer" srcDoc={snapshot.html} />
      : <p className="zh-shared-message" role="status">{snapshot === null ? '分享链接已撤销或无效。' : '正在打开讲义…'}</p>}
  </main>
}
