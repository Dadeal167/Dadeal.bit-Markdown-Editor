import { useCallback, useEffect, useState } from 'react'
import { idbLoadAll, loadDraftBackupFolder, storeDraftBackupFolder, type DraftBackupFolder } from '../docStore'
import { localFilePickers } from '../localMarkdownFile'
import { serializeDocumentBackup } from './documentBackup'

const BACKUP_TIME = 'dadealbit-last-draft-backup'
const TRACKING_START = 'dadealbit-draft-tracking-start'
const DAY = 86_400_000
const RETRY_INTERVAL = 60_000
const LOCK = 'dadealbit-backup-folder'

function storedTime(key: string) {
  try { return Number(localStorage.getItem(key)) || 0 } catch { return 0 }
}

function rememberTime(key: string, time: number) {
  try { localStorage.setItem(key, String(time)) } catch { /* 当前会话仍可备份。 */ }
}

export function useDraftBackup(hasDrafts: boolean, savedAt: number | null, flash: (text: string) => void) {
  const available = Boolean(localFilePickers().showDirectoryPicker && navigator.locks)
  const [folder, setFolder] = useState<DraftBackupFolder>()
  const [needsPermission, setNeedsPermission] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reminder, setReminder] = useState(false)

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
    setNeedsPermission(Boolean(current && await current.directory.queryPermission?.({ mode: 'readwrite' }) !== 'granted'))
  }, [])

  const copy = useCallback(async (force = false) => {
    return navigator.locks.request(LOCK, async () => {
      const target = await loadDraftBackupFolder()
      if (!target) return
      if (await target.directory.queryPermission?.({ mode: 'readwrite' }) !== 'granted') {
        setNeedsPermission(true)
        return
      }
      const previous = await target.directory.getFileHandle(target.filename)
        .then((handle) => handle.getFile())
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'NotFoundError') return undefined
          throw error
        })
      if (!force && previous && Date.now() - previous.lastModified < 30 * RETRY_INTERVAL) return
      const library = await idbLoadAll()
      if (!library?.docs.length) return
      const data = serializeDocumentBackup(library.docs)
      if (!force && previous && await previous.text() === data) return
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
      setNeedsPermission(false)
      return true
    })
  }, [markBackup])

  useEffect(() => {
    if (!available) return
    void refreshFolder().catch(() => {})
    window.addEventListener('focus', handleFocus)
    function handleFocus() { void refreshFolder().catch(() => {}) }
    return () => window.removeEventListener('focus', handleFocus)
  }, [available, refreshFolder])

  useEffect(() => {
    if (!folder || !hasDrafts || needsPermission) return
    const sync = () => {
      if (!document.hidden) void copy().catch(() => setNeedsPermission(true))
    }
    const next = window.setTimeout(sync, 1500)
    const interval = window.setInterval(sync, RETRY_INTERVAL)
    return () => { window.clearTimeout(next); window.clearInterval(interval) }
  }, [copy, folder, hasDrafts, needsPermission, savedAt])

  const connect = async (saveCurrent: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      if (folder) {
        if (await folder.directory.requestPermission?.({ mode: 'readwrite' }) !== 'granted') return
      } else {
        const directory = await localFilePickers().showDirectoryPicker?.({ mode: 'readwrite' })
        if (!directory) return
        const filename = 'Dadealbit-自动备份-' + crypto.randomUUID() + '.json'
        await navigator.locks.request(LOCK, () => storeDraftBackupFolder({ directory, filename }))
      }
      await refreshFolder()
      await saveCurrent()
      const written = await copy(true)
      flash(written ? '已备份到本地文件夹。' : '已关联文件夹。保存草稿后会写入备份。')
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
      setNeedsPermission(false)
      flash('已关闭自动备份。已写入的备份文件保留在原文件夹。')
    } catch { flash('无法解除备份文件夹关联，请重试。') }
    finally { setBusy(false) }
  }

  return { available, folder, needsPermission, busy, reminder, markBackup, connect, disconnect }
}
