import { useEffect, useState } from 'react'
import type { CloudSyncConfig } from './cloudClient'
import { callZhihu, openZhihuAuthorization, useZhihuAvailable } from './zhihuClient'

const tabs = [
  { key: 'contents', label: '我的创作' },
  { key: 'followees', label: '关注用户' },
  { key: 'favlists', label: '公开收藏夹' },
] as const
type ListKind = (typeof tabs)[number]['key']
type Info = {
  connected: boolean
  displayName: string
  avatarUrl?: string
  headline?: string
  profileUrl?: string
  expired: boolean
  dataAvailable: boolean
}
type ListPage = { items: { Title?: string; Fullname?: string; Url?: string }[]; nextOffset: string | null }

function zhihuLink(value: string | undefined) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && (url.hostname === 'zhihu.com' || url.hostname.endsWith('.zhihu.com'))) return url.href
  } catch {
    // Display the name without a link when the upstream URL is invalid.
  }
}

export default function ZhihuAccount({ config, token }: { config: CloudSyncConfig; token: string }) {
  const available = useZhihuAvailable(config)
  const [info, setInfo] = useState<Info>()
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [kind, setKind] = useState<ListKind>()
  const [result, setResult] = useState<ListPage>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!available) return
    const abort = new AbortController()
    void callZhihu<Info>(config, { action: 'status' }, token, abort.signal).then(setInfo).catch(cause => {
      if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : '暂时无法读取知乎状态。')
    })
    return () => abort.abort()
  }, [available, config, token])

  async function link() {
    setBusy(true)
    setError('')
    try { await openZhihuAuthorization(config, token) }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法打开知乎授权。')
      setBusy(false)
    }
  }

  async function read(nextKind: ListKind, offset?: string) {
    setBusy(true)
    setError('')
    setKind(nextKind)
    if (!offset) setResult(undefined)
    try {
      const page = await callZhihu<ListPage>(config, { action: 'list', kind: nextKind, offset }, token)
      setResult(previous => offset && previous ? { ...page, items: [...previous.items, ...page.items] } : page)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法读取知乎列表。')
    } finally { setBusy(false) }
  }

  if (!available) return null
  const profileHref = zhihuLink(info?.profileUrl)
  return <section className="zh-cloud-sharing" aria-label="知乎账号">
    <h3>知乎账号</h3>
    {info?.connected && <div className="zh-zhihu-profile">
      <div className="zh-cloud-avatar-wrap zh-cloud-avatar-wrap--zhihu zh-cloud-avatar-wrap--sm">
        {info.avatarUrl && !avatarFailed ? (
          <img className="zh-cloud-avatar" src={info.avatarUrl} alt="" referrerPolicy="no-referrer" onError={() => setAvatarFailed(true)} />
        ) : (
          <span className="zh-cloud-avatar-fallback" aria-hidden="true">知</span>
        )}
      </div>
      <div className="zh-cloud-profile-meta">
        <div className="zh-cloud-profile-row">
          {profileHref ? (
            <a className="zh-cloud-profile-name" href={profileHref} target="_blank" rel="noopener noreferrer">{info.displayName || '已关联知乎账号'}</a>
          ) : (
            <strong className="zh-cloud-profile-name">{info.displayName || '已关联知乎账号'}</strong>
          )}
          <span className={`zh-cloud-provider-pill${info.expired ? ' zh-cloud-provider-pill--warn' : ' zh-cloud-provider-pill--zhihu'}`}>
            {info.expired ? '授权已过期' : '已关联知乎'}
          </span>
        </div>
        {info.headline && <p className="zh-cloud-profile-sub">{info.headline}</p>}
      </div>
    </div>}
    <div className="zh-cloud-actions">
      <button type="button" className="zh-btn-plain" disabled={!info || busy} onClick={() => void link()}>
        {info?.connected ? '重新授权知乎' : '绑定知乎'}
      </button>
      {info?.connected && !info.expired && info.dataAvailable && tabs.map(tab =>
        <button key={tab.key} type="button" className="zh-btn-plain" disabled={busy} aria-pressed={kind === tab.key}
          onClick={() => void read(tab.key)}>{tab.label}</button>
      )}
    </div>
    {info?.connected && !info.dataAvailable && <p className="zh-cloud-note">知乎数据读取服务尚未配置。</p>}
    {result && (result.items.length ? <ul className="zh-cloud-list" aria-label={tabs.find(tab => tab.key === kind)?.label}>
      {result.items.map((item, index) => {
        const url = zhihuLink(item.Url)
        const name = [item.Title, item.Fullname].find(value => typeof value === 'string' && value.trim()) || '未命名'
        return <li key={index}>{url ? <a href={url} target="_blank" rel="noopener noreferrer">{name}</a> : name}</li>
      })}
    </ul> : <p className="zh-cloud-note">这个列表暂无公开内容。</p>)}
    {result?.nextOffset && kind && <button className="zh-btn-plain" type="button" disabled={busy}
      onClick={() => void read(kind, result.nextOffset ?? undefined)}>加载更多</button>}
    {busy && <p className="zh-cloud-note" role="status">正在处理…</p>}
    {error && <p className="zh-cloud-error" role="alert">{error}</p>}
  </section>
}

