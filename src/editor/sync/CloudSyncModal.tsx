import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import type { Doc } from '../documents'
import { getCloudSyncClient } from './cloudClient'
import { cloudConfig } from './cloudConfig'
import { listCloudDocuments, readCloudDocument, writeCloudDocument,
  type CloudDocumentBinding, type CloudDocumentSummary } from './cloudDocuments'
import { listShares, publishShare, revokeShare, shareUrl, type DocumentShare } from './cloudShares'
import { versionChanges } from '../workspace/versionChanges'
import './cloudSync.css'

const RETURN_URL = 'https://dadealbit.xyz/editor/'
type AuthMode = 'login' | 'register' | 'reset' | 'recovery'

interface Props {
  onClose(): void
  getCurrentDoc(): Doc
  prepareDocument(doc: Doc): Promise<Doc>
  prepareShare(): Promise<{ documentId: string; title: string; html: string }>
  onLinked(source: Doc, link: CloudDocumentBinding): Promise<boolean>
  onOpenDoc(doc: Omit<Doc, 'id'>): void
  onSaveStatus(id: string, status: 'saving' | 'failed' | 'saved'): void
  retryDocumentId?: string
  focusShare?: boolean
  autoSaveEnabled: boolean
  onAutoSaveChange(enabled: boolean): void
}

interface Conflict { local: Doc; remote?: Omit<Doc, 'id'> }

function diffPreview(markdown: string) {
  const compact = markdown.replace(/data:image\/[^\s;]+;base64,[a-z0-9+/=]+/gi, '〔图片〕')
  return compact.length > 4000 ? compact.slice(0, 4000) + '\n…' : compact
}

const authLabels: Record<AuthMode, string> = {
  login: '登录', register: '注册', reset: '发送重置链接', recovery: '保存新密码',
}

function authError(error: { code?: string; status?: number }) {
  if (error.code === 'invalid_credentials') return '邮箱或密码有误。'
  if (error.code === 'email_not_confirmed') return '请先点击验证邮件里的链接。'
  if (error.status === 429) return '操作过于频繁，请稍后再试。'
  if (error.code === 'weak_password') return '密码没有达到安全要求。请使用更长的密码。'
  if (error.code === 'same_password') return '请使用一个不同的新密码。'
  return '账号操作失败。请检查网络和输入信息后重试。'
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
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [items, setItems] = useState<CloudDocumentSummary[]>()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState<Conflict>()
  const [shares, setShares] = useState<DocumentShare[]>()
  const [shareError, setShareError] = useState('')
  const [copiedLink, setCopiedLink] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const shareSectionRef = useRef<HTMLElement>(null)
  const userRef = useRef<string | undefined>(undefined)
  const attemptedRetry = useRef(false)
  const userId = session?.user.id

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
      if (event === 'SIGNED_OUT') setMode('login')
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

  const auth = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setFeedback('')
    try {
      const address = email.trim()
      if (mode === 'reset') {
        const { error } = await client.auth.resetPasswordForEmail(address, { redirectTo: RETURN_URL })
        if (error) { setError(authError(error)); return }
        setFeedback('如果该邮箱已注册，你将收到重置链接。')
      } else if (mode === 'recovery') {
        const { error } = await client.auth.updateUser({ password })
        if (error) { setError(authError(error)); return }
        setMode('login')
        setFeedback('密码已更新。')
      } else if (mode === 'register') {
        const { data, error } = await client.auth.signUp({ email: address, password, options: { emailRedirectTo: RETURN_URL } })
        if (error) { setError(authError(error)); return }
        if (!data.session) {
          setMode('login')
          setFeedback('请查看验证邮件，确认邮箱后即可登录。')
        }
      } else {
        const { error } = await client.auth.signInWithPassword({ email: address, password })
        if (error) { setError(authError(error)); return }
      }
      setPassword('')
    } catch {
      setError('账号操作失败。请检查网络连接后重试。')
    } finally { setBusy(false) }
  }

  const changeMode = (next: AuthMode) => {
    setMode(next)
    setPassword('')
    setError('')
    setFeedback('')
  }

  const runCloudTask = async (task: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setFeedback('')
    setError('')
    try { await task() }
    catch (cause) { setError(cause instanceof Error ? cause.message : '云端操作失败，请稍后重试。') }
    finally { setBusy(false) }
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
    if (attemptedRetry.current || !retryDocumentId || !userId || mode !== 'login' || busy) return
    attemptedRetry.current = true
    try { if (getCurrentDoc().id === retryDocumentId) save() } catch { /* 用户可在面板上再试 */ }
  }, [busy, getCurrentDoc, mode, retryDocumentId, userId])

  useEffect(() => {
    if (focusShare && session && shareSectionRef.current) {
      shareSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [focusShare, session])

  const publish = () => {
    if (!userId || !window.confirm('创建或更新公开的只读快照？任何获得链接的人都能阅读。标记为提示、答案或解析的版本区块仅保留在你的草稿中。')) return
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

  const copyShare = (token: string) => {
    const link = shareUrl(token)
    setCopiedLink(link)
    void navigator.clipboard?.writeText(link).then(() => setFeedback('已复制分享链接。')).catch(() => {})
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
        !session || mode === 'recovery' ? <form className="zh-cloud-form" onSubmit={auth}>
          {focusShare && mode !== 'recovery' && <p className="zh-cloud-note">登录云端账号后，即可为当前文档一键生成公开只读分享链接（对方无需登录即可阅读并复制到自己的编辑器）。</p>}
          {mode !== 'recovery' && <label>邮箱
            <input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>}
          {mode !== 'reset' && <label>{mode === 'recovery' ? '新密码' : '密码'}
            <input type="password" minLength={mode === 'login' ? undefined : 6} required
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password}
              onChange={(event) => setPassword(event.target.value)} />
          </label>}
          <div className="zh-cloud-actions">
            <button type="submit" className="zh-btn-solid" disabled={busy}>{authLabels[mode]}</button>
            {mode === 'login' ? <>
              <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => changeMode('register')}>注册账号</button>
              <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => changeMode('reset')}>忘记密码</button>
            </> : mode !== 'recovery' && <button type="button" className="zh-btn-plain" disabled={busy}
              onClick={() => changeMode('login')}>返回登录</button>}
          </div>
        </form> : <>
          <div className="zh-cloud-account">
            <span>{session.user.email}</span>
            <button className="zh-btn-plain" type="button" disabled={busy} onClick={() => void runCloudTask(async () => {
              const { error } = await client.auth.signOut({ scope: 'local' })
              if (error) throw new Error('无法退出登录，请稍后重试。')
              changeMode('login')
            })}>退出登录</button>
          </div>
          <p className="zh-cloud-note">用同一账号在不同设备打开云端草稿，正文、配图、动图和排版设置会一并同步。</p>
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
          <section ref={shareSectionRef} className={`zh-cloud-sharing${focusShare ? ' zh-cloud-sharing--focus' : ''}`} aria-label="公开只读分享">
            <h3>公开只读分享链接</h3>
            <p className="zh-cloud-note">生成公开只读链接发给他人，对方免登录即可查看完整公式与排版，也可一键复制到自己的编辑器继续修改。</p>
            <div className="zh-cloud-actions">
              <button type="button" className={focusShare ? 'zh-btn-solid' : 'zh-btn-plain'} disabled={busy || (!shares && !shareError)} onClick={publish}>生成 / 更新当前文档分享链接</button>
              {copiedLink && <a className="zh-btn-plain" href={copiedLink} target="_blank" rel="noopener noreferrer">新窗口预览</a>}
            </div>
            {shareError && <p className="zh-cloud-note">{shareError}</p>}
            {copiedLink && <label className="zh-cloud-link">分享链接
              <input value={copiedLink} readOnly onFocus={(event) => event.target.select()} />
            </label>}
            {Boolean(shares?.length) && <ul className="zh-cloud-list" aria-label="分享列表">
              {shares?.map((share) => <li key={share.token}>
                <strong>{share.title || '未命名讲义'}</strong>
                <div className="zh-cloud-actions">
                  <a className="zh-btn-plain" href={shareUrl(share.token)} target="_blank" rel="noopener noreferrer">打开</a>
                  <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => copyShare(share.token)}>复制链接</button>
                  <button type="button" className="zh-btn-plain" disabled={busy} onClick={() => revoke(share.token)}>撤销分享</button>
                </div>
              </li>)}
            </ul>}
          </section>
        </>}
      {busy && <p className="zh-cloud-note" role="status">正在处理…</p>}
      {feedback && <p className="zh-cloud-note" role="status">{feedback}</p>}
      {error && <p className="zh-cloud-error" role="alert">{error}</p>}
    </div>
  </dialog>
}

function ConflictPreview({ conflict, busy, useCloud, keepLocal, saveCopy }: {
  conflict: Conflict; busy: boolean; useCloud(doc: Omit<Doc, 'id'>): void; keepLocal(): void; saveCopy(): void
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
