import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { Editor } from '@tiptap/core'
import { getCloudSyncClient, type CloudSyncConfig } from './cloudClient'
import { callZhihu, openZhihuAuthorization, useZhihuAvailable } from './zhihuClient'
import { zhihuImportUrl } from '../zhihuImport'
import './zhihuSidebar.css'

type SubTab = 'contents' | 'favlists' | 'collections' | 'followees'
type ContentFilter = 'all' | 'article' | 'answer' | 'pin'
type SortField = 'ts' | 'like_count'

interface ZhihuStatus {
  connected: boolean
  displayName: string
  avatarUrl?: string
  headline?: string
  profileUrl?: string
  expired: boolean
  dataAvailable: boolean
}

interface ContentItem {
  ContentType?: string
  Title?: string
  Summary?: string
  Url?: string
  CreatedAt?: number
  FavTime?: number
  LikeCount?: number
  CommentCount?: number
  FavoriteCount?: number
  Author?: { Name?: string; Url?: string; Headline?: string }
}

interface FavlistItem {
  UrlToken?: string | number
  Url?: string
  Title?: string
  Description?: string
  IsPublic?: boolean
}

interface FolloweeItem {
  Fullname?: string
  UrlToken?: string
  Url?: string
  AvatarUrl?: string
  Headline?: string
  FollowerCount?: number
}

interface ListPage<T> {
  items: T[]
  nextOffset: string | null
}

interface Props {
  config: CloudSyncConfig
  editor: Editor | null
  onOpenAuth(): void
  onImportUrl(url: string, title?: string): void
  onQuoted(): void
  onOpenPublish?(): void
}

const SUB_TABS: readonly { id: SubTab; label: string }[] = [
  { id: 'contents', label: '创作' },
  { id: 'favlists', label: '收藏夹' },
  { id: 'collections', label: '近期收藏' },
  { id: 'followees', label: '关注' },
]

const CONTENT_FILTERS: readonly { id: ContentFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'article', label: '文章' },
  { id: 'answer', label: '回答' },
  { id: 'pin', label: '想法' },
]

const TYPE_LABELS: Record<string, string> = {
  article: '文章',
  answer: '回答',
  pin: '想法',
  question: '提问',
  zvideo: '视频',
}

function safeZhihuUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const parsed = new URL(value.trim())
    const host = parsed.hostname.toLowerCase()
    if (parsed.protocol === 'https:' && (host === 'zhihu.com' || host.endsWith('.zhihu.com'))) {
      return parsed.href
    }
  } catch { /* ignore */ }
  return ''
}

function safeZhimgUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const parsed = new URL(value.trim())
    const host = parsed.hostname.toLowerCase()
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && (host === 'zhimg.com' || host.endsWith('.zhimg.com'))) {
      parsed.protocol = 'https:'
      return parsed.href
    }
  } catch { /* ignore */ }
  return ''
}

function formatCount(n: unknown): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '0'
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(Math.round(n))
}

function formatDate(ts: unknown): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return ''
  const ms = ts > 1e12 ? ts : ts * 1000
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export default function ZhihuSidebarPanel({
  config,
  editor,
  onOpenAuth,
  onImportUrl,
  onQuoted,
  onOpenPublish,
}: Props) {
  const available = useZhihuAvailable(config)
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [status, setStatus] = useState<ZhihuStatus | undefined>(undefined)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [subTab, setSubTab] = useState<SubTab>('contents')
  const [contentFilter, setContentFilter] = useState<ContentFilter>('all')
  const [sortField, setSortField] = useState<SortField>('ts')
  const [search, setSearch] = useState('')
  const [activeFavlist, setActiveFavlist] = useState<{ token: string; title: string } | null>(null)
  const [items, setItems] = useState<Record<string, unknown>[]>([])
  const [nextOffset, setNextOffset] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [authBusy, setAuthBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadedKey, setLoadedKey] = useState('')
  const reqAbort = useRef<AbortController | null>(null)

  useEffect(() => {
    let alive = true
    const client = getCloudSyncClient(config)
    void client.auth.getSession().then(({ data }) => {
      if (alive) setSession(data.session ?? null)
    }).catch(() => {
      if (alive) setSession(null)
    })
    const { data } = client.auth.onAuthStateChange((_ev, next) => {
      if (alive) setSession(next ?? null)
    })
    return () => {
      alive = false
      data.subscription.unsubscribe()
    }
  }, [config])

  const accessToken = session?.access_token

  useEffect(() => {
    setAvatarFailed(false)
    setItems([])
    setNextOffset(null)
    setLoadedKey('')
    setActiveFavlist(null)
    if (!available || !accessToken) {
      setStatus(undefined)
      return
    }
    const abort = new AbortController()
    setError('')
    void callZhihu<ZhihuStatus>(config, { action: 'status' }, accessToken, abort.signal)
      .then((res) => {
        if (!abort.signal.aborted) setStatus(res)
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : '暂时无法读取知乎状态。')
      })
    return () => abort.abort()
  }, [available, config, accessToken])

  const loadList = useCallback(
    async (opts: {
      tab: SubTab
      filter?: ContentFilter
      sort?: SortField
      favlist?: { token: string; title: string } | null
      offset?: string
    }) => {
      if (!accessToken) return
      reqAbort.current?.abort()
      const abort = new AbortController()
      reqAbort.current = abort
      setBusy(true)
      setError('')

      const kind = opts.tab === 'favlists' && opts.favlist ? 'favlist_contents' : opts.tab
      const payload: Record<string, unknown> = { action: 'list', kind }
      if (opts.offset) payload.offset = opts.offset
      if (kind === 'contents') {
        payload.contentType = opts.filter ?? contentFilter
        payload.sortField = opts.sort ?? sortField
        payload.sortOrder = 'desc'
      }
      if (kind === 'favlist_contents' && opts.favlist) {
        payload.favlistUrlToken = opts.favlist.token
      }

      if (!opts.offset) {
        setItems([])
        setNextOffset(null)
      }

      try {
        const page = await callZhihu<ListPage<Record<string, unknown>>>(config, payload, accessToken, abort.signal)
        if (abort.signal.aborted) return
        setItems((prev) => (opts.offset ? [...prev, ...page.items] : page.items))
        setNextOffset(page.nextOffset)
        setLoadedKey(`${kind}:${opts.filter ?? ''}:${opts.sort ?? ''}:${opts.favlist?.token ?? ''}`)
      } catch (cause) {
        if (!abort.signal.aborted) {
          setError(cause instanceof Error ? cause.message : '暂时无法读取知乎内容。')
        }
      } finally {
        if (!abort.signal.aborted) setBusy(false)
      }
    },
    [accessToken, config, contentFilter, sortField],
  )

  useEffect(() => () => reqAbort.current?.abort(), [])

  // Auto-load initial "创作" list once connected & dataAvailable
  const canReadData = Boolean(status?.connected && !status.expired && status.dataAvailable)
  useEffect(() => {
    if (!canReadData || loadedKey || busy) return
    void loadList({ tab: subTab, filter: contentFilter, sort: sortField, favlist: activeFavlist })
  }, [canReadData, loadedKey, busy, loadList, subTab, contentFilter, sortField, activeFavlist])

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) => {
      const hay = [item.Title, item.Summary, item.Description, item.Fullname, item.Headline]
        .filter((v): v is string => typeof v === 'string')
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [items, search])

  const authorize = async () => {
    setAuthBusy(true)
    setError('')
    try {
      await openZhihuAuthorization(config, accessToken)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法打开知乎授权。')
      setAuthBusy(false)
    }
  }

  const switchSubTab = (next: SubTab) => {
    setSubTab(next)
    setActiveFavlist(null)
    setSearch('')
    setExpanded({})
    if (canReadData) {
      void loadList({ tab: next, filter: contentFilter, sort: sortField, favlist: null })
    }
  }

  const switchFilter = (next: ContentFilter) => {
    setContentFilter(next)
    setExpanded({})
    if (canReadData) void loadList({ tab: 'contents', filter: next, sort: sortField })
  }

  const toggleSort = () => {
    const next: SortField = sortField === 'ts' ? 'like_count' : 'ts'
    setSortField(next)
    setExpanded({})
    if (canReadData) void loadList({ tab: 'contents', filter: contentFilter, sort: next })
  }

  const insertQuote = (itemTitle: string, url: string, summary: string) => {
    if (!editor) return
    const nodes: Record<string, unknown>[] = [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: itemTitle || url, marks: [{ type: 'link', attrs: { href: url } }] },
        ],
      },
    ]
    if (summary) {
      nodes.push({
        type: 'blockquote',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: summary }] }],
      })
    }
    editor.chain().focus().insertContent(nodes).run()
    onQuoted()
  }

  const openFavlist = (fav: FavlistItem) => {
    const token = fav.UrlToken !== undefined ? String(fav.UrlToken).trim() : ''
    if (!/^\d{1,19}$/.test(token)) return
    const next = { token, title: fav.Title?.trim() || '公开收藏夹' }
    setActiveFavlist(next)
    setSearch('')
    setExpanded({})
    void loadList({ tab: 'favlists', favlist: next })
  }

  if (!available) {
    return (
      <div className="zh-zhihu-side" data-zhihu-sidebar>
        <div className="zh-zhihu-side__card">
          <h4>知乎创作空间</h4>
          <p className="zh-zhihu-side__muted">
            知乎登录与公开创作同步在官网在线版（dadealbit.xyz/editor/）可用。当前仍可直接导入知乎链接或发到知乎草稿箱。
          </p>
          <div className="zh-zhihu-side__btn-row">
            <button type="button" className="zh-btn-plain" onClick={() => onImportUrl('')}>
              导入知乎链接
            </button>
            {onOpenPublish && (
              <button type="button" className="zh-btn-plain" onClick={onOpenPublish}>
                发草稿箱
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  if (session === undefined) {
    return (
      <div className="zh-zhihu-side" data-zhihu-sidebar>
        <p className="zh-zhihu-side__muted" role="status">正在读取登录状态…</p>
      </div>
    )
  }

  if (!session) {
    return (
      <div className="zh-zhihu-side" data-zhihu-sidebar>
        <div className="zh-zhihu-side__card">
          <h4>连接知乎创作空间</h4>
          <p className="zh-zhihu-side__muted">
            使用知乎登录后，可直接在侧栏浏览你的个人创作、公开收藏夹、近期收藏与关注用户，一键插入引用或导入正文修改。
          </p>
          <div className="zh-zhihu-side__btn-row">
            <button type="button" className="zh-btn-solid" disabled={authBusy} onClick={() => void authorize()}>
              知乎登录
            </button>
            <button type="button" className="zh-btn-plain" onClick={onOpenAuth}>
              账号管理
            </button>
          </div>
          {error && <p className="zh-zhihu-side__error" role="alert">{error}</p>}
        </div>
      </div>
    )
  }

  const profileHref = safeZhihuUrl(status?.profileUrl)
  const avatarSrc = safeZhimgUrl(status?.avatarUrl)

  return (
    <div className="zh-zhihu-side" data-zhihu-sidebar>
      {/* Profile & quick actions */}
      <div className="zh-zhihu-side__profile">
        <div className="zh-zhihu-side__avatar">
          {avatarSrc && !avatarFailed ? (
            <img src={avatarSrc} alt="" referrerPolicy="no-referrer" onError={() => setAvatarFailed(true)} />
          ) : (
            <span aria-hidden="true">知</span>
          )}
        </div>
        <div className="zh-zhihu-side__pmeta">
          <div className="zh-zhihu-side__prow">
            {profileHref ? (
              <a href={profileHref} target="_blank" rel="noopener noreferrer" className="zh-zhihu-side__pname">
                {status?.displayName || '知乎账号'}
              </a>
            ) : (
              <strong className="zh-zhihu-side__pname">{status?.displayName || '知乎账号'}</strong>
            )}
            {status?.connected && (
              <span className={`zh-zhihu-side__pill${status.expired ? ' is-warn' : ''}`}>
                {status.expired ? '已过期' : '已授权'}
              </span>
            )}
          </div>
          {status?.headline && <p className="zh-zhihu-side__headline">{status.headline}</p>}
        </div>
      </div>

      {!status ? (
        <p className="zh-zhihu-side__muted" role="status">正在连接知乎账号…</p>
      ) : !status.connected || status.expired ? (
        <div className="zh-zhihu-side__card">
          <p className="zh-zhihu-side__muted">
            {status.expired
              ? '知乎授权已过期，重新授权后即可继续查看创作、收藏夹与关注列表。'
              : '绑定知乎账号后，即可在编辑器侧栏查看个人创作、公开收藏夹并一键导入修改。'}
          </p>
          <button type="button" className="zh-btn-solid" disabled={authBusy} onClick={() => void authorize()}>
            {status.expired ? '重新授权知乎' : '授权绑定知乎'}
          </button>
          {error && <p className="zh-zhihu-side__error" role="alert">{error}</p>}
        </div>
      ) : !status.dataAvailable ? (
        <div className="zh-zhihu-side__card">
          <p className="zh-zhihu-side__muted">知乎数据读取服务（Access Secret）尚未在后端配置，暂无法读取列表。</p>
        </div>
      ) : (
        <>
          <div className="zh-zhihu-side__toolbar">
            <button
              type="button"
              className="zh-zhihu-side__mini-btn"
              disabled={busy}
              onClick={() => void loadList({ tab: subTab, filter: contentFilter, sort: sortField, favlist: activeFavlist })}
            >
              刷新
            </button>
            {onOpenPublish && (
              <button type="button" className="zh-zhihu-side__mini-btn" onClick={onOpenPublish}>
                发草稿箱
              </button>
            )}
            <button type="button" className="zh-zhihu-side__mini-btn" disabled={authBusy} onClick={() => void authorize()}>
              重授权
            </button>
          </div>

          <div className="zh-zhihu-side__subtabs" role="tablist" aria-label="知乎内容分类">
            {SUB_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={subTab === t.id}
                className={`zh-zhihu-side__subtab${subTab === t.id ? ' is-active' : ''}`}
                disabled={busy}
                onClick={() => switchSubTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {subTab === 'contents' && (
            <div className="zh-zhihu-side__filters">
              <div className="zh-zhihu-side__chips">
                {CONTENT_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={contentFilter === f.id}
                    className={`zh-zhihu-side__chip${contentFilter === f.id ? ' is-active' : ''}`}
                    disabled={busy}
                    onClick={() => switchFilter(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="zh-zhihu-side__sort"
                disabled={busy}
                title="切换排序方式"
                onClick={toggleSort}
              >
                {sortField === 'ts' ? '按最新' : '按高赞'}
              </button>
            </div>
          )}

          {subTab === 'favlists' && activeFavlist && (
            <div className="zh-zhihu-side__crumb">
              <button
                type="button"
                className="zh-zhihu-side__back"
                disabled={busy}
                onClick={() => {
                  setActiveFavlist(null)
                  setSearch('')
                  void loadList({ tab: 'favlists', favlist: null })
                }}
              >
                ← 收藏夹
              </button>
              <strong title={activeFavlist.title}>{activeFavlist.title}</strong>
            </div>
          )}

          <input
            type="search"
            className="zh-zhihu-side__search"
            placeholder="筛选当前列表…"
            aria-label="筛选当前知乎列表"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          {error && <p className="zh-zhihu-side__error" role="alert">{error}</p>}

          {busy && !items.length ? (
            <p className="zh-zhihu-side__muted" role="status">正在读取知乎公开内容…</p>
          ) : !filteredItems.length ? (
            <p className="zh-zhihu-side__muted">{items.length ? '没有匹配筛选条件的内容。' : '这个列表暂无公开内容。'}</p>
          ) : subTab === 'followees' ? (
            <ul className="zh-zhihu-side__list" aria-label="关注用户列表">
              {(filteredItems as FolloweeItem[]).map((u, idx) => {
                const href = safeZhihuUrl(u.Url)
                const av = safeZhimgUrl(u.AvatarUrl)
                const name = u.Fullname?.trim() || '知乎用户'
                return (
                  <li key={`${u.UrlToken || idx}`} className="zh-zhihu-side__person">
                    <div className="zh-zhihu-side__pavatar">
                      {av ? <img src={av} alt="" referrerPolicy="no-referrer" /> : <span aria-hidden="true">{name.slice(0, 1)}</span>}
                    </div>
                    <div className="zh-zhihu-side__pinfo">
                      {href ? (
                        <a href={href} target="_blank" rel="noopener noreferrer" className="zh-zhihu-side__title">{name}</a>
                      ) : (
                        <strong className="zh-zhihu-side__title">{name}</strong>
                      )}
                      {u.Headline && <p className="zh-zhihu-side__summary">{u.Headline}</p>}
                      {typeof u.FollowerCount === 'number' && (
                        <span className="zh-zhihu-side__meta">{formatCount(u.FollowerCount)} 关注者</span>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : subTab === 'favlists' && !activeFavlist ? (
            <ul className="zh-zhihu-side__list" aria-label="公开收藏夹列表">
              {(filteredItems as FavlistItem[]).map((fav, idx) => {
                const token = fav.UrlToken !== undefined ? String(fav.UrlToken).trim() : ''
                const href = safeZhihuUrl(fav.Url)
                return (
                  <li key={token || String(idx)} className="zh-zhihu-side__item">
                    <div className="zh-zhihu-side__item-head">
                      <strong className="zh-zhihu-side__title">{fav.Title?.trim() || '未命名收藏夹'}</strong>
                    </div>
                    {fav.Description && <p className="zh-zhihu-side__summary">{fav.Description}</p>}
                    <div className="zh-zhihu-side__item-actions">
                      {token && (
                        <button type="button" className="zh-zhihu-side__act zh-zhihu-side__act--primary" onClick={() => openFavlist(fav)}>
                          查看内容
                        </button>
                      )}
                      {href && (
                        <a href={href} target="_blank" rel="noopener noreferrer" className="zh-zhihu-side__act">
                          知乎打开
                        </a>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : (
            <ul className="zh-zhihu-side__list" aria-label="知乎内容列表">
              {(filteredItems as ContentItem[]).map((item, idx) => {
                const href = safeZhihuUrl(item.Url)
                const importable = href ? zhihuImportUrl(href) : null
                const title = item.Title?.trim() || (item.ContentType === 'pin' ? '知乎想法' : '未命名内容')
                const summary = item.Summary?.trim() || ''
                const key = `${href || idx}`
                const isOpen = Boolean(expanded[key])
                const typeText = TYPE_LABELS[String(item.ContentType || '').toLowerCase()] || '内容'
                const dateText = formatDate(item.FavTime || item.CreatedAt)
                return (
                  <li key={key} className="zh-zhihu-side__item" data-zhihu-content-item>
                    <div className="zh-zhihu-side__item-top">
                      <span className="zh-zhihu-side__badge">{typeText}</span>
                      {item.Author?.Name && <span className="zh-zhihu-side__author">{item.Author.Name}</span>}
                      {dateText && <span className="zh-zhihu-side__date">{dateText}</span>}
                    </div>
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer" className="zh-zhihu-side__title">
                        {title}
                      </a>
                    ) : (
                      <strong className="zh-zhihu-side__title">{title}</strong>
                    )}
                    {summary && (
                      <p
                        className={`zh-zhihu-side__summary${isOpen ? ' is-open' : ''}`}
                        onClick={() => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))}
                        title={isOpen ? '点击收起' : '点击展开完整摘要'}
                      >
                        {summary}
                      </p>
                    )}
                    <div className="zh-zhihu-side__meta">
                      <span>赞 {formatCount(item.LikeCount)}</span>
                      <span>评 {formatCount(item.CommentCount)}</span>
                      <span>藏 {formatCount(item.FavoriteCount)}</span>
                    </div>
                    <div className="zh-zhihu-side__item-actions">
                      {importable && (
                        <button
                          type="button"
                          className="zh-zhihu-side__act zh-zhihu-side__act--primary"
                          data-zhihu-import-btn
                          onClick={() => onImportUrl(importable, title)}
                        >
                          导入编辑
                        </button>
                      )}
                      {href && (
                        <button
                          type="button"
                          className="zh-zhihu-side__act"
                          data-zhihu-quote-btn
                          onClick={() => insertQuote(title, href, summary)}
                        >
                          插入引用
                        </button>
                      )}
                      {href && (
                        <a href={href} target="_blank" rel="noopener noreferrer" className="zh-zhihu-side__act">
                          原文
                        </a>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {nextOffset && (
            <button
              type="button"
              className="zh-btn-plain zh-zhihu-side__more"
              disabled={busy}
              onClick={() =>
                void loadList({
                  tab: subTab,
                  filter: contentFilter,
                  sort: sortField,
                  favlist: activeFavlist,
                  offset: nextOffset,
                })
              }
            >
              {busy ? '加载中…' : '加载更多'}
            </button>
          )}

          <p className="zh-zhihu-side__foot">
            受知乎开放接口权限限制，列表展示标题与摘要；点「导入编辑」可通过专用扩展拉取完整正文与公式，改完点「发草稿箱」写回知乎。
          </p>
        </>
      )}
    </div>
  )
}
