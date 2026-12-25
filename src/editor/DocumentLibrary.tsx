import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { Doc, DocFolder, DocVersion, FolderColor } from './documents'
import { docLabel } from './documents'
import { ConfirmMorph } from './toolbar/ui-library/confirm-morph/confirm-morph'
import { IconTrash } from './icons'
import FolderPicker, { FolderDot } from './FolderPicker'
import FolderTree, { DRAFT_DRAG_TYPE } from './FolderTree'
import { documentTemplates, type DocumentTemplate } from './documentTemplates'
import { mergeFolderDocsToBook } from './sync/zhihuKnowledge'
import { cloudConfig } from './sync/cloudConfig'
import { ShareLinkBar } from './sync/CopyButton'
import type { useDraftBackup } from './workspace/useDraftBackup'

const ZhihuPosterModal = lazy(() => import('./sync/ZhihuPosterModal'))

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

declare global {
  interface Window {
    __DADEALBIT_PWA_PROMPT__?: BeforeInstallPromptEvent | null
  }
}

interface Props {
  docs: Doc[]
  trashed: Doc[]
  currentId: string
  currentTitle: string
  folders: readonly DocFolder[]
  folderFilter?: string
  onFolderSelect(id?: string): void
  onSaveFolder(name: string, color: FolderColor, id?: string): string | undefined
  onDeleteFolder(id: string): boolean
  onMoveDocument(id: string, folderId?: string): void
  onNavigate(): void
  onSwitch(id: string): void
  onCreate(): void
  onDuplicate?(id: string): boolean
  onCreateFromTemplate(template: DocumentTemplate, extra?: Partial<Doc>): void
  showTemplatesFirst: boolean
  draftBackup: ReturnType<typeof useDraftBackup>
  onSaveBeforeBackup(): Promise<void>
  onDelete(id: string): boolean
  onRestoreTrashed(id: string): { ok: boolean; text: string }
  onPurgeTrashed?(id: string): { ok: boolean; text: string }
  onEmptyTrash?(): { ok: boolean; text: string }
  onSaveVersion(): string
  onRestoreVersion(version: DocVersion): string
  onCompareVersion?(version: DocVersion): void
  onBackup(): void
  onRestore(file: File): Promise<string>
  onCloudSync?(): void
}

const PINNED_DOCS_KEY = 'dadealbit.editor.pinnedDocs'
const PINNED_DOC_KEY_PREFIX = PINNED_DOCS_KEY + ':'

function readLegacyPinnedDocs(): Set<string> {
  try {
    const ids = JSON.parse(localStorage.getItem(PINNED_DOCS_KEY) ?? '[]')
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

function readPinnedDocs(): Set<string> {
  const pinned = readLegacyPinnedDocs()
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(PINNED_DOC_KEY_PREFIX)) continue
      const id = key.slice(PINNED_DOC_KEY_PREFIX.length)
      const value = localStorage.getItem(key)
      if (value === '1') pinned.add(id)
      if (value === '0') pinned.delete(id)
    }
  } catch { /* 保留已经读到的置顶状态。 */ }
  return pinned
}

function relTime(at: number): string {
  const s = Math.max(1, Math.floor((Date.now() - at) / 1000))
  if (s < 60) return '刚刚'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} 分钟前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小时前`
  return `${Math.floor(h / 24)} 天前`
}

export default function DocumentLibrary({
  docs,
  trashed,
  currentId,
  currentTitle,
  folders,
  folderFilter,
  onFolderSelect,
  onSaveFolder,
  onDeleteFolder,
  onMoveDocument,
  onNavigate,
  onSwitch,
  onCreate,
  onDuplicate,
  onCreateFromTemplate,
  showTemplatesFirst,
  draftBackup,
  onSaveBeforeBackup,
  onDelete,
  onRestoreTrashed,
  onPurgeTrashed,
  onEmptyTrash,
  onSaveVersion,
  onRestoreVersion,
  onCompareVersion,
  onBackup,
  onRestore,
  onCloudSync,
}: Props) {
  const list = useRef<HTMLDivElement>(null)
  const backupInput = useRef<HTMLInputElement>(null)
  const [restoring, setRestoring] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [section, setSection] = useState<'docs' | 'templates' | 'trash' | 'history'>(showTemplatesFirst ? 'templates' : 'docs')
  const [selectedVersion, setSelectedVersion] = useState<DocVersion | null>(null)
  const [recentMoves, setRecentMoves] = useState<{ id: string; index: number }[]>([])
  const [query, setQuery] = useState('')
  const [pinned, setPinned] = useState(readPinnedDocs)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const [seriesBusy, setSeriesBusy] = useState(false)
  const [publishedSeries, setPublishedSeries] = useState<{ title: string; url: string; chapterCount: number } | null>(null)
  const [reviewPosterOpen, setReviewPosterOpen] = useState(false)
  const [pwaPrompt, setPwaPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    typeof window !== 'undefined' ? window.__DADEALBIT_PWA_PROMPT__ ?? null : null,
  )
  const [pwaInstalled, setPwaInstalled] = useState(() =>
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true),
  )
  const [pwaGuideOpen, setPwaGuideOpen] = useState(false)

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      const ev = e as BeforeInstallPromptEvent
      window.__DADEALBIT_PWA_PROMPT__ = ev
      setPwaPrompt(ev)
    }
    const onReady = () => setPwaPrompt(window.__DADEALBIT_PWA_PROMPT__ ?? null)
    const onInstalled = () => {
      window.__DADEALBIT_PWA_PROMPT__ = null
      setPwaPrompt(null)
      setPwaInstalled(true)
      setPwaGuideOpen(false)
      setFeedback('已将 Dadealbit 安装为桌面独立应用。')
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('dadealbit:pwa-ready', onReady)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('dadealbit:pwa-ready', onReady)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const triggerPwaInstall = async () => {
    const deferred = pwaPrompt ?? window.__DADEALBIT_PWA_PROMPT__
    if (deferred) {
      try {
        await deferred.prompt()
        const choice = await deferred.userChoice
        if (choice.outcome === 'accepted') {
          window.__DADEALBIT_PWA_PROMPT__ = null
          setPwaPrompt(null)
          setPwaInstalled(true)
          setFeedback('正在将 Dadealbit 安装到桌面…')
        }
        return
      } catch { /* fall through to guide */ }
    }
    setPwaGuideOpen((v) => !v)
  }

  const publishFolderAsSeries = async (folder: DocFolder) => {
    if (!cloudConfig || seriesBusy) return
    const folderDocs = docs.filter((doc) => doc.folderId === folder.id && !doc.trashedAt)
    if (!folderDocs.length) {
      setFeedback('当前文件夹暂无可发布的正文文档。')
      return
    }
    if (!window.confirm(`将「${folder.name}」（共 ${folderDocs.length} 篇）发布为带目录导航的公开系列专栏？任何获得链接的人均可阅读。`)) return
    setSeriesBusy(true)
    setFeedback('')
    try {
      const { publishFolderSeries } = await import('./sync/seriesShare')
      const res = await publishFolderSeries(cloudConfig, folder, folderDocs)
      setPublishedSeries({ title: res.share.title, url: res.url, chapterCount: res.chapterCount })
      const copied = await navigator.clipboard?.writeText(res.url).then(() => true).catch(() => false)
      setFeedback(copied ? `公开专栏已发布（共 ${res.chapterCount} 讲），链接已复制。` : `公开专栏已发布（共 ${res.chapterCount} 讲）。`)
    } catch (cause) {
      setFeedback(cause instanceof Error ? cause.message : '发布公开专栏失败。')
    } finally {
      setSeriesBusy(false)
    }
  }

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.storageArea !== localStorage) return
      if (event.key === null || event.key === PINNED_DOCS_KEY || event.key.startsWith(PINNED_DOC_KEY_PREFIX)) {
        setPinned(readPinnedDocs())
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  useEffect(() => {
    if (section !== 'docs') {
      setQuery('')
      setRecentMoves([])
    }
  }, [section])

  const keyword = query.trim().normalize('NFKC').toLowerCase()
  const folderMap = new Map(folders.map((folder) => [folder.id, folder]))
  const folderIds = new Set(folderMap.keys())
  const selectedFolder = folderFilter && folderIds.has(folderFilter) ? folderFilter : folderFilter === '' ? '' : undefined
  const folderClosed = selectedFolder !== undefined && collapsed.has(selectedFolder)
  const matches = docs.map((doc) => doc.id === currentId ? { ...doc, title: currentTitle } : doc)
    .filter((doc) => (selectedFolder === undefined || selectedFolder === (doc.folderId && folderIds.has(doc.folderId) ? doc.folderId : '')) &&
      docLabel(doc).normalize('NFKC').toLowerCase().includes(keyword))
    .sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)))
  const visibleDocs = [...matches]
  for (const move of recentMoves) {
    const doc = trashed.find(({ id }) => id === move.id)
    if (doc) visibleDocs.splice(move.index, 0, doc)
  }

  const openDoc = (id: string) => {
    if (id !== currentId) onSwitch(id)
    onNavigate()
  }

  const togglePinned = (id: string) => {
    const shouldPin = !pinned.has(id)
    const key = PINNED_DOC_KEY_PREFIX + id
    try {
      // Write only this document so another tab can change a different pin at the same time.
      if (shouldPin) localStorage.setItem(key, '1')
      else if (readLegacyPinnedDocs().has(id)) localStorage.setItem(key, '0')
      else localStorage.removeItem(key)
      setPinned(readPinnedDocs())
    } catch {
      const next = new Set(pinned)
      if (shouldPin) next.add(id)
      else next.delete(id)
      setPinned(next)
    }
  }

  const finishMove = (id: string) => {
    setRecentMoves((moves) => moves.filter((move) => move.id !== id))
  }


  const backup = () => {
    try {
      onBackup()
      setFeedback('')
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '备份导出失败。')
    }
  }

  const restore = async (file: File) => {
    setRestoring(true)
    setFeedback('')
    try {
      setFeedback(await onRestore(file))
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : '无法恢复备份。')
    } finally {
      setRestoring(false)
    }
  }

  const selectFolder = (id?: string) => {
    onFolderSelect(id)
    setRecentMoves([])
    if (id && collapsed.has(id)) setCollapsed(new Set([...collapsed].filter((entry) => entry !== id)))
  }

  const current = docs.find((d) => d.id === currentId)

  return (
        <div className="zh-docmenu">
          <div className="zh-docmenu__head">
            <span>我的文档 · {docs.length} 篇</span>
            <button
              type="button"
              className="zh-docmenu__new"
              onClick={() => {
                onCreate()
                onNavigate()
              }}
            >
              ＋ 新建文档
            </button>
          </div>

          {section !== 'docs' && <div className="zh-docmenu__backup">
            <button type="button" onClick={() => { setSection('docs'); setFeedback('') }}>返回文档库</button>
          </div>}
          {section === 'templates' && <div className="zh-docmenu__list">
            {documentTemplates.map((template) => (
              <button type="button" className="zh-docmenu__open zh-docmenu__template" key={template.title}
                onClick={() => { onCreateFromTemplate(template); onNavigate() }}>
                <span className="zh-docmenu__title">{template.title}</span>
                <span className="zh-docmenu__time">{template.description}</span>
              </button>
            ))}
          </div>}
          {draftBackup.reminder && <p className="zh-docmenu__foot">草稿已经三天没有备份，可以导出一份到本地。</p>}
          {section === 'docs' && <>
            <label className="zh-docmenu__search">
              <input type="search" aria-label="搜索文档标题" placeholder="搜索文档标题" value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && !folderClosed && matches[0]) openDoc(matches[0].id)
                }} />
            </label>
            <FolderTree docs={docs} folders={folders} selected={selectedFolder} collapsed={collapsed} onSelect={selectFolder}
              onFold={(id) => {
                const next = new Set(collapsed)
                if (next.has(id)) next.delete(id)
                else { next.add(id); onFolderSelect(id) }
                setCollapsed(next)
              }} onMove={onMoveDocument} onSave={onSaveFolder} onDelete={onDeleteFolder}
              onMerge={(folder) => {
                const folderDocs = docs.filter((doc) => doc.folderId === folder.id && !doc.trashedAt)
                const book = mergeFolderDocsToBook(folder.name, folderDocs)
                if (!book.chapterCount) {
                  setFeedback('当前文件夹暂无可合订的正文文档。')
                  return
                }
                onCreateFromTemplate(
                  { title: book.title, description: '文件夹合订本', markdown: book.markdown },
                  { numberEquations: true, exportContents: true },
                )
                setFeedback(`已将 ${book.chapterCount} 篇合订为「${book.title}」（已开启目录与公式编号，可直接导出 Word / PDF / HTML）。`)
                onNavigate()
              }}
              onPublishSeries={cloudConfig ? (folder) => void publishFolderAsSeries(folder) : undefined}
              seriesBusy={seriesBusy} />
            {publishedSeries && (
              <div className="zh-docmenu__series-card" data-library-series-published>
                <div className="zh-docmenu__series-head">
                  <strong>{publishedSeries.title} · {publishedSeries.chapterCount} 讲</strong>
                  <button type="button" onClick={() => setPublishedSeries(null)}>收起</button>
                </div>
                <ShareLinkBar
                  value={publishedSeries.url}
                  ariaLabel={`${publishedSeries.title}公开专栏链接`}
                  label="复制链接"
                  copiedLabel="已复制"
                  failedLabel="复制失败"
                />
                <div className="zh-docmenu__series-links">
                  <a href={publishedSeries.url} target="_blank" rel="noopener noreferrer">新窗口打开专栏 ↗</a>
                </div>
              </div>
            )}
            <div className="zh-docmenu__list" ref={list} tabIndex={-1}>
            {folderClosed ? <div className="zh-docmenu__foot" role="status">文件夹已折叠。</div> : visibleDocs.length === 0 &&
              <div className="zh-docmenu__foot" role="status">没有符合条件的文档。</div>}
            {!folderClosed && visibleDocs.map((d, index) => (
              <div key={d.id} data-doc-id={d.id} draggable={!d.trashedAt}
                onDragStart={(event) => {
                  if (d.trashedAt) return
                  event.dataTransfer.setData(DRAFT_DRAG_TYPE, d.id)
                  event.dataTransfer.effectAllowed = 'move'
                }} className={`zh-docmenu__item${d.id === currentId ? ' zh-docmenu__item--active' : ''}`}>
                <button
                  type="button"
                  className="zh-docmenu__open"
                  title="切换到此文档"
                  disabled={Boolean(d.trashedAt)}
                  onClick={() => openDoc(d.id)}
                >
                  <span className="zh-docmenu__title" title={docLabel(d)}>
                    {d.zhihuSource && (
                      <span
                        className="zh-docmenu__zhihu-tag"
                        title={`源自知乎${typeof d.zhihuSource.likeCount === 'number' ? ` · 赞 ${d.zhihuSource.likeCount}` : ''}${typeof d.zhihuSource.favoriteCount === 'number' ? ` · 藏 ${d.zhihuSource.favoriteCount}` : ''}`}
                      >
                        知
                      </span>
                    )}
                    {docLabel(d)}
                  </span>
                  <span className="zh-docmenu__time">
                    {!d.trashedAt && selectedFolder === undefined && d.folderId && folderMap.has(d.folderId) && (
                      <span className="zh-docmenu__folder-tag"><FolderDot folder={folderMap.get(d.folderId)} />{folderMap.get(d.folderId)!.name} · </span>
                    )}
                    {d.trashedAt ? '已移入回收站' : (d.id === currentId ? '正在编辑 · ' : '') + relTime(d.at)}
                  </span>
                </button>
                {!d.trashedAt && <button type="button" className="zh-docmenu__pin" aria-pressed={pinned.has(d.id)}
                  aria-label={`置顶 ${docLabel(d)}`} onClick={() => togglePinned(d.id)}>
                  {pinned.has(d.id) ? '已置顶' : '置顶'}
                </button>}
                {!d.trashedAt && onDuplicate && <button type="button" className="zh-docmenu__pin"
                  title="复制为新文档副本" aria-label={`创建副本：${docLabel(d)}`}
                  onClick={() => { if (onDuplicate(d.id)) onNavigate() }}>
                  副本
                </button>}
                {!d.trashedAt && <FolderPicker folders={folders} folderId={d.folderId} label={'移到文件夹：' + docLabel(d)}
                  onMove={(folderId) => onMoveDocument(d.id, folderId)} />}
                <ConfirmMorph
                  className="zh-docmenu__delete"
                  icon={<IconTrash />}
                  prompt="移入回收站？"
                  confirmLabel="移入"
                  cancelLabel="取消"
                  pendingLabel="正在移动"
                  doneLabel="已移入回收站"
                  undoLabel="撤销"
                  undoingLabel="正在恢复"
                  failedLabel="移动失败"
                  retryLabel="重试"
                  timeout={0}
                  onConfirm={() => {
                    // Switching the current editor content can flush React before the action returns.
                    setRecentMoves((moves) => [...moves, { id: d.id, index }])
                    try {
                      if (!onDelete(d.id)) throw new Error('无法移入回收站。')
                    } catch (error) {
                      finishMove(d.id)
                      throw error
                    }
                  }}
                  onUndo={() => {
                    const result = onRestoreTrashed(d.id)
                    if (!result.ok) { setFeedback(result.text); throw new Error(result.text) }
                    finishMove(d.id)
                  }}
                  onCommit={() => {
                    if (document.activeElement?.closest<HTMLElement>('[data-doc-id]')?.dataset.docId === d.id) {
                      list.current?.focus({ preventScroll: true })
                    }
                    finishMove(d.id)
                  }}
                >
                  <span className="zh-docmenu__delete-label">移入回收站：{docLabel(d)}</span>
                </ConfirmMorph>
              </div>
            ))}
            </div>
          </>}

          {section === 'trash' && <div className="zh-docmenu__list">
            {trashed.length === 0 && <div className="zh-docmenu__foot">回收站为空。</div>}
            {trashed.length > 0 && onEmptyTrash && (
              <div className="zh-docmenu__backup">
                <button
                  type="button"
                  data-trash-empty-btn
                  onClick={() => {
                    if (!window.confirm(`彻底清空回收站中的 ${trashed.length} 篇文档？此操作不可恢复。`)) return
                    setFeedback(onEmptyTrash().text)
                  }}
                >
                  清空回收站（{trashed.length}）
                </button>
              </div>
            )}
            {[...trashed].sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0)).map((doc) => (
              <div className="zh-docmenu__item" key={doc.id}>
                <div className="zh-docmenu__open">
                  <span className="zh-docmenu__title">{docLabel(doc)}</span>
                  <span className="zh-docmenu__time">{new Date(doc.trashedAt ?? doc.at).toLocaleString()}</span>
                </div>
                <button type="button" className="zh-docmenu__new" onClick={() => setFeedback(onRestoreTrashed(doc.id).text)}>恢复</button>
                {onPurgeTrashed && (
                  <button
                    type="button"
                    className="zh-docmenu__pin"
                    data-trash-purge-btn
                    onClick={() => {
                      if (!window.confirm(`彻底删除「${docLabel(doc)}」？此操作不可恢复。`)) return
                      setFeedback(onPurgeTrashed(doc.id).text)
                    }}
                  >
                    彻底删除
                  </button>
                )}
              </div>
            ))}
          </div>}

          {section === 'history' && <div className="zh-docmenu__list">
            <div className="zh-docmenu__backup">
              <button type="button" onClick={() => setFeedback(onSaveVersion())}>保存当前版本</button>
            </div>
            {!current?.versions?.length && <div className="zh-docmenu__foot">当前文档暂无历史版本。</div>}
            {(current?.versions ?? []).map((version, index) => (
              <div className="zh-docmenu__item" key={index}>
                <button type="button" className="zh-docmenu__open" onClick={() => setSelectedVersion(version)}>
                  <span className="zh-docmenu__title">{docLabel({ ...version, id: currentId })}</span>
                  <span className="zh-docmenu__time">{new Date(version.at).toLocaleString()}</span>
                </button>
              </div>
            ))}
            {selectedVersion && current?.versions?.includes(selectedVersion) && (
              <div className="zh-docmenu__foot">
                <pre className="zh-docmenu__preview">{selectedVersion.md.slice(0, 480)}</pre>
                {onCompareVersion && <button type="button" className="zh-docmenu__new" onClick={() => onCompareVersion(selectedVersion)}>与当前文档对比</button>}
                <button type="button" className="zh-docmenu__new" onClick={() => {
                  setFeedback(onRestoreVersion(selectedVersion))
                  setSelectedVersion(null)
                }}>恢复此版本</button>
              </div>
            )}
          </div>}

          <div className="zh-docmenu__backup" role="group" aria-label="文档管理">
            <button type="button" aria-pressed={section === 'templates'} onClick={() => { setSection('templates'); setFeedback('') }}>模板</button>
            <button type="button" aria-pressed={section === 'trash'} onClick={() => { setSection('trash'); setFeedback('') }}>回收站（{trashed.length}）</button>
            <button type="button" aria-pressed={section === 'history'} onClick={() => {
              setSection('history'); setSelectedVersion(null); setFeedback('')
            }}>版本历史</button>
          </div>
          <div className="zh-docmenu__backup">
            <button type="button" disabled={restoring} onClick={backup}>备份全部文档</button>
            <button type="button" disabled={restoring} onClick={() => backupInput.current?.click()}>
              {restoring ? '正在恢复…' : '恢复备份'}
            </button>
            {onCloudSync && <button type="button" onClick={() => { onNavigate(); onCloudSync() }}>云端文档</button>}
            <button type="button" data-library-review-poster onClick={() => setReviewPosterOpen(true)}>复盘海报</button>
            {!pwaInstalled && location.protocol !== 'file:' && (
              <button type="button" data-pwa-install-btn onClick={() => void triggerPwaInstall()}>
                安装桌面版
              </button>
            )}
            <input ref={backupInput} type="file" hidden accept=".json,application/json" onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void restore(file)
            }} />
          </div>
          {pwaGuideOpen && !pwaInstalled && (
            <div className="zh-docmenu__foot" data-pwa-install-guide role="status">
              在 Edge / Chrome 地址栏右侧点击「安装 Dadealbit」图标（或浏览器菜单 → 应用 → 将此站点作为应用安装），即可作为独立桌面窗口离线运行。
            </div>
          )}
          {draftBackup.available && <div className="zh-docmenu__backup" role="group" aria-label="自动备份">
            <button type="button" disabled={draftBackup.busy} onClick={() => void draftBackup.connect(onSaveBeforeBackup)}>
              {!draftBackup.folder ? '设置自动备份文件夹' : draftBackup.needsPermission ? '重新授权备份文件夹' : '立即备份到文件夹'}
            </button>
            {draftBackup.folder && <button type="button" disabled={draftBackup.busy} onClick={() => void draftBackup.disconnect()}>
              停止自动备份
            </button>}
          </div>}
          {draftBackup.folder && draftBackup.writeFailed && <div className="zh-docmenu__foot" role="status">
            暂时无法写入备份文件。编辑器会自动重试，也可以立即备份到文件夹。
          </div>}
          {feedback && <div className="zh-docmenu__foot" role="status">{feedback}</div>}
          <div className="zh-docmenu__foot">
            当前：{current ? docLabel(current) : '—'}　·　标题与正文自动保存
          </div>
          {reviewPosterOpen && (
            <Suspense fallback={null}>
              <ZhihuPosterModal
                data={{
                  displayName: 'Dadealbit 创作者',
                  totalCount: 0,
                  totalLikes: 0,
                  totalFavs: 0,
                  topWorks: [],
                  localDocs: docs,
                  folderNames: folders.map((f) => f.name),
                  initialMode: 'review',
                  cardAvailable: false,
                }}
                onClose={() => setReviewPosterOpen(false)}
              />
            </Suspense>
          )}
        </div>
  )
}
