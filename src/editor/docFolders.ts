import type { DocFolder, FolderColor } from './documents'

export const FOLDERS_KEY = 'md-editor-folders-v1'
export const folderColors: ReadonlyArray<{ value: FolderColor; label: string }> = [
  { value: 'slate', label: '灰蓝' }, { value: 'blue', label: '浅蓝' }, { value: 'green', label: '浅绿' },
  { value: 'amber', label: '浅金' }, { value: 'rose', label: '浅粉' }, { value: 'violet', label: '浅紫' },
]

export const folderNameKey = (name: string) => name.trim().normalize('NFKC').toLowerCase()
export const validFolderId = (value: unknown): value is string => typeof value === 'string' &&
  value.trim() === value && value.length > 0 && value.length <= 160

export function readFolders(value: unknown): DocFolder[] {
  if (!Array.isArray(value)) return []
  const folders = new Map<string, DocFolder>()
  for (const folder of value as Array<Partial<DocFolder> | null>) {
    if (!validFolderId(folder?.id) || typeof folder.name !== 'string' || !folder.name.trim()) continue
    folders.set(folder.id, { id: folder.id, name: folder.name.trim(),
      color: folderColors.find(({ value }) => value === folder.color)?.value,
      order: Number.isFinite(folder.order) ? folder.order! : folders.size,
      createdAt: Number.isFinite(folder.createdAt) ? folder.createdAt! : 0,
    })
  }
  return [...folders.values()].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
}

export function loadFolderBackup(): DocFolder[] {
  try { return readFolders(JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? 'null')?.folders) }
  catch { return [] }
}

export function saveFolderBackup(folders: readonly DocFolder[]) {
  try { localStorage.setItem(FOLDERS_KEY, JSON.stringify({ folders, changed: Date.now() + Math.random() })) }
  catch { /* IndexedDB has the committed library. */ }
}

export type FolderChanges = ReadonlyMap<string, DocFolder | null>

export function patchFolders(current: readonly DocFolder[], changes: FolderChanges) {
  const entries = new Map(current.map((folder) => [folder.id, folder]))
  for (const [id, folder] of changes) {
    if (folder) entries.set(id, folder)
    else entries.delete(id)
  }
  return readFolders([...entries.values()])
}
