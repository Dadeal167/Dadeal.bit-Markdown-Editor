import { useEffect, useRef, useState } from 'react'
import type { Doc, DocVersion } from './documents'
import { docLabel } from './documents'
import { useAnchoredMenu } from './useAnchoredMenu'
import { ConfirmMorph } from './toolbar/ui-library/confirm-morph/confirm-morph'
import { IconOpen, IconTrash } from './icons'
import { documentTemplates, type DocumentTemplate } from './documentTemplates'
import type { useDraftBackup } from './workspace/useDraftBackup'

interface Props {
  docs: Doc[]
  trashed: Doc[]
  currentId: string
  /** 由外部控制开合，好让快捷键也能打开它 */
  open: boolean
  onOpenChange(open: boolean): void
  onSwitch(id: string): void
  onCreate(): void
  onCreateFromTemplate(template: DocumentTemplate): void
  showTemplatesFirst: boolean
  draftBackup: ReturnType<typeof useDraftBackup>
  onSaveBeforeBackup(): Promise<void>
  onDelete(id: string): boolean
  onRestoreTrashed(id: string): { ok: boolean; text: string }
  onSaveVersion(): string
  onRestoreVersion(version: DocVersion): string
  onCompareVersion?(version: DocVersion): void
  onBackup(): void
  onRestore(file: File): Promise<string>
  onCloudSync?(): void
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

/** 工具栏上的「文档」：新建 / 切换 / 删除 */
export default function DocMenu({
  docs,
  trashed,
  currentId,
  open,
  onOpenChange,
  onSwitch,
  onCreate,
  onCreateFromTemplate,
  showTemplatesFirst,
  draftBackup,
  onSaveBeforeBackup,
  onDelete,
  onRestoreTrashed,
  onSaveVersion,
  onRestoreVersion,
  onCompareVersion,
  onBackup,
  onRestore,
  onCloudSync,
}: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useAnchoredMenu(open, ref, menu)
  const backupInput = useRef<HTMLInputElement>(null)
  const [restoring, setRestoring] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [section, setSection] = useState<'docs' | 'templates' | 'trash' | 'history'>('docs')
  const [selectedVersion, setSelectedVersion] = useState<DocVersion | null>(null)
  const [recentMoves, setRecentMoves] = useState<{ id: string; index: number }[]>([])

  useEffect(() => {
    if (!open || section !== 'docs') setRecentMoves([])
  }, [open, section])

  const visibleDocs = [...docs]
  for (const move of recentMoves) {
    const doc = trashed.find(({ id }) => id === move.id)
    if (doc) visibleDocs.splice(move.index, 0, doc)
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

  useEffect(() => {
    if (!open) return
    setSection(showTemplatesFirst ? 'templates' : 'docs')
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOpenChange(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open, onOpenChange, showTemplatesFirst])

  const current = docs.find((d) => d.id === currentId)

  return (
    <div className="zh-tb-wrap" ref={ref}>
      <button
        type="button"
        className={`zh-btn${open ? ' zh-btn--active' : ''}`}
        title={`我的文档（共 ${docs.length} 篇）`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { setSection('docs'); setSelectedVersion(null); setFeedback(''); onOpenChange(!open) }}
      >
        <IconOpen />
        <span className="zh-btn__label">文档</span>
      </button>

      {open && (
        <div className="zh-docmenu" ref={menu}>
          <div className="zh-docmenu__head">
            <span>我的文档 · {docs.length} 篇</span>
            <button
              type="button"
              className="zh-docmenu__new"
              onClick={() => {
                onCreate()
                onOpenChange(false)
              }}
            >
              ＋ 新建
            </button>
          </div>

          <div className="zh-docmenu__backup" role="group" aria-label="文档管理">
            <button type="button" aria-pressed={section === 'docs'} onClick={() => { setSection('docs'); setFeedback('') }}>全部文档</button>
            <button type="button" aria-pressed={section === 'templates'} onClick={() => { setSection('templates'); setFeedback('') }}>模板</button>
            <button type="button" aria-pressed={section === 'trash'} onClick={() => { setSection('trash'); setFeedback('') }}>回收站（{trashed.length}）</button>
            <button type="button" aria-pressed={section === 'history'} onClick={() => {
              setSection('history'); setSelectedVersion(null); setFeedback('')
            }}>版本历史</button>
          </div>
          {section === 'templates' && <div className="zh-docmenu__list">
            {documentTemplates.map((template) => (
              <button type="button" className="zh-docmenu__open zh-docmenu__template" key={template.title}
                onClick={() => { onCreateFromTemplate(template); onOpenChange(false) }}>
                <span className="zh-docmenu__title">{template.title}</span>
                <span className="zh-docmenu__time">{template.description}</span>
              </button>
            ))}
          </div>}
          {draftBackup.reminder && <p className="zh-docmenu__foot">草稿已经三天没有备份，可以导出一份到本地。</p>}
          {section === 'docs' && <div className="zh-docmenu__list" ref={list} tabIndex={-1}>
            {visibleDocs.map((d, index) => (
              <div key={d.id} data-doc-id={d.id} className={`zh-docmenu__item${d.id === currentId ? ' zh-docmenu__item--active' : ''}`}>
                <button
                  type="button"
                  className="zh-docmenu__open"
                  title="切换到此文档"
                  disabled={Boolean(d.trashedAt)}
                  onClick={() => {
                    if (d.id !== currentId) onSwitch(d.id)
                    onOpenChange(false)
                  }}
                >
                  <span className="zh-docmenu__title" title={docLabel(d)}>{docLabel(d)}</span>
                  <span className="zh-docmenu__time">
                    {d.trashedAt ? '已移入回收站' : (d.id === currentId ? '正在编辑 · ' : '') + relTime(d.at)}
                  </span>
                </button>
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
          </div>}

          {section === 'trash' && <div className="zh-docmenu__list">
            {trashed.length === 0 && <div className="zh-docmenu__foot">回收站为空。</div>}
            {[...trashed].sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0)).map((doc) => (
              <div className="zh-docmenu__item" key={doc.id}>
                <div className="zh-docmenu__open">
                  <span className="zh-docmenu__title">{docLabel(doc)}</span>
                  <span className="zh-docmenu__time">{new Date(doc.trashedAt ?? doc.at).toLocaleString()}</span>
                </div>
                <button type="button" className="zh-docmenu__new" onClick={() => setFeedback(onRestoreTrashed(doc.id).text)}>恢复</button>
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

          <div className="zh-docmenu__backup">
            <button type="button" disabled={restoring} onClick={backup}>备份全部文档</button>
            <button type="button" disabled={restoring} onClick={() => backupInput.current?.click()}>
              {restoring ? '正在恢复…' : '恢复备份'}
            </button>
            {onCloudSync && <button type="button" onClick={() => { onOpenChange(false); onCloudSync() }}>云端文档</button>}
            <input ref={backupInput} type="file" hidden accept=".json,application/json" onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void restore(file)
            }} />
          </div>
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
        </div>
      )}
    </div>
  )
}
