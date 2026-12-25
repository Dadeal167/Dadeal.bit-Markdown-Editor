import { useState } from 'react'
import type { Doc, DocFolder, FolderColor } from './documents'
import { folderColors, folderNameKey } from './docFolders'
import { FolderDot } from './FolderPicker'

export const DRAFT_DRAG_TYPE = 'application/x-dadealbit-draft'
const suggestions = [
  { name: '学习笔记', color: 'blue' }, { name: '数学讲义', color: 'violet' },
  { name: '文章发布', color: 'rose' }, { name: '项目资料', color: 'green' },
] as const

export default function FolderTree({ docs, folders, selected, collapsed, onSelect, onFold, onSave, onDelete, onMove, onMerge, onPublishSeries, seriesBusy }: {
  docs: readonly Doc[]; folders: readonly DocFolder[]; selected: string | undefined; collapsed: ReadonlySet<string>
  onSelect(id?: string): void; onFold(id: string): void
  onSave(name: string, color: FolderColor, id?: string): string | undefined
  onDelete(id: string): boolean; onMove(docId: string, folderId?: string): void
  onMerge?(folder: DocFolder): void
  onPublishSeries?(folder: DocFolder): void
  seriesBusy?: boolean
}) {
  const [form, setForm] = useState<{ id?: string; name: string; color: FolderColor }>()
  const [deleting, setDeleting] = useState<string>()
  const [drop, setDrop] = useState<string>()
  const [feedback, setFeedback] = useState('')
  const active = folders.find(({ id }) => selected === id)
  const known = new Set(folders.map(({ id }) => id))
  const counts = new Map<string, number>()
  for (const doc of docs) {
    const bucket = doc.folderId && known.has(doc.folderId) ? doc.folderId : ''
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1)
  }
  const start = (folder?: DocFolder) => {
    setDeleting(undefined)
    setFeedback('')
    setForm({ id: folder?.id, name: folder?.name ?? '', color: folder?.color ?? 'slate' })
  }
  const select = (id?: string) => { onSelect(id); setDeleting(undefined); setForm(undefined); setFeedback('') }
  return <section className="zh-folder-tree" aria-label="文档文件夹">
    <button type="button" className="zh-btn-plain zh-folder-tree__new" onClick={() => start()}>＋ 新建文件夹</button>
    {form && <form className="zh-folder-tree__form" onSubmit={(event) => {
      event.preventDefault()
      const name = form.name.trim()
      if (!name || folders.some((folder) => folder.id !== form.id && folderNameKey(folder.name) === folderNameKey(name))) {
        setFeedback(name ? '该文件夹名称已存在。' : '请输入文件夹名称。')
        return
      }
      const id = onSave(name, form.color, form.id)
      if (id) select(id)
    }}>
      <label>文件夹名称<input aria-label="文件夹名称" maxLength={48} autoFocus value={form.name}
        onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      {!form.id && <div className="zh-folder-tree__suggestions" role="group" aria-label="分类建议">
        {suggestions.map(({ name, color }) => <button type="button" className="zh-btn-plain" key={name}
          onClick={() => setForm({ name, color })}>{name}</button>)}
      </div>}
      <div className="zh-folder-tree__colors" role="group" aria-label="文件夹色标">
        {folderColors.map(({ value, label }) => <button type="button" key={value} aria-label={label} title={label}
          aria-pressed={value === form.color} onClick={() => setForm({ ...form, color: value })}>
          <span className="zh-folder-dot" data-color={value} />
        </button>)}
      </div>
      <div className="zh-folder-tree__actions">
        <button type="submit" className="zh-btn-plain">保存文件夹</button>
        <button type="button" className="zh-btn-plain" onClick={() => { setForm(undefined); setFeedback('') }}>取消</button>
      </div>
      {feedback && <p role="alert">{feedback}</p>}
    </form>}
    <div className="zh-folder-tree__row">
      <button type="button" className="zh-folder-tree__target" aria-pressed={selected === undefined} onClick={() => select()}>
        <span>全部文档</span><small>{docs.length}</small>
      </button>
    </div>
    {[undefined, ...folders].map((folder) => {
      const id = folder?.id ?? ''
      const name = folder?.name ?? '未分类'
      const count = counts.get(id) ?? 0
      const folded = collapsed.has(id)
      return <div className="zh-folder-tree__row" key={id}>
        <button type="button" className="zh-folder-tree__target" data-folder-id={id} data-drop={drop === id || undefined}
          aria-pressed={selected === id} title={name} onClick={() => select(id)}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(DRAFT_DRAG_TYPE)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            setDrop(id)
          }} onDragLeave={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDrop(undefined)
          }} onDrop={(event) => {
            if (!event.dataTransfer.types.includes(DRAFT_DRAG_TYPE)) return
            event.preventDefault()
            setDrop(undefined)
            const docId = event.dataTransfer.getData(DRAFT_DRAG_TYPE)
            if (docs.some(({ id }) => id === docId)) onMove(docId, folder?.id)
          }}>
          <FolderDot folder={folder} /><span>{name}</span><small>{count}</small>
        </button>
        {folder && <button type="button" className="zh-folder-tree__fold" aria-label={(folded ? '展开 ' : '折叠 ') + name}
          aria-expanded={!folded} onClick={() => onFold(id)}>{folded ? '▸' : '▾'}</button>}
      </div>
    })}
    {active && <div className="zh-folder-tree__actions">
      {onMerge && (counts.get(active.id) ?? 0) > 0 && (
        <button type="button" className="zh-btn-plain" data-folder-merge onClick={() => onMerge(active)}>合订成册</button>
      )}
      {onPublishSeries && (counts.get(active.id) ?? 0) > 0 && (
        <button type="button" className="zh-btn-plain" data-folder-publish-series disabled={seriesBusy} onClick={() => onPublishSeries(active)}>
          {seriesBusy ? '发布中…' : '发布专栏'}
        </button>
      )}
      <button type="button" className="zh-btn-plain" onClick={() => start(active)}>编辑文件夹</button>
      <button type="button" className="zh-btn-plain" onClick={() => { setForm(undefined); setDeleting(active.id) }}>删除文件夹</button>
    </div>}
    {deleting && active?.id === deleting && <div className="zh-folder-tree__form" role="group" aria-label="确认删除文件夹">
      <p>仅删除文件夹，内部 {counts.get(deleting) ?? 0} 篇文档会安全移至「未分类」，不会删除正文。</p>
      <div className="zh-folder-tree__actions">
        <button type="button" className="zh-btn-plain" onClick={() => { if (onDelete(deleting)) select('') }}>确认删除文件夹</button>
        <button type="button" className="zh-btn-plain" onClick={() => setDeleting(undefined)}>取消</button>
      </div>
    </div>}
  </section>
}
