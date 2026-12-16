import type { Doc, DocStore } from './documents'

const prefix = 'md-editor-unsaved-v1:'
const session = Math.random().toString(36).slice(2)

interface Revision {
  title: string
  body: string
}

interface DraftPatch {
  base: Revision
  start: number
  end: number
  insert: string
}

interface RecoveryEntry {
  id: string
  title: string
  at: number
  editedAt: number
  active: boolean
  revision: Revision
  patches: DraftPatch[]
  markdown?: string
}

interface StoredRecovery {
  key: string
  raw: string
}

function revision(doc: Pick<Doc, 'md' | 'title'>): Revision {
  let hash = 2166136261
  for (let i = 0; i < doc.md.length; i++) hash = Math.imul(hash ^ doc.md.charCodeAt(i), 16777619)
  return { title: doc.title, body: doc.md.length + ':' + (hash >>> 0).toString(36) }
}

function sameRevision(left: Revision, right: Revision): boolean {
  return left.title === right.title && left.body === right.body
}

function draftKey(id: string): string {
  return prefix + session + ':' + id
}

function diff(base: Doc, md: string): DraftPatch {
  let start = 0
  let end = base.md.length
  let nextEnd = md.length
  while (start < end && start < nextEnd && base.md.charCodeAt(start) === md.charCodeAt(start)) start++
  while (end > start && nextEnd > start && base.md.charCodeAt(end - 1) === md.charCodeAt(nextEnd - 1)) {
    end--
    nextEnd--
  }
  return { base: revision(base), start, end, insert: md.slice(start, nextEnd) }
}

/** Capture the part of the document that hasn't reached IndexedDB yet. */
export function stageDraftRecovery(doc: Doc, confirmed: Doc | undefined, pending: readonly Doc[], active: boolean): boolean {
  try {
    const key = draftKey(doc.id)
    if (confirmed?.md === doc.md && confirmed.title === doc.title && !pending.some(
      ({ md, title }) => md !== doc.md || title !== doc.title)) {
      localStorage.removeItem(key)
      return true
    }
    const entry: RecoveryEntry = {
      id: doc.id, title: doc.title, at: Date.now(), editedAt: doc.at, active,
      revision: revision(doc), patches: [],
    }
    if (confirmed) {
      for (const base of new Set([confirmed, ...pending])) {
        const patch = diff(base, doc.md)
        if (!entry.patches.some(({ base }) => sameRevision(base, patch.base))) entry.patches.push(patch)
      }
    } else {
      // A new draft might not have any on-disk text to patch.
      entry.markdown = doc.md
    }
    if (confirmed && entry.patches.reduce((size, patch) => size + patch.insert.length, 0) > doc.md.length) {
      entry.patches = entry.patches.map((patch) => ({ ...patch, insert: '' }))
      entry.markdown = doc.md
    }
    localStorage.setItem(key, JSON.stringify(entry))
    return true
  } catch {
    return false
  }
}

export function clearCommittedRecovery(doc: Doc): void {
  try {
    const key = draftKey(doc.id)
    const entry = JSON.parse(localStorage.getItem(key) ?? 'null') as RecoveryEntry | null
    if (entry && (doc.at > entry.editedAt || sameRevision(revision(doc), entry.revision))) localStorage.removeItem(key)
  } catch { /* The staged entry remains available after reload. */ }
}

function storedEntries(): (StoredRecovery & { entry: RecoveryEntry })[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(prefix)).flatMap((key) => {
      try {
        const raw = localStorage.getItem(key)
        if (raw === null) return []
        const entry = JSON.parse(raw) as RecoveryEntry | null
        if (!entry || typeof entry.id !== 'string' || typeof entry.title !== 'string' || !Number.isFinite(entry.at) ||
            typeof entry.revision?.body !== 'string' || !Array.isArray(entry.patches)) return []
        if (entry.patches.some((patch) => typeof patch?.base?.body !== 'string' ||
            !Number.isSafeInteger(patch.start) || !Number.isSafeInteger(patch.end) || typeof patch.insert !== 'string')) return []
        return [{ key, raw, entry }]
      } catch {
        return []
      }
    }).sort((left, right) => left.entry.at - right.entry.at)
  } catch {
    return []
  }
}

export function recoverStagedDrafts(store: DocStore): { store: DocStore; consumed: StoredRecovery[] } {
  const consumed: StoredRecovery[] = []
  const originals = new Map(store.docs.map((doc) => [doc.id, doc]))
  const docs = new Map(originals)
  let currentId = store.currentId
  for (const { key, raw, entry } of storedEntries()) {
    const saved = originals.get(entry.id)
    const savedRevision = saved && revision(saved)
    if (savedRevision && sameRevision(savedRevision, entry.revision)) {
      consumed.push({ key, raw })
      continue
    }
    const patch = savedRevision && entry.patches.find(({ base }) => base && sameRevision(base, savedRevision))
    const reconstructed = typeof entry.markdown === 'string' ? entry.markdown : patch && saved
      ? saved.md.slice(0, patch.start) + patch.insert + saved.md.slice(patch.end)
      : undefined
    const complete = reconstructed !== undefined && sameRevision(revision({ md: reconstructed, title: entry.title }), entry.revision)
    const current = docs.get(entry.id)
    if (complete && (!current || (current === saved && patch && !current.trashedAt))) {
      docs.set(entry.id, { ...saved, id: entry.id, md: reconstructed, title: entry.title, at: entry.at, trashedAt: undefined })
      if (entry.active) currentId = entry.id
    } else {
      // Keep the newer on-disk version when another tab changed the same draft.
      const text = complete ? reconstructed : entry.patches[0]?.insert
      if (text === undefined) continue
      const id = 'recovered-' + key.slice(prefix.length)
      docs.set(id, {
        id, title: (entry.title.trim() || '未命名文档') + (complete ? '（恢复副本）' : '（未保存片段）'),
        md: text, at: entry.at,
      })
      if (entry.active) currentId = id
    }
    consumed.push({ key, raw })
  }
  const changed = docs.size !== originals.size || [...docs].some(([id, doc]) => originals.get(id) !== doc)
  return { store: changed ? { ...store, docs: [...docs.values()], currentId } : store, consumed }
}

export function discardStagedDrafts(entries: readonly StoredRecovery[]): void {
  try {
    for (const { key, raw } of entries) {
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key)
    }
  } catch { /* The journal entry is safe to leave for the next startup. */ }
}
