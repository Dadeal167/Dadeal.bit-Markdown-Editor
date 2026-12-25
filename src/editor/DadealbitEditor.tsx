import type { Live2DPetHandle } from './live2d/Live2DPetWidget'
import type { AssistantLiveStatus, AssistantTab } from './ai/AcademicAssistantDrawer'
import type { AssistantMode } from './ai/academicAssistant'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { loadLobbyOptions } from './effects/background/lobbySettings'
import { loadWritingPresets } from './effects/background/writingPresets'
import { flushSync } from 'react-dom'
import { EditorContent } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import Toolbar from './Toolbar'
import { toolbarGroups, type ToolbarHandlers, type ToolbarModeControls } from './toolbar/toolbarItems'
import { writingControls } from './toolbar/appearance'
import { indexToolbar, paletteCommands, slashCommands } from './commands/editorCommands'
import StatusBar, { type CloudSaveState } from './StatusBar'
import { readZhihuShare, zhihuImportUrl } from './zhihuImport'
import EditorContextMenu from './EditorContextMenu'
import SelectionBubbleBar from './SelectionBubbleBar'
import { loadAutoFadeChrome, saveAutoFadeChrome, useAutoFadeChrome } from './useAutoFadeChrome'
import { useLaunchConfig } from './useLaunchConfig'
import { useEditorShortcuts } from './useEditorShortcuts'
import { CommandPalette, SlashCommandMenu, filterCommandItems, type CommandItem } from './commands/CommandMenu'
import { dismissSlashCommands, removeSlashCommand, type SlashCommandMatch } from './commands/SlashCommands'
import DocumentTabs, { documentTabId } from './DocumentTabs'
import { useDocumentTabs } from './useDocumentTabs'
import MobileMathBar from './MobileMathBar'
import TableMenu from './TableMenu'
import ImageMenu from './ImageMenu'
import { useIncomingArtwork } from './artwork/useIncomingArtwork'
import { readArtworkProject, type ArtworkImage, type ArtworkProject } from './artwork/artworkTransfer'
import type { SavedPlot } from './plots/plotState'
import ExportFeedback, { type ExportEffect } from './ExportFeedback'
import './interfaceEffects.css'
import './effects/effectStyles.css'
import './effects/background/background.css'
import { interactivePublicationCss, projectInteractiveHandout } from './publication/interactiveHandout'
import { loadWordExporter } from './publication/loadWordExporter'
import { readingModeKey } from './tiptap/ReadingMode'
import { persistDerivationIgnores, setDerivationCheck } from './tiptap/DerivationCheck'
import { isLocalVideoLink, resolveProjectAsset, type AssetScope } from './workspace/documentAssets'
import { useDocumentWorkspace } from './workspace/useDocumentWorkspace'
import { workspaceFormulaMatcher, type WorkspaceSearchResult } from './workspace/workspaceSearch'
import { findMatches, scrollToMatch } from './search'
import { commitWorkspaceRename, headingMatches, normalizeWorkspacePath, renamedWorkspaceLinks,
  workspaceHeadings, type WorkspaceFile, type WorkspaceRename } from './workspace/documentWorkspace'
import { packMarkdownAssets, storeClipboardAsset } from './markdownAssets'
import { loadPublicationLayout, printPublicationCss, printWithPublicationLayout, savePublicationLayout, type PublicationLayout } from './publication/publicationLayout'
import { renderSourcePreview, reviewSource } from './workspace/sourceReview'
import ChapterOutline, { PrintContents } from './ChapterOutline'
import type { ScholarTab } from './ScholarTools'
import type { VersionComparison } from './workspace/VersionCompareModal'
import type { VersionChange } from './workspace/versionChanges'
import { ScholarBibliography } from './tiptap/ScholarNodes'
import { checkExport, exportTargetNames, type ExportReview, type ExportTarget } from './publication/exportPreflight'
import { gotoDocumentNode } from './tiptap/objectReferences'
import { equationNumberingKey, gotoEquation, insertEquationReference } from './math/equationIndex'
import { documentMacros, MACRO_LANGUAGE } from './math/documentMacros'
import { equationMarkup, manualEquationTag } from './math/equationSyntax'
import { expandDocumentMacros } from './math/expandDocumentMacros'
import { QUANTITY_LANGUAGE, QUANTITY_SAMPLE } from './math/quantity'
import { diagramsIn, exportDiagrams, loadDiagram, MERMAID_LANGUAGE, MERMAID_SAMPLE } from './mermaidDiagrams'
import { writingFocusKey } from './tiptap/WritingFocus'
import { loadTypewriterMode, saveTypewriterMode, useTypewriterMode } from './tiptap/TypewriterMode'
import { sessionMs, sessionStartedAt, totalUsageMs } from './usageTime'
import type { EditorApi, OutlineItem } from './types'
import * as actions from './editorActions'
import SaveMenu from './publication/SaveMenu'
import type { PublicationFormat, SaveFormat } from './publication/saveOptions'
import { loadLocalMarkdownFiles, storeLocalMarkdownFile } from './docStore'
import {
  includeSourceFrontMatter, localFileMatches, localFilePickers, markdownHash, markdownTypes, projectImportedImages,
  readLocalMarkdown, serializeLocalMarkdown,
  writeLocalMarkdown, type LocalDirectoryHandle, type LocalFileHandle, type LocalMarkdownFile,
} from './localMarkdownFile'
import { setMathEditHandler } from './mathEvents'
import { useMarkdownEditor } from './useMarkdownEditor'
import SidebarNav, { loadSidebar, saveSidebar, sidebarDrawer, type SidebarTab } from './SidebarNav'
import { FOLDERS_KEY, folderNameKey } from './docFolders'
import { IconOpen } from './icons'
import { useDraftBackup } from './workspace/useDraftBackup'
import { cloudConfig } from './sync/cloudConfig'
import { embedLocalImages } from './sync/portableImages'
import type { CloudDocumentBinding, RemoteDocument } from './sync/cloudDocuments'
import { loadCloudAutoSavePref, saveCloudAutoSavePref, useCloudAutoSave } from './sync/useCloudAutoSave'
import { mergeDocumentBackup, parseDocumentBackup, serializeDocumentBackup } from './workspace/documentBackup'
import TypographyMenu from './TypographyMenu'
import { copyZhihuRichContent, subscribeExtensionHandoff, toZhihuPasteHtml } from './zhihuExtensionDraft'
import { applyTypography, loadTypography, saveTypography, type Typography } from './typography'
import {
  applyPageBackground,
  loadPageBackground,
  pageBackgroundCss,
  savePageBackground,
  type PageBackground,
} from './pageBackground'
import { applyTheme, loadTheme, saveTheme, watchSystemTheme, type Theme } from './theme'
import {
  loadMouseEffectSettings,
  resetMouseEffectSettings,
  saveMouseEffectSettings,
  type MouseEffectSettings,
} from './effects/mouseEffect'
import { stripLeakedMarks } from './tiptap/mathMarkdown'
import { useDimColorFix } from './useDimColorFix'
import { fontEmbedCss, formatSize, loadCustomFonts, type CustomFont } from './customFonts'
import { buildFormulaDiag, downloadFormulaDiag, withDiag } from './mathDiagnostics'
import type { Doc, DocFolder, DocVersion, FolderColor } from './documents'
import {
  DEMO_MD,
  createDoc,
  captureDocVersion,
  docLabel,
  isDocStoreLoading,
  loadStore,
  newId,
  onStoreConflict,
  onStoreReloaded,
  onStoreWriteFailed,
  onStoreWriteOk,
  preserveDraftsOnExit,
  refreshDocumentFolders,
  saveStore,
  storeBytes,
} from './documents'

const SAVE_DELAY_MS = 1200
const LOCAL_FILE_EDITING = __BUILD_MODE__ === 'effect'
const ZHIHU_LINK_IMPORT = LOCAL_FILE_EDITING || import.meta.env.MODE === 'online'
const PLOT_TOOLS = import.meta.env.MODE === 'online' && location.protocol !== 'file:'
const ArtworkDialog = lazy(() => import('./artwork/ArtworkDialog').then(module => ({ default: module.ArtworkDialog })))
const ArtworkPreview = lazy(() => import('./artwork/ArtworkDialog').then(module => ({ default: module.ArtworkPreview })))
const WorkspaceRenameModal = lazy(() => import('./workspace/WorkspacePanel').then(module => ({ default: module.WorkspaceRenameModal })))
const ZhihuImportModal = lazy(() => import('./ZhihuImportModal'))
const ZhihuSidebarPanel = lazy(() => import('./sync/ZhihuSidebarPanel'))
const MobileInsertTools = lazy(() => import('./toolbar/MobileInsertTools'))
const MathModal = lazy(() => import('./MathModal'))
const MathInlinePopover = lazy(() => import('./MathInlinePopover'))
const TableModal = lazy(() => import('./TableModal'))
const PlotDialog = lazy(() => import('./plots/PlotDialog'))
const LinkModal = lazy(() => import('./LinkModal'))
const VideoModal = lazy(() => import('./VideoModal'))
const HelpModal = lazy(() => import('./HelpModal'))
const MarkdownSourceModal = lazy(() => import('./workspace/MarkdownSourceModal'))
const PublicationLayoutModal = lazy(() => import('./publication/PublicationLayoutModal'))
const WorkspacePanel = lazy(() => import('./workspace/WorkspacePanel'))
const DocumentAssetsModal = lazy(() => import('./workspace/DocumentAssetsModal'))
const ScratchPad = lazy(() => import('./workspace/ScratchPad'))
const LocalVideoModal = lazy(() => import('./workspace/LocalVideoModal'))
const EquationToolsModal = lazy(() => import('./EquationToolsModal'))
const ObjectToolsModal = lazy(() => import('./ObjectToolsModal'))
const ScholarTools = lazy(() => import('./ScholarTools'))
const VersionCompareModal = lazy(() => import('./workspace/VersionCompareModal'))
const ExportPreflightModal = lazy(() => import('./publication/ExportPreflightModal'))
const ExportCardModal = lazy(() => import('./publication/ExportCardModal'))
const PlatformCopyModal = lazy(() => import('./publication/PlatformCopyModal'))
const SearchBox = lazy(() => import('./SearchBox'))
const DocumentLibrary = lazy(() => import('./DocumentLibrary'))
const CloudSyncModal = lazy(() => import('./sync/CloudSyncModal'))
const ShortcutModal = lazy(() => import('./ShortcutModal'))
const ZhihuModal = lazy(() => import('./ZhihuModal'))
const EffectPanel = lazy(() => import('./EffectPanel'))
const FeedbackModal = lazy(() => import('./FeedbackModal'))
const SplitViewPane = lazy(() => import('./workspace/SplitViewPane'))
const AcademicAssistantDrawer = lazy(() => import('./ai/AcademicAssistantDrawer'))
const Live2DPetWidget = lazy(() => import('./live2d/Live2DPetWidget'))

interface MathEditGuard {
  editor: Editor
  documentId: string
  doc: ProseMirrorNode
  node: ProseMirrorNode
  pos: number
}

interface MathSeed {
  caret?: number
  startWithOcr?: boolean
  latex: string
  display: boolean
  pos: number | null
  guard?: MathEditGuard
}

type QuickMath = { guard: MathEditGuard; anchor: HTMLElement; latex: string; display: boolean }

interface PlotSession {
  id: string
  document: ProseMirrorNode
  from: number
  to: number
  initialState: string | null
  expression?: string
  formula?: MathSeed & { pos: number }
}

interface ArtworkTarget {
  id: string
  document: ProseMirrorNode
  position: number
  project?: ArtworkProject
}

type ExportReviewRequest = {
  target: ExportTarget
  resume?: 'docx' | 'pdf' | 'zhihu'
  layout?: PublicationLayout
}
type ZhihuExportTarget = Extract<ExportTarget, 'zhihu' | 'zhihu-draft'>
type PendingExportReview = (ExportReviewRequest | { target: ZhihuExportTarget; fromZhihuPanel: true }) & { id: string }

export default function DadealbitEditor() {
  const editorPage = useRef<HTMLDivElement>(null)
  // 注意：必须用 useState 的惰性初始化。写成 useRef(loadStore()) 的话，
  // loadStore() 会在**每次渲染**都执行一遍——而它内部会读+写整个文档库（含 base64 图片），
  // 等于每敲一个字就 JSON 解析+写回几 MB（实测 3 次输入触发 3 次全量读写）。
  const [boot] = useState(() => loadStore())
  const editorRef = useRef<Editor | null>(null)
  const saveTimer = useRef<number | null>(null)
  const bootDoc = boot.docs.find((d) => d.id === boot.currentId && !d.trashedAt) ?? boot.docs.find((d) => !d.trashedAt) ?? boot.docs[0]
  const titleRef = useRef(bootDoc.title)
  const mdRef = useRef(bootDoc.md)
  const [docs, setDocs] = useState<Doc[]>(boot.docs)
  const [folders, setFolders] = useState<DocFolder[]>(boot.folders ?? [])
  const foldersRef = useRef(folders)
  const [folderFilter, setFolderFilter] = useState<string>()
  const [currentId, setCurrentId] = useState(bootDoc.id)
  const [localFiles, setLocalFiles] = useState(() => new Map<string, LocalMarkdownFile>())
  const [localFilesReady, setLocalFilesReady] = useState(!LOCAL_FILE_EDITING)
  const [zhihuImport, setZhihuImport] = useState<{ address?: string; title?: string; pasteLink?(): void }>()
  const [cloudOpen, setCloudOpen] = useState(() => Boolean(cloudConfig &&
    ['code', 'zhihu'].some(param => new URLSearchParams(location.search).has(param))))
  const [cloudSaveStatus, setCloudSaveStatus] = useState<{ id: string; value: 'saving' | 'failed' | 'saved' }>()
  const [retryCloudId, setRetryCloudId] = useState<string>()
  const [localConflict, setLocalConflict] = useState<string | null>(null)
  const [localConflictError, setLocalConflictError] = useState('')
  const [petOpen, setPetOpen] = useState(false)
  const [assistantTab, setAssistantTab] = useState<AssistantTab>('ai')
  const [petPanelHost, setPetPanelHost] = useState<HTMLDivElement | null>(null)
  const [droppedAsk, setDroppedAsk] = useState<{ id: number; text: string; image?: string } | null>(null)
  const petRef = useRef<Live2DPetHandle | null>(null)
  const pendingPetSpeak = useRef<string | null>(null)
  const attachPet = useCallback((handle: Live2DPetHandle | null) => {
    petRef.current = handle
    if (handle && pendingPetSpeak.current) {
      const text = pendingPetSpeak.current
      pendingPetSpeak.current = null
      handle.speakText(text)
    }
  }, [])
  const speakWithPet = useCallback((text: string) => {
    if (!text.trim()) return
    if (petRef.current) petRef.current.speakText(text)
    else {
      pendingPetSpeak.current = text
      setPetOpen(true)
    }
  }, [])
  const handleAssistantStatus = useCallback((status: AssistantLiveStatus, mode: AssistantMode) => {
    petRef.current?.onAssistantStatus(status, mode)
  }, [])
  const clearDroppedAsk = useCallback(() => setDroppedAsk(null), [])
  const handleDropToAsk = useCallback((text: string, image?: string) => {
    let clean = text.trim()
    const currentEditor = editorRef.current
    if (!image && currentEditor && !currentEditor.isDestroyed && !currentEditor.state.selection.empty) {
      const { from, to } = currentEditor.state.selection
      const plainSel = currentEditor.state.doc.textBetween(from, to, '\n', ' ').replace(/\s+/g, ' ').trim()
      const draggedNorm = clean.replace(/\s+/g, ' ')
      if (!clean || plainSel === draggedNorm || plainSel.includes(draggedNorm)) {
        const withMath = currentEditor.state.doc
          .textBetween(from, to, '\n', (node) => {
            if (node.type.name === 'mathInline' && node.attrs?.latex) return `$${String(node.attrs.latex)}$`
            if (node.type.name === 'mathBlock' && node.attrs?.latex) return `\n$$\n${String(node.attrs.latex)}\n$$\n`
            return ''
          })
          .trim()
        if (withMath) clean = withMath
      }
    }
    if (!clean && !image) return
    if (sidebarDrawer()) setSidebarTab(undefined)
    setDroppedAsk({ id: Date.now(), text: clean, image })
    setAssistantTab('ai')
    setAcademicAssistantOpen(true)
  }, [])
  const [localOperation, setLocalOperation] = useState<string | null>(null)
  const [folderDocuments, setFolderDocuments] = useState<{ handle: LocalFileHandle; directory: FileSystemDirectoryHandle }[]>([])
  const localOperationRef = useRef<string | null>(null)
  const [diskStatuses, setDiskStatuses] = useState(() => new Map<string, { file: LocalMarkdownFile; md: string; saved: boolean }>())
  const draftRevisions = useRef(new Map<string, number>())
  const draftRevision = useRef(0)
  const [pendingDraftIds, setPendingDraftIds] = useState<ReadonlySet<string>>(() => new Set())
  const { ids: openDocumentIds, capture: captureDocumentView, restore: restoreDocumentView, close: closeDocumentView, closeMany: closeDocumentViews, reorder: reorderDocumentTabs } =
    useDocumentTabs(LOCAL_FILE_EDITING, docs, currentId)
  const displayedDoc = useRef(currentId)
  const [markdownInput, setMarkdownInput] = useState(true)
  const [sourceEdit, setSourceEdit] = useState<{ id: string; initial: string } | null>(null)
  const [localVideo, setLocalVideo] = useState<{ id: string; path: string }>()
  const [assetDocumentId, setAssetDocumentId] = useState<string>()
  const [publication, setPublication] = useState(loadPublicationLayout)
  const [publicationFormat, setPublicationFormat] = useState<PublicationFormat>()
  const [renameFile, setRenameFile] = useState<WorkspaceFile>()
  const [workspacePaths, setWorkspacePaths] = useState(() => new Map<string, string>())
  const workspaceNavigation = useRef(false)
  const [autoAssets, setAutoAssets] = useState(() => {
    try { return localStorage.getItem('dadealbit-auto-assets') !== 'off' } catch { return true }
  })
  const [writingFocus, setWritingFocus] = useState(false)
  const [typewriter, setTypewriter] = useState(loadTypewriterMode)
  const [goalRequest, setGoalRequest] = useState(0)
  const toggleTypewriterMode = useCallback(() => setTypewriter((enabled) => !enabled), [])
  const openWritingGoal = useCallback(() => {
    if (sidebarDrawer()) setSidebarTab(undefined)
    setGoalRequest((request) => request + 1)
  }, [])
  const [equationToolsOpen, setEquationToolsOpen] = useState(false)
  const [objectToolsOpen, setObjectToolsOpen] = useState(false)
  const [scholarTab, setScholarTab] = useState<ScholarTab | null>(null)
  const [comparison, setComparison] = useState<VersionComparison | null>(null)
  const [compareFeedback, setCompareFeedback] = useState('')
  const [exportReview, setExportReview] = useState<(ExportReview & ExportReviewRequest) | null>(null)
  const [pendingExportReview, setPendingExportReview] = useState<PendingExportReview | null>(null)
  const [reading, setReading] = useState(false)
  const [autoFadeChrome, setAutoFadeChrome] = useState(loadAutoFadeChrome)
  const [autoFadeChanged, setAutoFadeChanged] = useState(false)
  const toggleAutoFadeChrome = useCallback(() => {
    setAutoFadeChanged(true)
    setAutoFadeChrome((enabled) => !enabled)
  }, [])
  const [commandPaletteMode, setCommandPaletteMode] = useState(false)
  const [slashMatch, setSlashMatch] = useState<SlashCommandMatch | null>(null)
  const [slashChoice, setSlashChoice] = useState<{ from: number; query: string; index: number }>()
  const slashKeys = useRef<(event: KeyboardEvent, match: SlashCommandMatch) => boolean>(() => false)
  const [scratchOpen, setScratchOpen] = useState(false)
  const [academicAssistantOpen, setAcademicAssistantOpen] = useState(false)
  const closeAcademicAssistant = useCallback(() => {
    setAcademicAssistantOpen(false)
    setPetPanelHost(null)
  }, [])
  const closePet = useCallback(() => {
    pendingPetSpeak.current = null
    setPetOpen(false)
    setAcademicAssistantOpen((open) => (open && assistantTab === 'pet' ? false : open))
    document.querySelector<HTMLButtonElement>('.zh-statusbar__pet')?.focus({ preventScroll: true })
  }, [assistantTab])
  const selectAssistantTab = useCallback((tab: AssistantTab) => {
    setAssistantTab(tab)
    if (tab === 'pet') setPetOpen(true)
  }, [])
  const togglePetDrawer = useCallback(() => {
    if (academicAssistantOpen && assistantTab === 'pet') {
      closeAcademicAssistant()
      requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>('[data-pet-drawer-toggle]')?.focus({ preventScroll: true }),
      )
    } else {
      if (sidebarDrawer()) setSidebarTab(undefined)
      setPetOpen(true)
      setAssistantTab('pet')
      setAcademicAssistantOpen(true)
    }
  }, [academicAssistantOpen, assistantTab, closeAcademicAssistant])
  const [splitOpen, setSplitOpen] = useState(false)
  const [splitRatio, setSplitRatio] = useState(50)
  const exportingWord = useRef(false)

  const [title, setTitle] = useState(bootDoc.title)
  const [savedAt, setSavedAt] = useState<number | null>(bootDoc.at || null)
  const [derivationCheck, setDerivationCheckEnabled] = useState(() => {
    try { return localStorage.getItem('dadealbit-derivation-check') !== 'off' } catch { return true }
  })
  const toggleDerivationCheck = useCallback(() => setDerivationCheckEnabled((enabled) => !enabled), [])
  const [wordCount, setWordCount] = useState(0)
  const [sidebarTab, setSidebarTab] = useState<SidebarTab | undefined>(() => {
    const tab = loadSidebar()
    if (tab === 'workspace' && !LOCAL_FILE_EDITING) return undefined
    if (tab === 'zhihu' && !cloudConfig) return undefined
    return tab
  })
  const outlineOpen = sidebarTab === 'outline'
  const [libraryTemplates, setLibraryTemplates] = useState(false)
  const closeSidebar = useCallback(() => setSidebarTab(undefined), [])
  const afterSidebarNavigate = useCallback(() => { if (sidebarDrawer()) closeSidebar() }, [closeSidebar])
  const chooseSidebarTab = useCallback((tab: SidebarTab) => {
    setLibraryTemplates(false)
    if (sidebarDrawer()) setAcademicAssistantOpen(false)
    setSidebarTab(tab)
  }, [])
  const toggleSidebarTab = useCallback((tab: SidebarTab) => {
    setLibraryTemplates(false)
    setSidebarTab((current) => {
      if (current === tab) return undefined
      if (sidebarDrawer()) setAcademicAssistantOpen(false)
      return tab
    })
  }, [])
  const showTemplates = useCallback(() => {
    setLibraryTemplates(true)
    if (sidebarDrawer()) setAcademicAssistantOpen(false)
    setSidebarTab('library')
  }, [])
  useEffect(() => { saveSidebar(sidebarTab) }, [sidebarTab])
  const [outline, setOutline] = useState<OutlineItem[]>([])
  const [mathOpen, setMathOpen] = useState(false)
  const [quickMath, setQuickMath] = useState<QuickMath>()
  const [mathSeed, setMathSeed] = useState<MathSeed>({ latex: '', display: false, pos: null })
  const [plotSession, setPlotSession] = useState<PlotSession | null>(null)
  const [artworkTarget, setArtworkTarget] = useState<ArtworkTarget | null>(null)
  const [incomingArtwork, setIncomingArtwork] = useIncomingArtwork(PLOT_TOOLS)
  const [tableOpen, setTableOpen] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkText, setLinkText] = useState('')
  const [videoOpen, setVideoOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  /** 「更多 → 使用反馈」（会带上字数与使用时长，不带文档内容） */
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  /** 搜索框（工具栏「搜索」或 Ctrl+F） */
  const [searchOpen, setSearchOpen] = useState(false)
  const [zhihuOpen, setZhihuOpen] = useState(false)
  const [cardExportOpen, setCardExportOpen] = useState(false)
  const [platformCopyOpen, setPlatformCopyOpen] = useState(false)
  const [cloudFocusShare, setCloudFocusShare] = useState(false)
  const [zhihuResume, setZhihuResume] = useState<ZhihuExportTarget>()
  const [cloudAutoSave, setCloudAutoSaveState] = useState(() => loadCloudAutoSavePref())
  const setCloudAutoSave = useCallback((enabled: boolean) => {
    setCloudAutoSaveState(enabled)
    saveCloudAutoSavePref(enabled)
  }, [])
  const [typography, setTypography] = useState<Typography>(() => loadTypography())
  const [pageBackground, setPageBackground] = useState<PageBackground>(() => loadPageBackground())
  const [typographyOpen, setTypographyOpen] = useState(false)
  const [hasSelection, setHasSelection] = useState(false)
  const [selectionWordCount, setSelectionWordCount] = useState(0)
  const [droppingMd, setDroppingMd] = useState(false)
  const [scrollState, setScrollState] = useState({ progress: 0, showTop: false })
  const [saveFailed, setSaveFailed] = useState(false)
  const saveFailedRef = useRef(false)
  const [theme, setTheme] = useState<Theme>(() => loadTheme())
  const [effect, setEffect] = useState<MouseEffectSettings>(() => loadMouseEffectSettings())
  const [effectOpen, setEffectOpen] = useState(false)
  const [effectMounted, setEffectMounted] = useState(() => loadLobbyOptions().enabled)
  useEffect(() => {
    if (effectOpen || (currentId && loadWritingPresets().bindings[currentId])) setEffectMounted(true)
  }, [currentId, effectOpen])

  /* 鼠标点击特效：启动时按存下来的设置装上（默认「只显点击波纹」+ 淡蓝 + 80% 不透明度） */
  useEffect(() => {
    saveMouseEffectSettings(effect)
  }, [effect])
  const [customFonts, setCustomFonts] = useState<CustomFont[]>([])
  /**
   * 文档体检结果。
   *   math     —— 节点里**存着**坏写法的公式数（能自动修的也算进来，否则修复入口不出现）
   *   mathHard —— 自动修过之后仍然渲染不出来的（只能手动改）
   */
  const [issues, setIssues] = useState({ images: 0, math: 0, mathHard: 0, raw: 0 })
  const [issuesHidden, setIssuesHidden] = useState(false)
  /** 修复完的一句反馈（绿条，几秒后自己消失） */
  const [fixNote, setFixNote] = useState<{ text: string; effect?: ExportEffect; id: number } | null>(null)
  const noticeId = useRef(0)
  const fixNoteTimer = useRef<number | null>(null)

  /* ---------- 启动时把用户装的字体重新注册（存在 IndexedDB，关掉再打开还在） ---------- */
  useEffect(() => {
    let alive = true
    loadCustomFonts()
      .then((list) => {
        if (alive) setCustomFonts(list)
      })
      .catch(() => {
        /* 浏览器不支持 IndexedDB 时忽略：只是没有自定义字体 */
      })
    return () => {
      alive = false
    }
  }, [])

  /* ---------- 文档库写失败时的提示 ----------
     文档存在 IndexedDB 里，写它是异步的：失败要等一会儿才知道，没法靠 saveStore 的返回值同步报出来。
     所以这里订阅"写坏了/写好了"：坏了弹一次（之后靠状态栏常驻红字），好了自动恢复。 */
  useEffect(() => {
    onStoreWriteFailed(() => {
      if (saveFailedRef.current) return
      saveFailedRef.current = true
      setSaveFailed(true)
      window.alert(
        '浏览器未能保存文档。请先导出 Markdown 存档，再检查浏览器存储权限和可用空间。',
      )
    })
    onStoreWriteOk(() => {
      if (!saveFailedRef.current) return
      saveFailedRef.current = false
      setSaveFailed(false)
    })
    return () => {
      onStoreWriteFailed(null)
      onStoreWriteOk(null)
    }
  }, [])

  /* ---------- 主题：浅色 / 深色 / 跟随系统 ---------- */  useEffect(() => {
    applyTheme(theme)
    saveTheme(theme)
    // 选"跟随系统"时，系统切换要实时跟着变
    if (theme !== 'system') return
    return watchSystemTheme(() => applyTheme('system'))
  }, [theme])

  /* 深色下把"太暗的文字颜色"显示成近白色（文档里的行内 color 一个字不动，见 readableColors.ts）
     注意：必须放在 editor 创建之后调用（它要发一个空事务让 decoration 重算）—— 见下面 useDimColorFix。 */

  /* ---------- 正文字号 / 字体（作用于整篇，存 localStorage） ---------- */
  useEffect(() => {
    applyTypography(typography)
    saveTypography(typography)
  }, [typography])

  /* ---------- 纸张背景色（作用于整篇，和主题是两件事） ---------- */
  useEffect(() => {
    applyPageBackground(pageBackground)
    savePageBackground(pageBackground)
  }, [pageBackground])

  /* ---------- 文档存取 ----------
     注意：onUpdate 是编辑器创建时捕获的闭包，它调用的保存函数必须只依赖 ref，
     否则会拿着过期的 docs/currentId 去写存储，把别的文档覆盖掉。 */
  const docsRef = useRef(docs)
  const currentIdRef = useRef(currentId)
  const localFile = localFiles.get(currentId)
  const storedMarkdown = docs.find((doc) => doc.id === currentId)?.md
  const diskStatus = diskStatuses.get(currentId)

  useEffect(() => {
    if (!LOCAL_FILE_EDITING) return
    let active = true
    void loadLocalMarkdownFiles().then((stored) => {
      if (active) setLocalFiles((current) => new Map([...stored, ...current]))
    }).catch(() => {}).finally(() => {
      if (active) setLocalFilesReady(true)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!LOCAL_FILE_EDITING) return
    const checks = docs.flatMap((doc) => {
      const file = localFiles.get(doc.id)
      const checked = diskStatuses.get(doc.id)
      return file && openDocumentIds.includes(doc.id) && (checked?.file !== file || checked.md !== doc.md)
        ? [{ id: doc.id, file, md: doc.md }] : []
    })
    if (!checks.length) return
    let active = true
    void Promise.all(checks.map(async ({ id, file, md }) => {
      const hash = await markdownHash(projectImportedImages(md, true)).catch(() => undefined)
      return [id, { file, md, saved: hash === file.editorHash }] as const
    })).then((checked) => {
      if (active) setDiskStatuses((previous) => new Map([...previous, ...checked]))
    })
    return () => { active = false }
  }, [diskStatuses, docs, localFiles, openDocumentIds])

  const writeStore = useCallback((nextDocs: Doc[], nextId: string, onSaved?: (ok: boolean) => void, nextFolders?: DocFolder[]): boolean => {
    const saving = draftRevisions.current.size ? new Map(draftRevisions.current) : undefined
    const afterSave = (ok: boolean) => {
      if (ok && saving) {
        let changed = false
        for (const [id, revision] of saving) {
          if (draftRevisions.current.get(id) === revision) {
            draftRevisions.current.delete(id)
            changed = true
          }
        }
        if (changed) setPendingDraftIds(new Set(draftRevisions.current.keys()))
      }
      onSaved?.(ok)
    }
    const ok = saveStore({ docs: nextDocs, currentId: nextId, folders: nextFolders }, saving ? afterSave : onSaved)
    if (!ok) return false
    if (nextId !== currentIdRef.current) captureDocumentView(currentIdRef.current, editorRef.current)
    docsRef.current = nextDocs
    currentIdRef.current = nextId
    setDocs(nextDocs)
    setCurrentId(nextId)
    if (nextFolders) { foldersRef.current = nextFolders; setFolders(nextFolders) }
    return true
  }, [captureDocumentView])

  const withCurrentContent = useCallback((md: string, at: number) => {
    const live = editorRef.current
    if (live && !live.isDestroyed) persistDerivationIgnores(live, currentIdRef.current)
    const title = titleRef.current
    return docsRef.current.map((doc) => {
      if (doc.id !== currentIdRef.current || doc.trashedAt || (doc.title === title && doc.md === md)) return doc
      const saved = doc.versions?.[0]
      const history = (doc.title || doc.md) && (!saved || at - saved.at >= 5 * 60_000)
        ? captureDocVersion(doc, doc.at) : doc
      return { ...history, title, md, at }
    })
  }, [])

  /** 把当前编辑器内容写回当前文档并落盘 */
  const persistDraft = useCallback(
    (md?: string, exiting = false): boolean => {
      /* 要落盘的内容一律**现取**，不用 mdRef 里那份可能是旧的：
         useMarkdownEditor 现在把"整篇序列化"攒到打字停下之后才做（那是打字卡顿的根源，
         见那边的实测数据），所以 mdRef 最多可能落后 300ms。定时自动保存（scheduleSave）
         走的就是不带参数的这条调用 —— 要是读 mdRef，用户打完最后一个字就关页/刷新，
         那一下就会丢内容。现取的代价只有一次序列化，而这里本来就是低频路径。 */
      const live = editorRef.current
      const source = md ?? (live && !live.isDestroyed ? actions.getMarkdown(live) : mdRef.current)
      /* 落盘守卫（纵深防御）：写进存储的内容绝不允许带内部标记字符 ——
         真出过一次事故（onUpdate 交来未收尾的序列化结果，崩溃后重开正文全是 □）。
         源头已修（useMarkdownEditor.onUpdate 现在交收尾版），这里是最后一道闸：
         正常内容第一行就原样返回，不花钱。 */
      const value = stripLeakedMarks(source, '自动保存')
      const at = Date.now()
      const next = withCurrentContent(value, at)
      const bytes = storeBytes({ docs: next, currentId: currentIdRef.current })
      const draftId = currentIdRef.current
      const preserved = !exiting || preserveDraftsOnExit(next, draftId)
      if (!writeStore(next, draftId, (ok) => {
        if (ok && currentIdRef.current === draftId) setSavedAt(at)
      })) {
        // 只弹一次，之后靠状态栏的常驻提醒（否则每打几个字就弹一次，没法用）
        if (!saveFailedRef.current) {
          saveFailedRef.current = true
          setSaveFailed(true)
          const tooBig = bytes > 4.5 * 1024 * 1024
          if (!exiting) window.alert(
            tooBig
              ? '保存失败：浏览器存储写不进去了（可能是磁盘空间不够，或者浏览器被设成不保存数据）。建议先「保存 .md」把这篇导出，再删掉一些大图片。'
              : '保存失败：浏览器存储不可用（可能是隐私模式或存储被禁用）。建议用「保存 .md」保存到文件。',
          )
        }
        return false
      }
      if (saveFailedRef.current) {
        saveFailedRef.current = false
        setSaveFailed(false)
      }
      return preserved
    },
    [withCurrentContent, writeStore],
  )

  const scheduleSave = useCallback(() => {
    if (LOCAL_FILE_EDITING) {
      const id = currentIdRef.current
      const firstPending = !draftRevisions.current.has(id)
      draftRevisions.current.set(id, ++draftRevision.current)
      if (firstPending) setPendingDraftIds(new Set(draftRevisions.current.keys()))
    }
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => persistDraft(), SAVE_DELAY_MS)
  }, [persistDraft])

  /* ---------- 文档体检：图片打不开 / 公式渲染不出来 ---------- */
  const flash = useCallback((text: string, effect?: ExportEffect) => {
    setFixNote({ text, effect, id: ++noticeId.current })
    if (fixNoteTimer.current !== null) window.clearTimeout(fixNoteTimer.current)
    fixNoteTimer.current = window.setTimeout(() => setFixNote(null), 9000)
  }, [])
  const draftBackup = useDraftBackup(docs.some((doc) => doc.title || (doc.md && doc.md !== DEMO_MD)), savedAt, flash)

  const openArtwork = useCallback((position?: number) => {
    const instance = editorRef.current
    if (!instance?.isEditable || instance.isDestroyed) return
    const { doc, selection } = instance.state
    const image = position === undefined ? null : doc.nodeAt(position)
    const project = image?.type.name === 'image' ? readArtworkProject(image.attrs.artworkProject) : undefined
    if (position !== undefined && !project) return
    setArtworkTarget({ id: currentIdRef.current, document: doc, position: position ?? selection.to, project })
  }, [])

  const closeArtwork = useCallback(() => setArtworkTarget(null), [])

  const applyArtwork = useCallback(({ png, alt, project }: ArtworkImage) => {
    if (isDocStoreLoading()) return '文档库仍在加载，请稍后重试。'
    const instance = editorRef.current
    if (!instance?.isEditable || instance.isDestroyed) return '当前稿件无法编辑。'
    if (artworkTarget && (currentIdRef.current !== artworkTarget.id || instance.state.doc !== artworkTarget.document)) {
      return '正文已在后台更新。请保留或导出这张图，再重新选择插入位置。'
    }
    const position = artworkTarget?.position ?? instance.state.selection.to
    if (artworkTarget?.project) {
      const image = instance.state.doc.nodeAt(position)
      if (!image || image.type.name !== 'image' || !project) return '无法更新原有配图。'
      instance.view.dispatch(instance.state.tr.setNodeMarkup(position, undefined, {
        ...image.attrs, src: png, artworkProject: project,
      }))
    } else {
      const inserted = instance.commands.insertContentAt(position, {
        type: 'image', attrs: { src: png, alt, align: 'center', artworkProject: project ?? null },
      })
      if (!inserted) return '当前位置无法插入图片。'
    }
    setArtworkTarget(null)
    setIncomingArtwork(null)
    flash(artworkTarget?.project ? '稿件里的配图已更新。' : '图片转公式配图已插入。')
    requestAnimationFrame(() => {
      if (!instance.isDestroyed) instance.commands.focus()
    })
  }, [artworkTarget, flash, setIncomingArtwork])

  const openPlot = useCallback((at?: number) => {
    const editor = editorRef.current
    if (!editor?.isEditable || editor.isDestroyed) return
    const { doc, selection } = editor.state
    const image = at === undefined ? null : doc.nodeAt(at)
    const initialState = image?.type.name === 'image' ? String(image.attrs.plotState || '') : ''
    if (at !== undefined && !initialState) return
    setPlotSession({
      id: currentIdRef.current,
      document: doc,
      from: at ?? (selection instanceof NodeSelection ? selection.to : selection.from),
      to: at ?? selection.to,
      initialState: initialState || null,
    })
  }, [])

  const validMathTarget = useCallback((guard: MathEditGuard) => {
    const instance = editorRef.current
    return instance === guard.editor && !instance.isDestroyed && instance.isEditable &&
      currentIdRef.current === guard.documentId && instance.state.doc === guard.doc &&
      instance.state.doc.nodeAt(guard.pos) === guard.node
  }, [])

  const applyGuardedMath = useCallback((guard: MathEditGuard, latex: string, display: boolean) => {
    if (!validMathTarget(guard)) {
      flash('原公式已变化，请从正文重新打开。')
      return false
    }
    const changed = guard.editor.chain().command(({ tr }) => { closeHistory(tr); return true })
      .updateMathAt(guard.pos, latex, display).run()
    if (changed) scheduleSave()
    return changed
  }, [flash, scheduleSave, validMathTarget])

  const plotMath = useCallback((latex: string, display: boolean, caret?: number) => {
    const instance = editorRef.current
    const pos = mathSeed.pos
    if (!PLOT_TOOLS || !instance?.isEditable || instance.isDestroyed || pos === null) return
    if (mathSeed.guard && !validMathTarget(mathSeed.guard)) { flash('原公式已变化，请从正文重新打开。'); return }
    const { doc } = instance.state
    const formula = doc.nodeAt(pos)
    if (!formula || !['mathInline', 'mathBlock'].includes(formula.type.name)) return
    const insertion = formula.isInline ? doc.resolve(pos).after() : pos + formula.nodeSize
    const { core } = equationMarkup(latex)
    const tag = manualEquationTag(core)
    const expression = tag ? core.slice(0, tag.from) + core.slice(tag.to) : core
    setPlotSession({
      id: currentIdRef.current, document: doc,
      from: insertion, to: insertion, initialState: null,
      expression: expandDocumentMacros(expression, documentMacros(doc).macros).latex.trim(),
      formula: { pos, latex, display, caret, guard: mathSeed.guard },
    })
    setMathOpen(false)
  }, [flash, mathSeed.guard, mathSeed.pos, validMathTarget])

  const closePlot = useCallback(() => {
    const source = plotSession?.formula
    if (source && plotSession.id === currentIdRef.current) {
      const original = plotSession.document.nodeAt(source.pos)
      const doc = editorRef.current?.state.doc
      const current = doc && source.pos < doc.content.size ? doc.nodeAt(source.pos) : null
      setMathSeed({ ...source, pos: current === original ? source.pos : null })
      setMathOpen(true)
    }
    setPlotSession(null)
  }, [plotSession])

  const applyPlot = useCallback(({ png, state }: SavedPlot) => {
    const editor = editorRef.current
    if (!plotSession || !editor?.isEditable || editor.isDestroyed ||
        currentIdRef.current !== plotSession.id || editor.state.doc !== plotSession.document) {
      return '正文已在后台更新。请关闭绘图窗口后重新打开。'
    }
    const { from, to, initialState, formula } = plotSession
    if (initialState) {
      const image = editor.state.doc.nodeAt(from)
      if (!image || image.type.name !== 'image' || image.attrs.plotState !== initialState) return '找不到原来的图形。'
      editor.view.dispatch(editor.state.tr.setNodeMarkup(from, undefined, { ...image.attrs, src: png, plotState: state }))
    } else {
      const image = {
        type: 'image', attrs: { src: png, alt: '坐标图', align: 'center', plotState: state },
      }
      const inserted = editor.commands.command(({ tr, commands }) => {
        let insertion = from
        if (formula) {
          const original = tr.doc.nodeAt(formula.pos)
          const wasBlock = original?.type.name === 'mathBlock'
          if (original?.attrs.latex !== formula.latex || wasBlock !== formula.display) {
            if (!commands.updateMathAt(formula.pos, formula.latex, formula.display)) return false
            insertion = tr.mapping.map(from)
            // 行间公式并入另一段后，把图放在合并后的段落后面。
            if (wasBlock && !formula.display && tr.selection.$from.parent.isTextblock) {
              insertion = tr.selection.$from.after()
            }
          }
        }
        const inserted = commands.insertContentAt(formula ? insertion : { from, to }, image)
        if (!inserted) tr.setMeta('preventDispatch', true)
        return inserted
      })
      if (!inserted) return '当前位置无法插入图形。请选择正文位置后重试。'
    }
    setPlotSession(null)
    flash(initialState ? '已更新正文里的图形。' : '已插入图形。双击可继续编辑。')
  }, [flash, plotSession])

  useEffect(() => {
    if (!LOCAL_FILE_EDITING) return
    onStoreConflict((copies) => {
      const added = copies.filter((copy) => !docsRef.current.some((doc) => doc.id === copy.id))
      if (!added.length) return
      docsRef.current = [...added, ...docsRef.current]
      setDocs(docsRef.current)
      flash(added.length === 1
        ? `检测到其他标签页的修改，已在文档列表保留「${added[0].title}」。`
        : `检测到其他标签页的修改，已在文档列表保留 ${added.length} 篇冲突副本。`)
    })
    return () => onStoreConflict(null)
  }, [flash])

  const snapshotDocuments = useCallback(() => {
    if (isDocStoreLoading()) throw new Error('文档库仍在加载，请稍后重试。')
    const ed = editorRef.current
    const md = ed?.isInitialized && !ed.isDestroyed ? actions.getMarkdown(ed) : mdRef.current
    return withCurrentContent(md, Date.now())
  }, [withCurrentContent])

  const snapshotCurrentDocument = useCallback(() => {
    const doc = snapshotDocuments().find(({ id }) => id === currentIdRef.current)
    if (!doc || doc.trashedAt) throw new Error('请先打开要保存的文档。')
    return doc
  }, [snapshotDocuments])

  const updateFolderMetadata = useCallback(async () => {
    const library = await refreshDocumentFolders().catch(() => undefined)
    if (!library) return
    foldersRef.current = library.folders ?? []
    setFolders(foldersRef.current)
    docsRef.current = library.docs
    setDocs(library.docs)
    setFolderFilter((id) => id && !foldersRef.current.some((folder) => folder.id === id) ? '' : id)
  }, [])

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === FOLDERS_KEY && event.storageArea === localStorage) void updateFolderMetadata()
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [updateFolderMetadata])

  const writeFolders = useCallback((nextDocs: Doc[], nextFolders: DocFolder[]) =>
    writeStore(nextDocs, currentIdRef.current, (saved) => { if (saved) void updateFolderMetadata() }, nextFolders),
  [updateFolderMetadata, writeStore])

  const saveFolder = useCallback((name: string, color: FolderColor, id?: string) => {
    const previous = foldersRef.current
    if (isDocStoreLoading() || previous.some((folder) => folder.id !== id && folderNameKey(folder.name) === folderNameKey(name))) return
    const existing = previous.find((folder) => folder.id === id)
    if (id && !existing) return
    const folder = existing ? { ...existing, name, color } : { id: newId(), name, color, createdAt: Date.now(),
      order: Math.max(-1, ...previous.map((item) => item.order)) + 1 }
    const next = existing ? previous.map((item) => item.id === folder.id ? folder : item) : [...previous, folder]
    if (writeFolders(snapshotDocuments(), next)) return folder.id
    flash('文件夹保存失败。请检查浏览器存储。')
  }, [flash, snapshotDocuments, writeFolders])

  const removeFolder = useCallback((id: string) => {
    if (isDocStoreLoading() || !foldersRef.current.some((folder) => folder.id === id)) return false
    const next = snapshotDocuments().map((doc) => doc.folderId === id ? { ...doc, folderId: undefined,
      at: doc.cloudSync ? Date.now() : doc.at } : doc)
    const ok = writeFolders(next, foldersRef.current.filter((folder) => folder.id !== id))
    flash(ok ? '文件夹已删除，文档保留在未分类。' : '无法删除文件夹。请检查浏览器存储。')
    return ok
  }, [flash, snapshotDocuments, writeFolders])

  const moveDocument = useCallback((id: string, folderId?: string) => {
    if (isDocStoreLoading() || (folderId && !foldersRef.current.some((folder) => folder.id === folderId))) return
    const doc = docsRef.current.find((item) => item.id === id && !item.trashedAt)
    if (!doc || doc.folderId === folderId) return
    const next = snapshotDocuments().map((item) => item.id === id ? { ...item, folderId,
      at: item.cloudSync ? Date.now() : item.at } : item)
    if (!writeStore(next, currentIdRef.current)) flash('移动失败。请检查浏览器存储。')
  }, [flash, snapshotDocuments, writeStore])

  const linkCloudDocument = useCallback(async (source: Doc, link: CloudDocumentBinding) => {
    const snapshot = snapshotDocuments()
    const current = snapshot.find((doc) => doc.id === source.id)
    if (!current || current.trashedAt || current.cloudSync !== source.cloudSync) return false
    const sameContent = current.title === source.title && current.md === source.md && current.folderId === source.folderId &&
      current.numberEquations === source.numberEquations && current.exportContents === source.exportContents
    const docs = snapshot.map((doc) => doc.id === source.id ? {
      ...doc, cloudSync: { ...link, localAt: sameContent ? current.at : -1 },
    } : doc)
    return new Promise<boolean>((resolve) => {
      if (!writeStore(docs, currentIdRef.current, resolve)) resolve(false)
    })
  }, [snapshotDocuments, writeStore])

  const backupDocuments = useCallback(() => {
    const docs = snapshotDocuments()
    const now = new Date()
    const day = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
    actions.downloadText('Dadealbit-文档备份-' + day + '.json', serializeDocumentBackup(docs, foldersRef.current), 'application/json;charset=utf-8')
    draftBackup.markBackup()
    flash('已导出 ' + docs.length + ' 篇文档，包含历史版本和回收站。', docs.length > 1 ? 'batch' : 'export')
  }, [draftBackup.markBackup, flash, snapshotDocuments])

  const saveBeforeFolderBackup = useCallback(async () => {
    const docs = snapshotDocuments()
    await new Promise<void>((resolve, reject) => {
      const failed = () => reject(new Error('草稿尚未保存，无法生成文件夹备份。'))
      if (!writeStore(docs, currentIdRef.current, (saved) => saved ? resolve() : failed())) failed()
    })
  }, [snapshotDocuments, writeStore])

  const restoreDocuments = useCallback(async (file: File) => {
    const incoming = parseDocumentBackup(await file.text())
    if (!incoming.docs.length && !incoming.folders.length) return '备份文件不包含文档或文件夹。'
    const snapshot = snapshotDocuments()
    const existingFolders = foldersRef.current
    const { added, updated, skipped, folders } = mergeDocumentBackup(snapshot, existingFolders, incoming)
    // 重试时也排一次保存，让存储层重试上次未能写入的文档。
    const saved = await new Promise<boolean>((resolve) => {
      if (!writeStore([...added, ...snapshot.map((doc) => updated.get(doc.id) ?? doc)], currentIdRef.current, resolve, folders)) resolve(false)
    })
    if (!saved) throw new Error('备份未能保存到浏览器。请保留原文件，稍后重试。')
    const results = []
    if (added.length) results.push('已恢复 ' + added.length + ' 篇')
    if (updated.size) results.push('已合并 ' + updated.size + ' 篇文档的历史或分类')
    if (folders.length > existingFolders.length) results.push('已恢复 ' + (folders.length - existingFolders.length) + ' 个文件夹')
    if (!results.length) return '备份中的文档已存在。'
    if (skipped) results.push('跳过 ' + skipped + ' 篇相同文档')
    return results.join('，') + '。'
  }, [snapshotDocuments, writeStore])

  const scanIssues = useCallback(() => {
    const ed = editorRef.current
    if (!ed || ed.isDestroyed) return
    const math = actions.scanMathIssues(ed)
    setIssues({
      images: actions.collectBrokenImages(ed).length,
      /* math = "需要修的"（存着就坏）；mathHard = "自动修不了的"（只能手动改） */
      math: math.stored,
      mathHard: math.unfixable,
      raw: actions.countRawMath(ed),
    })
  }, [])

  /**
   * 「更多 → 检查图片与公式」会修公式，并提示需要找回的图片。
   *
   * 名字里有"就修"，那就**真的修** —— 以前这一步只 count 不 repair，
   * 而 count 报的又是"修过之后还坏不坏"，于是永远显示 0、点了也什么都不变。
   * 现在：先把能自动修的修掉（并存盘），再报剩下真正修不了的。
   */
  const checkDocument = useCallback(() => {
    const ed = editorRef.current
    if (!ed) return
    /* 整段包进 withDiag：会记下"这次操作前后公式摘要"，用户下次说"点完就坏"就有据可查 */
    const { fixedMath, fixedRaw, images, math } = withDiag(ed, '检查图片与公式', () => {
      const fm = actions.repairAllMath(ed)
      const fr = actions.convertRawMath(ed)
      return {
        fixedMath: fm,
        fixedRaw: fr,
        images: actions.collectBrokenImages(ed).length,
        math: actions.scanMathIssues(ed),
      }
    })
    setIssues({ images, math: math.stored, mathHard: math.unfixable, raw: actions.countRawMath(ed) })
    setIssuesHidden(false)
    if (fixedMath || fixedRaw) scheduleSave()

    const parts: string[] = []
    if (fixedMath) parts.push(`已修复 ${fixedMath} 个公式`)
    if (fixedRaw) parts.push(`已将 ${fixedRaw} 处文本转换为公式`)
    if (math.unfixable) parts.push(`${math.unfixable} 个公式需要手动编辑`)
    if (images && !parts.length) {
      if (fixNoteTimer.current !== null) window.clearTimeout(fixNoteTimer.current)
      setFixNote(null)
    } else {
      if (images) parts.push(`${images} 张图片需要重新导入`)
      flash(parts.length ? parts.join('。') + '。' : '检查完成。未发现图片或公式问题。')
    }
  }, [flash, scheduleSave])

  /**
   * 「更多 → 导出公式诊断」：把出问题的现场存成文件，发给作者就能精确定位。
   *
   * 为什么要有这个入口：用户报过三次"公式坏了"，我每次都拿不到坏样本，
   * 只能靠推理 —— 而**没有数据的推理只会产出"合理的错误"**。
   */
  const exportMathDiag = useCallback(() => {
    const ed = editorRef.current
    const r = downloadFormulaDiag(ed)
    flash(
      `诊断已导出（${r.formulas} 个公式、${r.events} 条操作记录）—— 把下载到的 .json 发给作者即可 ✅`,
    )
  }, [flash])

  /** 选导出文件夹（或直接选图片）把打不开的图片嵌进文档 */
  const repairImages = useCallback(
    (fromFolder: boolean, done?: () => void) => {
      const id = currentIdRef.current
      actions.pickFiles({ accept: 'image/*', multiple: true, directory: fromFolder }, async (files) => {
        const ed = editorRef.current
        if (!ed || currentIdRef.current !== id) {
          done?.()
          return
        }
        // 这段是异步的（要读文件、压缩），出错不能让界面停在"什么也没发生"
        let r: Awaited<ReturnType<typeof actions.embedImages>>
        try {
          r = await actions.embedImages(ed, files, localFiles.has(id), () => currentIdRef.current === id)
        } catch (e) {
          flash('无法读取图片：' + String(e).slice(0, 80))
          done?.()
          return
        }
        if (currentIdRef.current !== id) return
        const left = actions.collectBrokenImages(ed).length
        setIssues((v) => ({ ...v, images: left }))
        if (r.fixed) {
          scheduleSave()
          flash(
            `已把 ${r.fixed} 张图片嵌进文档 ✅` +
              (left ? `，还有 ${left} 张没找到（${r.missing.slice(0, 3).join('、')}）` : ''),
          )
        } else if (r.missing.length) {
          flash('所选文件不包含待修复的图片。请选择包含 assets 的导出文件夹。')
        } else {
          flash('当前文档无待修复的图片。')
        }
        // 修完（或没修成）都通知一声：知乎面板要重新体检，才知道现在能不能传
        done?.()
      })
    },
    [flash, localFiles, scheduleSave],
  )

  /** 把写法坏了的公式一次性修好 */
  const fixMath = useCallback(() => {
    const ed = editorRef.current
    if (!ed) return
    /* withDiag：记下"修之前 / 修之后"的公式摘要 —— 万一修复反而改坏了，诊断包里看得见 */
    const { fixed, left } = withDiag(ed, '一键修复公式', () => {
      const f = actions.repairAllMath(ed)
      return { fixed: f, left: actions.scanMathIssues(ed) }
    })
    setIssues((v) => ({ ...v, math: left.stored, mathHard: left.unfixable }))
    if (fixed) {
      scheduleSave()
      flash(`已修复 ${fixed} 个公式。` + (left.unfixable ? `${left.unfixable} 个公式仍需手动编辑。` : ''))
    } else {
      flash('无法自动修复公式。请编辑标记的公式。')
    }
  }, [flash, scheduleSave])

  /** 把正文里"还是原文的 $…$"换成真正的公式（粘贴网页内容后常见） */
  const fixRawMath = useCallback(() => {
    const ed = editorRef.current
    if (!ed) return
    const fixed = actions.convertRawMath(ed)
    scanIssues()
    if (fixed) {
      scheduleSave()
      flash(`已将 ${fixed} 处文本转换为公式。`)
    } else {
      flash('未找到可转换的公式。')
    }
  }, [flash, scanIssues, scheduleSave])

  /** 切换文档：先把当前这篇存下来，再载入目标 */
  const switchDoc = useCallback(
    (id: string): boolean => {
      if (id === currentIdRef.current) return true
      const ed = editorRef.current
      const currentMd = ed ? actions.getMarkdown(ed) : mdRef.current
      const nextDocs = withCurrentContent(currentMd, Date.now())
      const target = nextDocs.find((d) => d.id === id)
      if (!target || target.trashedAt) return false
      if (!writeStore(nextDocs, id)) {
        window.alert('切换失败：浏览器无法保存文档，请检查可用存储空间。')
        return false
      }
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      titleRef.current = target.title
      setTitle(target.title)
      mdRef.current = target.md
      setSavedAt(target.at)
      if (LOCAL_FILE_EDITING) setIssuesHidden(false)
      if (ed) {
        actions.setMarkdown(ed, target.md)
        scanIssues()
      }
      return true
    },
    [scanIssues, withCurrentContent, writeStore],
  )

  const unlinkCloudDocument = useCallback((remoteDocId: string, userId: string) => {
    const snapshot = snapshotDocuments()
    let changed = false
    const next = snapshot.map((doc) => {
      if (doc.cloudSync?.userId === userId && doc.cloudSync.documentId === remoteDocId) {
        changed = true
        const copy = { ...doc }
        delete copy.cloudSync
        return copy
      }
      return doc
    })
    if (changed) writeStore(next, currentIdRef.current)
    setCloudSaveStatus((prev) => {
      if (!prev) return prev
      const affected = snapshot.some((doc) =>
        doc.id === prev.id && doc.cloudSync?.userId === userId && doc.cloudSync.documentId === remoteDocId)
      return affected ? undefined : prev
    })
  }, [snapshotDocuments, writeStore])

  const openCloudDocument = useCallback(({ folder, ...remote }: RemoteDocument) => {
    const snapshot = snapshotDocuments()
    const link = remote.cloudSync
    const local = snapshot.find((doc) => !doc.trashedAt && doc.cloudSync && link &&
      doc.cloudSync.userId === link.userId && doc.cloudSync.documentId === link.documentId &&
      doc.cloudSync.revision === link.revision)
    if (local) {
      if (!switchDoc(local.id)) throw new Error('无法打开本机草稿。')
      return
    }
    const folders = foldersRef.current
    const existing = folders.find(item => item.id === remote.folderId) ??
      (folder && folders.find(item => folderNameKey(item.name) === folderNameKey(folder.name)))
    const nextFolders = folder && !existing ? [...folders, { ...folder, createdAt: Date.now(),
      order: Math.max(-1, ...folders.map(item => item.order)) + 1 }] : undefined
    const fresh = { ...createDoc(), ...remote, folderId: existing?.id ?? remote.folderId }
    if (!writeStore([fresh, ...snapshot], fresh.id, undefined, nextFolders)) throw new Error('无法在本机保存云端草稿。')
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    titleRef.current = fresh.title
    setTitle(fresh.title)
    mdRef.current = fresh.md
    setSavedAt(fresh.at)
    setIssuesHidden(false)
    const editor = editorRef.current
    if (editor) {
      actions.setMarkdown(editor, fresh.md)
      scanIssues()
    }
  }, [scanIssues, snapshotDocuments, switchDoc, writeStore])

  const closeDocumentTab = useCallback((id: string) => {
    const index = openDocumentIds.indexOf(id)
    if (index < 0 || openDocumentIds.length < 2) return
    if (id === currentIdRef.current && !switchDoc(openDocumentIds[index + 1] ?? openDocumentIds[index - 1])) return
    closeDocumentView(id)
  }, [closeDocumentView, openDocumentIds, switchDoc])

  const closeOtherDocumentTabs = useCallback((keepId: string) => {
    const others = openDocumentIds.filter((id) => id !== keepId)
    if (!others.length) return
    if (currentIdRef.current !== keepId && !switchDoc(keepId)) return
    closeDocumentViews(others)
  }, [closeDocumentViews, openDocumentIds, switchDoc])

  const closeRightDocumentTabs = useCallback((id: string) => {
    const index = openDocumentIds.indexOf(id)
    if (index < 0) return
    const rightIds = openDocumentIds.slice(index + 1)
    if (!rightIds.length) return
    if (rightIds.includes(currentIdRef.current) && !switchDoc(id)) return
    closeDocumentViews(rightIds)
  }, [closeDocumentViews, openDocumentIds, switchDoc])

  /** 新建一篇空文档并切过去（示例内容只留给第一次打开时的第一篇） */
  const createDraft = useCallback((name: string, folderId?: string) => {
    const ed = editorRef.current
    const currentMd = ed ? actions.getMarkdown(ed) : mdRef.current
    const saved = withCurrentContent(currentMd, Date.now())
    const fresh = { ...createDoc(name, ''), folderId }
    if (!writeStore([fresh, ...saved], fresh.id)) {
      window.alert('新建失败：浏览器无法保存文档，请检查可用存储空间。')
      return false
    }
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    titleRef.current = fresh.title
    setTitle(fresh.title)
    mdRef.current = ''
    setSavedAt(fresh.at)
    if (ed) {
      actions.setMarkdown(ed, '')
      scanIssues()
    }
    requestAnimationFrame(() => {
      if (currentIdRef.current === fresh.id) editorRef.current?.commands.focus('start')
    })
    return true
  }, [scanIssues, withCurrentContent, writeStore])

  const selectedDraftFolder = sidebarTab === 'library' && folderFilter && folders.some(({ id }) => id === folderFilter)
    ? folderFilter : undefined
  const createDocument = useCallback(() => createDraft('', selectedDraftFolder), [createDraft, selectedDraftFolder])

  const duplicateDocument = useCallback((id: string) => {
    if (isDocStoreLoading()) { flash('文档库正在加载。请稍后重试。'); return false }
    const snapshot = snapshotDocuments()
    const source = snapshot.find((doc) => doc.id === id && !doc.trashedAt)
    if (!source) return false
    const baseName = source.title.trim() || docLabel(source)
    const copyTitle = `${baseName}（副本）`
    const fresh: Doc = { ...createDoc(copyTitle, source.md), folderId: source.folderId }
    if (!writeStore([fresh, ...snapshot], fresh.id)) {
      flash('复制失败：浏览器无法保存文档，请检查可用存储空间。')
      return false
    }
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    titleRef.current = fresh.title
    setTitle(fresh.title)
    mdRef.current = fresh.md
    setSavedAt(fresh.at)
    const ed = editorRef.current
    if (ed) {
      actions.setMarkdown(ed, fresh.md)
      scanIssues()
    }
    flash(`已创建副本「${fresh.title}」`)
    return true
  }, [flash, scanIssues, snapshotDocuments, writeStore])

  const applyArtworkToDraft = useCallback((artwork: ArtworkImage, targetId: string) => {
    if (isDocStoreLoading()) return '文档库仍在加载，请稍后重试。'
    const instance = editorRef.current
    if (!instance?.isEditable || instance.isDestroyed) return '当前稿件无法编辑。'
    if (targetId !== currentIdRef.current) {
      if (!(targetId ? switchDoc(targetId) : createDocument())) return '无法打开目标稿件。'
      instance.commands.focus('end')
    }
    return applyArtwork(artwork)
  }, [applyArtwork, createDocument, switchDoc])

  /** 回收站与文档保存在同一条记录中，移动和恢复都只需要一次写入。 */
  const deleteDocument = useCallback(
    (id: string) => {
      if (isDocStoreLoading()) { flash('文档库正在加载。请稍后重试。'); return false }
      const wasCurrent = id === currentIdRef.current
      const snapshot = snapshotDocuments()
      if (!snapshot.some((doc) => doc.id === id && !doc.trashedAt)) return false
      const target = snapshot.find((doc) => doc.id !== id && !doc.trashedAt) ?? createDoc()
      const nextDocs = snapshot.map((doc) => doc.id === id ? { ...doc, trashedAt: Date.now() } : doc)
      if (wasCurrent && !nextDocs.some((doc) => doc.id === target.id)) nextDocs.unshift(target)
      const nextId = wasCurrent ? target.id : currentIdRef.current
      if (!writeStore(nextDocs, nextId)) {
        flash('无法移入回收站。请检查浏览器存储。')
        return false
      }
      closeDocumentView(id)
      if (wasCurrent) {
        if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
        titleRef.current = target.title
        setTitle(target.title)
        mdRef.current = target.md
        setSavedAt(target.at)
        const ed = editorRef.current
        if (ed) {
          actions.setMarkdown(ed, target.md)
          scanIssues()
        }
      }
      return true
    },
    [closeDocumentView, flash, scanIssues, snapshotDocuments, writeStore],
  )

  const restoreTrashedDocument = useCallback((id: string) => {
    if (isDocStoreLoading()) return { ok: false, text: '文档库正在加载。请稍后重试。' }
    const snapshot = snapshotDocuments()
    if (!snapshot.some((doc) => doc.id === id && doc.trashedAt)) return { ok: false, text: '回收站里没有这篇文档。' }
    const next = snapshot.map((doc) => doc.id === id ? { ...doc, trashedAt: undefined,
      folderId: foldersRef.current.some((folder) => folder.id === doc.folderId) ? doc.folderId : undefined } : doc)
    const ok = writeStore(next, currentIdRef.current)
    return { ok, text: ok ? '文档已恢复。' : '恢复失败。请检查浏览器存储。' }
  }, [snapshotDocuments, writeStore])

  const purgeTrashedDocument = useCallback((id: string) => {
    if (isDocStoreLoading()) return { ok: false, text: '文档库正在加载。请稍后重试。' }
    const snapshot = snapshotDocuments()
    if (!snapshot.some((doc) => doc.id === id && doc.trashedAt)) return { ok: false, text: '回收站里没有这篇文档。' }
    const next = snapshot.filter((doc) => doc.id !== id)
    const ok = writeStore(next, currentIdRef.current)
    return { ok, text: ok ? '已彻底删除文档。' : '彻底删除失败。请检查浏览器存储。' }
  }, [snapshotDocuments, writeStore])

  const emptyTrashDocuments = useCallback(() => {
    if (isDocStoreLoading()) return { ok: false, text: '文档库正在加载。请稍后重试。' }
    const snapshot = snapshotDocuments()
    const count = snapshot.filter((doc) => doc.trashedAt).length
    if (!count) return { ok: true, text: '回收站已为空。' }
    const next = snapshot.filter((doc) => !doc.trashedAt)
    const ok = writeStore(next, currentIdRef.current)
    return { ok, text: ok ? `已清空回收站（共 ${count} 篇）。` : '清空回收站失败。请检查浏览器存储。' }
  }, [snapshotDocuments, writeStore])

  const saveVersion = useCallback(() => {
    if (isDocStoreLoading()) return '文档库正在加载。请稍后重试。'
    const snapshot = snapshotDocuments()
    const current = snapshot.find((doc) => doc.id === currentIdRef.current)
    if (!current || (!current.title && !current.md)) return '当前文档没有可保存的内容。'
    const versioned = captureDocVersion(current)
    if (versioned === current) return '当前内容已在版本历史中。'
    const next = snapshot.map((doc) => doc.id === current.id ? versioned : doc)
    return writeStore(next, current.id) ? '已保存版本。' : '版本保存失败。请检查浏览器存储。'
  }, [snapshotDocuments, writeStore])

  const restoreVersion = useCallback((version: DocVersion) => {
    if (isDocStoreLoading()) return '文档库正在加载。请稍后重试。'
    const snapshot = snapshotDocuments()
    const current = snapshot.find((doc) => doc.id === currentIdRef.current)
    if (!current?.versions?.includes(version)) return '版本已不可用。'
    if (current.title === version.title && current.md === version.md) return '该版本与当前内容相同。'
    const restored = { ...captureDocVersion(current), title: version.title, md: version.md, at: Date.now() }
    if (!writeStore(snapshot.map((doc) => doc.id === current.id ? restored : doc), current.id)) {
      return '恢复失败。请检查浏览器存储。'
    }
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    titleRef.current = restored.title
    mdRef.current = restored.md
    setTitle(restored.title)
    setSavedAt(restored.at)
    const ed = editorRef.current
    if (ed) {
      actions.setMarkdown(ed, restored.md)
      scanIssues()
    }
    return '已恢复版本。恢复前的内容已保留在历史中。'
  }, [scanIssues, snapshotDocuments, writeStore])

  const compareVersion = (version: DocVersion) => {
    const current = snapshotDocuments().find((doc) => doc.id === currentIdRef.current)
    if (!current) return
    setCompareFeedback('')
    setComparison({ id: current.id, version, title: current.title, md: current.md })
    closeSidebar()
  }

  const restoreVersionChange = (change: VersionChange | 'title') => {
    if (!comparison || isDocStoreLoading()) return
    const snapshot = snapshotDocuments()
    const current = snapshot.find((doc) => doc.id === currentIdRef.current)
    if (!current || current.id !== comparison.id || current.title !== comparison.title || current.md !== comparison.md) {
      setCompareFeedback('当前文档已更新。请重新打开版本对比。')
      return
    }
    const title = change === 'title' ? comparison.version.title : current.title
    const md = change === 'title' ? current.md : current.md.slice(0, change.start) + change.oldText + current.md.slice(change.end)
    const next = { ...captureDocVersion(current), title, md, at: Date.now() }
    if (!writeStore(snapshot.map((doc) => doc.id === current.id ? next : doc), current.id)) {
      setCompareFeedback('无法保存恢复结果。请检查浏览器存储。')
      return
    }
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    titleRef.current = title
    mdRef.current = md
    setTitle(title)
    setSavedAt(next.at)
    const instance = editorRef.current
    if (instance && change !== 'title') {
      actions.setMarkdown(instance, md, true)
      scanIssues()
    }
    setComparison({ ...comparison, title, md: instance ? actions.getMarkdown(instance) : md })
    setCompareFeedback('已恢复选中的内容。恢复前的内容保存在版本历史中。')
  }

  const activeDocs = useMemo(() => docs.filter((doc) => !doc.trashedAt), [docs])

  const refreshDerived = useCallback((ed: Editor) => {
    const storage = ed.storage as unknown as { characterCount?: { characters: () => number } }
    setWordCount(storage.characterCount?.characters?.() ?? 0)
    if (!LOCAL_FILE_EDITING) setOutline(actions.getOutline(ed))
  }, [])

  useEffect(() => {
    // 数据库迟到时，先现取正文和标题，包含还没触发自动保存的输入。
    onStoreReloaded((store, live) => {
      const target = store.docs.find((doc) => doc.id === store.currentId)
      if (!target) return
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      if (target.id !== currentIdRef.current) captureDocumentView(currentIdRef.current, editorRef.current)
      docsRef.current = store.docs
      foldersRef.current = store.folders ?? []
      setFolders(foldersRef.current)
      currentIdRef.current = target.id
      setDocs(store.docs)
      setCurrentId(target.id)
      mdRef.current = target.md
      titleRef.current = target.title
      setTitle(target.title)
      setSavedAt(target.at)
      const ed = editorRef.current
      if (ed && !ed.isDestroyed && (live?.id !== target.id || live.md !== target.md)) {
        actions.setMarkdown(ed, target.md)
        refreshDerived(ed)
        scanIssues()
      }
    }, () => {
      const id = currentIdRef.current
      const doc = docsRef.current.find((item) => item.id === id)
      if (!doc) return
      const ed = editorRef.current
      const md = ed?.isInitialized && !ed.isDestroyed ? actions.getMarkdown(ed) : mdRef.current
      const title = titleRef.current
      return md === doc.md && title === doc.title ? doc : { ...doc, md, title, at: Date.now() }
    })
    return () => onStoreReloaded(null)
  }, [captureDocumentView, refreshDerived, scanIssues])

  /* ---------- 启动器带过来的助手配置（#zhihu-token=…&zhihu-addr=…） ----------
     「开始使用.bat」启动助手之后，会把令牌通过地址栏 hash 带进来（hash 不会发给任何服务器），
     这里存成面板用的那份配置，然后**立刻把 hash 抹掉** —— 免得令牌留在地址栏和浏览历史里。
     这样用户一次都不用粘贴令牌。
     注意：如果编辑器已经开着，再点一次启动器只是"同页跳 hash"，React 不会重挂载，
     所以除了首次渲染，还要监听 hashchange。 */
  useLaunchConfig(LOCAL_FILE_EDITING, flash)

  /* ---------- 内核 ---------- */
  const editor = useMarkdownEditor({
    initialMarkdown: mdRef.current,    markdownInput,
    slash: {
      onChange: (match) => {
        setSlashMatch(match)
        if (!match) setSlashChoice(undefined)
      },
      onKeyDown: (event, match) => slashKeys.current(event, match),
    },
    onPasteLink: ZHIHU_LINK_IMPORT ? (instance, text, label) => {
      const share = readZhihuShare(text)
      if (!share || !instance.isEditable) return false
      const { doc, selection } = instance.state
      const id = currentIdRef.current
      setZhihuImport({ address: text, title: label || share.title, pasteLink: () => {
        if (instance.isDestroyed || !instance.isEditable || currentIdRef.current !== id || instance.state.doc !== doc) {
          flash('文档已变更，请在目标位置重新粘贴链接。')
          return
        }
        const address = zhihuImportUrl(text) ? text.trim() : share.url
        const link = instance.schema.marks.link.create({ href: address })
        instance.view.dispatch(instance.state.tr.setSelection(selection)
          .replaceSelectionWith(instance.schema.text(label || share.title || address, [link]), false).scrollIntoView())
        instance.view.focus()
      } })
      return true
    } : undefined,
    captureImageTarget: LOCAL_FILE_EDITING ? () => {
      const id = currentIdRef.current
      const directory = localFiles.get(id)?.directory
      const isCurrent = () => currentIdRef.current === id
      return { isCurrent, save: autoAssets && directory ? async (url) => {
        try { return await storeClipboardAsset(directory, url) }
        catch {
          if (isCurrent()) flash('无法写入 assets 文件夹。图片已内嵌到文档。')
          return undefined
        }
      } : undefined }
    } : undefined,
    onReady: (ed) => {
      editorRef.current = ed
      setDerivationCheck(ed, currentIdRef.current, derivationCheck)
      ;(window as unknown as { __EDITOR__: Editor }).__EDITOR__ = ed
      // 供调试与测试脚本使用：取"应用真正会保存的那份 Markdown"
      // （底层 storage.markdown.getMarkdown() 拿到的还是内部标记，测试里别用它）
      ;(window as unknown as { __MD__: () => string }).__MD__ = () => actions.getMarkdown(ed)
      /* 公式修复的调试口（给 check:latex-repair-safety 用）：
         那条套件要验"修不好就一个字都不许改"，这只有在函数层面才验得出来 */
      actions.exposeRepairDebugHooks()
      /* 诊断包的调试口：让 check:math-diagnostics 能直接取内容来验
         （只点按钮的话只能验"有没有下载"，验不出内容对不对） */
      ;(window as unknown as { __MATH_DIAG__: () => unknown }).__MATH_DIAG__ = () => buildFormulaDiag(ed)
      refreshDerived(ed)
      // 打开时先救一遍"还是原文的公式"：旧文档里粘坏的公式（字面 $…$ ）存盘时
      // 被转义过，重开就会停在正文里 —— 这里自动转回真公式，用户不用管
      window.setTimeout(() => {
        const ed2 = editorRef.current
        if (ed2 && !ed2.isDestroyed) {
          const fixed = actions.convertRawMath(ed2)
          if (fixed) {
            scheduleSave()
            flash(`已自动将 ${fixed} 处文本转换为公式。`)
          }
        }
        scanIssues()
      }, 0)
    },
    onUpdate: (markdown) => {
      mdRef.current = markdown
      const ed = editorRef.current
      if (ed) refreshDerived(ed)
      scheduleSave()
    },
  })

  useEffect(() => {
    if (editor) editorRef.current = editor
  }, [editor])

  const typewriterActive = typewriter && !reading && !splitOpen && !academicAssistantOpen
  const typewriterMounted = useRef(false)
  useLayoutEffect(() => {
    if (!typewriterMounted.current) {
      typewriterMounted.current = true
      return
    }
    saveTypewriterMode(typewriter)
  }, [typewriter])
  useTypewriterMode(editor, typewriterActive, currentId)
  useAutoFadeChrome(editorPage, editor, autoFadeChrome && !reading)
  useLayoutEffect(() => {
    if (autoFadeChanged) saveAutoFadeChrome(autoFadeChrome)
  }, [autoFadeChanged, autoFadeChrome])

  useLayoutEffect(() => {
    if (editor?.isInitialized && !editor.isDestroyed) setDerivationCheck(editor, currentId, derivationCheck)
  }, [editor, currentId, derivationCheck])

  useEffect(() => {
    try { localStorage.setItem('dadealbit-derivation-check', derivationCheck ? 'on' : 'off') } catch { /* 本次仍可切换。 */ }
  }, [derivationCheck])

  useLayoutEffect(() => {
    if (!editor?.isInitialized || displayedDoc.current === currentId) return
    displayedDoc.current = currentId
    restoreDocumentView(currentId, editor)
  }, [currentId, editor, restoreDocumentView])

  /* 深色下把"太暗的文字颜色"显示成近白色（文档里的行内 color 一个字不动，见 readableColors.ts） */
  useDimColorFix(theme, pageBackground.color, editor)

  /* ---------- 选中状态：决定「文字颜色」能不能用，并更新状态栏选中字数 ---------- */
  useEffect(() => {
    if (!editor) return
    const update = () => {
      const { from, to, empty } = editor.state.selection
      setHasSelection(!empty)
      setSelectionWordCount(empty ? 0 : editor.state.doc.textBetween(from, to, '', ' ').length)
    }
    update()
    editor.on('selectionUpdate', update)
    editor.on('transaction', update)
    return () => {
      editor.off('selectionUpdate', update)
      editor.off('transaction', update)
    }
  }, [editor])

  /** 给选中文字上色；没选中就返回 false（面板会提示先选中） */
  const applyTextColor = useCallback(
    (color: string) => {
      const ed = editorRef.current
      if (!ed || ed.state.selection.empty) return false
      ed.chain().focus().setTextColor(color).run()
      scheduleSave()
      return true
    },
    [scheduleSave],
  )

  const clearTextColor = useCallback(() => {
    const ed = editorRef.current
    if (!ed || ed.state.selection.empty) return false
    ed.chain().focus().unsetTextColor().run()
    scheduleSave()
    return true
  }, [scheduleSave])

  /* ---------- 公式节点被点击 → 按请求打开快编或完整面板 ---------- */
  useEffect(() => {
    setMathEditHandler((req) => {
      const instance = editorRef.current
      if (!instance?.isEditable || instance.isDestroyed || req.pos === null) return
      const { doc } = instance.state
      const node = doc.nodeAt(req.pos)
      if (!node || (node.type.name !== 'mathInline' && node.type.name !== 'mathBlock')) return
      const guard = { editor: instance, documentId: currentIdRef.current, doc, node, pos: req.pos }
      if (req.anchor) {
        setQuickMath({ guard, anchor: req.anchor, latex: req.latex, display: req.display })
      } else {
        setQuickMath(undefined)
        setMathSeed({ latex: req.latex, display: req.display, pos: req.pos, guard })
        setMathOpen(true)
      }
    })
    return () => setMathEditHandler(null)
  }, [])

  useLayoutEffect(() => {
    if (!quickMath) return
    const invalidate = () => {
      if (!validMathTarget(quickMath.guard)) setQuickMath(undefined)
    }
    if (reading) { setQuickMath(undefined); return }
    invalidate()
    const instance = quickMath.guard.editor
    instance.on('transaction', invalidate)
    return () => { instance.off('transaction', invalidate) }
  }, [currentId, editor, quickMath, reading, validMathTarget])

  const closeQuickMath = useCallback((focus: boolean) => {
    setQuickMath(undefined)
    const instance = editorRef.current
    if (focus && instance?.isEditable && !instance.isDestroyed) instance.view.focus()
  }, [])

  useEffect(() => {
    const flush = () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      return persistDraft(undefined, true)
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (flush()) return
      event.preventDefault()
      event.returnValue = true
    }
    const onVisibilityChange = () => {
      if (document.hidden) flush()
    }
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    }
  }, [persistDraft])

  useEffect(() => {
    if (!editor) return
    refreshDerived(editor)
  }, [editor, refreshDerived])

  // 打开大纲时按当前文档重新生成，避免用到上一次编辑缓存的旧列表
  useEffect(() => {
    if (!outlineOpen || LOCAL_FILE_EDITING) return
    const instance = editorRef.current
    if (instance) setOutline(actions.getOutline(instance))
  }, [outlineOpen, editor])

  const currentMarkdown = useCallback(() => {
    const ed = editorRef.current
    return ed ? actions.getMarkdown(ed) : mdRef.current
  }, [])

  const numberEquations = LOCAL_FILE_EDITING && docs.some((doc) => doc.id === currentId && doc.numberEquations)
  const includeContents = LOCAL_FILE_EDITING && docs.some((doc) => doc.id === currentId && doc.exportContents)
  useEffect(() => {
    if (editor && !editor.isDestroyed && LOCAL_FILE_EDITING &&
        equationNumberingKey.getState(editor.state) !== numberEquations) {
      editor.view.dispatch(editor.state.tr.setMeta(equationNumberingKey, numberEquations))
    }
  }, [editor, numberEquations])

  const setDocumentOption = (option: 'numberEquations' | 'exportContents', enabled: boolean) => {
    if (isDocStoreLoading()) {
      flash('文档库仍在加载。请稍后重试。')
      return
    }
    const id = currentIdRef.current
    const next = snapshotDocuments().map((doc) => doc.id === id ? { ...doc, [option]: enabled, at: Date.now() } : doc)
    if (!writeStore(next, id)) flash('无法保存文档设置。')
  }

  const exportContentsTitle = useCallback(() => LOCAL_FILE_EDITING &&
    docsRef.current.some((doc) => doc.id === currentIdRef.current && doc.exportContents) ? titleRef.current : undefined, [])

  useEffect(() => {
    if (editor && !editor.isDestroyed && LOCAL_FILE_EDITING) {
      editor.view.dispatch(editor.state.tr.setMeta(writingFocusKey, writingFocus))
    }
  }, [editor, writingFocus])

  useEffect(() => {
    if (!petOpen || !editor || editor.isDestroyed) return
    const dom = editor.view.dom
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key.length === 1) petRef.current?.onEditorKeyDown(event.key)
    }
    dom.addEventListener('keydown', onKeyDown)
    return () => dom.removeEventListener('keydown', onKeyDown)
  }, [editor, petOpen])

  const openMarkdownSource = useCallback(() => {
    const id = currentIdRef.current
    setSourceEdit({ id, initial: projectImportedImages(currentMarkdown(), localFiles.has(id)) })
  }, [currentMarkdown, localFiles])

  const applyMarkdownSource = (value: string) => {
    const ed = editorRef.current
    const id = currentIdRef.current
    if (!ed || ed.isDestroyed || sourceEdit?.id !== id) return '当前文档已切换。'
    if (value.includes('\u0000')) return '源码中包含无效字符。'
    actions.setMarkdown(ed, value, true)
    persistDraft(actions.getMarkdown(ed))
    scanIssues()
    const directory = localFiles.get(id)?.directory
    if (directory) void importFolderImages(id, directory, assetScope)
    return undefined
  }

  const rememberFile = useCallback((id: string, file: LocalMarkdownFile) => {
    setLocalFiles((current) => new Map(current).set(id, file))
    void storeLocalMarkdownFile(id, file).catch(() => {
      if (currentIdRef.current === id) flash('原文件关联仅保留在本次会话中。')
    })
  }, [flash])

  const loadMarkdownFile = useCallback((filename: string, text: string, folderId?: string, extra?: Partial<Doc>) => {
    const saved = withCurrentContent(currentMarkdown(), Date.now())
    const name = filename.replace(/\.(md|markdown|txt)$/i, '')
    const imported = { ...createDoc(name, text), folderId, ...extra }
    if (!writeStore([imported, ...saved], imported.id)) {
      flash('无法打开文档。请检查浏览器存储。')
      return null
    }
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    titleRef.current = name
    setTitle(name)
    mdRef.current = text
    setSavedAt(imported.at)
    if (LOCAL_FILE_EDITING) {
      setIssuesHidden(false)
      if (fixNoteTimer.current !== null) window.clearTimeout(fixNoteTimer.current)
      setFixNote(null)
    }
    const ed = editorRef.current
    if (ed) {
      const { fixedMath } = actions.setMarkdown(ed, text)
      scanIssues()
      scheduleSave()
      if (fixedMath && (!LOCAL_FILE_EDITING || !actions.collectBrokenImages(ed).length)) {
        flash(`已修复 ${fixedMath} 处公式语法。`)
      }
    }
    return imported
  }, [currentMarkdown, flash, scanIssues, scheduleSave, withCurrentContent, writeStore])

  /* 拖入本地 .md / .markdown 文件到编辑器窗口：在新标签页打开，不覆盖当前草稿，不干扰图片拖拽 */
  useEffect(() => {
    let dragDepth = 0
    const isMarkdownFileDrag = (dt: DataTransfer | null): boolean => {
      if (!dt || !Array.from(dt.types ?? []).includes('Files')) return false
      if (dt.files?.length) {
        return Array.from(dt.files).some((file) => /\.(md|markdown)$/i.test(file.name))
      }
      const fileItems = Array.from(dt.items ?? []).filter((item) => item.kind === 'file')
      if (!fileItems.length) return false
      if (fileItems.every((item) => /^(image|video|audio)\//i.test(item.type))) return false
      return fileItems.some((item) => {
        const mime = (item.type || '').toLowerCase()
        return mime === '' || mime === 'text/markdown' || mime === 'text/x-markdown' || mime === 'text/plain'
      })
    }
    const onDragEnter = (event: DragEvent) => {
      if (!isMarkdownFileDrag(event.dataTransfer)) return
      dragDepth += 1
      setDroppingMd(true)
    }
    const onDragOver = (event: DragEvent) => {
      if (!isMarkdownFileDrag(event.dataTransfer)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
      setDroppingMd(true)
    }
    const onDragLeave = (event: DragEvent) => {
      if (dragDepth <= 0) return
      dragDepth -= 1
      if (dragDepth <= 0 || event.relatedTarget === null) {
        dragDepth = 0
        setDroppingMd(false)
      }
    }
    const onDrop = (event: DragEvent) => {
      dragDepth = 0
      setDroppingMd(false)
      const mdFiles = Array.from(event.dataTransfer?.files ?? []).filter((file) => /\.(md|markdown)$/i.test(file.name))
      if (!mdFiles.length) return
      event.preventDefault()
      event.stopPropagation()
      if (isDocStoreLoading()) {
        flash('文档库仍在加载，请稍后重试。')
        return
      }
      void (async () => {
        let opened = 0
        for (const file of mdFiles) {
          try {
            const text = await file.text()
            if (loadMarkdownFile(file.name, text, selectedDraftFolder)) opened += 1
          } catch {
            flash(`无法读取文件「${file.name}」。`)
          }
        }
        if (opened > 1) flash(`已在新标签页打开 ${opened} 篇 Markdown 文档。`)
        else if (opened === 1) flash(`已在新标签页打开「${mdFiles[0].name}」。`)
      })()
    }
    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop, true)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop, true)
    }
  }, [flash, loadMarkdownFile, selectedDraftFolder])

  const importFolderImages = useCallback(async (id: string, directory: FileSystemDirectoryHandle, scope?: AssetScope) => {
    const ed = editorRef.current
    const active = () => currentIdRef.current === id && editorRef.current === ed
    if (!ed || !active()) return
    const authorized = scope ?? { root: directory, folder: [] }
    const result = await actions.embedImages(ed, (src) => resolveProjectAsset(authorized, src), true, active)
    if (!active()) return
    scanIssues()
    if (result.fixed) {
      scheduleSave()
      const left = actions.collectBrokenImages(ed).length
      flash(`已导入 ${result.fixed} 张资源图片${left ? `，另有 ${left} 张图片待处理` : ''}。`)
    }
    return result
  }, [flash, scanIssues, scheduleSave])

  const openLocalMarkdown = useCallback(async (handle: LocalFileHandle, directory?: FileSystemDirectoryHandle, scope?: AssetScope) => {
    for (const [id, file] of localFiles) {
      if (docsRef.current.some((doc) => doc.id === id && !doc.trashedAt) &&
        await handle.isSameEntry(file.handle).catch(() => false)) {
        if (switchDoc(id) && directory) {
          rememberFile(id, { ...file, directory })
          await importFolderImages(id, directory, scope)
        }
        return currentIdRef.current === id ? id : undefined
      }
    }
    if (!directory) {
      for (const file of localFiles.values()) {
        if (file.directory && (await file.directory.resolve(handle).catch(() => null))?.length === 1) {
          directory = file.directory
          break
        }
      }
    }
    const { markdown, source, diskHash } = await readLocalMarkdown(handle)
    const imported = loadMarkdownFile(handle.name, markdown)
    if (!imported) return
    const canonical = currentMarkdown()
    persistDraft(canonical)
    rememberFile(imported.id, { handle, source, diskHash, directory, editorHash: await markdownHash(canonical) })
    if (directory) await importFolderImages(imported.id, directory, scope)
    return imported.id
  }, [currentMarkdown, importFolderImages, loadMarkdownFile, localFiles, persistDraft, rememberFile, switchDoc])

  const workspace = useDocumentWorkspace(LOCAL_FILE_EDITING, flash)
  const workspaceRoot = workspace.root
  const activeWorkspacePath = workspacePaths.get(currentId)
  const activeWorkspaceFile = workspace.files.find((file) => file.path === activeWorkspacePath)
  const assetScope = useMemo<AssetScope | undefined>(() => {
    if (workspaceRoot && activeWorkspacePath) return { root: workspaceRoot, folder: activeWorkspacePath.split('/').slice(0, -1) }
    if (localFile?.directory) return { root: localFile.directory, folder: [] }
  }, [activeWorkspacePath, localFile?.directory, workspaceRoot])
  const resolveSplitAsset = useCallback((id: string, src: string) => {
    const path = workspacePaths.get(id)
    const directory = localFiles.get(id)?.directory
    if (workspaceRoot && path) return resolveProjectAsset({ root: workspaceRoot, folder: path.split('/').slice(0, -1) }, src)
    if (directory) return resolveProjectAsset({ root: directory, folder: [] }, src)
    return Promise.resolve(null)
  }, [localFiles, workspacePaths, workspaceRoot])
  const prepareCloudDocument = useCallback(async (doc: Doc) => {
    const live = editorRef.current
    if (!live || live.isDestroyed || currentIdRef.current !== doc.id) throw new Error('请先打开要同步的草稿。')
    const snapshot = await embedLocalImages(live, assetScope)
    const folder = foldersRef.current.find(item => item.id === doc.folderId)
    return { ...doc, folder, md: actions.getMarkdown(live, snapshot) }
  }, [assetScope])
  const prepareShare = useCallback(async () => {
    const doc = snapshotCurrentDocument()
    const live = editorRef.current
    if (!live || live.isDestroyed) throw new Error('请先打开要分享的讲义。')
    const snapshot = await embedLocalImages(live, assetScope)
    const body = actions.buildExportBody(live, 'document', docLabel(doc), snapshot)
    const { html, failed } = await exportDiagrams(body, 'html')
    if (failed) throw new Error('有图表无法转为讲义内容。请检查图表后重试。')
    return { documentId: doc.id, title: docLabel(doc), html: actions.buildStandaloneHtml(docLabel(doc), html) }
  }, [assetScope, snapshotCurrentDocument])
  const cloudDocument = docs.find((doc) => doc.id === currentId)
  const cloudBinding = cloudDocument?.cloudSync
  const currentCloudSave = cloudSaveStatus?.id === currentId ? cloudSaveStatus.value : undefined
  const cloudState: CloudSaveState = currentCloudSave === 'saving' ? 'saving'
    : currentCloudSave === 'failed' ? 'failed'
      : !cloudBinding ? 'unlinked'
        : pendingDraftIds.has(currentId) || cloudBinding.localAt !== cloudDocument?.at
          ? 'pending' : 'synced'
  useCloudAutoSave({
    config: cloudConfig,
    enabled: cloudAutoSave,
    paused: cloudOpen,
    currentDoc: cloudDocument,
    cloudState,
    draftPending: pendingDraftIds.has(currentId),
    prepareDocument: prepareCloudDocument,
    onLinked: linkCloudDocument,
    onSaveStatus: useCallback((id: string, value: 'saving' | 'failed' | 'saved') => {
      setCloudSaveStatus({ id, value })
    }, []),
    onConflict: useCallback(() => {
      flash('云端版本有更新，已暂停自动同步。请打开「云端文档」解决冲突。')
    }, [flash]),
  })
  useEffect(() => {
    if (!workspaceRoot) return
    let active = true
    void Promise.all([...localFiles].map(async ([id, file]) => {
      const parts = await workspaceRoot.resolve(file.handle).catch(() => null)
      return [id, parts?.join('/')] as const
    })).then((entries) => {
      if (active) setWorkspacePaths(new Map(entries.flatMap(([id, path]) => path ? [[id, path]] : [])))
    })
    return () => { active = false }
  }, [localFiles, workspaceRoot])

  const workspaceDrafts = useMemo(() => new Map(docs.flatMap((doc) => {
      const path = workspacePaths.get(doc.id)
      return path && !doc.trashedAt ? [[path, doc] as const] : []
    })), [docs, workspacePaths])

  const openWorkspaceFile = useCallback(async (file: WorkspaceFile) => {
    if (workspaceNavigation.current) return
    workspaceNavigation.current = true
    try {
      const scope = workspaceRoot ? { root: workspaceRoot, folder: file.path.split('/').slice(0, -1) } : undefined
      const id = await openLocalMarkdown(file.handle, file.directory, scope)
      if (!id || currentIdRef.current !== id) return
      setWorkspacePaths((paths) => new Map(paths).set(id, file.path))
      return id
    } catch { flash('无法打开工作区文档。') }
    finally { workspaceNavigation.current = false }
  }, [flash, openLocalMarkdown, workspaceRoot])

  const openWorkspaceResult = async (result: WorkspaceSearchResult) => {
    const id = await openWorkspaceFile(result.file)
    const ed = editorRef.current
    if (!id || !ed || currentIdRef.current !== id) return
    if (result.index === null) {
      document.querySelector<HTMLInputElement>('.zh-title')?.focus()
      return
    }
    const matches = findMatches(ed.state.doc, result.query, undefined, true, workspaceFormulaMatcher(result.query))
    const match = matches[result.index]
    if (match) scrollToMatch(ed, match)
    else flash('文档内容已更新，请刷新工作区后重新检索。')
  }

  const openDraftAt = useCallback((id: string) => {
    if (!switchDoc(id)) return false
    requestAnimationFrame(() => {
      if (currentIdRef.current === id) editorRef.current?.commands.focus()
    })
    return true
  }, [switchDoc])

  const previewSource = useCallback(async (value: string) => {
    const ed = editorRef.current
    if (!ed || sourceEdit?.id !== currentIdRef.current) return ''
    return renderSourcePreview(ed, value, assetScope ? (src) => resolveProjectAsset(assetScope, src) : undefined)
  }, [assetScope, sourceEdit])

  const checkSource = useCallback((value: string) => {
    const linked = sourceEdit ? localFiles.get(sourceEdit.id) : undefined
    const sourcePath = sourceEdit ? workspacePaths.get(sourceEdit.id) ?? '' : ''
    const home = sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1)
    return reviewSource(value, async (destination) => {
      const directory = sourcePath && workspaceRoot ? workspaceRoot : linked?.directory
      if (!directory) return undefined
      const [raw, fragment] = destination.split('#', 2)
      let decoded: string
      try { decoded = decodeURIComponent(raw.split('?')[0]) } catch { return `链接路径无法解码「${destination}」。` }
      const path = normalizeWorkspacePath(decoded.startsWith('/') ? decoded : home + decoded)
      if (!path) return `无法核对当前授权目录之外的链接「${destination}」。`
      try {
        let folder = directory
        const parts = path.split('/')
        const name = parts.pop()!
        for (const part of parts) folder = await folder.getDirectoryHandle(part)
        let target: FileSystemFileHandle
        try { target = await folder.getFileHandle(name) }
        catch (error) {
          if (!(error instanceof DOMException && error.name === 'TypeMismatchError')) throw error
          await folder.getDirectoryHandle(name)
          return undefined
        }
        if (fragment && /\.(?:md|markdown)$/i.test(name)) {
          const text = path === sourcePath ? value : (await readLocalMarkdown(target as LocalFileHandle)).markdown
          if (!workspaceHeadings(text).some((heading) => headingMatches(heading.text, fragment))) {
            return `「${path}」中找不到标题「${fragment}」。`
          }
        }
      } catch { return `找不到或无法读取本地链接「${destination}」。` }
      return undefined
    })
  }, [localFiles, sourceEdit, workspacePaths, workspaceRoot])

  const renameWorkspaceFile = async (plan: WorkspaceRename) => {
    if (!workspaceRoot || localOperationRef.current || workspaceNavigation.current) throw new Error('有本地操作正在进行。')
    localOperationRef.current = currentIdRef.current
    const editor = editorRef.current
    const editable = editor?.isEditable
    editor?.setEditable(false, false)
    try {
      if (workspaceRoot.requestPermission && await workspaceRoot.requestPermission({ mode: 'readwrite' }) !== 'granted') {
        throw new Error('工作区需要写入权限。')
      }
      const paths = plan.files.map((file) => file.path)
      const byPath = new Map(plan.files.map((file) => [file.path, file]))
      const edits = new Map(plan.edits.map((edit) => [edit.file.path, edit]))
      const changes: { doc: Doc; before: LocalMarkdownFile; path: string; md: string; title: string }[] = []
      const snapshot = snapshotDocuments()
      for (const doc of snapshot) {
        const before = localFiles.get(doc.id)
        if (!before || doc.trashedAt) continue
        const relative = await workspaceRoot.resolve(before.handle).catch(() => null)
        const path = relative?.join('/')
        const indexed = path ? byPath.get(path) : undefined
        if (!path || !indexed) continue
        const next = renamedWorkspaceLinks(doc.md, paths, path, plan.target.path, plan.path)
        if (path !== plan.target.path && !edits.has(path) && !next.changes.length) continue
        if (await markdownHash(projectImportedImages(doc.md, true)) !== before.editorHash || before.diskHash !== indexed.source?.diskHash) {
          throw new Error(`请先保存或同步「${path}」中的编辑，再重新预览。`)
        }
        const title = path === plan.target.path && doc.title === before.handle.name.replace(/\.(?:md|markdown)$/i, '')
          ? plan.filename.replace(/\.(?:md|markdown)$/i, '') : doc.title
        changes.push({ doc, before, path, md: next.markdown, title })
      }
      const newHandle = await commitWorkspaceRename(workspaceRoot, plan)
      const renamed = new Map(changes.map((change) => [change.doc.id, change]))
      const id = currentIdRef.current
      const live = renamed.get(id)
      for (const { doc, before, path, md } of changes) {
        const handle = path === plan.target.path ? newHandle : before.handle
        const indexed = byPath.get(path)!.source!
        const edit = edits.get(path)
        const diskHash = edit ? await markdownHash(serializeLocalMarkdown(edit.markdown, indexed.source)) : indexed.diskHash
        rememberFile(doc.id, { ...before, handle, diskHash, editorHash: await markdownHash(projectImportedImages(md, true)) })
      }
      if (live && editor && !editor.isDestroyed) {
        if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
        titleRef.current = live.title
        setTitle(live.title)
        actions.setMarkdown(editor, live.md, true)
        mdRef.current = actions.getMarkdown(editor)
        scanIssues()
      }
      const synced = writeStore(docsRef.current.map((doc) => {
        const change = renamed.get(doc.id)
        return change ? { ...doc, md: change.md, title: change.title } : doc
      }), id)
      setRenameFile(undefined)
      await workspace.refresh(workspaceRoot)
      flash(synced ? `已重命名为「${plan.filename}」，并更新文件引用。` : '磁盘文件已重命名。请重新打开工作区文档，同步浏览器草稿。')
    } finally {
      if (editor && !editor.isDestroyed && editable) editor.setEditable(true, false)
      localOperationRef.current = null
    }
  }

  const openDocumentFolder = useCallback((forCurrentDocument = false) => {
    const picker = localFilePickers()
    if (!picker.showDirectoryPicker) {
      if (forCurrentDocument) repairImages(true)
      return
    }
    const id = currentIdRef.current
    const linked = localFiles.get(id)
    void picker.showDirectoryPicker({ mode: forCurrentDocument ? 'read' : 'readwrite' }).then(async (directory) => {
      if (forCurrentDocument) {
        if (currentIdRef.current !== id) return
        if (linked) {
          const relative = await directory.resolve(linked.handle)
          if (currentIdRef.current !== id) return
          if (relative?.length !== 1) {
            flash('请选择当前 Markdown 文件所在的文件夹。')
            return
          }
          rememberFile(id, { ...linked, directory })
        }
        setIssuesHidden(false)
        const result = await importFolderImages(id, directory)
        if (result && !result.fixed) {
          if (result.skipped.length) flash('找到资源图片，但文件过大或无法读取。')
          else if (result.missing.length) flash('未找到文档引用的图片。请选择 Markdown 文件所在的文件夹。')
        }
        return
      }
      const documents: typeof folderDocuments = []
      const readFolder = async (folder: LocalDirectoryHandle, subfolders: boolean) => {
        for await (const entry of folder.values()) {
          if (entry.kind === 'file' && /\.(?:md|markdown|txt)$/i.test(entry.name)) {
            documents.push({ handle: entry as LocalFileHandle, directory: folder })
          } else if (subfolders && entry.kind === 'directory' && !/^[._]|^assets?$/i.test(entry.name)) {
            await readFolder(entry as LocalDirectoryHandle, false)
          }
        }
      }
      await readFolder(directory, true)
      if (!documents.length) flash('所选文件夹内没有 Markdown 文档。')
      else if (documents.length === 1) await openLocalMarkdown(documents[0].handle, documents[0].directory)
      else setFolderDocuments(documents.sort((a, b) => a.handle.name.localeCompare(b.handle.name, 'zh')))
    }).catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) flash('无法读取文档文件夹。')
    })
  }, [flash, importFolderImages, localFiles, openLocalMarkdown, rememberFile, repairImages])

  /* ---------- 文件操作 ---------- */
  // 双击 HTML 时直接导入所选内容。「打开方式」另有原文件写回和文件夹入口。
  const openMarkdownFile = useCallback(async (linkOriginal = window.location.protocol !== 'file:') => {
    const picker = localFilePickers()
    if (linkOriginal && LOCAL_FILE_EDITING && picker.showOpenFilePicker && window.crypto?.subtle) {
      try {
        const [handle] = await picker.showOpenFilePicker({ types: markdownTypes })
        if (!handle) return
        await openLocalMarkdown(handle)
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        const fallback = error instanceof DOMException && ['SecurityError', 'NotAllowedError'].includes(error.name)
        if (!fallback) {
          flash(error instanceof TypeError ? '无法读取文件。请选择 UTF-8 编码的 Markdown 文档。' : '无法读取本地文件。')
          return
        }
      }
    }
    actions.pickFile('.md,.markdown,.txt,text/markdown,text/plain', async (file) => {
      const looksText = /\.(md|markdown|txt)$/i.test(file.name) || file.type.startsWith('text/')
      if (!looksText) {
        flash('请选择 Markdown 或纯文本文件。')
        return
      }
      let text: string
      try {
        text = await actions.readFileAsText(file)
      } catch (e) {
        flash('无法读取文件：' + String(e).slice(0, 80))
        return
      }
      if (text.includes('\u0000')) {
        flash('请选择 Markdown 或纯文本文件。')
        return
      }
      loadMarkdownFile(file.name, text)
    })
  }, [flash, loadMarkdownFile, openLocalMarkdown])

  /** 接收浏览器扩展弹窗「在 Dadealbit 编辑器中编辑」一键送入的知乎文章，以及只读分享页「复制到我的编辑器」副本 */
  useEffect(() => {
    const unsubscribe = subscribeExtensionHandoff((article) => {
      const opened = loadMarkdownFile(article.title + '.md', article.markdown)
      if (!opened) {
        flash('收到知乎文章，但浏览器存储空间不足，无法新建草稿。')
        return
      }
      flash(article.linkedImages
        ? `已从知乎导入「${article.title}」（${article.linkedImages} 张图片保留原网址）。`
        : `已从知乎导入「${article.title}」。`)
    })
    try {
      const rawClone = sessionStorage.getItem('dadealbit-share-clone-v1')
      if (rawClone) {
        sessionStorage.removeItem('dadealbit-share-clone-v1')
        const parsed = JSON.parse(rawClone) as {
          title?: string
          markdown?: string
          chapters?: { title?: string; markdown?: string }[]
        }
        if (Array.isArray(parsed?.chapters) && parsed.chapters.length > 0) {
          const seriesName = (parsed.title?.trim() || '分享专栏').slice(0, 48)
          const folderId = saveFolder(seriesName, 'blue')
          const valid = parsed.chapters.filter((c) => typeof c?.markdown === 'string' && c.markdown.trim())
          if (valid.length > 0) {
            const first = valid[0]
            const rest = valid.slice(1).map((c, idx) => ({
              ...createDoc(c.title?.trim() || `第 ${idx + 2} 讲`, c.markdown!),
              folderId,
            }))
            if (rest.length) writeStore([...rest, ...snapshotDocuments()], currentIdRef.current)
            loadMarkdownFile((first.title?.trim() || '第 1 讲') + '.md', first.markdown!, folderId)
            flash(`已将公开专栏「${seriesName}」（共 ${valid.length} 讲）克隆到新文件夹。`)
          }
        } else if (typeof parsed?.markdown === 'string' && parsed.markdown.trim()) {
          const cloneTitle = (parsed.title?.trim() || '分享讲义副本')
          const opened = loadMarkdownFile(cloneTitle + '.md', parsed.markdown)
          if (opened) flash(`已将分享讲义「${cloneTitle}」复制到你的编辑器草稿。`)
        }
      }
    } catch {
      /* ignore malformed clone payload */
    }
    return unsubscribe
  }, [flash, loadMarkdownFile, saveFolder, snapshotDocuments, writeStore])

  /** 纯 .md 存档（备份 / 用别的软件读）。
   *  注意：图片是内嵌的，**拿去知乎导入会丢图** —— 它在「保存」菜单的最后一项，
   *  标签和说明里都写着"别拿去知乎导入"；每次存完再提醒一句，免得又选错。 */
  const saveMarkdownFile = useCallback(() => {
    const md = currentMarkdown()
    const name = (titleRef.current.trim() || '文档') + '.md'
    const archive = projectImportedImages(md, false)
    actions.downloadText(name, LOCAL_FILE_EDITING ? includeSourceFrontMatter(archive, localFiles.get(currentIdRef.current)) : archive,
      'text/markdown;charset=utf-8')
    persistDraft(md)
    flash(`已存一份「${name}」（图片内嵌，自己看 / 备份用）。要发知乎请用「保存 → 导出知乎用 .md」。`, 'export')
  }, [currentMarkdown, flash, localFiles, persistDraft])

  const runLocalFileAction = useCallback(async (id: string, action: () => Promise<void>, failure: string) => {
    if (localOperationRef.current) return
    localOperationRef.current = id
    setLocalOperation(id)
    setLocalConflictError('')
    try {
      await action()
    } catch (error) {
      if (currentIdRef.current === id && !(error instanceof DOMException && error.name === 'AbortError')) {
        if (localConflict === id) setLocalConflictError(failure)
        else flash(failure)
      }
    } finally {
      localOperationRef.current = null
      setLocalOperation(null)
    }
  }, [flash, localConflict])

  const saveCurrentFile = useCallback(() => {
    if (!localFilesReady) {
      flash('正在读取本地文件关联。请稍后保存。')
      return
    }
    const id = currentIdRef.current
    const file = localFiles.get(id)
    if (!file) {
      saveMarkdownFile()
      return
    }
    void runLocalFileAction(id, async () => {
      const draft = currentMarkdown()
      const md = projectImportedImages(draft, true)
      persistDraft(draft)
      const editorHash = await markdownHash(md)
      const unchanged = editorHash === file.editorHash
      const requestWrite = async () => {
        if (await file.handle.requestPermission({ mode: 'readwrite' }) === 'granted') return true
        if (currentIdRef.current === id) flash('原文件写入权限未授予。可从「保存」菜单另存 Markdown 副本。')
        return false
      }
      let canWrite = false
      let matches: boolean
      try {
        matches = await localFileMatches(file.handle, file.diskHash)
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') throw error
        if (unchanged) {
          if (currentIdRef.current === id) flash('当前没有需要写回的改动。')
          return
        }
        canWrite = await requestWrite()
        if (!canWrite) return
        matches = await localFileMatches(file.handle, file.diskHash)
      }
      if (!matches) {
        setLocalConflict(id)
        return
      }
      if (unchanged) {
        if (currentIdRef.current === id) flash('原文件已是最新版本。')
        return
      }
      if (!canWrite && !await requestWrite()) return
      const text = serializeLocalMarkdown(md, file.source)
      const diskHash = await markdownHash(text)
      if (!await writeLocalMarkdown(file.handle, text, file.diskHash)) {
        setLocalConflict(id)
        return
      }
      rememberFile(id, { ...file, editorHash, diskHash })
      if (workspaceRoot && workspacePaths.has(id)) void workspace.refresh(workspaceRoot)
      setLocalConflict((conflict) => conflict === id ? null : conflict)
      if (currentIdRef.current === id) {
        flash(`已保存到原文件「${file.handle.name}」。`)
        petRef.current?.celebrateSave()
      }
    }, '无法保存原文件。请确认文件仍可访问，或另存 Markdown 副本。')
  }, [currentMarkdown, flash, localFiles, localFilesReady, persistDraft, rememberFile, runLocalFileAction, saveMarkdownFile,
    workspace.refresh, workspacePaths, workspaceRoot])

  const saveFileCopy = useCallback(() => {
    const id = currentIdRef.current
    const file = localFiles.get(id)
    if (!file) return
    void runLocalFileAction(id, async () => {
      const md = projectImportedImages(currentMarkdown(), true)
      const picker = localFilePickers()
      const name = file.handle.name.replace(/\.(?:md|markdown|txt)$/i, '') + ' - 副本.md'
      const target = picker.showSaveFilePicker
        ? await picker.showSaveFilePicker({ types: markdownTypes, suggestedName: name }) : null
      if (target && await target.isSameEntry(file.handle)) {
        const message = '请选择与原文件不同的保存位置或文件名。'
        if (localConflict === id) setLocalConflictError(message)
        else flash(message)
        return
      }
      let content: string | ArrayBuffer = serializeLocalMarkdown(md, file.source)
      if (await markdownHash(md) === file.editorHash) {
        try {
          const original = await readLocalMarkdown(file.handle)
          if (original.diskHash === file.diskHash) content = original.bytes
        } catch {
          // 原文件已不可读时，仍可使用编辑器中的内容另存。
        }
      }
      if (target) {
        await writeLocalMarkdown(target, content)
      } else {
        actions.downloadBlob(name, new Blob([content], { type: 'text/markdown;charset=utf-8' }))
      }
      setLocalConflict((conflict) => conflict === id ? null : conflict)
      if (currentIdRef.current === id) flash(target ? `已另存「${target.name}」。` : '已下载 Markdown 副本。', 'export')
    }, '无法另存 Markdown 副本。请检查保存位置和写入权限。')
  }, [currentMarkdown, flash, localConflict, localFiles, runLocalFileAction])

  const reloadLocalFile = useCallback(() => {
    const id = currentIdRef.current
    const file = localFiles.get(id)
    if (!file) return
    void runLocalFileAction(id, async () => {
      const { markdown, source, diskHash } = await readLocalMarkdown(file.handle)
      if (currentIdRef.current !== id) return
      const snapshot = snapshotDocuments()
      const previous = snapshot.find((doc) => doc.id === id && !doc.trashedAt)
      if (!previous) return
      const at = Date.now()
      const content = { ...captureDocVersion(previous), md: markdown, at }
      if (!writeStore(snapshot.map((doc) => doc.id === id ? content : doc), id)) {
        setLocalConflictError('无法重新加载。请检查浏览器存储。')
        return
      }
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      mdRef.current = markdown
      setSavedAt(at)
      const ed = editorRef.current
      if (ed) {
        actions.setMarkdown(ed, markdown)
        scanIssues()
      }
      const canonical = currentMarkdown()
      persistDraft(canonical)
      rememberFile(id, { ...file, source, diskHash, editorHash: await markdownHash(canonical) })
      if (file.directory) await importFolderImages(id, file.directory, assetScope)
      setLocalConflict((conflict) => conflict === id ? null : conflict)
      if (currentIdRef.current === id) flash('已重新加载原文件。加载前的草稿已保留在版本历史中。')
    }, '无法读取原文件。可将当前草稿另存为 Markdown 副本。')
  }, [assetScope, currentMarkdown, flash, importFolderImages, localFiles, persistDraft, rememberFile, runLocalFileAction, scanIssues, snapshotDocuments, writeStore])

  const exportHtmlFile = useCallback(async (interactive = false) => {
    const ed = editorRef.current
    if (!ed) return
    const title = titleRef.current
    const name = (title.trim() || '文档') + (interactive ? '-交互讲义.html' : '.html')
    const contentsTitle = exportContentsTitle()
    let snapshot = ed.state.doc
    if (interactive) {
      try {
        snapshot = await embedLocalImages(ed, assetScope)
      } catch (error) {
        flash(error instanceof Error ? error.message : '无法嵌入讲义中的本地图片。')
        return
      }
    }
    if (ed.isDestroyed) return
    const exportDoc = snapshot ?? ed.state.doc
    let body = actions.buildExportBody(ed, interactive ? 'interactive' : 'document', contentsTitle, exportDoc)
    if (interactive) {
      let hasGeometry = false
      exportDoc.descendants((node) => {
        if (node.type.name === 'image' && typeof node.attrs.plotState === 'string' && node.attrs.plotState) hasGeometry = true
      })
      if (hasGeometry) {
        const { markHandoutGeometryImages } = await import('./publication/interactiveGeometry')
        const holder = document.createElement('template')
        holder.innerHTML = body
        markHandoutGeometryImages(holder.content, exportDoc)
        body = holder.innerHTML
      }
    }
    /* 自己装的字体：≤4MB 就**嵌进这份网页**（别人电脑上也是这个字体）；
       超过上限就不嵌，并且**明说** —— 字体悄悄掉包是最容易被当成"导出坏了"的问题 */
    const font = await fontEmbedCss(typography.family)
    const projected = LOCAL_FILE_EDITING ? await exportDiagrams(body, 'html') : { html: body, failed: 0 }
    const interactiveBundle = interactive ? await projectInteractiveHandout(projected.html) : undefined
    actions.downloadText(
      name,
      actions.buildStandaloneHtml(title, projected.html, typography, {
        backgroundCss: pageBackgroundCss(pageBackground),
        fontFaceCss: font.css,
        interactive: interactiveBundle,
      }),
      'text/html;charset=utf-8',
    )
    if (projected.failed) {
      flash(`已导出「${name}」。${projected.failed} 个图表以源码保留。`, 'export')
    } else if (font.skipped === 'too-big') {
      flash(
        `已存「${name}」。注意：你装的字体「${font.name}」有 ${formatSize(font.size)}，太大了没嵌进这份网页 —— ` +
          `在没装这个字体的电脑上会显示成默认字体。`, 'export',
      )
    } else {
      flash(font.name ? `已存「${name}」（把你装的字体「${font.name}」也嵌进去了）` : `已存「${name}」`, 'export')
    }
  }, [typography, pageBackground, flash, exportContentsTitle, assetScope])

  /** 统一执行保存和导出，供菜单和快捷键调用。 */
  const saveAs = useCallback(
    async (format: SaveFormat, layout = publication) => {
      if (format === 'local') {
        saveCurrentFile()
        return
      }
      if (format === 'copy') {
        saveFileCopy()
        return
      }
      const ed = editorRef.current
      if (!ed) return
      if (format === 'zip' && LOCAL_FILE_EDITING) {
        flash('正在打包 Markdown 和图片…')
        try {
          const { blob, name, missing, online } = await packMarkdownAssets(ed, titleRef.current, assetScope,
            localFiles.get(currentIdRef.current))
          actions.downloadBlob(name, blob)
          flash('已导出「' + name + '」。' +
            (missing ? missing + ' 张本地图片未找到，已保留原路径。' : '') +
            (online ? online + ' 张图片仍需联网，详见包内「联网图片.txt」。' : ''), 'export')
        } catch { flash('无法生成 Markdown 资源包。') }
        return
      }
      if (format === 'html' || format === 'interactive-html') {
        await exportHtmlFile(format === 'interactive-html')
        return
      }
      if (format === 'pdf') {
        const snapshot = ed.state.doc
        const diagrams = LOCAL_FILE_EDITING ? diagramsIn(snapshot) : []
        if (diagrams.length) {
          await Promise.all(diagrams.map(({ source }) => loadDiagram(source)))
          // 等待图表的 React 节点视图和 SVG 图片同步到打印页面。
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
          if (ed.isDestroyed || editorRef.current !== ed || ed.state.doc !== snapshot) {
            flash('文档内容已更新。请重新导出 PDF。')
            return
          }
          await Promise.all([...ed.view.dom.querySelectorAll<HTMLImageElement>('.zh-diagram img')].map((img) => img.decode().catch(() => {})))
          if (ed.isDestroyed || editorRef.current !== ed || ed.state.doc !== snapshot) return
        }
        if (LOCAL_FILE_EDITING) printWithPublicationLayout(layout, titleRef.current)
        else window.print()
        return
      }
      if (format === 'docx' && LOCAL_FILE_EDITING) {
        if (exportingWord.current) return
        exportingWord.current = true
        const title = titleRef.current.trim()
        const name = (title || '未命名文档') + '.docx'
        flash('正在生成 Word 文档…')
        try {
          const source = actions.buildExportBody(ed, 'document', exportContentsTitle())
          const word = await loadWordExporter()
          if ('error' in word) { flash(word.error); return }
          const { html, failed } = await exportDiagrams(source, 'docx')
          const result = await word.buildWordDocument(title, html, assetScope ? (src) => resolveProjectAsset(assetScope, src) : undefined, layout)
          actions.downloadBlob(name, result.blob)
          const notices = [
            result.missingImages && `${result.missingImages} 张图片未能嵌入`,
            result.formulaWarnings && `${result.formulaWarnings} 个公式需要核对`,
            result.videos && `${result.videos} 个视频以链接导出`,
            failed && `${failed} 个图表以源码保留`,
          ].filter(Boolean)
          flash(`已导出「${name}」${notices.length ? '。' + notices.join('，') : ''}。`, 'export')
        } catch {
          flash('无法生成 Word 文档。请重试。')
        } finally {
          exportingWord.current = false
        }
        return
      }
      if (format === 'plain') {
        saveMarkdownFile()
        return
      }
      // 知乎用 .md：可能要先上传图片，过程中给提示；拿不到网址时它自己会拦住并说明怎么办
      flash('正在准备知乎 Markdown 文件…')
      try {
        const out = await (await import('./saveFormats')).exportZhihuMarkdown(ed, titleRef.current, { onPhase: (t) => t && flash(t) })
        flash(out.text, out.ok ? 'export' : undefined)
        if (out.ok) scheduleSave()
      } catch (e) {
        flash('导出出错：' + String(e).slice(0, 120))
      }
    },
    [assetScope, exportHtmlFile, exportContentsTitle, flash, localFiles, publication, saveCurrentFile, saveFileCopy, saveMarkdownFile, scheduleSave],
  )

  const reviewExport = useCallback((target: ExportTarget = 'docx') => {
    const instance = editorRef.current
    if (!instance || instance.isDestroyed) return
    const issues = checkExport(instance, target)
    if (!issues.length) {
      const id = currentIdRef.current
      setPendingExportReview((pending) => pending?.id === id && pending.target === target &&
        !('fromZhihuPanel' in pending) && !pending.resume ? null : pending)
    }
    setExportReview({ target, issues })
  }, [])

  const finishExportReview = useCallback((target: ExportTarget, fromZhihuPanel = false) => {
    const id = currentIdRef.current
    setPendingExportReview((pending) => pending?.id === id && pending.target === target &&
      ('fromZhihuPanel' in pending) === fromZhihuPanel ? null : pending)
  }, [])

  const requestSave = useCallback((format: SaveFormat, layout?: PublicationLayout) => {
    if (format === 'zhihu-draft') {
      setZhihuOpen(true)
      return
    }
    if (format === 'card-image') {
      setCardExportOpen(true)
      return
    }
    if (format === 'cloud-share') {
      if (!cloudConfig) {
        flash('公开分享链接仅在在线版（dadealbit.xyz/editor/）可用。')
        return
      }
      setCloudFocusShare(true)
      setCloudOpen(true)
      return
    }
    const instance = editorRef.current
    if (format === 'latex') {
      if (!instance || instance.isDestroyed) return
      const source = instance.state.doc
      const title = titleRef.current
      flash('正在生成 LaTeX 源码…')
      void import('./publication/exportLatex')
        .then(({ exportLatex }) => exportLatex(instance, title, source))
        .then(({ blob, filename, warnings }) => {
          actions.downloadBlob(filename, blob)
          flash(`已导出「${filename}」。请用 XeLaTeX 编译。${warnings.join('。')}`, 'export')
        })
        .catch((error: unknown) => flash(error instanceof Error ? `LaTeX 导出失败。${error.message}` : 'LaTeX 导出失败。'))
      return
    }
    if (format === 'wechat') {
      if (!instance || instance.isDestroyed) return
      flash('正在生成微信公众号矢量公式排版…')
      const title = titleRef.current
      void import('./publication/wechatExport').then(({ copyForWechatOfficialAccount }) => copyForWechatOfficialAccount(instance, title))
        .then((res) => flash(res.text, res.ok ? 'export' : undefined))
        .catch((err) => flash('微信公众号排版复制失败：' + (err instanceof Error ? err.message : String(err)).slice(0, 100)))
      return
    }
    if (format === 'platform-copy') {
      if (!instance || instance.isDestroyed) return
      setPlatformCopyOpen(true)
      return
    }
    if (format === 'zhihu-copy') {
      if (!instance || instance.isDestroyed) return
      void (async () => {
        try {
          const projected = await exportDiagrams(actions.buildExportBody(instance, 'zhihu'), 'docx')
          const rawHtml = projected.html
          const textOnly = rawHtml.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()
          if (!textOnly && !/<img|data-video-src|data-latex/.test(rawHtml)) {
            flash('正文为空，请先输入内容再复制。')
            return
          }
          const { html, formulas } = toZhihuPasteHtml(rawHtml)
          const copied = await copyZhihuRichContent(html)
          if (!copied) {
            flash('无法访问剪贴板，请改用「存到知乎草稿箱」或「导出知乎用 Markdown」。')
            return
          }
          window.open('https://zhuanlan.zhihu.com/write', '_blank', 'noopener,noreferrer')
          const hasImg = /<img[^>]*src="data:/i.test(html)
          const hasTable = /<table\b/i.test(html)
          const note = hasImg || hasTable ? '（含图片/表格时用扩展「存到知乎草稿箱」效果更稳）' : ''
          flash(`已复制知乎格式${formulas ? `（含 ${formulas} 个公式）` : ''}并打开写作页，切过去按 Ctrl+V 即可${note}。`)
        } catch {
          flash('复制知乎格式失败，请改用「存到知乎草稿箱」面板。')
        }
      })()
      return
    }
    if (LOCAL_FILE_EDITING && instance && !instance.isDestroyed && (format === 'docx' || format === 'pdf' || format === 'zhihu')) {
      const issues = checkExport(instance, format)
      if (issues.length) {
        setExportReview({ target: format, issues, resume: format, layout: layout ?? publication })
        return
      }
      finishExportReview(format)
    }
    void saveAs(format, layout)
  }, [assetScope, exportContentsTitle, finishExportReview, flash, publication, saveAs])

  const chooseSaveFormat = useCallback((format: SaveFormat) => {
    if (LOCAL_FILE_EDITING && (format === 'docx' || format === 'pdf')) setPublicationFormat(format)
    else requestSave(format)
  }, [requestSave])

  const recheckExport = () => {
    if (pendingExportReview?.id !== currentIdRef.current) return
    if ('fromZhihuPanel' in pendingExportReview) {
      setZhihuResume(pendingExportReview.target)
      setZhihuOpen(true)
    } else if (pendingExportReview.resume) requestSave(pendingExportReview.resume, pendingExportReview.layout)
    else reviewExport(pendingExportReview.target)
  }

  const toggleReading = useCallback(() => {
    if (localOperation || (editorRef.current && !editorRef.current.isEditable && !reading)) return
    if (!reading) {
      closeSidebar()
      setTypographyOpen(false)
      setEffectOpen(false)
    }
    setReading(!reading)
  }, [closeSidebar, localOperation, reading])

  useLayoutEffect(() => {
    if (!reading || !editor || editor.isDestroyed) return
    const wasEditable = editor.isEditable
    editor.view.dispatch(editor.state.tr.setMeta(readingModeKey, true))
    editor.setEditable(false, false)
    return () => {
      if (editor.isDestroyed) return
      editor.view.dispatch(editor.state.tr.setMeta(readingModeKey, false))
      editor.setEditable(wasEditable, false)
    }
  }, [editor, reading])

  /* ---------- 视图：Markdown 输入开关（开=语法自动转换，关=原样输入） ---------- */
  const toggleMarkdownInput = useCallback(() => {
    // 先把当前内容落到 mdRef，编辑器重建时用它续上
    const ed = editorRef.current
    if (ed) mdRef.current = actions.getMarkdown(ed)
    setMarkdownInput((v) => !v)
  }, [])

  const api: EditorApi = useMemo(() => {
    const ed = () => editorRef.current
    const live = (): Editor | null => {
      const instance = editorRef.current
      return instance && !instance.isDestroyed ? instance : null
    }
    const run = (fn: (e: Editor) => void) => () => {
      const instance = live()
      if (instance) fn(instance)
    }
    return {
      editor: editorRef.current,
      /** 工具栏按钮点完把焦点交还编辑器（必须取当前实例，不能用快照） */
      focus: () => live()?.commands.focus(),
      undo: run(actions.undo),
      redo: run(actions.redo),
      clearFormat: run(actions.clearFormat),
      toggleBold: run(actions.toggleBold),
      toggleItalic: run(actions.toggleItalic),
      setHeading: (level) => run((e) => actions.setHeading(e, level))(),
      setParagraph: run(actions.setParagraph),
      toggleList: run(actions.toggleList),
      toggleOrderedList: run(actions.toggleOrderedList),
      toggleQuote: run(actions.toggleQuote),
      insertHr: run(actions.insertHr),
      toggleCodeBlock: run(actions.toggleCodeBlock),
      pickImage: () => {
        const targetDocId = currentIdRef.current
        actions.pickFile('image/*', async (file) => {
          if (!live() || currentIdRef.current !== targetDocId) return
          if (file.size > actions.MAX_IMAGE_FILE) {
            window.alert('图片大小超过 12 MB。请压缩后重新插入。')
            return
          }
          try {
            const url = await actions.prepareImageDataUrl(file)
            const currentInstance = live()
            if (!currentInstance || currentIdRef.current !== targetDocId) return
            actions.insertImage(currentInstance, url, file.name)
          } catch (e) {
            // 读不出来要说一声，别让用户以为"点了没反应"
            window.alert('无法读取图片：' + String(e).slice(0, 80))
          }
        })
      },
      openVideo: () => setVideoOpen(true),
      insertVideo: (url) => {
        const instance = ed()
        if (!instance) return false
        return actions.insertVideo(instance, url)
      },
      openLink: () => setLinkOpen(true),
      insertLink: (text, url) => run((e) => actions.insertLink(e, text, url))(),
      openMath: () => {
        setMathSeed({ latex: '', display: false, pos: null })
        setMathOpen(true)
      },
      openTable: () => setTableOpen(true),
      insertTable: (rows, cols) => run((e) => actions.insertTable(e, rows, cols))(),
      openMarkdownFile,
      saveMarkdownFile,
      exportHtmlFile,
      exportPdf: () => requestSave('pdf'),
      toggleMarkdownInput,
      toggleOutline: () => toggleSidebarTab('outline'),
      toggleFullscreen: () => actions.toggleFullscreen(),
      theme,
      setTheme,
      resetCurrentDoc: () => {
        // 会连着标题一起覆盖，必须先问一句（正文能撤销，标题撤不回来）
        if (!window.confirm('把当前文档的正文和标题都换回示例内容？这一步不方便撤销。')) return
        const instance = ed()
        if (instance) actions.setMarkdown(instance, DEMO_MD)
        mdRef.current = DEMO_MD
        titleRef.current = ''
        setTitle('')
        persistDraft(DEMO_MD)
      },
      getMarkdown: currentMarkdown,
    }
  }, [
    currentMarkdown,
    exportHtmlFile,
    editor,
    openMarkdownFile,
    persistDraft,
    requestSave,
    saveMarkdownFile,
    // theme 必须在这里：菜单里的对号靠 api.theme 判断，
    // 漏了它就会出现"切到深色、勾还留在浅色/跟随系统"（实测踩过）
    theme, toggleSidebarTab,
    toggleMarkdownInput,
  ])

  /* ---------- 快捷键：动作注册 + 全局拦截 ----------
     统一在 window 捕获阶段处理，这样焦点在标题、工具栏里也生效；
     同时能"吞掉"被改掉的 TipTap 内置键位（否则改了键旧键还会触发）。 */
  const openDocsModal = useCallback(() => chooseSidebarTab('library'), [chooseSidebarTab])
  const openSearchModal = useCallback(() => setSearchOpen(true), [])
  const openShortcutsModal = useCallback(() => setShortcutsOpen(true), [])
  const openCommandPalette = useCallback(() => {
    const instance = editorRef.current
    if (instance && !instance.isDestroyed) dismissSlashCommands(instance)
    setTypographyOpen(false)
    setEffectOpen(false)
    setCommandPaletteMode(true)
  }, [])
  useEditorShortcuts({
    api,
    reading,
    shortcutsOpen,
    academicAssistantOpen,
    saveCurrentFile,
    createDocument,
    toggleReading,
    openDocs: openDocsModal,
    openSearch: openSearchModal,
    openShortcuts: openShortcutsModal,
    openCommandPalette,
  })

  const getAssistantDocumentId = useCallback(() => currentIdRef.current, [])

  const toolbarControlsRef = useRef<ToolbarModeControls | null>(null)
  const showEffects = useCallback(() => {
    if (sidebarDrawer()) setSidebarTab(undefined)
    setTypographyOpen(false)
    setEffectOpen(true)
  }, [])

  const openEffects = LOCAL_FILE_EDITING && !__NO_MOUSE_EFFECT__ ? showEffects : undefined

  const handlers: ToolbarHandlers = useMemo(
    () => ({
      openFormula: () => {
        setMathSeed({ latex: '', display: false, pos: null })
        setMathOpen(true)
      },
      openTable: () => setTableOpen(true),
      openLink: () => setLinkOpen(true),
      openVideo: () => setVideoOpen(true),
      openHelp: () => setHelpOpen(true),
      openFeedback: () => setFeedbackOpen(true),
      openSearch: () => setSearchOpen(true),
      openCommandPalette,
      openAcademicAssistant: () => {
        if (sidebarDrawer()) setSidebarTab(undefined)
        setAssistantTab('ai')
        setAcademicAssistantOpen(true)
      },
      toggleAcademicAssistant: () => {
        if (sidebarDrawer()) setSidebarTab(undefined)
        if (academicAssistantOpen && assistantTab === 'ai') {
          closeAcademicAssistant()
        } else {
          setAssistantTab('ai')
          setAcademicAssistantOpen(true)
        }
      },
      academicAssistantOpen,
      outlineOpen,
      toggleSplitView: () => setSplitOpen((open) => !open),
      splitView: splitOpen,
      toggleTypewriterMode,
      typewriter,
      autoFadeChrome,
      toggleAutoFadeChrome,
      openWritingGoal,
      openShortcuts: () => setShortcutsOpen(true),
      markdownInput,
      toggleMarkdownInput,
      derivationCheck,
      toggleDerivationCheck,
      pickImage: () => api.pickImage(),
      openPlot: PLOT_TOOLS ? () => openPlot() : undefined,
      openArtwork: PLOT_TOOLS ? () => openArtwork() : undefined,
      checkDocument,
      importMarkdownDraft: LOCAL_FILE_EDITING ? () => void openMarkdownFile(false) : undefined,
      importZhihuLink: ZHIHU_LINK_IMPORT ? () => setZhihuImport({}) : undefined,
      openOriginalMarkdown: LOCAL_FILE_EDITING &&
        localFilePickers().showOpenFilePicker && window.crypto?.subtle ? () => void openMarkdownFile(true) : undefined,
      openDocumentFolder: LOCAL_FILE_EDITING && localFilePickers().showDirectoryPicker ? () => openDocumentFolder() : undefined,
      openWorkspace: LOCAL_FILE_EDITING && localFilePickers().showDirectoryPicker
        ? () => toggleSidebarTab('workspace') : undefined,
      openMarkdownSource: LOCAL_FILE_EDITING ? openMarkdownSource : undefined,
      toggleWritingFocus: LOCAL_FILE_EDITING ? () => setWritingFocus((value) => !value) : undefined,
      toggleReadingMode: LOCAL_FILE_EDITING ? toggleReading : undefined,
      toggleScratchPad: () => setScratchOpen((open) => !open),
      insertLectureBlock: (language) => {
        const samples = {
          'dadealbit-plot': { expression: 'a*x^2+b*x+c', x: [-6, 6], y: [-10, 10],
            parameters: { a: { min: -3, max: 3, step: 0.1, value: 1 }, b: { min: -3, max: 3, step: 0.1, value: 0 },
              c: { min: -3, max: 3, step: 0.1, value: 0 } } },
        }
        editorRef.current?.chain().focus().insertContent({
          type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text: JSON.stringify(samples[language], null, 2) }],
        }).run()
      },
      insertQuantityBlock: () => {
        editorRef.current?.chain().focus().insertContent({
          type: 'codeBlock', attrs: { language: QUANTITY_LANGUAGE }, content: [{ type: 'text', text: QUANTITY_SAMPLE }],
        }).run()
      },
      insertCallout: editor?.schema.nodes.githubAlert ? () => {
        editor.chain().focus().insertContent({ type: 'githubAlert', attrs: { kind: 'TIP' },
          content: [{ type: 'paragraph' }] }).run()
      } : undefined,
      // 任务复用 listItem + taskChecked，按实际注册的命令判断支持情况。
      toggleTaskList: typeof editor?.commands.toggleTaskList === 'function'
        ? () => { editor.chain().focus().toggleTaskList().run() } : undefined,
      openEquationTools: LOCAL_FILE_EDITING ? () => setEquationToolsOpen(true) : undefined,
      openObjectTools: LOCAL_FILE_EDITING ? () => setObjectToolsOpen(true) : undefined,
      openAssetManager: LOCAL_FILE_EDITING ? () => setAssetDocumentId(currentIdRef.current) : undefined,
      openScholarTools: LOCAL_FILE_EDITING ? setScholarTab : undefined,
      openMacroDefinitions: LOCAL_FILE_EDITING ? () => {
        const instance = editorRef.current
        if (!instance) return
        const existing = documentMacros(instance.state.doc).positions[0]
        if (existing !== undefined) { actions.gotoPos(instance, existing); return }
        const first = instance.state.doc.firstChild
        const at = first?.type.name === 'heading' ? first.nodeSize : 0
        instance.chain().insertContentAt(at, {
          type: 'codeBlock', attrs: { language: MACRO_LANGUAGE },
          content: [{ type: 'text', text: '\\newcommand{\\RealSet}{\\mathbb{R}}' }],
        }).setTextSelection(at + 1).focus().scrollIntoView().run()
      } : undefined,
      insertMermaidDiagram: LOCAL_FILE_EDITING ? () => {
        editorRef.current?.chain().focus().insertContent({
          type: 'codeBlock', attrs: { language: MERMAID_LANGUAGE },
          content: [{ type: 'text', text: MERMAID_SAMPLE }],
        }).run()
      } : undefined,
      openExportPreflight: LOCAL_FILE_EDITING ? () => reviewExport() : undefined,
      writingFocus,
      exportMathDiag,
    }),
    [api, checkDocument, derivationCheck, toggleDerivationCheck, exportMathDiag, markdownInput, toggleMarkdownInput, openCommandPalette, openDocumentFolder, openMarkdownFile, openMarkdownSource, openPlot, openArtwork, reviewExport,
      toggleSidebarTab, writingFocus, toggleReading, splitOpen,
      toggleTypewriterMode, typewriter, openWritingGoal, autoFadeChrome, toggleAutoFadeChrome, academicAssistantOpen, assistantTab, closeAcademicAssistant, outlineOpen, editor],
  )

  const groups = useMemo(() => toolbarGroups(api, handlers), [api, handlers])
  const writing = useMemo(() => writingControls(handlers), [handlers])
  const toolbarActions = useMemo(() => indexToolbar(groups), [groups])
  const insertCommands = useMemo(() => slashCommands(toolbarActions, () => {
    setMathSeed({ latex: '', display: false, pos: null, startWithOcr: true })
    setMathOpen(true)
  }), [toolbarActions])

  const chooseSlashCommand = (match: SlashCommandMatch, item: CommandItem) => {
    const instance = editorRef.current
    if (instance && !instance.isDestroyed && removeSlashCommand(instance, match)) item.run()
  }
  const slashIndex = (match: SlashCommandMatch) =>
    slashChoice?.from === match.from && slashChoice.query === match.query ? slashChoice.index : 0
  slashKeys.current = (event, match) => {
    const matches = filterCommandItems(insertCommands, match.query)
    if (!matches.length) return false
    const index = slashIndex(match) % matches.length
    if (event.key === 'Enter') chooseSlashCommand(match, matches[index])
    else {
      const delta = event.key === 'ArrowUp' ? -1 : 1
      setSlashChoice({ from: match.from, query: match.query, index: (index + delta + matches.length) % matches.length })
    }
    return true
  }

  const paletteItems = useMemo(() => {
    if (!commandPaletteMode) return []
    const documents = [...activeDocs].sort((left, right) => Number(right.id === currentId) - Number(left.id === currentId) ||
      Number(openDocumentIds.includes(right.id)) - Number(openDocumentIds.includes(left.id)) || right.at - left.at)
    const folderNames = new Map(folders.map((folder) => [folder.id, folder.name]))
    const documentItems: CommandItem[] = documents.map((doc) => ({
      id: `doc:${doc.id}`, label: docLabel(doc.id === currentId ? { ...doc, title } : doc), group: '文档',
      keywords: '笔记 草稿 标签页 打开 切换 ' + ((doc.folderId && folderNames.get(doc.folderId)) ?? ''),
      badge: (doc.folderId && folderNames.get(doc.folderId)) ?? (doc.id === currentId ? '当前文档' : '未分类'),
      run: () => { if (switchDoc(doc.id)) api.focus() },
    }))
    const headingItems: CommandItem[] = editor ? actions.getOutline(editor).map(({ pos, text, level }) => ({
      id: `heading:${pos}`, label: text, keywords: '章节 标题 大纲 跳转', group: '章节', description: `H${level}`,
      run: () => { if (!editor.isDestroyed) actions.gotoPos(editor, pos) },
    })) : []
    const commands = paletteCommands({
      actions: toolbarActions, slash: insertCommands, writing, toolbar: toolbarControlsRef,
      setTheme: api.setTheme, reading, canShare: Boolean(cloudConfig),
      onSave: chooseSaveFormat, onCreate: () => createDocument(), onEffects: openEffects,
    })
    return [...documentItems, ...headingItems, ...commands]
  }, [activeDocs, api, chooseSaveFormat, commandPaletteMode, createDocument, currentId, editor, folders,
    insertCommands, openDocumentIds, openEffects, reading, switchDoc, title, toolbarActions, writing])

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || !slashMatch || commandPaletteMode || reading) return
    const selected = slashIndex(slashMatch)
    const count = filterCommandItems(insertCommands, slashMatch.query).length
    const surface = editor.view.dom
    surface.setAttribute('aria-controls', 'zh-slash-command-list')
    if (selected < count) surface.setAttribute('aria-activedescendant', `zh-slash-command-list-${selected}`)
    return () => {
      surface.removeAttribute('aria-controls')
      surface.removeAttribute('aria-activedescendant')
    }
  }, [editor, commandPaletteMode, insertCommands, reading, slashChoice, slashMatch])

  /* 长文阅读进度条与「回到顶部」按钮状态（rAF 节流 + passive 监听） */
  useEffect(() => {
    let frame = 0
    const measure = () => {
      frame = 0
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
      const progress = maxScroll > 200 ? Math.min(1, Math.max(0, scrollY / maxScroll)) : 0
      const showTop = scrollY > 600
      setScrollState((prev) =>
        Math.abs(prev.progress - progress) < 0.005 && prev.showTop === showTop
          ? prev
          : { progress, showTop },
      )
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure) }
    measure()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule, { passive: true })
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [currentId, reading])

  const confirmMath = useCallback(
    (latex: string, display: boolean) => {
      const ed = editorRef.current
      if (!ed) return
      if (mathSeed.guard) {
        if (applyGuardedMath(mathSeed.guard, latex, display)) ed.view.focus()
        return
      }
      /* 编辑已有公式时把 `display` 一起传下去 —— 用户在弹窗里把「行内 / 行间」
         切一下，本来就是想换排版（"让这个公式单独占一行"）。
         以前这里不传，于是那个按钮在编辑状态下是摆设（详见 MathNode.updateMathAt）。
         返回值 false = 那个位置上已经不是公式了（位置失效）：这时**当新公式插入**，
         别让用户刚改好的内容凭空消失。 */
      if (mathSeed.pos === null || !actions.updateMathAt(ed, mathSeed.pos, latex, display)) {
        if (display) actions.insertMathBlock(ed, latex)
        else actions.insertMathInline(ed, latex)
      }
      scheduleSave()
    },
    [applyGuardedMath, mathSeed.guard, mathSeed.pos, scheduleSave],
  )

  return (
    <div ref={editorPage} className="editor-page" data-reading={reading || undefined} data-effect-ui={LOCAL_FILE_EDITING || undefined}>
      {scrollState.progress > 0.01 && (
        <div className="zh-read-progress" aria-hidden="true">
          <div className="zh-read-progress__bar" style={{ transform: `scaleX(${scrollState.progress})` }} />
        </div>
      )}
      {scrollState.showTop && (
        <button
          type="button"
          className="zh-back-to-top"
          title="回到顶部"
          aria-label="回到顶部"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        >
          ↑
        </button>
      )}
      {droppingMd && (
        <div className="zh-md-drop-overlay" aria-hidden="true">
          <div className="zh-md-drop-overlay__card">
            <div className="zh-md-drop-overlay__title">松开以打开 Markdown 文档</div>
            <div className="zh-md-drop-overlay__hint">将在新标签页打开，当前草稿不会被覆盖</div>
          </div>
        </div>
      )}
      {!reading && editor && <SelectionBubbleBar key={currentId} editor={editor}
        onColor={applyTextColor} onClearColor={clearTextColor} onLink={(text) => { setLinkText(text); setLinkOpen(true) }}
        onAcademic={handlers.openAcademicAssistant} onSpeak={speakWithPet} onClearFormat={api.clearFormat} />}
      {!reading && quickMath && quickMath.guard.documentId === currentId && quickMath.guard.editor === editor &&
        <Suspense fallback={null}><MathInlinePopover key={quickMath.guard.pos} anchor={quickMath.anchor} initialLatex={quickMath.latex} initialDisplay={quickMath.display}
          macros={documentMacros(quickMath.guard.doc).macros} onClose={closeQuickMath}
          onCommit={(latex, display, focus) => {
            applyGuardedMath(quickMath.guard, latex, display)
            closeQuickMath(focus)
          }}
          onFull={(latex, display, caret) => {
            if (validMathTarget(quickMath.guard)) {
              setMathSeed({ latex, display, caret, pos: quickMath.guard.pos, guard: quickMath.guard })
              setMathOpen(true)
            }
            closeQuickMath(false)
          }} /></Suspense>}
      {commandPaletteMode && <CommandPalette items={paletteItems} onClose={() => setCommandPaletteMode(false)} />}
      {slashMatch && !commandPaletteMode && !reading && <SlashCommandMenu items={insertCommands} query={slashMatch.query}
        anchor={slashMatch.anchor} listId="zh-slash-command-list" selectedIndex={slashIndex(slashMatch)}
        onSelect={(item) => chooseSlashCommand(slashMatch, item)} />}
      <style>{interactivePublicationCss}</style>
      {!reading && scratchOpen && currentId && <Suspense fallback={null}><ScratchPad key={currentId} documentId={currentId} onClose={() => setScratchOpen(false)} /></Suspense>}
      {academicAssistantOpen && editor && (!reading || assistantTab === 'pet') && <Suspense fallback={null}>
        <AcademicAssistantDrawer
          editor={editor}
          documentId={currentId}
          getDocumentId={getAssistantDocumentId}
          activeTab={assistantTab}
          onTabChange={selectAssistantTab}
          petOpen={petOpen}
          reading={reading}
          droppedAsk={droppedAsk}
          onClearDroppedAsk={clearDroppedAsk}
          onSpeakAnswer={speakWithPet}
          onPetPanelHost={setPetPanelHost}
          onAssistantStatus={handleAssistantStatus}
          onClose={closeAcademicAssistant}
        />
      </Suspense>}
      {reading && <button className="zh-reading-exit" type="button" onClick={toggleReading} title="退出阅读模式（Esc）">退出阅读模式</button>}
      {LOCAL_FILE_EDITING && publication.preset !== 'default' &&
        <style media="print" data-publication-print-layout>{printPublicationCss(publication, title)}</style>}
      <Toolbar
        focusEditor={api.focus}
        groups={groups}
        panelsOpen={typographyOpen || effectOpen}
        onDismissPanels={() => {
          setTypographyOpen(false)
          setEffectOpen(false)
        }}
        extraLeading={
          <div className="zh-tb-wrap">
            <button type="button" className={`zh-btn${sidebarTab === 'library' ? ' zh-btn--active' : ''}`}
              title={`我的文档（共 ${activeDocs.length} 篇）`} aria-expanded={sidebarTab === 'library' && !reading}
              onMouseDown={(event) => event.preventDefault()} onClick={() => toggleSidebarTab('library')}>
              <IconOpen /><span className="zh-btn__label">文档</span>
            </button>
          </div>
        }
        toolbarControlsRef={toolbarControlsRef}
        typographyMenu={(toolbarControls) => (
          <TypographyMenu
            open={typographyOpen}
            onOpenChange={setTypographyOpen}
            typography={typography}
            onChange={setTypography}
            onColor={applyTextColor}
            onClearColor={clearTextColor}
            hasSelection={hasSelection}
            customFonts={customFonts}
            onCustomFontsChange={setCustomFonts}
            pageBackground={pageBackground}
            onPageBackgroundChange={setPageBackground}
            theme={api.theme}
            onThemeChange={api.setTheme}
            toolbarControls={toolbarControls}
            onOpenEffects={openEffects}
            writingControls={writing}
          />
        )}
        effectPanel={
          // 纯净版构建里这个常量是 true，特效面板（连同特效代码）都不会出现
          !LOCAL_FILE_EDITING || __NO_MOUSE_EFFECT__ || !(effectOpen || effectMounted) ? null : (
            <Suspense fallback={null}><EffectPanel
              documentId={currentId}
              open={effectOpen}
              onOpenChange={setEffectOpen}
              settings={effect}
              onChange={setEffect}
              onReset={() => setEffect(resetMouseEffectSettings())}
            /></Suspense>
          )
        }
        saveMenu={<SaveMenu onPick={chooseSaveFormat} onPreflight={handlers.openExportPreflight} localFileName={localFile?.handle.name} />}
        documentTabs={LOCAL_FILE_EDITING && !reading ? <DocumentTabs currentId={currentId} onSelect={switchDoc}
          onClose={closeDocumentTab} onCloseOthers={closeOtherDocumentTabs} onCloseRight={closeRightDocumentTabs}
          onDuplicate={duplicateDocument} onReorder={reorderDocumentTabs} onCreate={createDocument} tabs={openDocumentIds.flatMap((id) => {
            const doc = activeDocs.find((item) => item.id === id)
            if (!doc) return []
            const file = localFiles.get(id)
            const status = diskStatuses.get(id)
            const diskPending = status && status.file === file && status.md === doc.md && !status.saved
            const pending = pendingDraftIds.has(id) || Boolean(diskPending)
            const folderName = folders.find((folder) => folder.id === doc.folderId)?.name
            const description = diskPending ? '有待写回原文件的改动' : pending ? '草稿有待保存'
              : file ? `已关联原文件 ${file.handle.name}` : '浏览器草稿'
            return [{ id, title: docLabel(id === currentId ? { ...doc, title } : doc), pending,
              description: folderName ? `${folderName} · ${description}` : description }]
          })} /> : undefined}
      />

      {!reading && <Suspense fallback={null}>
        <MobileInsertTools handlers={handlers} theme={theme} focusEditor={api.focus} editor={editor} onSaved={scheduleSave} />
      </Suspense>}

      {!reading && pendingExportReview?.id === currentId && (
        <div className="zh-fixbar zh-export-resume">
          <span>{exportTargetNames[pendingExportReview.target]}</span>
          <button type="button" className="zh-pill zh-pill--primary" onClick={recheckExport}>
            {'fromZhihuPanel' in pendingExportReview || pendingExportReview.resume ? '重新检查并继续导出' : '重新检查导出问题'}
          </button>
          <button type="button" className="zh-fixbar__close" aria-label="关闭导出复查提示"
            onClick={() => setPendingExportReview(null)}>✕</button>
        </div>
      )}

      {/* 文档体检提示条：图片打不开 / 公式渲染不出来时自己浮出来 */}
      {fixNote ? (
        <div className="zh-fixbar zh-fixbar--ok">
          {fixNote.effect && <ExportFeedback key={fixNote.id} effect={fixNote.effect} />}
          <span className="zh-fixbar__text" role="status">{fixNote.text}</span>
          <span className="zh-fixbar__spacer" />
          <button type="button" className="zh-fixbar__close" title="关闭提示" onClick={() => setFixNote(null)}>
            ✕
          </button>
        </div>
      ) : (
        (issues.images > 0 || issues.math > 0 || issues.raw > 0) &&
        !issuesHidden && (
          <div className="zh-fixbar">
            {issues.images > 0 && (
              <>
                <span className="zh-fixbar__text">
                  有 <b>{issues.images}</b> 张本地图片待导入。请选择 Markdown 文件所在的文件夹。
                </span>
                <button
                  type="button"
                  className="zh-pill zh-pill--primary"
                  title="修复图片：选导出文件夹"
                  onClick={() => LOCAL_FILE_EDITING ? openDocumentFolder(true) : repairImages(true)}
                >
                  加载资源文件夹
                </button>
                <button
                  type="button"
                  className="zh-pill"
                  title="修复图片：手动选图片"
                  onClick={() => repairImages(false)}
                >
                  手动选图片
                </button>
              </>
            )}
            {issues.math > 0 && (
              <>
                <span className="zh-fixbar__text">
                  <b>{issues.math}</b> 个公式需要修复
                  {issues.mathHard > 0 && <>，其中 <b>{issues.mathHard}</b> 个需要手动编辑</>}
                </span>
                {issues.math > issues.mathHard && (
                  <button type="button" className="zh-pill zh-pill--primary" title="一键修复公式" onClick={fixMath}>
                    一键修复公式
                  </button>
                )}
              </>
            )}
            {issues.raw > 0 && (
              <>
                <span className="zh-fixbar__text">
                  📄 有 <b>{issues.raw}</b> 处公式文本尚未转换
                </span>
                <button type="button" className="zh-pill zh-pill--primary" title="把原文公式转成公式" onClick={fixRawMath}>
                  转成公式
                </button>
              </>
            )}
            <span className="zh-fixbar__spacer" />
            <button
              type="button"
              className="zh-fixbar__close"
              title="关闭提示"
              onClick={() => setIssuesHidden(true)}
            >
              ✕
            </button>
          </div>
        )
      )}

      <div className="editor-shell">
        {!reading && sidebarTab && <SidebarNav tab={sidebarTab} local={LOCAL_FILE_EDITING} zhihu={Boolean(cloudConfig)} onTab={chooseSidebarTab} onClose={closeSidebar}>
          <Suspense fallback={null}>
            {sidebarTab === 'library' && <DocumentLibrary key={String(libraryTemplates)} docs={activeDocs}
              trashed={docs.filter((doc) => doc.trashedAt)} currentId={currentId} currentTitle={title}
              folders={folders} folderFilter={folderFilter} onFolderSelect={setFolderFilter} onSaveFolder={saveFolder}
              onDeleteFolder={removeFolder} onMoveDocument={moveDocument} onNavigate={afterSidebarNavigate}
              onSwitch={switchDoc} onCreate={createDocument} onDuplicate={duplicateDocument}
              onCreateFromTemplate={(template, extra) => loadMarkdownFile(template.title, template.markdown, selectedDraftFolder, extra)}
              showTemplatesFirst={libraryTemplates} draftBackup={draftBackup} onSaveBeforeBackup={saveBeforeFolderBackup}
              onDelete={deleteDocument} onRestoreTrashed={restoreTrashedDocument}
              onPurgeTrashed={purgeTrashedDocument} onEmptyTrash={emptyTrashDocuments} onSaveVersion={saveVersion}
              onRestoreVersion={restoreVersion} onCompareVersion={LOCAL_FILE_EDITING ? compareVersion : undefined}
              onBackup={backupDocuments} onRestore={restoreDocuments}
              onCloudSync={cloudConfig ? () => { closeSidebar(); setRetryCloudId(undefined); setCloudOpen(true) } : undefined} />}
            {sidebarTab === 'outline' && (LOCAL_FILE_EDITING && editor
              ? <ChapterOutline editor={editor} includeContents={includeContents}
                onContentsChange={(enabled) => setDocumentOption('exportContents', enabled)}
                onNavigate={afterSidebarNavigate} />
              : <aside className="zh-outline" aria-label="大纲">
                {outline.length ? outline.map((item) => <button key={`${item.pos}-${item.text}`} type="button"
                  className={`zh-outline__item zh-outline__item--h${item.level}`} onClick={() => {
                    if (editor) actions.gotoPos(editor, item.pos)
                    afterSidebarNavigate()
                  }}>{item.text}</button>) : <div className="zh-outline__empty">当前文档无标题</div>}
              </aside>)}
            {sidebarTab === 'workspace' && (workspaceRoot ? <WorkspacePanel name={workspaceRoot.name} files={workspace.files}
              editor={editor} drafts={workspaceDrafts} onOpenResult={(result) => { void openWorkspaceResult(result); afterSidebarNavigate() }}
              active={activeWorkspaceFile} status={workspace.status}
              onOpen={(file) => { void openWorkspaceFile(file); afterSidebarNavigate() }}
              onChoose={workspace.choose} onReconnect={workspace.reconnect} onRefresh={() => void workspace.refresh(workspaceRoot)}
              onClose={closeSidebar} onRename={setRenameFile} autoAssets={autoAssets}
              onAutoAssets={(enabled) => {
                setAutoAssets(enabled)
                try { localStorage.setItem('dadealbit-auto-assets', enabled ? 'on' : 'off') } catch { /* 当前会话仍可使用。 */ }
              }} /> : <div className="zh-sidebar__empty">
                <p>选择磁盘上的 Markdown 文件夹，浏览文件、搜索正文与公式。</p>
                <button type="button" className="zh-btn-plain" onClick={workspace.choose}>选择文件夹</button>
              </div>)}
            {sidebarTab === 'zhihu' && cloudConfig && <ZhihuSidebarPanel
              host={[
                cloudConfig,
                editor,
                folders,
                saveFolder,
                loadMarkdownFile,
                snapshotDocuments,
                writeStore,
                currentIdRef,
                (id) => { setFolderFilter(id); setSidebarTab('library') },
                flash,
                afterSidebarNavigate,
                () => { closeSidebar(); setRetryCloudId(undefined); setCloudOpen(true) },
                (address, title) => setZhihuImport({ address, title }),
                scheduleSave,
                () => setZhihuOpen(true),
                handleDropToAsk,
                switchDoc,
              ]}
            />}
          </Suspense>
        </SidebarNav>}
        <div className="zh-split-layout" style={splitOpen
          ? { '--zh-split-left': `${splitRatio}fr`, '--zh-split-right': `${100 - splitRatio}fr` } as CSSProperties
          : undefined}>
        <div className="editor-card" data-writing-focus={!reading && writingFocus || undefined}
          data-typewriter={typewriterActive || undefined}
          id={LOCAL_FILE_EDITING && !reading ? 'zh-document-panel' : undefined}
          role={LOCAL_FILE_EDITING && !reading ? 'tabpanel' : undefined}
          aria-labelledby={LOCAL_FILE_EDITING && !reading ? documentTabId(currentId) : undefined}>
          <input
            className="zh-title"
            value={title}
            readOnly={reading}
            placeholder="请输入标题"
            onChange={(e) => {
              if (reading) return
              titleRef.current = e.target.value
              setTitle(e.target.value)
              scheduleSave()
            }}
          />
          {!reading && !title && storedMarkdown === DEMO_MD &&
            <button type="button" className="zh-btn-plain zh-start-template" onClick={showTemplates}>浏览写作模板</button>}
          {includeContents && editor && <PrintContents editor={editor} title={title} />}
          <div className="zh-editor-body" onClickCapture={(event) => {
            if (!LOCAL_FILE_EDITING || !(event.target instanceof Element)) return
            const path = event.target.closest('.ProseMirror a[href]')?.getAttribute('href')
            if (!path || !isLocalVideoLink(path)) return
            event.preventDefault()
            event.stopPropagation()
            setLocalVideo({ id: currentId, path })
          }}>
            <EditorContent editor={editor} />
            {LOCAL_FILE_EDITING && editor && <ScholarBibliography editor={editor} />}
          </div>
        </div>
        {splitOpen && editor && <Suspense fallback={null}>
          <SplitViewPane active={!reading} editor={editor} drafts={activeDocs} currentId={currentId}
            ratio={splitRatio} onResize={setSplitRatio} onEdit={openDraftAt} onClose={() => setSplitOpen(false)}
            resolveAsset={resolveSplitAsset} />
        </Suspense>}
        </div>

        {/* 光标进表格时，表格上方浮出加行 / 加列 / 删除等操作 */}
        {!reading && <TableMenu editor={editor} />}
        {!reading && <ImageMenu editor={editor} onEditPlot={PLOT_TOOLS ? openPlot : undefined}
          onEditArtwork={PLOT_TOOLS ? openArtwork : undefined} />}
        {!reading && editor && <EditorContextMenu key={currentId} editor={editor}
          openFormula={handlers.openFormula} openLink={handlers.openLink} openTable={handlers.openTable}
          openAcademic={handlers.openAcademicAssistant}
          feedback={flash} />}

      </div>

      <StatusBar
        onBackupReminder={draftBackup.reminder ? openDocsModal : undefined}
        documentId={currentId}
        folders={folders}
        folderId={docs.find(({ id }) => id === currentId)?.folderId}
        onMoveFolder={(id) => moveDocument(currentId, id)}
        goalRequest={goalRequest}
        wordCount={wordCount}
        selectionWordCount={selectionWordCount}
        savedAt={savedAt}
        draftPending={pendingDraftIds.has(currentId)}
        cloudState={cloudConfig ? cloudState : undefined}
        cloudSyncedAt={cloudBinding?.syncedAt}
        onCloudStatus={cloudConfig ? () => {
          setRetryCloudId(cloudState === 'failed' || cloudState === 'pending' ? currentId : undefined)
          setCloudOpen(true)
        } : undefined}
        outlineOpen={outlineOpen}
        saveFailed={saveFailed}
        fileModeReady={localFilesReady}
        localFileName={localFile?.handle.name}
        localFileStatus={localOperation === currentId ? '正在处理本地文件'
          : pendingDraftIds.has(currentId) ? '原文件有待保存的改动'
          : diskStatus?.file !== localFile || diskStatus?.md !== storedMarkdown ? '正在核对原文件'
          : diskStatus?.saved ? '已保存到原文件' : '原文件有待保存的改动'}
        onExport={chooseSaveFormat}
        onExportPreflight={handlers.openExportPreflight}
        petOpen={petOpen}
        onTogglePet={petOpen ? closePet : () => setPetOpen(true)}
      />
      {cloudConfig && editor && !reading && !mathOpen && <MobileMathBar editor={editor} onChoose={(latex, caret) => {
        flushSync(() => {
          setMathSeed({ latex, caret, display: false, pos: null })
          setMathOpen(true)
        })
      }} />}

      <Suspense fallback={null}>
        {zhihuImport && <ZhihuImportModal initialAddress={zhihuImport.address} initialTitle={zhihuImport.title} onPasteLink={zhihuImport.pasteLink}
          onClose={() => setZhihuImport(undefined)}
          onImport={(article) => {
            const opened = loadMarkdownFile(article.title + '.md', article.markdown)
            if (!opened) return false
            flash(article.linkedImages ? `知乎正文已导入。${article.linkedImages} 张图片保留为原网址。` : '知乎正文已导入为新草稿。')
            return true
          }} />}

        {sourceEdit && <MarkdownSourceModal initial={sourceEdit.initial} onPreview={previewSource} onReview={checkSource}
          onApply={applyMarkdownSource} onSave={saveCurrentFile}
          onClose={() => {
            setSourceEdit(null)
            requestAnimationFrame(() => {
              if (!document.querySelector('.zh-modal-mask')) editorRef.current?.commands.focus()
            })
          }} />}

        {assetDocumentId === currentId && editor && !reading && <DocumentAssetsModal key={assetDocumentId}
          editor={editor} scope={assetScope} canApply={() => currentIdRef.current === assetDocumentId}
          onRemoteSaved={() => { scheduleSave(); scanIssues() }}
          onClose={() => setAssetDocumentId(undefined)} onApplied={(count) => {
            setAssetDocumentId(undefined)
            scheduleSave()
            scanIssues()
            flash(`已修复 ${count} 处素材引用。`)
          }} />}
        {localVideo?.id === currentId && <LocalVideoModal key={localVideo.id + ':' + localVideo.path}
          path={localVideo.path} scope={assetScope} onClose={() => setLocalVideo(undefined)} />}
        {renameFile && <WorkspaceRenameModal file={renameFile} files={workspace.files} onCommit={renameWorkspaceFile}
          onClose={() => setRenameFile(undefined)} />}
        {publicationFormat && <PublicationLayoutModal format={publicationFormat} initial={publication} onClose={() => setPublicationFormat(undefined)} onApply={(layout) => {
          savePublicationLayout(layout)
          // 立即更新打印样式，PDF 在没有图表和预检问题时会直接调用 print()。
          flushSync(() => {
            setPublication(layout)
            setPublicationFormat(undefined)
          })
          requestSave(publicationFormat, layout)
        }} />}

        {equationToolsOpen && editor && <EquationToolsModal editor={editor} automatic={numberEquations}
          onToggle={(enabled) => setDocumentOption('numberEquations', enabled)} onClose={() => setEquationToolsOpen(false)}
          onJump={(pos) => {
            setEquationToolsOpen(false)
            gotoEquation(editor, pos)
          }}
          onInsert={(pos) => {
            if (!insertEquationReference(editor, pos)) return
            setEquationToolsOpen(false)
            scheduleSave()
          }} />}

        {objectToolsOpen && editor && <ObjectToolsModal editor={editor} onClose={() => setObjectToolsOpen(false)} />}
        {scholarTab && editor && <ScholarTools key={scholarTab} editor={editor} tab={scholarTab} onClose={() => setScholarTab(null)} />}
        {comparison && <VersionCompareModal comparison={comparison} feedback={compareFeedback}
          onRestore={restoreVersionChange} onClose={() => setComparison(null)} />}

        {exportReview && editor && <ExportPreflightModal review={exportReview}
          onTarget={exportReview.resume ? undefined : reviewExport}
          onClose={() => setExportReview(null)}
          onLocate={(pos) => {
            setPendingExportReview({ id: currentId, target: exportReview.target, resume: exportReview.resume, layout: exportReview.layout })
            setExportReview(null)
            gotoDocumentNode(editor, pos)
          }}
          onContinue={exportReview.resume ? () => {
            const { resume: format, layout } = exportReview
            setExportReview(null)
            if (format) {
              finishExportReview(format)
              if (format === 'pdf') requestAnimationFrame(() => void saveAs(format, layout))
              else void saveAs(format, layout)
            }
          } : undefined} />}

        {folderDocuments.length > 0 && (
          <div className="zh-modal-mask" onKeyDown={(event) => {
            if (event.key === 'Escape') setFolderDocuments([])
          }}>
            <div className="zh-modal" role="dialog" aria-modal="true" aria-label="选择要打开的文档">
              <div className="zh-modal__head">选择要打开的文档</div>
              <div className="zh-modal__body zh-local-documents">
                {folderDocuments.map(({ handle, directory }, index) => (
                  <button type="button" className="zh-btn-plain" key={index} autoFocus={index === 0} onClick={() => {
                    setFolderDocuments([])
                    void openLocalMarkdown(handle, directory).catch(() => flash('无法读取本地文档。'))
                  }}>{handle.name}</button>
                ))}
              </div>
              <div className="zh-modal__footer">
                <button type="button" className="zh-btn-plain" onClick={() => setFolderDocuments([])}>取消</button>
              </div>
            </div>
          </div>
        )}

        {localConflict === currentId && localFile && (
          <div className="zh-modal-mask" onKeyDown={(event) => {
            if (event.key === 'Escape' && !localOperation) setLocalConflict(null)
          }}>
            <div className="zh-modal" role="alertdialog" aria-modal="true" aria-labelledby="zh-local-conflict-title">
              <div className="zh-modal__head" id="zh-local-conflict-title">原文件已在外部修改</div>
              <div className="zh-modal__body">
                <p>「{localFile.handle.name}」与打开时的内容不同。</p>
                <p>重新加载会把当前草稿保留到版本历史。也可将当前内容另存为副本。</p>
                {localConflictError && <p role="alert">{localConflictError}</p>}
              </div>
              <div className="zh-modal__footer">
                <button type="button" className="zh-btn-plain" autoFocus disabled={!!localOperation} onClick={() => setLocalConflict(null)}>取消</button>
                <button type="button" className="zh-btn-plain" disabled={!!localOperation} onClick={saveFileCopy}>另存副本</button>
                <button type="button" className="zh-btn-solid" disabled={!!localOperation} onClick={reloadLocalFile}>重新加载原文件</button>
              </div>
            </div>
          </div>
        )}

        {cloudConfig && cloudOpen && <CloudSyncModal
          onClose={() => { setCloudOpen(false); setCloudFocusShare(false); setRetryCloudId(undefined) }}
          getCurrentDoc={snapshotCurrentDocument}
          prepareDocument={prepareCloudDocument}
          prepareShare={prepareShare}
          onLinked={linkCloudDocument}
          onUnlinked={unlinkCloudDocument}
          onOpenDoc={openCloudDocument}
          onSaveStatus={(id, value) => setCloudSaveStatus({ id, value })}
          retryDocumentId={retryCloudId}
          focusShare={cloudFocusShare}
          autoSaveEnabled={cloudAutoSave}
          onAutoSaveChange={setCloudAutoSave}
        />}
        {cardExportOpen && <ExportCardModal
          open
          editor={editor}
          title={title}
          onClose={() => setCardExportOpen(false)}
        />}
        {platformCopyOpen && editor && <PlatformCopyModal
          editor={editor}
          title={title}
          onFlash={(msg) => flash(msg, 'export')}
          onClose={() => setPlatformCopyOpen(false)}
        />}
        {plotSession && <PlotDialog initialState={plotSession.initialState} expression={plotSession.expression}
          onApply={applyPlot} onClose={closePlot} />}
        {artworkTarget && <ArtworkDialog project={artworkTarget.project} onApply={applyArtwork} onClose={closeArtwork} />}
        {!artworkTarget && incomingArtwork && <ArtworkPreview artwork={incomingArtwork} currentId={currentId}
          drafts={activeDocs.map(doc => ({
            id: doc.id, title: doc.id === currentId ? title : doc.title, open: openDocumentIds.includes(doc.id),
          }))}
          onApply={applyArtworkToDraft} onClose={() => setIncomingArtwork(null)} />}
        {mathOpen && <MathModal
          open
          macros={mathOpen && editor ? documentMacros(editor.state.doc).macros : undefined}
          initialLatex={mathSeed.latex}
          initialCaret={mathSeed.caret}
          initialDisplay={mathSeed.display}
          startWithOcr={mathSeed.startWithOcr}
          onClose={() => setMathOpen(false)}
          onConfirm={confirmMath}
          onPlot={PLOT_TOOLS && mathSeed.pos !== null ? plotMath : undefined}
        />}
        {tableOpen && <TableModal
          open
          onClose={() => setTableOpen(false)}
          onConfirm={(rows, cols) => api.insertTable(rows, cols)}
        />}
        {linkOpen && <LinkModal
          open
          initialText={linkText}
          onClose={() => { setLinkOpen(false); setLinkText('') }}
          onConfirm={(text, url) => api.insertLink(text, url)}
        />}
        {videoOpen && <VideoModal
          open
          onClose={() => setVideoOpen(false)}
          onConfirm={(url) => {
            if (!api.insertVideo(url)) window.alert('这个视频链接暂时认不出来，支持 B 站或 YouTube 链接')
          }}
        />}
        {helpOpen && <HelpModal
          open
          onClose={() => setHelpOpen(false)}
          onOpenShortcuts={() => {
            setHelpOpen(false)
            setShortcutsOpen(true)
          }}
        />}
      </Suspense>
      {searchOpen && <Suspense fallback={null}>
        <SearchBox editor={editor} docs={activeDocs} currentId={currentId} onSwitch={switchDoc}
          onClose={() => setSearchOpen(false)} />
      </Suspense>}
      {feedbackOpen && <Suspense fallback={null}>
        <FeedbackModal
          onClose={() => setFeedbackOpen(false)}
          wordCount={wordCount}
          sessionMs={sessionMs()}
          totalMs={totalUsageMs(sessionStartedAt())}
        />
      </Suspense>}
      <Suspense fallback={null}>
        {shortcutsOpen && <ShortcutModal open onClose={() => setShortcutsOpen(false)} />}
        {zhihuOpen && <ZhihuModal
          open
          editor={editor}
          docId={currentId}
          title={title}
          zhihuSource={cloudDocument?.zhihuSource}
          resumeExport={zhihuResume}
          onResumeHandled={() => setZhihuResume(undefined)}
          onExportReady={(target) => finishExportReview(target, true)}
          onClose={() => setZhihuOpen(false)}
          onLocateExport={(target, pos) => {
            if (target !== 'zhihu' && target !== 'zhihu-draft') return
            setPendingExportReview({ id: currentId, target, fromZhihuPanel: true })
            setZhihuOpen(false)
            if (editor) gotoDocumentNode(editor, pos)
          }}
          onRepairImages={(done) => repairImages(true, done)}
        />}
      </Suspense>
      <Suspense fallback={null}>
        {petOpen && (
          <Live2DPetWidget
            ref={attachPet}
            open={petOpen}
            drawerOpen={academicAssistantOpen}
            drawerPortalHost={assistantTab === 'pet' ? petPanelHost : null}
            onToggleDrawer={togglePetDrawer}
            onCloseDrawer={closeAcademicAssistant}
            onDropToAsk={handleDropToAsk}
            onClose={closePet}
          />
        )}
      </Suspense>
    </div>
  )
}
