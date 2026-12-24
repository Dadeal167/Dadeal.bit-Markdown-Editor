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

function CloudPanel({ onClose, getCurrentDoc, prepareDocument, prepareShare, onLinked, onOpenDoc,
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

  const publish = () => {
    if (!userId || !window.confirm('创建或更新公开的只读快照？任何获得链接的人都能阅读完整正文，包括旧稿中的答案和解析。请先确认内容适合公开。')) return
    void runCloudTask(async () => {
      const { documentId, title, html } = await prepareShare()
      if (userRef.current !== userId) return
      const share = await publishShare(client, documentId, title, html)
      if (userRef.current !== userId) return
      setShares((previous) => [share, ...(previous ?? []).filter(row => row.document_id !== documentId)])
      const link = shareUrl(share.token)
      setCopiedLink(link)
      setShareError('')
      const copied = await navigator.clipboard?.writeText(link).then(() => true).catch(() => false)
      setFeedback(copied ? '只读分享链接已生成并自动复制到剪贴板。' : '只读快照已发布，可复制下方链接发给他人。')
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
      setFeedback('已删除云端文档。')
    })
  }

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
          <p className="zh-cloud-note">用同一账号在不同设备打开云端草稿，正文、配图、排版和所属文件夹会一并同步。文件夹改名或改色后，下次保存文档时上传；本机已有的文件夹保留本机设置。</p>
          <label className="zh-cloud-autosave">
            <input
              type="checkbox"
              checked={autoSaveEnabled}
              onChange={(event) => onAutoSaveChange(event.target.checked)}
            />
            <span>编辑已关联云端文档时，停笔 4 秒自动同步到云端（遇到冲突不自动覆盖）</span>
          </label>
          <div className="zh-cloud-actions">
            <button className="zh-btn-solid" type="button" disabled={busy} onClick={() => save()}>保存当前稿到云端</button>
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
            {items.map((item) => <li key={item.document_id}>
              <div><strong>{item.label || '未命名文档'}</strong><br /><time dateTime={item.updated_at}>
                {new Date(item.updated_at).toLocaleString()}
              </time></div>
              <div className="zh-cloud-actions">
                <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => open(item)}>打开</button>
                <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => remove(item)}>删除</button>
              </div>
            </li>)}
          </ul> : <p className="zh-cloud-note">{items ? '云端还没有保存的文档。' : error ? '云端列表暂不可用。' : '正在读取云端列表…'}</p>}
          <Suspense fallback={null}><ZhihuAccount key={session.user.id} config={config} token={session.access_token} /></Suspense>
          <section ref={shareSectionRef} className={`zh-cloud-sharing${focusShare ? ' zh-cloud-sharing--focus' : ''}`} aria-label="公开只读分享">
            <h3>公开只读分享链接</h3>
            <p className="zh-cloud-note">生成公开只读链接发给他人，对方免登录即可查看完整公式与排版，也可一键复制到自己的编辑器继续修改。</p>
            <div className="zh-cloud-actions">
              <button type="button" className={focusShare ? 'zh-btn-solid' : 'zh-btn-plain'} disabled={busy || (!shares && !shareError)} onClick={publish}>生成 / 更新当前文档分享链接</button>
              {copiedLink && <a className="zh-btn-plain" href={copiedLink} target="_blank" rel="noopener noreferrer">新窗口预览</a>}
            </div>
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
            {Boolean(shares?.length) && <ul className="zh-cloud-list zh-cloud-list--shares" aria-label="分享列表">
              {shares?.map((share) => {
                const link = shareUrl(share.token)
                return (
                  <li key={share.token} className="zh-cloud-share-item">
                    <div className="zh-cloud-share-head">
                      <strong>{share.title || '未命名讲义'}</strong>
                      <div className="zh-cloud-actions">
                        <a className="zh-btn-plain" href={link} target="_blank" rel="noopener noreferrer">打开</a>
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
        </>}
      {cloudBusy && <p className="zh-cloud-note" role="status">正在处理…</p>}
      {feedback && <p className="zh-cloud-note" role="status">{feedback}</p>}
      {error && <p className="zh-cloud-error" role="alert">{error}</p>}
    </div>
  </dialog>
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
