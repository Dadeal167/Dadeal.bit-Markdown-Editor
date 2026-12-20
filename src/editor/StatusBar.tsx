interface Props {
  onBackupReminder?(): void
  documentId: string
  folders?: readonly DocFolder[]
  folderId?: string
  onMoveFolder?(id?: string): void
  goalRequest: number
  wordCount: number
  selectionWordCount?: number
  savedAt: number | null
  draftPending?: boolean
  cloudState?: CloudSaveState
  cloudSyncedAt?: number
  onCloudStatus?(): void
  outlineOpen: boolean
  /** 存储写满 / 不可用：改动没能保存，常驻提醒 */
  saveFailed?: boolean
  localFileName?: string
  localFileStatus?: string
  fileModeReady?: boolean
  onExport(format: SaveFormat): void
  onExportPreflight?(): void
  petOpen?: boolean
  onTogglePet?(): void
}

import SaveMenu from './publication/SaveMenu'
import FolderPicker from './FolderPicker'
import type { DocFolder } from './documents'
import type { SaveFormat } from './publication/saveOptions'
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { formatDuration, sessionStartedAt } from './usageTime'
import { displayKey, shortcuts } from './shortcuts'
import { useAnchoredMenu } from './useAnchoredMenu'
import { loadWritingGoal, MAX_WRITING_GOAL, parseWritingGoal, saveWritingGoal, writingGoalProgress } from './writingGoal'

const editorBuild = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href
  .match(/\/releases\/(\d+\.\d+\.\d+-[a-f\d]{12})\//)?.[1] ?? __BUILD_TIME__

export type CloudSaveState = 'unlinked' | 'pending' | 'saving' | 'failed' | 'synced'

const cloudLabels: Record<Exclude<CloudSaveState, 'unlinked'>, string> = {
  pending: '待同步',
  saving: '正在同步…',
  failed: '同步失败 · 重试',
  synced: '已同步到云端',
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

const pad2 = (n: number): string => String(n).padStart(2, '0')

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 本地时间，形如 `14:07` */
export function clockText(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/**
 * 今天的日期，形如 `9月23日 周三`。
 *
 * 为什么不带年份：写东西的时候看年份基本没用，省下的宽度更值钱；
 * 想看完整日期，鼠标停上去有 title。
 */
export function dateText(d: Date): string {
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS[d.getDay()]}`
}

/** 完整日期，给 title 用 */
export function fullDateText(d: Date): string {
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${WEEKDAYS[d.getDay()]}`
}

function StatusClock() {
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => {
    let next: number | undefined
    const sync = () => {
      window.clearTimeout(next)
      if (document.hidden) return
      const timestamp = Date.now()
      setClock(new Date(timestamp))
      const minute = 60_000
      next = window.setTimeout(sync, minute - timestamp % minute)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    return () => {
      window.clearTimeout(next)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
    }
  }, [])

  return (
    <time className="zh-statusbar__clock" title={fullDateText(clock)} dateTime={clock.toISOString()}>
      <span className="zh-statusbar__clock-date">{dateText(clock)} </span>
      <span className="zh-statusbar__clock-digits">{clockText(clock)}</span>
    </time>
  )
}

function WritingGoalDetails({ goal, wordCount, inputRef, onSave }: {
  goal: number
  wordCount: number
  inputRef: Ref<HTMLInputElement>
  onSave(value: number): boolean
}) {
  const [input, setInput] = useState(() => goal ? String(goal) : '')
  const [error, setError] = useState('')
  const inputId = useId()
  const errorId = useId()
  const { percent, remaining, extra, readingMinutes } = writingGoalProgress(wordCount, goal)

  function save(value: number) {
    if (!onSave(value)) {
      setError('浏览器存储不可用，字数目标未保存。')
      return
    }
    setInput(value ? String(value) : '')
    setError('')
  }

  return <section className="zh-writing-goal" aria-labelledby={inputId + '-heading'}>
    <h2 id={inputId + '-heading'}>写作字数目标</h2>
    <div className="zh-writing-goal__presets" role="group" aria-label="预设目标">
      {[500, 1000, 2000, 5000].map((value) =>
        <button type="button" className="zh-btn-plain" key={value} aria-pressed={value === goal}
          onClick={() => save(value)}>{value}</button>)}
    </div>
    <form className="zh-writing-goal__form" onSubmit={(event) => {
      event.preventDefault()
      const value = parseWritingGoal(input)
      if (value !== undefined) save(value)
      else setError(`请输入 1 到 ${MAX_WRITING_GOAL.toLocaleString('zh-CN')} 之间的整数。`)
    }}>
      <label htmlFor={inputId}>目标字数</label>
      <input id={inputId} ref={inputRef} inputMode="numeric" value={input}
        aria-invalid={Boolean(error) || undefined} aria-describedby={error ? errorId : undefined}
        onChange={(event) => { setInput(event.target.value); setError('') }} />
      <button type="submit" className="zh-btn-plain">保存目标</button>
      <button type="button" className="zh-btn-plain" disabled={!goal} onClick={() => save(0)}>清除目标</button>
    </form>
    {error && <p id={errorId} role="alert">{error}</p>}
    {goal > 0 && <>
      <progress value={percent} max={100} aria-label="写作目标进度" />
      <p className="zh-writing-goal__progress">
        <strong>{percent}%</strong>
        <span>{remaining ? `还差 ${remaining} 字` : extra ? `已达成目标（超出 ${extra} 字）` : '已达成目标'}</span>
      </p>
    </>}
    <p>预计阅读 {wordCount === 0 ? '0 分钟' : wordCount < 300 ? '不到 1 分钟' : `约 ${readingMinutes} 分钟`}</p>
  </section>
}

const StatusBar = memo(function StatusBar(props: Props) {
  const { wordCount, selectionWordCount = 0, savedAt, outlineOpen, saveFailed, localFileName, localFileStatus, fileModeReady,
    draftPending, cloudState, cloudSyncedAt, onCloudStatus, onExport, documentId, goalRequest } = props
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [offlineReady, setOfflineReady] = useState(false)
  const detailsId = useId()
  const detailsWrap = useRef<HTMLDivElement>(null)
  const detailsPanel = useRef<HTMLDivElement>(null)
  const detailsTrigger = useRef<HTMLButtonElement>(null)
  const goalInput = useRef<HTMLInputElement>(null)
  const handledGoalRequest = useRef(goalRequest)
  const focusGoal = useRef(false)
  const [savedGoal, setSavedGoal] = useState<{ id: string; goal: number }>()
  const goal = useMemo(() => savedGoal?.id === documentId ? savedGoal.goal : loadWritingGoal(documentId), [documentId, savedGoal])
  const onlineEditor = Boolean(onCloudStatus)
  useAnchoredMenu(detailsOpen, detailsWrap, detailsPanel, 'up')
  useLayoutEffect(() => {
    if (handledGoalRequest.current === goalRequest) return
    handledGoalRequest.current = goalRequest
    focusGoal.current = true
    setNow(Date.now())
    setDetailsOpen(true)
  }, [goalRequest])
  useEffect(() => {
    if (!detailsOpen || !focusGoal.current) return
    const frame = requestAnimationFrame(() => {
      focusGoal.current = false
      goalInput.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [detailsOpen, goalRequest])
  useEffect(() => {
    if (!onlineEditor || !navigator.serviceWorker) return
    let active = true
    void navigator.serviceWorker.ready.then(() => { if (active) setOfflineReady(true) })
    return () => { active = false }
  }, [onlineEditor])
  useEffect(() => {
    if (!detailsOpen) return
    const t = window.setInterval(() => setNow(Date.now()), 15000)
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !detailsWrap.current?.contains(event.target)) setDetailsOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('pointerdown', dismiss)
    }
  }, [detailsOpen])

  const saveKey = __BUILD_MODE__ === 'effect' ? shortcuts.bindings().save : null
  const saveAction = saveKey ? `按 ${displayKey(saveKey)} ` : '保存时'
  const draftLocation = `草稿保存在当前浏览器。${saveAction}下载 Markdown 文件。`
  const localState = saveFailed ? '本机保存失败'
    : draftPending ? '正在保存到本机…'
      : savedAt === null ? '浏览器草稿' : '已保存到本机'
  let saveState = localState
  if (!saveFailed && cloudState && cloudState !== 'unlinked' && (!draftPending || cloudState === 'failed')) {
    saveState = cloudLabels[cloudState]
    if (!draftPending && savedAt !== null && cloudState !== 'synced') saveState = `已存本机 · ${saveState}`
  } else if (!saveFailed && !draftPending && localFileName && localFileStatus) {
    saveState = localFileStatus
  }
  const saveWarning = saveFailed || cloudState === 'failed'
  const cloudLabel = `${saveState}，打开云端文档`

  return (
    <div className="zh-statusbar">
      <div className={onlineEditor ? 'zh-statusbar__inner zh-statusbar__inner--online' : 'zh-statusbar__inner'}>
        <div className="zh-statusbar__details" ref={detailsWrap} onBlur={(event) => {
          if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setDetailsOpen(false)
        }} onKeyDown={(event) => {
          if (event.key !== 'Escape' || !detailsOpen) return
          event.stopPropagation()
          setDetailsOpen(false)
          detailsTrigger.current?.focus()
        }}>
          <button type="button" ref={detailsTrigger} className="zh-statusbar__count"
            data-writing-goal={goal > 0 || undefined}
            data-goal-complete={goal > 0 && wordCount >= goal || undefined}
            title="查看文档详情" aria-expanded={detailsOpen} aria-controls={detailsOpen ? detailsId : undefined}
            onClick={() => { setNow(Date.now()); setDetailsOpen(!detailsOpen) }}>
            {selectionWordCount > 0 ? `已选 ${selectionWordCount} / 共 ${wordCount} 字` : `字数：${wordCount}`}{goal > 0 && `/${goal}`}
          </button>
          {detailsOpen && <div className="zh-menu zh-menu--up zh-statusbar__details-panel" ref={detailsPanel} id={detailsId}>
            <span className="zh-statusbar__elapsed">用时：{formatDuration(Math.max(0, now - sessionStartedAt()))}</span>
            <span className="zh-statusbar__mode" title={localFileName ? `${saveAction}写回原文件「${localFileName}」` : draftLocation}>
              {localFileName ? '已关联原文件' : fileModeReady ? '浏览器草稿' : '正在读取文件关联'}
            </span>
            {localFileName && <span title={localFileName}>{localFileName}</span>}
            {localFileName && localFileStatus && localFileStatus !== saveState && <span>{localFileStatus}</span>}
            {saveState !== localState && <span>{localState}</span>}
            {saveFailed && <span>浏览器存储不可用，请导出文档。</span>}
            {savedAt !== null && !draftPending && !saveFailed && <span>上次保存于 {relTime(savedAt)}</span>}
            {cloudSyncedAt !== undefined && <span>最近同步于 {relTime(cloudSyncedAt)}</span>}
            {onCloudStatus && <button type="button" className="zh-btn-plain" onClick={() => {
              setDetailsOpen(false)
              onCloudStatus()
            }}>云端文档</button>}
            {offlineReady && <span className="zh-statusbar__offline">可离线写作</span>}
            <span data-editor-build>构建号 {editorBuild}</span>
            {outlineOpen && <span>大纲已展开</span>}
            {props.onBackupReminder && <button type="button" className="zh-btn-plain" onClick={() => {
              setDetailsOpen(false)
              props.onBackupReminder?.()
            }}>草稿已三天没有备份</button>}
            <WritingGoalDetails key={documentId} goal={goal} wordCount={wordCount} inputRef={goalInput}
              onSave={(value) => {
                if (!saveWritingGoal(documentId, value)) return false
                setSavedGoal({ id: documentId, goal: value })
                return true
              }} />
          </div>}
        </div>
        {props.folders && props.onMoveFolder && <FolderPicker key={documentId} compact folders={props.folders}
          folderId={props.folderId} label="当前文档文件夹" onMove={props.onMoveFolder} />}
        <StatusClock />
        <div className={`zh-statusbar__save-state${saveWarning ? ' zh-statusbar__draft--warn' : ''}`}>
          {onCloudStatus ? <button type="button" className="zh-statusbar__cloud" onClick={onCloudStatus}
            title={cloudLabel} aria-label={cloudLabel}><span role="status">{saveWarning && <span aria-hidden="true">⚠ </span>}{saveState}</span></button>
            : <span role="status" className={localFileName ? 'zh-statusbar__file' : undefined}
              aria-label={saveWarning ? saveState : undefined}
              title={saveFailed ? '浏览器存储不可用。请将文档导出到本地。' : localFileName || draftLocation}>{saveWarning && <span aria-hidden="true">⚠ </span>}{saveState}</span>}
        </div>
        <span className="zh-statusbar__spacer" />
        {props.onTogglePet && (
          <button
            type="button"
            className="zh-statusbar__pet"
            aria-pressed={Boolean(props.petOpen)}
            title="开关 Live2D 语音桌宠"
            onClick={props.onTogglePet}
          >
            <span className="zh-statusbar__pet-dot" aria-hidden="true" />
            桌宠
          </button>
        )}
        <SaveMenu
          pill
          direction="up"
          label={import.meta.env.MODE === 'online' && location.protocol !== 'file:' ? '导出' : '保存 .md'}
          localFileName={localFileName}
          onPick={onExport}
          onPreflight={props.onExportPreflight}
        />
      </div>
    </div>
  )
})

export default StatusBar
