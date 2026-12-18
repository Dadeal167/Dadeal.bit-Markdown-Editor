import { useEffect, useRef, useState } from 'react'
import type { Doc } from '../documents'
import type { CloudSaveState } from '../StatusBar'
import type { cloudConfig as CloudConfigType } from './cloudConfig'
import { writeCloudDocument, type CloudDocumentBinding, type PortableDocument } from './cloudDocuments'

const AUTOSAVE_KEY = 'md-editor-cloud-autosave-v1'
const CLOUD_AUTOSAVE_DELAY_MS = 4000
const RETRY_DELAYS_MS = [15_000, 30_000]

export function loadCloudAutoSavePref(): boolean {
  try {
    return localStorage.getItem(AUTOSAVE_KEY) !== '0'
  } catch {
    return true
  }
}

export function saveCloudAutoSavePref(enabled: boolean): void {
  try {
    if (enabled) localStorage.removeItem(AUTOSAVE_KEY)
    else localStorage.setItem(AUTOSAVE_KEY, '0')
  } catch {
    /* ignore storage errors */
  }
}

interface Options {
  config: typeof CloudConfigType
  enabled: boolean
  paused: boolean
  currentDoc?: Doc
  cloudState: CloudSaveState
  draftPending: boolean
  prepareDocument(doc: Doc): Promise<PortableDocument>
  onLinked(source: Doc, link: CloudDocumentBinding): Promise<boolean>
  onSaveStatus(id: string, status: 'saving' | 'failed' | 'saved'): void
  onConflict(): void
}

/**
 * 云端文档静默自动保存：
 * - 仅对「当前已登录账号」且「已关联云端」的文档生效；
 * - 等本地草稿落盘后再防抖 4 秒上传，不抢占用户输入；
 * - 云端弹窗打开时自动暂停，避免与手动同步竞态；
 * - 检测到远端版本冲突（writeCloudDocument 返回 null）时立即停止自动重试，绝不静默覆盖远端内容。
 */
export function useCloudAutoSave({
  config,
  enabled,
  paused,
  currentDoc,
  cloudState,
  draftPending,
  prepareDocument,
  onLinked,
  onSaveStatus,
  onConflict,
}: Options) {
  const [sessionUserId, setSessionUserId] = useState<string | null>(null)
  const inFlight = useRef(new Set<string>())
  const conflicted = useRef<Map<string, number>>(new Map())
  const retries = useRef<Map<string, { at: number; count: number }>>(new Map())
  const callbacksRef = useRef({ prepareDocument, onLinked, onSaveStatus, onConflict })
  callbacksRef.current = { prepareDocument, onLinked, onSaveStatus, onConflict }

  // 订阅登录会话状态（仅在启用云端配置的在线版运行）
  useEffect(() => {
    if (!config || !enabled || !currentDoc?.cloudSync) return
    let active = true
    let unsubscribe: (() => void) | undefined
    void import('./cloudClient').then(({ getCloudSyncClient }) => {
      if (!active) return
      const client = getCloudSyncClient(config)
      const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
        if (active) setSessionUserId(session?.user.id ?? null)
      })
      unsubscribe = () => subscription.unsubscribe()
    }).catch(() => { if (active) setSessionUserId(null) })
    return () => {
      active = false
      unsubscribe?.()
      setSessionUserId(null)
    }
  }, [config, enabled, Boolean(currentDoc?.cloudSync)])

  const docId = currentDoc?.id
  const docAt = currentDoc?.at
  const binding = currentDoc?.cloudSync

  // 远端版本更新（例如在弹窗里手动解决冲突）后，清除旧冲突锁定
  useEffect(() => {
    if (!docId || !binding) return
    if (conflicted.current.get(docId) !== undefined && conflicted.current.get(docId) !== binding.revision) {
      conflicted.current.delete(docId)
    }
  }, [binding, docId])

  useEffect(() => {
    if (!config || !enabled || paused || !sessionUserId || !currentDoc || !binding) return
    if (binding.userId !== sessionUserId) return
    if (draftPending || inFlight.current.has(currentDoc.id)) return
    if (cloudState !== 'pending' && cloudState !== 'failed') return
    if (conflicted.current.get(currentDoc.id) === binding.revision) return

    const retryState = retries.current.get(currentDoc.id)
    let delay = CLOUD_AUTOSAVE_DELAY_MS
    if (cloudState === 'failed') {
      if (retryState && retryState.at === currentDoc.at) {
        if (retryState.count >= RETRY_DELAYS_MS.length) return
        delay = RETRY_DELAYS_MS[retryState.count]
      } else {
        // 本次编辑刚失败过一次：等 15 秒重试
        delay = RETRY_DELAYS_MS[0]
      }
    }

    // 切到 saving 会触发清理。只撤销尚未开始的计时器，已发出的写入必须接收服务端版本。
    const timer = window.setTimeout(async () => {
      if (inFlight.current.has(currentDoc.id)) return
      const doc = currentDoc
      const link = doc.cloudSync
      if (!link || link.userId !== sessionUserId) return
      inFlight.current.add(doc.id)
      callbacksRef.current.onSaveStatus(doc.id, 'saving')
      try {
        const { getCloudSyncClient } = await import('./cloudClient')
        const client = getCloudSyncClient(config)
        const portable = await callbacksRef.current.prepareDocument(doc)
        if ((await client.auth.getSession()).data.session?.user.id !== sessionUserId) throw new Error('登录账号已变更。')
        const result = await writeCloudDocument(client, sessionUserId, link.documentId, link.revision, portable)
        if (!result) {
          conflicted.current.set(doc.id, link.revision)
          callbacksRef.current.onSaveStatus(doc.id, 'failed')
          callbacksRef.current.onConflict()
          return
        }
        retries.current.delete(doc.id)
        const linked = await callbacksRef.current.onLinked(doc, result)
        callbacksRef.current.onSaveStatus(doc.id, linked ? 'saved' : 'failed')
      } catch {
        const prev = retries.current.get(doc.id)
        const nextCount = prev && prev.at === doc.at ? prev.count + 1 : 1
        retries.current.set(doc.id, { at: doc.at, count: nextCount })
        callbacksRef.current.onSaveStatus(doc.id, 'failed')
      } finally {
        inFlight.current.delete(doc.id)
      }
    }, delay)

    return () => window.clearTimeout(timer)
  }, [binding, cloudState, config, currentDoc, docAt, docId, draftPending, enabled, paused, sessionUserId])

  return { signedIn: sessionUserId !== null }
}
