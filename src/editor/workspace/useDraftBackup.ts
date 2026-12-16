import { useCallback, useEffect, useState } from 'react'
import { idbLoadAll, loadDraftBackupFolder, storeDraftBackupFolder, type DraftBackupFolder } from '../docStore'
import { localFilePickers } from '../localMarkdownFile'
import { serializeDocumentBackup } from './documentBackup'

const BACKUP_TIME = 'dadealbit-last-draft-backup'
const TRACKING_START = 'dadealbit-draft-tracking-start'
const DAY = 86_400_000
const RETRY_INTERVAL = 60_000
const LOCK = 'dadealbit-backup-folder'
type BackupStatus = 'ready' | 'permission' | 'error'

function storedTime(key: string) {
  try { return Number(localStorage.getItem(key)) || 0 } catch { return 0 }
}

function rememberTime(key: string, time: number) {
  try { localStorage.setItem(key, String(time)) } catch { /* 当前会话仍可备份。 */ }
}

export function useDraftBackup(hasDrafts: boolean, savedAt: number | null, flash: (text: string) => void) {
  const available = Boolean(localFilePickers().showDirectoryPicker && navigator.locks)
  const [folder, setFolder] = useState<DraftBackupFolder>()
  const [status, setStatus] = useState<BackupStatus>('ready')
  const [busy, setBusy] = useState(false)
  const [reminder, setReminder] = useState(false)
  const needsPermission = status === 'permission'
  const writeFailed = status === 'error'

  const markBackup = useCallback(() => {
    rememberTime(BACKUP_TIME, Date.now())
    setReminder(false)
  }, [])

  useEffect(() => {
    if (!hasDrafts) return
    const refresh = () => {
      const now = Date.now()
      const start = storedTime(TRACKING_START) || now
      rememberTime(TRACKING_START, start)
      setReminder(now - Math.max(start, storedTime(BACKUP_TIME)) >= 3 * DAY)
    }
    refresh()
    const timer = window.setInterval(refresh, RETRY_INTERVAL)
    window.addEventListener('storage', refresh)
    return () => { window.clearInterval(timer); window.removeEventListener('storage', refresh) }
  }, [hasDrafts])

  useEffect(() => {
    if (!hasDrafts || !navigator.storage?.persist) return
    try {
      const key = 'dadealbit-storage-persist-requested'
      if (sessionStorage.getItem(key)) return
      sessionStorage.setItem(key, 'yes')
    } catch { /* 浏览器可能禁用会话存储。 */ }
    void (async () => {
      if (!await navigator.storage.persisted()) await navigator.storage.persist()
    })().catch(() => {})
  }, [hasDrafts])

  const refreshFolder = useCallback(async () => {
    const current = await loadDraftBackupFolder()
    setFolder(current)
    if (!current) setStatus('ready')
    else if (await current.directory.queryPermission?.({ mode: 'readwrite' }) !== 'granted') setStatus('permission')
    else setStatus((previous) => previous === 'permission' ? 'ready' : previous)
  }, [])

  const copy = useCallback(async (force = false) => {
    return navigator.locks.request(LOCK, async () => {
      const target = await loadDraftBackupFolder()
      if (!target) return 'unavailable'
      if (await target.directory.queryPermission?.({ mode: 'readwrite' }) !== 'granted') {
        setStatus('permission')
        return 'permission'
      }
      const previous = await target.directory.getFileHandle(target.filename)
        .then((handle) => handle.getFile())
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'NotFoundError') return undefined
          throw error
        })
      if (!force && previous?.size && Date.now() - previous.lastModified < 30 * RETRY_INTERVAL) return 'unchanged'
      const library = await idbLoadAll()
      if (!library?.docs.length) return 'unavailable'
      const data = serializeDocumentBackup(library.docs, library.folders)
      if (!force && previous && await previous.text() === data) return 'unchanged'
      const handle = await target.directory.getFileHandle(target.filename, { create: true })
      const writable = await handle.createWritable()
      try {
        await writable.write(data)
        await writable.close()
      } catch (error) {
        await writable.abort().catch(() => {})
        throw error
      }
      markBackup()
      setStatus('ready')
      return 'written'
    }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        setStatus('permission')
        return 'permission'
      }
      setStatus('error')
      return 'error'
    })
  }, [markBackup])

  useEffect(() => {
    if (!available) return
    void refreshFolder().catch(() => {})
    window.addEventListener('focus', handleFocus)
    function handleFocus() { void refreshFolder().catch(() => {}) }
    return () => window.removeEventListener('focus', handleFocus)
  }, [available, refreshFolder])

  const autoBackupEnabled = Boolean(folder && hasDrafts && !needsPermission)
  const sync = useCallback(() => {
    if (!document.hidden) void copy(writeFailed)
  }, [copy, writeFailed])

  useEffect(() => {
    if (!autoBackupEnabled) return
    const interval = window.setInterval(sync, RETRY_INTERVAL)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [autoBackupEnabled, sync])

  useEffect(() => {
    if (!autoBackupEnabled) return
    const next = window.setTimeout(sync, 1500)
    return () => window.clearTimeout(next)
  }, [autoBackupEnabled, savedAt, sync])

  const connect = async (saveCurrent: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      if (folder) {
        if (await folder.directory.requestPermission?.({ mode: 'readwrite' }) !== 'granted') {
          setStatus('permission')
          flash('备份文件夹尚未授权。')
          return
        }
      } else {
        const directory = await localFilePickers().showDirectoryPicker?.({ mode: 'readwrite' })
        if (!directory) return
        const filename = 'Dadealbit-自动备份-' + crypto.randomUUID() + '.json'
        await navigator.locks.request(LOCK, () => storeDraftBackupFolder({ directory, filename }))
      }
      await refreshFolder()
      await saveCurrent()
      const result = await copy(true)
      if (result === 'written') flash('已备份到本地文件夹。')
      else if (result === 'permission') flash('备份文件夹尚未授权。')
      else if (result === 'error') flash('暂时无法写入备份文件。编辑器会自动重试。')
      else flash('尚无可备份的草稿，或备份文件夹已解除关联。')
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) flash('无法备份到本地文件夹，请检查访问权限和可用空间。')
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async () => {
    if (busy) return
    setBusy(true)
    try {
      await navigator.locks.request(LOCK, () => storeDraftBackupFolder())
      setFolder(undefined)
      setStatus('ready')
      flash('已关闭自动备份。已写入的备份文件保留在原文件夹。')
    } catch { flash('无法解除备份文件夹关联，请重试。') }
    finally { setBusy(false) }
  }

  return { available, folder, needsPermission, writeFailed, busy, reminder, markBackup, connect, disconnect }
}
