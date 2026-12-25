import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import type { Doc } from '../documents'
import { getCloudSyncClient } from './cloudClient'
import { cloudConfig } from './cloudConfig'
import { listCloudDocuments, readCloudDocument, writeCloudDocument,
  type CloudDocumentBinding, type CloudDocumentSummary, type RemoteDocument, type PortableDocument } from './cloudDocuments'
import { listShares, publishShare, revokeShare, shareUrl, type DocumentShare } from './cloudShares'
import { versionChanges } from '../workspace/versionChanges'
import type { AuthMode, AuthPhase } from './CloudAuthForm'
import { ShareLinkBar } from './CopyButton'
import './cloudSync.css'

const CloudAuthForm = lazy(() => import('./CloudAuthForm'))
const ZhihuAccount = lazy(() => import('./ZhihuAccount'))

interface Props {
  onClose(): void
  getCurrentDoc(): Doc
  prepareDocument(doc: Doc): Promise<PortableDocument>
  prepareShare(): Promise<{ documentId: string; title: string; html: string }>
  onLinked(source: Doc, link: CloudDocumentBinding): Promise<boolean>
  onUnlinked?(remoteDocId: string, userId: string): void
  onOpenDoc(doc: RemoteDocument): void
  onSaveStatus(id: string, status: 'saving' | 'failed' | 'saved'): void
  retryDocumentId?: string
  focusShare?: boolean
  autoSaveEnabled: boolean
  onAutoSaveChange(enabled: boolean): void
}

interface Conflict { local: Doc; remote?: RemoteDocument }

function diffPreview(markdown: string) {
  const compact = markdown.replace(/data:image\/[^\s;]+;base64,[a-z0-9+/=]+/gi, '〔图片〕')
  return compact.length > 4000 ? compact.slice(0, 4000) + '\n…' : compact
}

export default function CloudSyncModal(props: Props) {
  if (!cloudConfig) return null
  return <CloudPanel {...props} config={cloudConfig} />
}

function CloudPanel({ onClose, getCurrentDoc, prepareDocument, prepareShare, onLinked, onUnlinked, onOpenDoc,
  onSaveStatus, retryDocumentId, focusShare, autoSaveEnabled, onAutoSaveChange, config }: Props & {
  config: NonNullable<typeof cloudConfig>
}) {
  const [client] = useState<SupabaseClient>(() => getCloudSyncClient(config))
  const [session, setSession] = useState<Session | null | undefined>()
  const [mode, setMode] = useState<AuthMode>('login')
  const [authPhase, setAuthPhase] = useState<AuthPhase>('idle')
  const [items, setItems] = useState<CloudDocumentSummary[]>()
  const [cloudBusy, setCloudBusy] = useState(false)
  const busy = cloudBusy || authPhase === 'busy' || authPhase === 'github'
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState<Conflict>()
  const [shares, setShares] = useState<DocumentShare[]>()
  const [shareError, setShareError] = useState('')
  const [copiedLink, setCopiedLink] = useState('')
  const [collapsedShares, setCollapsedShares] = useState<Record<string, boolean>>({})
  const [attachAuthorCard, setAttachAuthorCard] = useState(true)
  const [docBytes, setDocBytes] = useState<number>()
  const dialog = useRef<HTMLDialogElement>(null)
  const shareSectionRef = useRef<HTMLElement>(null)
  const userRef = useRef<string | undefined>(undefined)
  const attemptedRetry = useRef(false)
  // Supabase can emit SIGNED_IN before signInWithPassword resolves. Keep the submit
  // button mounted through its success transition without delaying the session itself.
  const showAuth = !session || mode === 'recovery' || authPhase !== 'idle'
  const userId = session?.user.id
  const finishAuth = useCallback(() => {
    setAuthPhase('idle')
    setMode(previous => previous === 'reset' ? previous : 'login')
  }, [])

  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    const { data: { subscription } } = client.auth.onAuthStateChange((event, next) => {
      const nextUser = next?.user.id
      if (userRef.current !== nextUser) {
        userRef.current = nextUser
        setItems(undefined)
        setConflict(undefined)
        setShares(undefined)
        setShareError('')
        setCopiedLink('')
      }
      if (event === 'PASSWORD_RECOVERY') setMode('recovery')
      if (event === 'SIGNED_OUT') {
        setMode('login')
        setAuthPhase('idle')
      }
      setSession(next)
    })
    return () => { subscription.unsubscribe(); node?.close() }
  }, [client])

  useEffect(() => {
    if (!userId || mode === 'recovery') return
    let active = true
    listCloudDocuments(client, userId).then((next) => {
      if (active) setItems(next)
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : '无法读取云端列表。')
    })
    return () => { active = false }
  }, [client, mode, userId])

  useEffect(() => {
    if (!userId || mode === 'recovery') return
    let active = true
    void listShares(client, userId).then(rows => { if (active) setShares(rows) }).catch(() => {
      if (active) setShareError('分享列表暂不可用。')
    })
    return () => { active = false }
  }, [client, mode, userId])

  const runCloudTask = async (task: () => Promise<void>) => {
    if (busy) return
    setCloudBusy(true)
    setFeedback('')
    setError('')
    try { await task() }
    catch (cause) { setError(cause instanceof Error ? cause.message : '云端操作失败，请稍后重试。') }
    finally { setCloudBusy(false) }
  }

  const refresh = async (id: string) => {
    const next = await listCloudDocuments(client, id)
    if (userRef.current === id) setItems(next)
  }

  const save = (action: 'save' | 'copy' | 'replace' = 'save') => {
    if (!userId) return
    void runCloudTask(async () => {
      const doc = getCurrentDoc()
      const binding = doc.cloudSync?.userId === userId ? doc.cloudSync : undefined
      const latest = action === 'replace' && conflict?.local.id === doc.id ? conflict.remote?.cloudSync : undefined
      const target = latest || binding
      const remoteId = action === 'copy' ? crypto.randomUUID() : target?.documentId ?? doc.id
      onSaveStatus(doc.id, 'saving')
      try {
        const portable = await prepareDocument(doc)
        if (userRef.current !== userId) throw new Error('请重新登录后再同步。')
        const result = await writeCloudDocument(client, userId, remoteId, action === 'copy' ? 0 : target?.revision ?? 0, portable)
        if (userRef.current !== userId) throw new Error('登录状态已变更。')
        if (!result) {
          setConflict({ local: portable })
          const remote = await readCloudDocument(client, userId, remoteId).catch(() => undefined)
          if (userRef.current === userId) setConflict({ local: portable, remote })
          throw new Error('云端版本已更改。请选择要保留的版本。')
        }
        setConflict(undefined)
        const linked = await onLinked(doc, result)
        onSaveStatus(doc.id, linked ? 'saved' : 'failed')
        setFeedback(linked ? '已同步到云端。' : '云端稿件已保存。可从列表重新打开以恢复关联。')
      } catch (cause) {
        onSaveStatus(doc.id, 'failed')
        throw cause
      }
      await refresh(userId)
    })
  }

  useEffect(() => {
    if (attemptedRetry.current || !retryDocumentId || !userId || showAuth || busy) return
    attemptedRetry.current = true
    try { if (getCurrentDoc().id === retryDocumentId) save() } catch { /* 用户可在面板上再试 */ }
  }, [busy, getCurrentDoc, showAuth, retryDocumentId, userId])

  useEffect(() => {
    try {
      const doc = getCurrentDoc()
      setDocBytes(new Blob([doc.title, '\n', doc.md]).size)
    } catch { setDocBytes(undefined) }
  }, [getCurrentDoc, session, items])

  const formatDocBytes = (bytes: number) => bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`

  useEffect(() => {
    if (focusShare && session && shareSectionRef.current) {
      shareSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [focusShare, session, showAuth])

  const zhihuAuthor = session?.user ? resolveZhihuShareAuthor(session.user) : null
  const withOptionalAuthor = (html: string) =>
    attachAuthorCard && zhihuAuthor ? injectShareAuthorMeta(html, zhihuAuthor) : html

  const publishCurrent = (explicitDocId?: string) => {
    if (!userId || !window.confirm('创建或更新公开的只读快照？任何获得链接的人都能阅读完整正文，包括旧稿中的答案和解析。请先确认内容适合公开。')) return
    void runCloudTask(async () => {
      const current = getCurrentDoc()
      const { documentId, title, html } = await prepareShare()
      if (userRef.current !== userId) return
      const targetId = explicitDocId ?? current.cloudSync?.documentId ?? documentId
      const share = await publishShare(client, targetId, title, withOptionalAuthor(html))
      if (userRef.current !== userId) return
      setShares((previous) => [share, ...(previous ?? []).filter(row => row.document_id !== targetId)])
      setCollapsedShares((prev) => ({ ...prev, [targetId]: false }))
      const link = shareUrl(share.token)
      setCopiedLink(link)
      setShareError('')
      const copied = await navigator.clipboard?.writeText(link).then(() => true).catch(() => false)
      setFeedback(copied ? '只读分享链接已生成并自动复制到剪贴板。' : '只读快照已发布，可复制下方链接发给他人。')
    })
  }

  const shareCloudItem = (item: CloudDocumentSummary, isCurrent: boolean, existing?: DocumentShare) => {
    if (!userId) return
    if (existing) {
      setCollapsedShares((prev) => ({ ...prev, [item.document_id]: !prev[item.document_id] }))
      return
    }
    if (isCurrent) {
      publishCurrent(item.document_id)
      return
    }
    const label = item.label || '未命名文档'
    if (!window.confirm(`生成「${label}」的公开只读分享链接？将先在编辑器载入该云端文档以渲染公式与图表，任何获得链接的人都能阅读完整正文。`)) return
    void runCloudTask(async () => {
      const doc = await readCloudDocument(client, userId, item.document_id)
      if (userRef.current !== userId) return
      onOpenDoc(doc)
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      if (userRef.current !== userId) return
      const { title, html } = await prepareShare()
      if (userRef.current !== userId) return
      const share = await publishShare(client, item.document_id, title || label, withOptionalAuthor(html))
      if (userRef.current !== userId) return
      setShares((previous) => [share, ...(previous ?? []).filter(row => row.document_id !== item.document_id)])
      setCollapsedShares((prev) => ({ ...prev, [item.document_id]: false }))
      const link = shareUrl(share.token)
      setCopiedLink(link)
      setShareError('')
      const copied = await navigator.clipboard?.writeText(link).then(() => true).catch(() => false)
      setFeedback(copied ? `「${label}」分享链接已生成并自动复制到剪贴板。` : `「${label}」只读快照已发布，可复制下方链接发给他人。`)
    })
  }

  const updateCloudItemShare = (item: CloudDocumentSummary, isCurrent: boolean) => {
    if (!userId) return
    if (isCurrent) {
      publishCurrent(item.document_id)
      return
    }
    const label = item.label || '未命名文档'
    if (!window.confirm(`用云端最新版更新「${label}」的公开分享快照？将先在编辑器载入该文档以重新渲染公式与图表。`)) return
    void runCloudTask(async () => {
      const doc = await readCloudDocument(client, userId, item.document_id)
      if (userRef.current !== userId) return
      onOpenDoc(doc)
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      if (userRef.current !== userId) return
      const { title, html } = await prepareShare()
      if (userRef.current !== userId) return
      const share = await publishShare(client, item.document_id, title || label, withOptionalAuthor(html))
      if (userRef.current !== userId) return
      setShares((previous) => [share, ...(previous ?? []).filter(row => row.document_id !== item.document_id)])
      const link = shareUrl(share.token)
      setCopiedLink(link)
      setShareError('')
      setFeedback(`已更新「${label}」的公开分享快照。`)
    })
  }

  const revoke = (token: string) => {
    if (!userId || !window.confirm('撤销这个分享链接？已发出的链接也会失效。')) return
    void runCloudTask(async () => {
      await revokeShare(client, token)
      if (userRef.current !== userId) return
      setShares((previous) => previous?.filter(row => row.token !== token))
      setCopiedLink((previous) => previous === shareUrl(token) ? '' : previous)
      setFeedback('已撤销分享链接。')
    })
  }

  const open = (item: CloudDocumentSummary) => {
    if (!userId) return
    void runCloudTask(async () => {
      const doc = await readCloudDocument(client, userId, item.document_id)
      if (userRef.current !== userId) return
      onOpenDoc(doc)
      onClose()
    })
  }

  const remove = (item: CloudDocumentSummary) => {
    if (!userId || !window.confirm(`删除云端的「${item.label || '未命名文档'}」？本机草稿会保留。`)) return
    void runCloudTask(async () => {
      const result = await writeCloudDocument(client, userId, item.document_id, item.revision, null)
      if (userRef.current !== userId) return
      if (!result) {
        await refresh(userId)
        throw new Error('这份云端文档已更新。请查看最新版本后再删除。')
      }
      setItems((items) => items?.filter((doc) => doc.document_id !== item.document_id))
      onUnlinked?.(item.document_id, userId)
      setFeedback('已删除云端文档。')
    })
  }

  let currentDoc: Doc | undefined
  try { currentDoc = getCurrentDoc() } catch { /* ignore */ }
  const currentLocalId = currentDoc?.id
  const currentRemoteId = currentDoc?.cloudSync?.userId === userId ? currentDoc?.cloudSync?.documentId : undefined
  const isItemCurrent = (item: CloudDocumentSummary) =>
    item.document_id === currentRemoteId || item.document_id === currentLocalId
  const shareForItem = (item: CloudDocumentSummary) =>
    shares?.find((s) => s.document_id === item.document_id || (isItemCurrent(item) && currentLocalId && s.document_id === currentLocalId))
  const matchedShareTokens = new Set((items ?? []).map(shareForItem).filter((s): s is DocumentShare => Boolean(s)).map((s) => s.token))
  const orphanShares = (shares ?? []).filter((s) => !matchedShareTokens.has(s.token))
  const currentInCloudList = Boolean(items?.some(isItemCurrent))

  return <dialog ref={dialog} className="zh-modal zh-cloud-modal" aria-labelledby="zh-cloud-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <header className="zh-modal__head">
      <div id="zh-cloud-title">云端文档</div>
      <button className="zh-modal__close" type="button" disabled={busy} onClick={onClose}>关闭</button>
    </header>
    <div className="zh-modal__body zh-cloud-body" aria-busy={busy}>
      {session === undefined ? <p role="status">正在读取登录状态…</p> :
        showAuth ? <Suspense fallback={<p role="status">正在加载登录表单…</p>}>
          <CloudAuthForm client={client} config={config} mode={mode} phase={authPhase} focusShare={focusShare}
            setMode={setMode} setPhase={setAuthPhase} setError={setError} setFeedback={setFeedback} onDone={finishAuth} />
        </Suspense> : <>
          <div className="zh-cloud-account">
            <AccountProfile user={session.user} />
            <button className="zh-btn-plain" type="button" disabled={busy} onClick={() => void runCloudTask(async () => {
              const { error } = await client.auth.signOut({ scope: 'local' })
              if (error) throw new Error('无法退出登录，请稍后重试。')
              setMode('login')
            })}>退出登录</button>
          </div>
          <p className="zh-cloud-note">用同一账号在不同设备打开云端草稿，正文、配图、排版和所属文件夹会一并同步。每篇云端文档均可直接打开、生成公开只读分享链接或删除。</p>
          <label className="zh-cloud-autosave">
            <input
              type="checkbox"
              checked={autoSaveEnabled}
              onChange={(event) => onAutoSaveChange(event.target.checked)}
            />
            <span>编辑已关联云端文档时，停笔 4 秒自动同步到云端（遇到冲突不自动覆盖）</span>
          </label>
          {zhihuAuthor && (
            <label className="zh-cloud-autosave" data-cloud-author-toggle>
              <input
                type="checkbox"
                checked={attachAuthorCard}
                onChange={(event) => setAttachAuthorCard(event.target.checked)}
              />
              <span>公开分享讲义时附带我的知乎作者名片（{zhihuAuthor.name} · 含知乎主页直达）</span>
            </label>
          )}
          <div className="zh-cloud-actions">
            <button className="zh-btn-solid" type="button" disabled={busy} onClick={() => save()}>保存当前稿到云端</button>
            {(!currentInCloudList || focusShare) && (
              <button
                type="button"
                className={focusShare ? 'zh-btn-solid' : 'zh-btn-plain'}
                disabled={busy || (!shares && !shareError)}
                onClick={() => publishCurrent()}
              >
                分享当前稿
              </button>
            )}
            <button className="zh-btn-plain" type="button" disabled={busy} onClick={() => void runCloudTask(() => refresh(session.user.id))}>刷新列表</button>
            {docBytes !== undefined && (
              <span className={`zh-cloud-size${docBytes > 2 * 1024 * 1024 ? ' zh-cloud-size--heavy' : ''}`}>
                当前稿约 {formatDocBytes(docBytes)}{docBytes > 2 * 1024 * 1024 ? '（配图较大）' : ''}
              </span>
            )}
          </div>
          {conflict && <ConflictPreview conflict={conflict} busy={busy}
            useCloud={(doc) => void runCloudTask(async () => { onOpenDoc(doc); onClose() })}
            keepLocal={() => save('replace')} saveCopy={() => save('copy')} />}
          {items?.length ? <ul className="zh-cloud-list" aria-label="云端草稿列表">
            {items.map((item) => {
              const isCurrent = isItemCurrent(item)
              const matchedShare = shareForItem(item)
              const shareExpanded = Boolean(matchedShare && !collapsedShares[item.document_id])
              const link = matchedShare ? shareUrl(matchedShare.token) : ''
              return (
                <li key={item.document_id} className="zh-cloud-doc-item">
                  <div className="zh-cloud-doc-row">
                    <div className="zh-cloud-doc-meta">
                      <div className="zh-cloud-doc-title-row">
                        <strong>{item.label || '未命名文档'}</strong>
                        {isCurrent && <span className="zh-cloud-doc-tag">当前</span>}
                        {matchedShare && <span className="zh-cloud-doc-tag zh-cloud-doc-tag--shared">已分享</span>}
                      </div>
                      <time dateTime={item.updated_at}>
                        {new Date(item.updated_at).toLocaleString()}
                      </time>
                    </div>
                    <div className="zh-cloud-actions zh-cloud-doc-actions">
                      <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => open(item)}>打开</button>
                      <button
                        type="button"
                        className={`zh-btn-plain${shareExpanded ? ' is-active' : ''}`}
                        aria-expanded={matchedShare ? shareExpanded : undefined}
                        disabled={busy || (!shares && !shareError)}
                        onClick={() => shareCloudItem(item, isCurrent, matchedShare)}
                      >
                        分享
                      </button>
                      <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => remove(item)}>删除</button>
                    </div>
                  </div>
                  {matchedShare && shareExpanded && (
                    <div className="zh-cloud-doc-share" data-cloud-doc-share>
                      <ShareLinkBar
                        value={link}
                        ariaLabel={`${item.label || '未命名文档'}分享链接`}
                        label="复制链接"
                        copiedLabel="已复制"
                        failedLabel="复制失败"
                        disabled={busy}
                        onCopy={() => {
                          setCopiedLink(link)
                          setFeedback('已复制分享链接。')
                        }}
                      />
                      <div className="zh-cloud-doc-share-ops">
                        <a className="zh-cloud-inline-link" href={link} target="_blank" rel="noopener noreferrer">新窗口预览</a>
                        <button
                          type="button"
                          className="zh-cloud-inline-link"
                          disabled={busy}
                          onClick={() => updateCloudItemShare(item, isCurrent)}
                        >
                          更新快照
                        </button>
                        <button
                          type="button"
                          className="zh-cloud-inline-link zh-cloud-inline-link--danger"
                          disabled={busy}
                          onClick={() => revoke(matchedShare.token)}
                        >
                          撤销分享
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul> : <p className="zh-cloud-note">{items ? '云端还没有保存的文档。' : error ? '云端列表暂不可用。' : '正在读取云端列表…'}</p>}
          <Suspense fallback={null}><ZhihuAccount key={session.user.id} config={config} token={session.access_token} /></Suspense>
          {(Boolean(orphanShares.length) || Boolean(shareError) || (Boolean(copiedLink) && !shares?.some((s) => shareUrl(s.token) === copiedLink))) && (
            <section ref={shareSectionRef} className={`zh-cloud-sharing${focusShare ? ' zh-cloud-sharing--focus' : ''}`} aria-label="公开只读分享">
              <h3>其他公开只读分享</h3>
              <p className="zh-cloud-note">以下分享来自尚未保存到云端列表的本地讲义，对方免登录即可查看完整公式与排版。</p>
              {shareError && <p className="zh-cloud-note">{shareError}</p>}
              {copiedLink && !shares?.some((share) => shareUrl(share.token) === copiedLink) && (
                <div className="zh-cloud-link">
                  <span className="zh-cloud-link__label">分享链接</span>
                  <ShareLinkBar
                    value={copiedLink}
                    ariaLabel="分享链接"
                    label="复制链接"
                    copiedLabel="已复制"
                    failedLabel="复制失败"
                    disabled={busy}
                    onCopy={() => setFeedback('已复制分享链接。')}
                  />
                </div>
              )}
              {Boolean(orphanShares.length) && <ul className="zh-cloud-list zh-cloud-list--shares" aria-label="分享列表">
                {orphanShares.map((share) => {
                  const link = shareUrl(share.token)
                  return (
                    <li key={share.token} className="zh-cloud-share-item">
                      <div className="zh-cloud-share-head">
                        <span className="zh-cloud-doc-title">
                          <strong>{share.title || '未命名讲义'}</strong>
                          {share.document_id.startsWith('series:') && <span className="zh-cloud-shared-badge">公开专栏</span>}
                        </span>
                        <div className="zh-cloud-actions">
                          <a className="zh-btn-plain" href={link} target="_blank" rel="noopener noreferrer">新窗口预览</a>
                          <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => revoke(share.token)}>撤销分享</button>
                        </div>
                      </div>
                      <ShareLinkBar
                        value={link}
                        ariaLabel={`${share.title || '未命名讲义'}分享链接`}
                        label="复制链接"
                        copiedLabel="已复制"
                        failedLabel="复制失败"
                        disabled={busy}
                        onCopy={() => {
                          setCopiedLink(link)
                          setFeedback('已复制分享链接。')
                        }}
                      />
                    </li>
                  )
                })}
              </ul>}
            </section>
          )}
        </>}
      {cloudBusy && <p className="zh-cloud-note" role="status">正在处理…</p>}
      {feedback && <p className="zh-cloud-note" role="status">{feedback}</p>}
      {error && <p className="zh-cloud-error" role="alert">{error}</p>}
    </div>
  </dialog>
}

interface ZhihuShareAuthor {
  name: string
  headline: string
  avatarUrl: string
  profileUrl: string
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function resolveZhihuShareAuthor(user: Session['user']): ZhihuShareAuthor | null {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>
  const isZhihu = Boolean(user.email?.endsWith('@login.dadealbit.invalid')) || meta.provider === 'zhihu' || Boolean(meta.zhihu_name)
  if (!isZhihu) return null
  const name = (typeof meta.zhihu_name === 'string' && meta.zhihu_name.trim()) ||
    (typeof meta.full_name === 'string' && meta.full_name.trim()) || ''
  if (!name) return null
  return {
    name: name.slice(0, 80),
    headline: typeof meta.zhihu_headline === 'string' ? meta.zhihu_headline.trim().slice(0, 160) : '',
    avatarUrl: safeHttpsUrl(meta.zhihu_avatar_url, 'zhimg.com'),
    profileUrl: safeHttpsUrl(meta.zhihu_url, 'zhihu.com'),
  }
}

function injectShareAuthorMeta(html: string, author: ZhihuShareAuthor): string {
  const tag = `<div data-dadealbit-author="1" data-name="${escapeAttr(author.name)}" data-headline="${escapeAttr(author.headline)}" data-avatar="${escapeAttr(author.avatarUrl)}" data-profile="${escapeAttr(author.profileUrl)}" hidden></div>`
  return /<body[^>]*>/i.test(html) ? html.replace(/<body([^>]*)>/i, `<body$1>${tag}`) : `${tag}${html}`
}

function safeHttpsUrl(value: unknown, allowedHostSuffix?: string): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const parsed = new URL(value.trim())
    if (parsed.protocol !== 'https:') return ''
    if (allowedHostSuffix) {
      const host = parsed.hostname.toLowerCase()
      if (host !== allowedHostSuffix && !host.endsWith('.' + allowedHostSuffix)) return ''
    }
    return parsed.href
  } catch {
    return ''
  }
}

function AccountProfile({ user }: { user: Session['user'] }) {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>
  const isZhihu = Boolean(user.email?.endsWith('@login.dadealbit.invalid')) || meta.provider === 'zhihu'
  const isGitHub = user.app_metadata?.provider === 'github' || (typeof meta.user_name === 'string' && !isZhihu)
  const avatarUrl = isZhihu
    ? safeHttpsUrl(meta.zhihu_avatar_url) || safeHttpsUrl(meta.avatar_url)
    : safeHttpsUrl(meta.avatar_url) || safeHttpsUrl(meta.zhihu_avatar_url)
  const [avatarFailed, setAvatarFailed] = useState(false)
  useEffect(() => { setAvatarFailed(false) }, [avatarUrl])

  const displayName = isZhihu
    ? (typeof meta.zhihu_name === 'string' && meta.zhihu_name.trim()) ||
      (typeof meta.full_name === 'string' && meta.full_name.trim()) || '知乎用户'
    : (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
      (typeof meta.user_name === 'string' && meta.user_name.trim()) ||
      user.email || '已登录'
  const headline = typeof meta.zhihu_headline === 'string' ? meta.zhihu_headline.trim() : ''
  const profileUrl = isZhihu ? safeHttpsUrl(meta.zhihu_url, 'zhihu.com') : ''
  const subline = isZhihu
    ? (headline || '已通过知乎授权登录')
    : (user.email && user.email !== displayName ? user.email : isGitHub ? 'GitHub 账号已登录' : '邮箱账号已登录')
  const providerLabel = isZhihu ? '知乎登录' : isGitHub ? 'GitHub' : '邮箱登录'
  const monogram = isZhihu ? '知' : (displayName.trim().slice(0, 1).toUpperCase() || '账')

  return <div className="zh-cloud-profile">
    <div className={`zh-cloud-avatar-wrap${isZhihu ? ' zh-cloud-avatar-wrap--zhihu' : ''}`}>
      {avatarUrl && !avatarFailed ? (
        <img className="zh-cloud-avatar" src={avatarUrl} alt="" referrerPolicy="no-referrer" onError={() => setAvatarFailed(true)} />
      ) : (
        <span className="zh-cloud-avatar-fallback" aria-hidden="true">{monogram}</span>
      )}
      {isZhihu && <span className="zh-cloud-avatar-badge" title="知乎登录" aria-hidden="true">知</span>}
    </div>
    <div className="zh-cloud-profile-meta">
      <div className="zh-cloud-profile-row">
        <strong className="zh-cloud-profile-name">{displayName}</strong>
        <span className={`zh-cloud-provider-pill${isZhihu ? ' zh-cloud-provider-pill--zhihu' : ''}`}>{providerLabel}</span>
      </div>
      <div className="zh-cloud-profile-sub">
        <span>{subline}</span>
        {profileUrl && <a href={profileUrl} target="_blank" rel="noopener noreferrer">知乎主页</a>}
      </div>
    </div>
  </div>
}

function ConflictPreview({ conflict, busy, useCloud, keepLocal, saveCopy }: {
  conflict: Conflict; busy: boolean; useCloud(doc: RemoteDocument): void; keepLocal(): void; saveCopy(): void
}) {
  const { local, remote } = conflict
  const changes = remote ? versionChanges(remote.md, local.md) : null
  return <section className="zh-cloud-conflict" aria-label="比较云端冲突">
    {remote ? <>
      <div className="zh-version-columns"><strong>云端 · {remote.title || '未命名'}</strong><strong>本机 · {local.title || '未命名'}</strong></div>
      {(changes ?? [{ oldText: remote.md, currentText: local.md }]).map((change, index) =>
        <div className="zh-version-columns" key={index}><pre>{diffPreview(change.oldText)}</pre><pre>{diffPreview(change.currentText)}</pre></div>)}
      {changes?.length === 0 && <p>两版正文相同。</p>}
      {(Boolean(remote.numberEquations) !== Boolean(local.numberEquations) ||
        Boolean(remote.exportContents) !== Boolean(local.exportContents)) && <div className="zh-version-columns">
        <p>公式编号{remote.numberEquations ? '开启' : '关闭'}，目录{remote.exportContents ? '开启' : '关闭'}</p>
        <p>公式编号{local.numberEquations ? '开启' : '关闭'}，目录{local.exportContents ? '开启' : '关闭'}</p>
      </div>}
    </> : <p>暂时无法读取云端版本。可保留当前稿件为云端副本。</p>}
    <div className="zh-cloud-actions">
      {remote && <>
        <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => useCloud(remote)}>打开云端版</button>
        <button type="button" className="zh-btn-plain" disabled={busy} onClick={keepLocal}>使用本机版更新云端</button>
      </>}
      <button type="button" className="zh-btn-plain" disabled={busy} onClick={saveCopy}>另存云端副本</button>
    </div>
  </section>
}
