import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { Editor } from '@tiptap/core'
import { createDoc, type Doc, type DocFolder, type FolderColor, type ZhihuSourceMeta } from '../documents'
import { folderNameKey } from '../docFolders'
import { getMarkdown, setMarkdown } from '../editorActions'
import { getCloudSyncClient, type CloudSyncConfig } from './cloudClient'
import { callZhihu, fetchZhihuListPages, openZhihuAuthorization, useZhihuAvailabilityState } from './zhihuClient'
import { requestZhihuArticle, zhihuImportUrl } from '../zhihuImport'
import { ShareLinkBar } from './CopyButton'
import { publishFolderSeries } from './seriesShare'
import ZhihuLiveDiffModal from './ZhihuLiveDiffModal'
import {
  probeZhihuDraftExtension,
  ZHIHU_EXT_DOWNLOAD_URL,
  ZHIHU_EXT_EDGE_STORE_URL,
  ZHIHU_EXT_VERSION,
} from '../zhihuExtensionDraft'
import {
  buildZhihuCollectionMarkdown,
  formatZhihuFolderName,
  MAX_ZHIHU_BATCH_URLS,
  requestZhihuBatchArticles,
  supportsZhihuBatchImport,
  type IndexEntry,
} from './zhihuBatchImport'
import {
  buildAiZhihuDigestPrompt,
  buildPinsEssayMarkdown,
  buildZhihuPortfolioMarkdown,
  indexAllPublicFavlists,
  mergeFolderDocsToBook,
  rememberZhihuKnowledge,
  type CrossFavlistHit,
  type PinDraftEntry,
  type ZhihuKnowledgeEntry,
} from './zhihuKnowledge'
import ZhihuPosterModal, { type ZhihuPosterData } from './ZhihuPosterModal'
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

interface ActiveFavlist {
  token: string
  title: string
  url?: string
}

interface BatchProgress {
  running: boolean
  total: number
  done: number
  succeeded: number
  failed: number
  message: string
  folderId?: string
  folderName: string
  paused?: boolean
  pauseReason?: string
}

export type ZhihuHostTuple = readonly [
  config: CloudSyncConfig,
  editor: Editor | null,
  folders: readonly DocFolder[],
  saveFolder: (name: string, color: FolderColor, id?: string) => string | undefined,
  loadFile: (filename: string, text: string, folderId?: string, extra?: Partial<Doc>) => unknown,
  snapshot: () => Doc[],
  writeStore: (nextDocs: Doc[], nextId: string, onSaved?: (ok: boolean) => void, nextFolders?: DocFolder[]) => boolean,
  currentIdRef: RefObject<string>,
  openFolder: (folderId: string) => void,
  flash: (message: string) => void,
  afterNav: () => void,
  openAuth: () => void,
  setImport: (url: string, title?: string) => void,
  scheduleSave: () => void,
  openPublishModal: () => void,
  askAi?: (text: string) => void,
  switchDoc?: (id: string) => boolean,
]

interface Props {
  host: ZhihuHostTuple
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

const FOLLOWEE_TOPICS: readonly { id: string; label: string; re: RegExp }[] = [
  { id: 'math', label: '数学', re: /数学|微积分|分析|代数|拓扑|概率|统计|几何|数论|方程/i },
  { id: 'physics', label: '物理', re: /物理|力学|量子|相对论|电磁|光学|天文|宇宙/i },
  { id: 'cs', label: '计算机/AI', re: /计算机|编程|算法|软件|前端|后端|AI|人工智能|机器学习|深度学习|大模型|芯片/i },
  { id: 'edu', label: '学术/考研', re: /博士|硕士|教授|研究生|考研|竞赛|科研|论文|高校|老师/i },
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

function normalizeMatchUrl(value: string): string {
  const imp = zhihuImportUrl(value)
  if (imp) return imp
  return value.replace(/\/+$/, '')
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

function toZhihuSource(url: string, item?: ContentItem, fallbackTitle?: string): ZhihuSourceMeta {
  return {
    url: normalizeMatchUrl(url),
    title: item?.Title?.trim() || fallbackTitle || '知乎文档',
    contentType: item?.ContentType ? String(item.ContentType) : undefined,
    author: item?.Author?.Name?.trim() || undefined,
    summary: item?.Summary?.trim() || undefined,
    likeCount: typeof item?.LikeCount === 'number' ? item.LikeCount : undefined,
    commentCount: typeof item?.CommentCount === 'number' ? item.CommentCount : undefined,
    favoriteCount: typeof item?.FavoriteCount === 'number' ? item.FavoriteCount : undefined,
    importedAt: Date.now(),
  }
}

export default function ZhihuSidebarPanel({ host }: Props) {
  const [
    config,
    editor,
    folders,
    saveFolder,
    loadFile,
    snapshot,
    writeStore,
    currentIdRef,
    openFolder,
    flash,
    afterNav,
    onOpenAuth,
    setImport,
    scheduleSave,
    openPublishModal,
    askAi,
    switchDoc,
  ] = host
  const library = useMemo(
    () => ({
      folders,
      saveFolder,
      loadFile,
      snapshot,
      writeStore,
      currentId: () => currentIdRef.current,
      openFolder,
      flash,
      switchDoc,
    }),
    [folders, saveFolder, loadFile, snapshot, writeStore, currentIdRef, openFolder, flash, switchDoc],
  )
  const onImportUrl = (url: string, title?: string) => {
    setImport(url, title)
    afterNav()
  }
  const onQuoted = (msg = '已插入知乎引用。') => {
    scheduleSave()
    flash(msg)
    afterNav()
  }
  const onOpenPublish = () => {
    openPublishModal()
    afterNav()
  }

  const zhihuState = useZhihuAvailabilityState(config)
  const available = zhihuState === 'available'
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [status, setStatus] = useState<ZhihuStatus | undefined>(undefined)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [subTab, setSubTab] = useState<SubTab>('contents')
  const [contentFilter, setContentFilter] = useState<ContentFilter>('all')
  const [sortField, setSortField] = useState<SortField>('ts')
  const [followeeTopic, setFolloweeTopic] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [activeFavlist, setActiveFavlist] = useState<ActiveFavlist | null>(null)
  const [items, setItems] = useState<Record<string, unknown>[]>([])
  const [nextOffset, setNextOffset] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(() => new Set())
  const [itemState, setItemState] = useState<Record<string, { status: 'loading' | 'ok' | 'error'; message?: string }>>({})
  const [extHint, setExtHint] = useState<string>('')
  const [extState, setExtState] = useState<{ checked: boolean; available: boolean; version?: string; batchReady: boolean }>({
    checked: false,
    available: false,
    batchReady: false,
  })
  const [copyFeedback, setCopyFeedback] = useState('')
  const [batch, setBatch] = useState<BatchProgress | null>(null)
  const [collectingAll, setCollectingAll] = useState(false)
  const [loadProgress, setLoadProgress] = useState('')
  const [busy, setBusy] = useState(false)
  const [toolBusy, setToolBusy] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadedKey, setLoadedKey] = useState('')
  const [storeTick, setStoreTick] = useState(0)
  const itemsRef = useRef<Record<string, unknown>[]>([])
  itemsRef.current = items

  // Cross-favlist global search state
  const [globalFavMode, setGlobalFavMode] = useState(false)
  const [globalFavHits, setGlobalFavHits] = useState<CrossFavlistHit[]>([])
  const [globalFavProgress, setGlobalFavProgress] = useState('')

  // Creation poster modal state
  const [posterData, setPosterData] = useState<ZhihuPosterData | null>(null)
  // Live diff against published Zhihu article
  const [liveDiff, setLiveDiff] = useState<{
    liveTitle: string
    liveMarkdown: string
    localTitle: string
    localMarkdown: string
    sourceUrl: string
  } | null>(null)
  // Published folder series link
  const [publishedSeries, setPublishedSeries] = useState<{ title: string; url: string; chapterCount: number } | null>(null)

  const reqAbort = useRef<AbortController | null>(null)
  const importAbort = useRef<AbortController | null>(null)
  const createdFoldersRef = useRef<Map<string, string>>(new Map())

  const { localDocByUrl, currentDocSource } = useMemo(() => {
    const map = new Map<string, Doc>()
    let curSource: ZhihuSourceMeta | undefined
    try {
      const id = library.currentId()
      const all = library.snapshot()
      for (const doc of all) {
        if (doc.id === id) curSource = doc.zhihuSource
        if (!doc.trashedAt && doc.zhihuSource?.url) {
          const norm = normalizeMatchUrl(doc.zhihuSource.url)
          if (!map.has(norm)) map.set(norm, doc)
        }
      }
    } catch { /* ignore */ }
    return { localDocByUrl: map, currentDocSource: curSource }
  }, [library, items, batch, storeTick])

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

  const refreshExtensionProbe = useCallback(() => {
    void probeZhihuDraftExtension(450).then((res) => {
      setExtState({
        checked: true,
        available: res.available,
        version: res.version,
        batchReady: res.available && supportsZhihuBatchImport(res.version),
      })
    })
  }, [])

  useEffect(() => {
    setAvatarFailed(false)
    setItems([])
    setNextOffset(null)
    setLoadedKey('')
    setActiveFavlist(null)
    setGlobalFavMode(false)
    setGlobalFavHits([])
    setSelectedUrls(new Set())
    setItemState({})
    setBatch(null)
    setExtHint('')
    if (!available || !accessToken) {
      setStatus(undefined)
      return
    }
    refreshExtensionProbe()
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
  }, [available, config, accessToken, refreshExtensionProbe])

  const loadList = useCallback(
    async (opts: {
      tab: SubTab
      filter?: ContentFilter
      sort?: SortField
      favlist?: ActiveFavlist | null
      offset?: string
      collectAll?: boolean
    }) => {
      if (!accessToken) return
      reqAbort.current?.abort()
      const abort = new AbortController()
      reqAbort.current = abort
      setBusy(true)
      if (opts.collectAll) setCollectingAll(true)
      setLoadProgress('')
      setError('')

      const kind = opts.tab === 'favlists' && opts.favlist ? 'favlist_contents' : opts.tab
      const sourceLabel = kind === 'favlist_contents' && opts.favlist
        ? `收藏夹 · ${opts.favlist.title}`
        : kind === 'collections'
          ? '近期收藏'
          : '我的创作'
      const baseInput: Record<string, unknown> = { kind }
      if (kind === 'contents') {
        baseInput.contentType = opts.filter ?? contentFilter
        baseInput.sortField = opts.sort ?? sortField
        baseInput.sortOrder = 'desc'
      }
      if (kind === 'favlist_contents' && opts.favlist) {
        baseInput.favlistUrlToken = opts.favlist.token
      }

      const initialItems = opts.offset ? itemsRef.current : []
      if (!opts.offset) {
        setItems([])
        itemsRef.current = []
        setNextOffset(null)
        setSelectedUrls(new Set())
      }

      const maxPages = opts.collectAll ? 40 : opts.offset ? 1 : 10
      try {
        const res = await fetchZhihuListPages<Record<string, unknown>>(
          config,
          baseInput,
          accessToken,
          {
            signal: abort.signal,
            startOffset: opts.offset,
            initialItems,
            maxPages,
            limit: 50,
            onPage: (acc, info) => {
              if (abort.signal.aborted) return
              if (kind === 'contents' || kind === 'favlist_contents' || kind === 'collections') {
                rememberZhihuKnowledge(sourceLabel, info.batch)
              }
              itemsRef.current = acc
              setItems(acc)
              setNextOffset(info.nextOffset)
              if (info.nextOffset && info.page < maxPages) {
                setLoadProgress(`已读取 ${acc.length} 条，正在继续读取后续分页…`)
              } else {
                setLoadProgress('')
              }
            },
          },
        )
        if (abort.signal.aborted) return
        if (res.truncatedByError) {
          setError(`已读取 ${res.items.length} 条，后续分页读取中断：${res.truncatedByError}`)
        }
        setLoadedKey(`${kind}:${opts.filter ?? ''}:${opts.sort ?? ''}:${opts.favlist?.token ?? ''}`)
      } catch (cause) {
        if (!abort.signal.aborted) {
          setError(cause instanceof Error ? cause.message : '暂时无法读取知乎内容。')
        }
      } finally {
        if (!abort.signal.aborted) {
          setBusy(false)
          setCollectingAll(false)
          setLoadProgress('')
        }
      }
    },
    [accessToken, config, contentFilter, sortField],
  )

  useEffect(() => () => {
    reqAbort.current?.abort()
    importAbort.current?.abort()
  }, [])

  const canReadData = Boolean(status?.connected && !status.expired && status.dataAvailable)
  useEffect(() => {
    if (!canReadData || loadedKey || busy) return
    void loadList({ tab: subTab, filter: contentFilter, sort: sortField, favlist: activeFavlist })
  }, [canReadData, loadedKey, busy, loadList, subTab, contentFilter, sortField, activeFavlist])

  const filteredItems = useMemo(() => {
    let base = items
    if (subTab === 'followees' && followeeTopic !== 'all') {
      const topic = FOLLOWEE_TOPICS.find((t) => t.id === followeeTopic)
      if (topic) {
        base = base.filter((item) => topic.re.test(`${item.Fullname || ''} ${item.Headline || ''}`))
      }
    }
    const q = search.trim().toLowerCase()
    if (!q) return base
    return base.filter((item) => {
      const hay = [item.Title, item.Summary, item.Description, item.Fullname, item.Headline]
        .filter((v): v is string => typeof v === 'string')
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [items, search, subTab, followeeTopic])

  const filteredGlobalFavHits = useMemo(() => {
    if (!globalFavMode) return [] as CrossFavlistHit[]
    const q = search.trim().toLowerCase()
    if (!q) return globalFavHits
    return globalFavHits.filter(({ favlistTitle, item }) => {
      const hay = [favlistTitle, item.Title, item.Summary, (item.Author as Record<string, unknown> | undefined)?.Name]
        .filter((v): v is string => typeof v === 'string')
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [globalFavMode, globalFavHits, search])

  const creationStats = useMemo(() => {
    if (subTab !== 'contents' || !items.length) return null
    let likes = 0
    let favs = 0
    for (const raw of items as ContentItem[]) {
      if (typeof raw.LikeCount === 'number' && Number.isFinite(raw.LikeCount)) likes += raw.LikeCount
      if (typeof raw.FavoriteCount === 'number' && Number.isFinite(raw.FavoriteCount)) favs += raw.FavoriteCount
    }
    return { count: items.length, likes, favs }
  }, [subTab, items])

  const isContentListView = subTab === 'contents' || subTab === 'collections' || (subTab === 'favlists' && Boolean(activeFavlist))

  const importableList = useMemo(() => {
    if (!isContentListView) return [] as { url: string; title: string; item: ContentItem }[]
    const seen = new Set<string>()
    const list: { url: string; title: string; item: ContentItem }[] = []
    for (const raw of filteredItems as ContentItem[]) {
      const href = safeZhihuUrl(raw.Url)
      const importable = href ? zhihuImportUrl(href) : null
      if (!importable || seen.has(importable)) continue
      seen.add(importable)
      list.push({ url: importable, title: raw.Title?.trim() || '知乎文档', item: raw })
    }
    return list
  }, [filteredItems, isContentListView])

  const pinEntries = useMemo(() => {
    if (!isContentListView) return [] as PinDraftEntry[]
    const out: PinDraftEntry[] = []
    for (const raw of filteredItems as ContentItem[]) {
      if (String(raw.ContentType || '').toLowerCase() !== 'pin') continue
      const href = safeZhihuUrl(raw.Url)
      if (!href) continue
      out.push({
        url: normalizeMatchUrl(href),
        summary: raw.Summary?.trim() || raw.Title?.trim() || '',
        dateText: formatDate(raw.CreatedAt || raw.FavTime) || undefined,
        createdAt: typeof raw.CreatedAt === 'number' ? raw.CreatedAt : typeof raw.FavTime === 'number' ? raw.FavTime : undefined,
        likeCount: typeof raw.LikeCount === 'number' ? raw.LikeCount : undefined,
      })
    }
    return out
  }, [filteredItems, isContentListView])

  const pinMode = subTab === 'contents' && contentFilter === 'pin'
  const selectedPins = useMemo(() => {
    if (!selectedUrls.size) return pinEntries
    return pinEntries.filter((pin) => selectedUrls.has(pin.url))
  }, [pinEntries, selectedUrls])

  const importableByUrl = useMemo(
    () => new Map(importableList.map((entry) => [entry.url, entry.item])),
    [importableList],
  )

  const newImportableList = useMemo(
    () => importableList.filter((entry) => !localDocByUrl.has(entry.url)),
    [importableList, localDocByUrl],
  )

  const inLibraryCount = importableList.length - newImportableList.length
  const nonImportableCount = isContentListView && !pinMode ? Math.max(0, filteredItems.length - importableList.length) : 0

  const selectedImportables = useMemo(() => {
    if (!selectedUrls.size) return inLibraryCount > 0 ? newImportableList : importableList
    return importableList.filter((entry) => selectedUrls.has(entry.url))
  }, [importableList, newImportableList, inLibraryCount, selectedUrls])

  const selectableKeys = useMemo(() => {
    if (pinMode) return pinEntries.map((p) => p.url)
    return importableList.map((e) => e.url)
  }, [pinMode, pinEntries, importableList])

  const currentFolderName = useMemo(() => {
    if (subTab === 'favlists' && activeFavlist) return formatZhihuFolderName('知乎收藏', activeFavlist.title)
    if (subTab === 'collections') return formatZhihuFolderName('知乎近期收藏')
    return formatZhihuFolderName('知乎创作')
  }, [subTab, activeFavlist])

  const ensureTargetFolder = useCallback((customName?: string): string | undefined => {
    const name = customName || currentFolderName
    const key = folderNameKey(name)
    const fromProp = library.folders.find((f) => folderNameKey(f.name) === key)
    if (fromProp) return fromProp.id
    const cached = createdFoldersRef.current.get(key)
    if (cached) return cached
    const created = library.saveFolder(name, 'blue')
    if (created) createdFoldersRef.current.set(key, created)
    return created
  }, [library, currentFolderName])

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
    setGlobalFavMode(false)
    setFolloweeTopic('all')
    setSearch('')
    setExpanded({})
    setSelectedUrls(new Set())
    setExtHint('')
    setBatch(null)
    if (canReadData) {
      void loadList({ tab: next, filter: contentFilter, sort: sortField, favlist: null })
    }
  }

  const switchFilter = (next: ContentFilter) => {
    setContentFilter(next)
    setExpanded({})
    setSelectedUrls(new Set())
    if (canReadData) void loadList({ tab: 'contents', filter: next, sort: sortField })
  }

  const toggleSort = (forced?: SortField) => {
    const next: SortField = forced ?? (sortField === 'ts' ? 'like_count' : 'ts')
    if (next === sortField && forced) return
    setSortField(next)
    setExpanded({})
    if (canReadData) void loadList({ tab: 'contents', filter: contentFilter, sort: next })
  }

  const toggleSelect = (url: string) => {
    setSelectedUrls((prev) => {
      const next = new Set(prev)
      if (next.has(url)) next.delete(url)
      else next.add(url)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (!selectableKeys.length) return
    const allSelected = selectableKeys.every((key) => selectedUrls.has(key))
    if (allSelected) setSelectedUrls(new Set())
    else setSelectedUrls(new Set(selectableKeys))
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
    onQuoted('已插入知乎引用。')
  }

  const insertFolloweeMention = (user: FolloweeItem) => {
    if (!editor) return
    const href = safeZhihuUrl(user.Url)
    const name = user.Fullname?.trim() || '知乎用户'
    const bio = user.Headline?.trim() || ''
    const content: Record<string, unknown>[] = [
      href
        ? { type: 'text', text: `@${name}`, marks: [{ type: 'link', attrs: { href } }] }
        : { type: 'text', text: `@${name}` },
    ]
    if (bio) content.push({ type: 'text', text: `（${bio}）` })
    editor.chain().focus().insertContent(content).run()
    onQuoted(`已插入答主引用 @${name}。`)
  }

  const openFavlist = (fav: { token: string; title: string; url?: string }, collectAll = false) => {
    if (!/^\d{1,19}$/.test(fav.token)) return
    setGlobalFavMode(false)
    setActiveFavlist(fav)
    setSearch('')
    setExpanded({})
    setSelectedUrls(new Set())
    setExtHint('')
    setBatch(null)
    void loadList({ tab: 'favlists', favlist: fav, collectAll })
  }

  const runCrossFavlistSearch = async () => {
    if (!accessToken || busy) return
    const favs = (items as FavlistItem[])
      .map((fav) => ({
        token: fav.UrlToken !== undefined ? String(fav.UrlToken).trim() : '',
        title: fav.Title?.trim() || '公开收藏夹',
        url: safeZhihuUrl(fav.Url) || undefined,
      }))
      .filter((f) => /^\d{1,19}$/.test(f.token))
    if (!favs.length) return
    reqAbort.current?.abort()
    const abort = new AbortController()
    reqAbort.current = abort
    setGlobalFavMode(true)
    setBusy(true)
    setError('')
    setGlobalFavProgress(`正在索引 0/${Math.min(favs.length, 50)} 个公开收藏夹…`)
    try {
      const { hits, failedFavlists } = await indexAllPublicFavlists(
        config,
        accessToken,
        favs,
        abort.signal,
        (done, total, itemCount) => {
          if (!abort.signal.aborted) {
            setGlobalFavProgress(`正在索引 ${done}/${total} 个公开收藏夹（已读取 ${itemCount} 条）…`)
          }
        },
      )
      if (abort.signal.aborted) return
      setGlobalFavHits(hits)
      setGlobalFavProgress(
        `已索引 ${Math.min(favs.length, 50)} 个收藏夹，共 ${hits.length} 条内容` +
          (failedFavlists > 0 ? `（${failedFavlists} 个收藏夹未能完全读取）` : ''),
      )
    } catch (cause) {
      if (!abort.signal.aborted) {
        setError(cause instanceof Error ? cause.message : '跨收藏夹索引失败。')
      }
    } finally {
      if (!abort.signal.aborted) setBusy(false)
    }
  }

  const openCreationPoster = async (initialMode: 'card' | 'review' = 'card') => {
    if (!accessToken || !status) return
    setToolsOpen(false)
    setToolBusy('poster')
    setError('')
    try {
      let sourceItems = subTab === 'contents' && contentFilter === 'all' && items.length && !nextOffset
        ? (items as ContentItem[])
        : null
      let hasMore = false
      if (!sourceItems) {
        const page = await fetchZhihuListPages<ContentItem & Record<string, unknown>>(
          config,
          { kind: 'contents', contentType: 'all', sortField: 'like_count', sortOrder: 'desc' },
          accessToken,
          { maxPages: 10, limit: 50 },
        )
        sourceItems = page.items
        hasMore = Boolean(page.nextOffset)
      }
      let totalLikes = 0
      let totalFavs = 0
      for (const item of sourceItems) {
        if (typeof item.LikeCount === 'number') totalLikes += item.LikeCount
        if (typeof item.FavoriteCount === 'number') totalFavs += item.FavoriteCount
      }
      const mappedWorks = [...sourceItems]
        .sort((a, b) => (b.LikeCount ?? 0) - (a.LikeCount ?? 0))
        .map((item) => ({
          title: item.Title?.trim() || (item.ContentType === 'pin' ? '知乎想法' : '未命名内容'),
          likeCount: typeof item.LikeCount === 'number' ? item.LikeCount : 0,
          favoriteCount: typeof item.FavoriteCount === 'number' ? item.FavoriteCount : 0,
          typeLabel: TYPE_LABELS[String(item.ContentType || '').toLowerCase()] || '内容',
          summary: item.Summary?.trim() || undefined,
          createdAt: typeof item.CreatedAt === 'number' ? item.CreatedAt : undefined,
        }))
      setPosterData({
        displayName: status.displayName || '知乎创作者',
        headline: status.headline,
        profileUrl: safeZhihuUrl(status.profileUrl) || undefined,
        totalCount: sourceItems.length,
        hasMore,
        totalLikes,
        totalFavs,
        topWorks: mappedWorks.slice(0, 5),
        allWorks: mappedWorks,
        localDocs: library.snapshot(),
        folderNames: library.folders.map((f) => f.name),
        initialMode,
        cardAvailable: true,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法生成知乎创作海报。')
    } finally {
      setToolBusy('')
    }
  }

  const compareWithLiveZhihu = async () => {
    if (!currentDocSource?.url || !editor || toolBusy) return
    const importable = zhihuImportUrl(currentDocSource.url)
    if (!importable) {
      setError('仅支持对比知乎专栏文章或回答原文。')
      return
    }
    setToolBusy('diff')
    setError('')
    const abort = new AbortController()
    try {
      const live = await requestZhihuArticle(importable, abort.signal, () => {})
      const localDoc = library.snapshot().find((d) => d.id === library.currentId())
      setLiveDiff({
        liveTitle: live.title,
        liveMarkdown: live.markdown,
        localTitle: localDoc?.title || currentDocSource.title || '当前修订稿',
        localMarkdown: getMarkdown(editor),
        sourceUrl: importable,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '拉取知乎线上原文失败，请确认已启用新版浏览器扩展。')
    } finally {
      setToolBusy('')
    }
  }

  const publishBatchFolderAsSeries = async (folderId: string, folderName: string) => {
    if (toolBusy) return
    setToolBusy('series')
    setError('')
    try {
      const folderDocs = library.snapshot().filter((doc) => doc.folderId === folderId && !doc.trashedAt)
      const res = await publishFolderSeries(config, { id: folderId, name: folderName }, folderDocs)
      setPublishedSeries({ title: res.share.title, url: res.url, chapterCount: res.chapterCount })
      library.flash(`已发布「${res.share.title}」（共 ${res.chapterCount} 讲），可复制公开专栏链接分享。`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '发布公开专栏失败。')
    } finally {
      setToolBusy('')
    }
  }

  const generatePersonalPortfolio = async () => {
    if (!accessToken || !status) return
    setToolsOpen(false)
    setToolBusy('portfolio')
    setError('')
    try {
      const contentsItems = subTab === 'contents' && contentFilter === 'all' && items.length && !nextOffset
        ? (items as ContentItem[])
        : (await fetchZhihuListPages<ContentItem & Record<string, unknown>>(
            config,
            { kind: 'contents', contentType: 'all', sortField: 'like_count', sortOrder: 'desc' },
            accessToken,
            { maxPages: 10, limit: 50 },
          )).items
      const favlistsPage = await callZhihu<ListPage<FavlistItem>>(
        config,
        { action: 'list', kind: 'favlists', limit: 50 },
        accessToken,
      ).catch(() => ({
        items: [],
        nextOffset: null,
      }))
      const creations = contentsItems
        .map((item) => {
          const url = safeZhihuUrl(item.Url)
          if (!url) return null
          return {
            title: item.Title?.trim() || (item.ContentType === 'pin' ? '知乎想法' : '未命名内容'),
            url,
            typeLabel: TYPE_LABELS[String(item.ContentType || '').toLowerCase()] || '内容',
            summary: item.Summary?.trim() || undefined,
            likeCount: typeof item.LikeCount === 'number' ? item.LikeCount : undefined,
            favoriteCount: typeof item.FavoriteCount === 'number' ? item.FavoriteCount : undefined,
            dateText: formatDate(item.CreatedAt) || undefined,
          }
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
      const favlists = favlistsPage.items.map((fav) => ({
        title: fav.Title?.trim() || '公开收藏夹',
        url: safeZhihuUrl(fav.Url) || undefined,
        description: fav.Description?.trim() || undefined,
      }))
      const portfolio = buildZhihuPortfolioMarkdown(
        {
          displayName: status.displayName || '知乎创作者',
          headline: status.headline,
          profileUrl: safeZhihuUrl(status.profileUrl) || undefined,
        },
        creations,
        favlists,
      )
      const folderId = ensureTargetFolder(formatZhihuFolderName('知乎创作'))
      library.loadFile(`${portfolio.title}.md`, portfolio.markdown, folderId, { exportContents: true })
      library.flash('已生成「知乎个人作品集」，可直接点「云端文档 → 分享」发布公开导航页或导出 HTML。')
      afterNav()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法生成知乎个人作品集。')
    } finally {
      setToolBusy('')
    }
  }

  const assemblePinsEssay = () => {
    const chosen = selectedPins
    if (!chosen.length) return
    const md = buildPinsEssayMarkdown(chosen)
    const folderId = ensureTargetFolder(formatZhihuFolderName('知乎创作'))
    library.loadFile('知乎想法精选整理.md', md, folderId)
    setSelectedUrls(new Set())
    library.flash(`已将 ${chosen.length} 条想法按时间整理成长文草稿，可继续编辑或交给 AI 润色扩写。`)
    afterNav()
  }

  const copyCollectedUrls = async () => {
    const urls = (selectedUrls.size ? selectedImportables : importableList).map((entry) => entry.url)
    if (!urls.length) return
    try {
      await navigator.clipboard.writeText(urls.join('\n'))
      setCopyFeedback(`已复制 ${urls.length} 条`)
      library.flash(`已复制 ${urls.length} 条知乎网址。`)
    } catch {
      setCopyFeedback('复制失败')
    }
    window.setTimeout(() => setCopyFeedback(''), 1800)
  }

  const createCollectionIndexDoc = () => {
    if (!filteredItems.length) return
    const entries: IndexEntry[] = []
    for (const raw of filteredItems as ContentItem[]) {
      const href = safeZhihuUrl(raw.Url)
      if (!href) continue
      const typeLabel = TYPE_LABELS[String(raw.ContentType || '').toLowerCase()] || '内容'
      entries.push({
        title: raw.Title?.trim() || (raw.ContentType === 'pin' ? '知乎想法' : '未命名内容'),
        url: href,
        typeLabel,
        author: raw.Author?.Name?.trim() || undefined,
        summary: raw.Summary?.trim() || undefined,
        dateText: formatDate(raw.FavTime || raw.CreatedAt) || undefined,
        likes: typeof raw.LikeCount === 'number' ? formatCount(raw.LikeCount) : undefined,
      })
    }
    if (!entries.length) return
    const heading = subTab === 'favlists' && activeFavlist
      ? `${activeFavlist.title} · 知乎收藏夹目录`
      : subTab === 'collections'
        ? '知乎近期收藏目录'
        : '我的知乎创作目录'
    const md = buildZhihuCollectionMarkdown(heading, entries, activeFavlist?.url)
    const folderId = ensureTargetFolder()
    library.loadFile(`${heading}.md`, md, folderId)
    library.flash(`已生成目录文档（含 ${entries.length} 条链接）。`)
  }

  const sendListToAiOutline = () => {
    if (!askAi || !filteredItems.length) return
    const targetPool = selectedUrls.size
      ? (filteredItems as ContentItem[]).filter((raw) => {
          const href = safeZhihuUrl(raw.Url)
          return Boolean(href && selectedUrls.has(normalizeMatchUrl(href)))
        })
      : (filteredItems as ContentItem[])
    const entries: ZhihuKnowledgeEntry[] = []
    for (const raw of targetPool) {
      const url = safeZhihuUrl(raw.Url)
      if (!url) continue
      entries.push({
        url,
        title: raw.Title?.trim() || '知乎内容',
        summary: raw.Summary?.trim() || '',
        typeLabel: TYPE_LABELS[String(raw.ContentType || '').toLowerCase()] || '内容',
        sourceLabel: currentFolderName,
        author: raw.Author?.Name?.trim() || undefined,
        likeCount: typeof raw.LikeCount === 'number' ? raw.LikeCount : undefined,
      })
    }
    if (!entries.length) return
    const heading = subTab === 'favlists' && activeFavlist ? activeFavlist.title : currentFolderName
    askAi(buildAiZhihuDigestPrompt(heading, entries))
  }

  const mergeFolderIntoBook = (folderId: string, folderName: string) => {
    const folderDocs = library.snapshot().filter((doc) => doc.folderId === folderId && !doc.trashedAt)
    const book = mergeFolderDocsToBook(folderName, folderDocs)
    if (!book.chapterCount) {
      library.flash('该文件夹暂无可合订的正文文档。')
      return
    }
    library.loadFile(`${book.title}.md`, book.markdown, folderId, {
      numberEquations: true,
      exportContents: true,
    })
    library.flash(`已将 ${book.chapterCount} 篇合订为「${book.title}」（已开启目录与公式编号，可直接导出 Word / PDF / HTML）。`)
  }

  const importSingleDirect = async (url: string, title: string, item?: ContentItem, customFolder?: string) => {
    if (batch?.running) return
    importAbort.current?.abort()
    const abort = new AbortController()
    importAbort.current = abort
    setExtHint('')
    setError('')
    setItemState((prev) => ({ ...prev, [url]: { status: 'loading', message: '正在提取正文…' } }))

    try {
      const article = await requestZhihuArticle(url, abort.signal, (msg) => {
        if (!abort.signal.aborted) {
          setItemState((prev) => ({ ...prev, [url]: { status: 'loading', message: msg } }))
        }
      })
      if (abort.signal.aborted) return
      const targetName = customFolder || currentFolderName
      const folderId = ensureTargetFolder(targetName)
      const zhihuSource = toZhihuSource(url, item, article.title)
      const opened = library.loadFile(`${article.title}.md`, article.markdown, folderId, { zhihuSource })
      if (!opened) {
        setItemState((prev) => ({ ...prev, [url]: { status: 'error', message: '保存草稿失败，请检查存储空间。' } }))
        return
      }
      setItemState((prev) => ({ ...prev, [url]: { status: 'ok' } }))
      setStoreTick((t) => t + 1)
      library.flash(
        article.linkedImages
          ? `已导入「${article.title}」（${article.linkedImages} 张图片保留原网址）。`
          : `已导入「${article.title}」到「${targetName}」。`,
      )
    } catch (cause) {
      if (abort.signal.aborted) return
      const message = cause instanceof Error ? cause.message : '无法导入这篇知乎内容。'
      setItemState((prev) => ({ ...prev, [url]: { status: 'error', message } }))
      if (/未连接知乎提取器|未检测|更新并启用扩展/i.test(message)) {
        onImportUrl(url, title)
      }
    }
  }

  const startBatchImport = () => {
    if (batch?.running) return
    const queue = selectedImportables.slice(0, MAX_ZHIHU_BATCH_URLS)
    if (!queue.length) return

    if (extState.checked && !extState.batchReady) {
      setExtHint(
        extState.available
          ? `当前已安装扩展版本为 v${extState.version || '旧版'}，批量一键导入需要更新到 v${ZHIHU_EXT_VERSION}。`
          : `未检测到浏览器扩展，批量一键导入需要安装 v${ZHIHU_EXT_VERSION} 扩展并刷新本页。`,
      )
      return
    }

    const folderId = ensureTargetFolder()
    const folderName = currentFolderName
    importAbort.current?.abort()
    const abort = new AbortController()
    importAbort.current = abort
    setExtHint('')
    setError('')

    const urls = queue.map((entry) => entry.url)
    setBatch({
      running: true,
      total: urls.length,
      done: 0,
      succeeded: 0,
      failed: 0,
      message: `正在连接扩展准备导入 ${urls.length} 篇…`,
      folderId,
      folderName,
    })

    const remainingUrls = new Set(urls)

    void requestZhihuBatchArticles(urls, abort.signal, {
      onProgress: (ev) => {
        setBatch((prev) => (prev ? { ...prev, message: ev.message } : prev))
        if (ev.url) {
          setItemState((prev) => ({ ...prev, [ev.url]: { status: 'loading', message: ev.message } }))
        }
      },
      onItemResult: (ev) => {
        const metaItem = importableByUrl.get(ev.url)
        const zhihuSource = toZhihuSource(ev.url, metaItem, ev.article.title)
        const fresh = { ...createDoc(ev.article.title, ev.article.markdown), folderId, zhihuSource }
        const saved = library.writeStore([fresh, ...library.snapshot()], library.currentId())
        remainingUrls.delete(ev.url)
        if (saved) setStoreTick((t) => t + 1)
        setItemState((prev) => ({
          ...prev,
          [ev.url]: saved ? { status: 'ok' } : { status: 'error', message: '本地存储写入失败。' },
        }))
        setBatch((prev) =>
          prev
            ? {
                ...prev,
                done: prev.done + 1,
                succeeded: prev.succeeded + (saved ? 1 : 0),
                failed: prev.failed + (saved ? 0 : 1),
                message: `已保存「${ev.article.title}」（${prev.done + 1}/${prev.total}）`,
              }
            : prev,
        )
      },
      onItemError: (ev) => {
        setItemState((prev) => ({ ...prev, [ev.url]: { status: 'error', message: ev.message } }))
        setBatch((prev) =>
          prev
            ? {
                ...prev,
                done: prev.done + 1,
                failed: prev.failed + 1,
                message: ev.message,
              }
            : prev,
        )
      },
    })
      .then((summary) => {
        setBatch((prev) => ({
          running: false,
          total: summary.total,
          done: summary.succeeded + summary.failed,
          succeeded: summary.succeeded,
          failed: summary.failed,
          folderId: prev?.folderId ?? folderId,
          folderName,
          paused: summary.paused,
          pauseReason: summary.pauseReason,
          message: summary.paused
            ? summary.pauseReason || '批量导入已暂停。'
            : `批量导入完成：成功 ${summary.succeeded} 篇${summary.failed ? `，失败 ${summary.failed} 篇` : ''}。`,
        }))
        if (summary.paused && remainingUrls.size) {
          setSelectedUrls(new Set(remainingUrls))
        } else if (!summary.paused && summary.failed === 0) {
          setSelectedUrls(new Set())
        }
        if (summary.succeeded > 0) {
          library.flash(`已导入 ${summary.succeeded} 篇知乎正文到「${folderName}」。`)
        }
      })
      .catch((cause) => {
        const msg = cause instanceof Error ? cause.message : '批量导入连接失败。'
        setBatch(null)
        if (/请从编辑器中发起|未检测|v2\.3\.0|更新/i.test(msg)) {
          setExtHint(`需要安装或更新 Dadealbit 浏览器扩展至 v${ZHIHU_EXT_VERSION}（更新后刷新本页即可一键批量导入）。`)
          refreshExtensionProbe()
        } else {
          setError(msg)
        }
      })
  }

  const stopBatchImport = () => {
    importAbort.current?.abort()
  }

  const renderContentCard = (
    item: ContentItem,
    key: string,
    extra?: { favBadge?: { token: string; title: string; url?: string } },
  ) => {
    const href = safeZhihuUrl(item.Url)
    const isPin = String(item.ContentType || '').toLowerCase() === 'pin'
    const importable = href ? zhihuImportUrl(href) : null
    const selectKey = importable || (isPin && href ? normalizeMatchUrl(href) : null)
    const existingDoc = importable ? localDocByUrl.get(importable) : undefined
    const title = item.Title?.trim() || (isPin ? '知乎想法' : '未命名内容')
    const summary = item.Summary?.trim() || ''
    const isOpen = Boolean(expanded[key])
    const typeText = TYPE_LABELS[String(item.ContentType || '').toLowerCase()] || '内容'
    const dateText = formatDate(item.FavTime || item.CreatedAt)
    const state = importable ? itemState[importable] : undefined
    const checked = Boolean(selectKey && selectedUrls.has(selectKey))
    const customFolder = extra?.favBadge ? formatZhihuFolderName('知乎收藏', extra.favBadge.title) : undefined

    return (
      <li
        key={key}
        className={`zh-zhihu-side__item${checked ? ' is-selected' : ''}`}
        data-zhihu-content-item
      >
        <div className="zh-zhihu-side__item-top">
          {selectKey && !extra?.favBadge && (
            <input
              type="checkbox"
              className="zh-zhihu-side__item-check"
              aria-label={`选择 ${title}`}
              checked={checked}
              disabled={Boolean(batch?.running)}
              onChange={() => toggleSelect(selectKey)}
            />
          )}
          <span className="zh-zhihu-side__badge">{typeText}</span>
          {extra?.favBadge && (
            <button
              type="button"
              className="zh-zhihu-side__fav-pill"
              onClick={() => openFavlist(extra.favBadge!)}
              title={`进入收藏夹「${extra.favBadge.title}」`}
            >
              {extra.favBadge.title}
            </button>
          )}
          {!extra?.favBadge && item.Author?.Name && <span className="zh-zhihu-side__author">{item.Author.Name}</span>}
          {existingDoc && <span className="zh-zhihu-side__inlib" data-zhihu-in-library>已在库中</span>}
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
          {state?.status === 'ok' && !existingDoc && <span className="zh-zhihu-side__tag-ok">✓ 已导入</span>}
        </div>
        {state?.status === 'error' && state.message && (
          <p className="zh-zhihu-side__item-err">{state.message}</p>
        )}
        <div className="zh-zhihu-side__item-actions">
          {existingDoc && library.switchDoc ? (
            <>
              <button
                type="button"
                className="zh-zhihu-side__act zh-zhihu-side__act--saved"
                data-zhihu-open-local
                onClick={() => { library.switchDoc?.(existingDoc.id); afterNav() }}
              >
                打开本地稿
              </button>
              {importable && (
                <button
                  type="button"
                  className="zh-zhihu-side__act"
                  data-zhihu-import-btn
                  disabled={state?.status === 'loading' || Boolean(batch?.running)}
                  onClick={() => void importSingleDirect(importable, title, item, customFolder)}
                >
                  {state?.status === 'loading' ? '提取中…' : '重导'}
                </button>
              )}
            </>
          ) : importable ? (
            <button
              type="button"
              className="zh-zhihu-side__act zh-zhihu-side__act--primary"
              data-zhihu-import-btn
              disabled={state?.status === 'loading' || Boolean(batch?.running)}
              onClick={() => void importSingleDirect(importable, title, item, customFolder)}
            >
              {state?.status === 'loading' ? '提取中…' : '导入编辑'}
            </button>
          ) : null}
          {href && (
            <button
              type="button"
              className="zh-zhihu-side__act"
              data-zhihu-quote-btn
              onClick={() => insertQuote(title, href, summary)}
            >
              引用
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
  }

  if (zhihuState === 'checking') {
    return (
      <div className="zh-zhihu-side" data-zhihu-sidebar>
        <p className="zh-zhihu-side__muted" role="status">正在连接知乎服务…</p>
      </div>
    )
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
            <button type="button" className="zh-btn-plain" onClick={onOpenPublish}>
              发草稿箱
            </button>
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
            使用知乎登录后，可在侧栏增量同步个人创作与公开收藏夹、跨夹快搜、想法拼长文、生成个人作品集与高清创作名片。
          </p>
          <div className="zh-zhihu-side__btn-row">
            <button type="button" className="zh-btn-solid" disabled={authBusy} onClick={() => void authorize()}>
              知乎登录
            </button>
            <button type="button" className="zh-btn-plain" onClick={onOpenAuth}>
              账号管理
            </button>
          </div>
          {loadProgress && !globalFavMode && (
            <p className="zh-zhihu-side__batch-note" role="status" data-zhihu-load-progress>{loadProgress}</p>
          )}

          {error && <p className="zh-zhihu-side__error" role="alert">{error}</p>}
        </div>
      </div>
    )
  }

  const profileHref = safeZhihuUrl(status?.profileUrl)
  const avatarSrc = safeZhimgUrl(status?.avatarUrl)
  const targetCount = selectedImportables.length
  const batchCount = Math.min(targetCount, MAX_ZHIHU_BATCH_URLS)
  const allSelected = selectableKeys.length > 0 && selectableKeys.every((key) => selectedUrls.has(key))

  return (
    <div className="zh-zhihu-side" data-zhihu-sidebar>
      {/* Compact unified profile header with collapsible quick studio tools */}
      <div className="zh-zhihu-side__profile-wrap">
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
          {canReadData && (
            <div className="zh-zhihu-side__head-icons">
              <button
                type="button"
                className="zh-zhihu-side__icon-btn"
                title="刷新当前列表"
                aria-label="刷新当前列表"
                disabled={busy || Boolean(batch?.running)}
                onClick={() => void loadList({ tab: subTab, filter: contentFilter, sort: sortField, favlist: activeFavlist })}
              >
                ↻
              </button>
              <button
                type="button"
                className={`zh-zhihu-side__icon-btn${toolsOpen ? ' is-active' : ''}`}
                title="创作工具（作品集 / 创作名片 / 发草稿箱）"
                aria-label="展开知乎创作工具"
                aria-expanded={toolsOpen}
                data-zhihu-tools-toggle
                onClick={() => setToolsOpen((v) => !v)}
              >
                ⋯
              </button>
            </div>
          )}
        </div>
        {canReadData && toolsOpen && (
          <div className="zh-zhihu-side__studio" data-zhihu-studio-menu>
            <button type="button" className="zh-zhihu-side__studio-btn" onClick={() => { setToolsOpen(false); onOpenPublish() }}>
              发草稿箱
            </button>
            <button
              type="button"
              className="zh-zhihu-side__studio-btn"
              data-zhihu-portfolio-btn
              disabled={Boolean(toolBusy)}
              onClick={() => void generatePersonalPortfolio()}
            >
              {toolBusy === 'portfolio' ? '生成中…' : '个人作品集'}
            </button>
            <button
              type="button"
              className="zh-zhihu-side__studio-btn"
              data-zhihu-poster-btn
              disabled={Boolean(toolBusy)}
              onClick={() => void openCreationPoster('card')}
            >
              {toolBusy === 'poster' ? '绘制中…' : '创作名片图'}
            </button>
            <button
              type="button"
              className="zh-zhihu-side__studio-btn"
              data-zhihu-review-poster-btn
              disabled={Boolean(toolBusy)}
              onClick={() => void openCreationPoster('review')}
            >
              写作复盘海报
            </button>
            <button type="button" className="zh-zhihu-side__studio-btn" disabled={authBusy} onClick={() => { setToolsOpen(false); void authorize() }}>
              重新授权
            </button>
          </div>
        )}
      </div>

      {currentDocSource?.url && (
        <div className="zh-zhihu-side__source" data-zhihu-current-source>
          <span className="zh-zhihu-side__pill">源自知乎</span>
          {typeof currentDocSource.likeCount === 'number' && (
            <span className="zh-zhihu-side__source-num">赞 {formatCount(currentDocSource.likeCount)}</span>
          )}
          {zhihuImportUrl(currentDocSource.url) && (
            <button
              type="button"
              className="zh-zhihu-side__link-btn"
              data-zhihu-live-diff
              disabled={Boolean(toolBusy)}
              onClick={() => void compareWithLiveZhihu()}
            >
              {toolBusy === 'diff' ? '拉取中…' : '对比线上'}
            </button>
          )}
          <a href={currentDocSource.url} target="_blank" rel="noopener noreferrer" className="zh-zhihu-side__link-btn">
            原文 ↗
          </a>
          <button type="button" className="zh-zhihu-side__link-btn" onClick={onOpenPublish}>
            发草稿箱
          </button>
        </div>
      )}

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
          {loadProgress && !globalFavMode && (
            <p className="zh-zhihu-side__batch-note" role="status" data-zhihu-load-progress>{loadProgress}</p>
          )}

          {error && <p className="zh-zhihu-side__error" role="alert">{error}</p>}
        </div>
      ) : !status.dataAvailable ? (
        <div className="zh-zhihu-side__card">
          <p className="zh-zhihu-side__muted">知乎数据读取服务（Access Secret）尚未在后端配置，暂无法读取列表。</p>
        </div>
      ) : (
        <>
          <div className="zh-zhihu-side__subtabs" role="tablist" aria-label="知乎内容分类">
            {SUB_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={subTab === t.id}
                className={`zh-zhihu-side__subtab${subTab === t.id ? ' is-active' : ''}`}
                disabled={busy || Boolean(batch?.running)}
                onClick={() => switchSubTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {subTab === 'contents' && creationStats && (
            <div className="zh-zhihu-side__stats-line" data-zhihu-creation-stats>
              <span>
                <b>{creationStats.count}{nextOffset ? '+' : ''}</b> 篇 · 赞 <b>{formatCount(creationStats.likes)}</b> · 藏 <b>{formatCount(creationStats.favs)}</b>
              </span>
              <div className="zh-zhihu-side__stats-ops">
                <button
                  type="button"
                  className="zh-zhihu-side__link-btn"
                  disabled={Boolean(toolBusy)}
                  onClick={() => void openCreationPoster('card')}
                >
                  名片
                </button>
                <button
                  type="button"
                  className="zh-zhihu-side__link-btn"
                  disabled={Boolean(toolBusy)}
                  onClick={() => void openCreationPoster('review')}
                >
                  复盘
                </button>
                <button
                  type="button"
                  className="zh-zhihu-side__link-btn"
                  disabled={busy || Boolean(batch?.running)}
                  onClick={() => toggleSort()}
                >
                  {sortField === 'ts' ? '按最新' : '按高赞'}
                </button>
              </div>
            </div>
          )}

          {subTab === 'contents' && (
            <div className="zh-zhihu-side__chips">
              {CONTENT_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={contentFilter === f.id}
                  className={`zh-zhihu-side__chip${contentFilter === f.id ? ' is-active' : ''}`}
                  disabled={busy || Boolean(batch?.running)}
                  onClick={() => switchFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {subTab === 'followees' && items.length > 0 && (
            <div className="zh-zhihu-side__chips" role="group" aria-label="按领域筛选关注答主">
              <button
                type="button"
                aria-pressed={followeeTopic === 'all'}
                className={`zh-zhihu-side__chip${followeeTopic === 'all' ? ' is-active' : ''}`}
                onClick={() => setFolloweeTopic('all')}
              >
                全部
              </button>
              {FOLLOWEE_TOPICS.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  aria-pressed={followeeTopic === topic.id}
                  className={`zh-zhihu-side__chip${followeeTopic === topic.id ? ' is-active' : ''}`}
                  onClick={() => setFolloweeTopic(topic.id)}
                >
                  {topic.label}
                </button>
              ))}
            </div>
          )}

          {subTab === 'favlists' && activeFavlist && (
            <div className="zh-zhihu-side__crumb">
              <button
                type="button"
                className="zh-zhihu-side__back"
                disabled={busy || Boolean(batch?.running)}
                onClick={() => {
                  setActiveFavlist(null)
                  setSearch('')
                  setSelectedUrls(new Set())
                  setBatch(null)
                  setExtHint('')
                  void loadList({ tab: 'favlists', favlist: null })
                }}
              >
                ← 收藏夹
              </button>
              <strong title={activeFavlist.title}>{activeFavlist.title}</strong>
            </div>
          )}

          <div className="zh-zhihu-side__search-row">
            <input
              type="search"
              className="zh-zhihu-side__search"
              placeholder={
                subTab === 'followees'
                  ? '搜答主昵称或简介…'
                  : subTab === 'favlists' && !activeFavlist
                    ? globalFavMode
                      ? '输入关键词跨所有收藏夹搜索…'
                      : items.length > 0
                        ? '筛收藏夹名，或点右侧搜全夹…'
                        : '暂无公开收藏夹'
                    : '筛选当前列表…'
              }
              aria-label="筛选当前知乎列表"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {subTab === 'favlists' && !activeFavlist && items.length > 0 && (
              globalFavMode ? (
                <button
                  type="button"
                  className="zh-zhihu-side__mini-btn"
                  onClick={() => { setGlobalFavMode(false); setSearch('') }}
                >
                  返列表
                </button>
              ) : (
                <button
                  type="button"
                  className="zh-zhihu-side__mini-btn"
                  data-zhihu-global-fav-search
                  disabled={busy}
                  onClick={() => void runCrossFavlistSearch()}
                >
                  搜全夹
                </button>
              )
            )}
          </div>

          {globalFavMode && globalFavProgress && (
            <p className="zh-zhihu-side__batch-note" data-zhihu-global-fav-status>{globalFavProgress}</p>
          )}

          {isContentListView && filteredItems.length > 0 && (
            <div className="zh-zhihu-side__batch" data-zhihu-batch-bar>
              <div className="zh-zhihu-side__batch-top">
                <label className="zh-zhihu-side__check-all">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    disabled={!selectableKeys.length || Boolean(batch?.running)}
                    onChange={toggleSelectAll}
                  />
                  <span>
                    {pinMode
                      ? selectedUrls.size > 0
                        ? `已选 ${selectedPins.length}/${pinEntries.length} 条想法`
                        : `共 ${pinEntries.length} 条想法`
                      : selectedUrls.size > 0
                        ? `已选 ${selectedImportables.length}/${importableList.length} 篇`
                        : inLibraryCount > 0
                          ? `新增 ${newImportableList.length} 篇 · 已在库 ${inLibraryCount} 篇`
                          : `可导入 ${importableList.length} 篇`}
                  </span>
                </label>
                {nextOffset && (
                  <button
                    type="button"
                    className="zh-zhihu-side__link-btn"
                    disabled={busy || Boolean(batch?.running)}
                    data-zhihu-collect-all
                    onClick={() =>
                      void loadList({
                        tab: subTab,
                        filter: contentFilter,
                        sort: sortField,
                        favlist: activeFavlist,
                        offset: nextOffset,
                        collectAll: true,
                      })
                    }
                  >
                    {collectingAll ? '收集中…' : '收齐网址'}
                  </button>
                )}
              </div>

              {nonImportableCount > 0 && (
                <p className="zh-zhihu-side__batch-note">
                  另含 {nonImportableCount} 条想法/提问/视频（可切「想法」拼长文或用「目录」保留）。
                </p>
              )}

              <div className="zh-zhihu-side__batch-bar-row">
                {pinMode ? (
                  <button
                    type="button"
                    className="zh-zhihu-side__act zh-zhihu-side__act--primary"
                    disabled={!selectedPins.length}
                    data-zhihu-pins-essay-btn
                    onClick={assemblePinsEssay}
                  >
                    想法拼成长文 ({selectedPins.length} 条)
                  </button>
                ) : importableList.length > 0 ? (
                  <button
                    type="button"
                    className="zh-zhihu-side__act zh-zhihu-side__act--primary"
                    disabled={Boolean(batch?.running) || batchCount === 0}
                    data-zhihu-batch-import-btn
                    onClick={startBatchImport}
                    title={`通过浏览器扩展逐篇提取正文并保存到文件夹「${currentFolderName}」`}
                  >
                    {selectedUrls.size > 0
                      ? `导入已选 (${batchCount} 篇)`
                      : inLibraryCount > 0
                        ? batchCount > 0
                          ? `导入新增 (${batchCount} 篇)`
                          : '已全部在库中'
                        : targetCount > MAX_ZHIHU_BATCH_URLS
                          ? `导入前 ${MAX_ZHIHU_BATCH_URLS} 篇`
                          : `一键导入 (${batchCount} 篇)`}
                  </button>
                ) : null}

                <div className="zh-zhihu-side__ghost-rail">
                  {importableList.length > 0 && !pinMode && (
                    <button
                      type="button"
                      className="zh-zhihu-side__ghost-btn"
                      disabled={Boolean(batch?.running)}
                      data-zhihu-copy-urls-btn
                      onClick={() => void copyCollectedUrls()}
                    >
                      {copyFeedback || '复制网址'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="zh-zhihu-side__ghost-btn"
                    disabled={Boolean(batch?.running)}
                    data-zhihu-create-index-btn
                    onClick={createCollectionIndexDoc}
                  >
                    目录
                  </button>
                  {askAi && (
                    <button
                      type="button"
                      className="zh-zhihu-side__ghost-btn"
                      disabled={Boolean(batch?.running)}
                      data-zhihu-ai-digest-btn
                      onClick={sendListToAiOutline}
                    >
                      AI 综述
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {extHint && (
            <div className="zh-zhihu-side__ext-hint" role="status" data-zhihu-ext-hint>
              <p>{extHint}</p>
              <div className="zh-zhihu-side__item-actions">
                <a
                  href={ZHIHU_EXT_EDGE_STORE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="zh-zhihu-side__act zh-zhihu-side__act--primary"
                >
                  Edge 商店
                </a>
                <a
                  href={ZHIHU_EXT_DOWNLOAD_URL}
                  download={`Dadealbit-Browser-Extension-v${ZHIHU_EXT_VERSION}.zip`}
                  className="zh-zhihu-side__act"
                >
                  离线 ZIP (v{ZHIHU_EXT_VERSION})
                </a>
                <button type="button" className="zh-zhihu-side__act" onClick={() => { setExtHint(''); refreshExtensionProbe() }}>
                  重探测
                </button>
              </div>
            </div>
          )}

          {batch && (
            <div className="zh-zhihu-side__progress" role="status" data-zhihu-batch-progress>
              <div className="zh-zhihu-side__progress-head">
                <strong>{batch.running ? '正在批量导入' : batch.paused ? '批量导入已暂停' : '批量导入已完成'}</strong>
                <span>{batch.done}/{batch.total}</span>
              </div>
              <div className="zh-zhihu-side__progress-track" aria-hidden="true">
                <span style={{ width: `${batch.total ? Math.round((batch.done / batch.total) * 100) : 0}%` }} />
              </div>
              <p className="zh-zhihu-side__muted">{batch.message}</p>
              <p className="zh-zhihu-side__batch-note">文件夹：{batch.folderName}</p>
              <div className="zh-zhihu-side__item-actions">
                {batch.running ? (
                  <button type="button" className="zh-zhihu-side__act" data-zhihu-batch-stop onClick={stopBatchImport}>
                    停止导入
                  </button>
                ) : (
                  <>
                    {batch.folderId && batch.succeeded > 0 && (
                      <>
                        <button
                          type="button"
                          className="zh-zhihu-side__act zh-zhihu-side__act--primary"
                          data-zhihu-open-folder
                          onClick={() => library.openFolder(batch.folderId!)}
                        >
                          打开文件夹
                        </button>
                        <button
                          type="button"
                          className="zh-zhihu-side__act"
                          data-zhihu-merge-book
                          onClick={() => mergeFolderIntoBook(batch.folderId!, batch.folderName)}
                        >
                          合订成册
                        </button>
                        <button
                          type="button"
                          className="zh-zhihu-side__act"
                          data-zhihu-publish-series
                          disabled={Boolean(toolBusy)}
                          onClick={() => void publishBatchFolderAsSeries(batch.folderId!, batch.folderName)}
                        >
                          {toolBusy === 'series' ? '发布中…' : '发布专栏'}
                        </button>
                      </>
                    )}
                    <button type="button" className="zh-zhihu-side__act" onClick={() => setBatch(null)}>
                      关闭
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {loadProgress && !globalFavMode && (
            <p className="zh-zhihu-side__batch-note" role="status" data-zhihu-load-progress>{loadProgress}</p>
          )}

          {error && <p className="zh-zhihu-side__error" role="alert">{error}</p>}

          {busy && !items.length && !globalFavMode ? (
            <p className="zh-zhihu-side__muted" role="status">正在读取知乎公开内容…</p>
          ) : globalFavMode ? (
            !filteredGlobalFavHits.length ? (
              <p className="zh-zhihu-side__muted">{busy ? '正在跨收藏夹建立索引…' : '所有公开收藏夹中未找到匹配内容。'}</p>
            ) : (
              <ul className="zh-zhihu-side__list" aria-label="跨收藏夹搜索结果">
                {filteredGlobalFavHits.map((hit, idx) =>
                  renderContentCard(hit.item as ContentItem, `gf:${hit.favlistToken}:${idx}`, {
                    favBadge: { token: hit.favlistToken, title: hit.favlistTitle, url: hit.favlistUrl },
                  }),
                )}
              </ul>
            )
          ) : !filteredItems.length ? (
            !items.length && subTab === 'favlists' && !activeFavlist ? (
              <div className="zh-zhihu-side__card" data-zhihu-favlist-empty>
                <p className="zh-zhihu-side__muted">
                  当前未读取到公开收藏夹（知乎 OAuth 仅授权读取设为公开的收藏夹，私密收藏夹不会在此显示）。
                </p>
                <p className="zh-zhihu-side__batch-note">
                  如需导入私密收藏夹内容：可切到「近期收藏」导入最近 50 条，或在知乎将该收藏夹设为公开后点右上角 ↻ 刷新。
                </p>
              </div>
            ) : (
              <p className="zh-zhihu-side__muted">{items.length ? '没有匹配筛选条件的内容。' : '这个列表暂无公开内容。'}</p>
            )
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
                      <div className="zh-zhihu-side__item-actions">
                        <button
                          type="button"
                          className="zh-zhihu-side__act"
                          data-zhihu-mention-btn
                          onClick={() => insertFolloweeMention(u)}
                        >
                          @引用答主
                        </button>
                        {href && (
                          <a href={href} target="_blank" rel="noopener noreferrer" className="zh-zhihu-side__act">
                            主页
                          </a>
                        )}
                      </div>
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
                const target = { token, title: fav.Title?.trim() || '未命名收藏夹', url: href || undefined }
                return (
                  <li key={token || String(idx)} className="zh-zhihu-side__item">
                    <div className="zh-zhihu-side__item-head">
                      <strong className="zh-zhihu-side__title">{target.title}</strong>
                    </div>
                    {fav.Description && <p className="zh-zhihu-side__summary">{fav.Description}</p>}
                    <div className="zh-zhihu-side__item-actions">
                      {token && (
                        <button type="button" className="zh-zhihu-side__act zh-zhihu-side__act--primary" onClick={() => openFavlist(target, false)}>
                          查看内容
                        </button>
                      )}
                      {token && (
                        <button type="button" className="zh-zhihu-side__act" onClick={() => openFavlist(target, true)}>
                          收齐网址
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
                return renderContentCard(item, `${href || idx}`)
              })}
            </ul>
          )}

          {nextOffset && !globalFavMode && (
            <div className="zh-zhihu-side__btn-row">
              <button
                type="button"
                className="zh-btn-plain zh-zhihu-side__more"
                disabled={busy || Boolean(batch?.running)}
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
                {busy && !collectingAll ? '加载中…' : '加载更多'}
              </button>
              <button
                type="button"
                className="zh-btn-plain zh-zhihu-side__more"
                data-zhihu-load-all
                disabled={busy || Boolean(batch?.running)}
                onClick={() =>
                  void loadList({
                    tab: subTab,
                    filter: contentFilter,
                    sort: sortField,
                    favlist: activeFavlist,
                    offset: nextOffset,
                    collectAll: true,
                  })
                }
              >
                {collectingAll ? '读取全部中…' : '加载全部'}
              </button>
            </div>
          )}
        </>
      )}

      {publishedSeries && (
        <div className="zh-zhihu-side__card" data-zhihu-series-published>
          <div className="zh-zhihu-side__progress-head">
            <strong>{publishedSeries.title}（{publishedSeries.chapterCount} 讲）</strong>
            <button type="button" className="zh-zhihu-side__link-btn" onClick={() => setPublishedSeries(null)}>收起</button>
          </div>
          <ShareLinkBar
            value={publishedSeries.url}
            ariaLabel={`${publishedSeries.title}公开专栏链接`}
            label="复制链接"
            copiedLabel="已复制"
            failedLabel="复制失败"
          />
          <div className="zh-zhihu-side__item-actions">
            <a href={publishedSeries.url} target="_blank" rel="noopener noreferrer" className="zh-zhihu-side__act zh-zhihu-side__act--primary">
              打开专栏页 ↗
            </a>
          </div>
        </div>
      )}

      {posterData && <ZhihuPosterModal data={posterData} onClose={() => setPosterData(null)} />}
      {liveDiff && editor && (
        <ZhihuLiveDiffModal
          liveTitle={liveDiff.liveTitle}
          liveMarkdown={liveDiff.liveMarkdown}
          localTitle={liveDiff.localTitle}
          localMarkdown={liveDiff.localMarkdown}
          sourceUrl={liveDiff.sourceUrl}
          onApplyHunk={(nextMd) => {
            setMarkdown(editor, nextMd)
            scheduleSave()
          }}
          onPublishDraft={onOpenPublish}
          onClose={() => setLiveDiff(null)}
        />
      )}
    </div>
  )
}
