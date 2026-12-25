import { useCallback, useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { ZhihuSourceMeta } from './documents'
import { useEscapeClose } from './useEscapeClose'
import { exportZhihuMarkdown } from './saveFormats'
import { loadImageBedConfig, saveImageBedConfig, type ImageBedConfig } from './imageBed'
import { localImageBlockText, zhihuImageStats, type ZhihuImageStats } from './zhihuImages'
import { buildExportBody, getMarkdown, renderMathml, setMarkdown } from './editorActions'
import { requestZhihuArticle, zhihuImportUrl } from './zhihuImport'
import ZhihuLiveDiffModal from './sync/ZhihuLiveDiffModal'
import { exportDiagrams } from './mermaidDiagrams'
import ExportPreflightModal from './publication/ExportPreflightModal'
import { checkExport, type ExportReview, type ExportTarget } from './publication/exportPreflight'
import {
  ZHIHU_EXT_DOWNLOAD_URL,
  ZHIHU_EXT_EDGE_STORE_URL,
  ZHIHU_EXT_REPO_URL,
  ZHIHU_EXT_VERSION,
  clearZhihuDraftLink,
  copyZhihuRichContent,
  getSavedZhihuDraft,
  probeZhihuDraftExtension,
  pushZhihuDraftViaExtension,
  saveZhihuDraftLink,
  supportsZhihuDraftUpdate,
  toZhihuPasteHtml,
  type SavedZhihuDraft,
} from './zhihuExtensionDraft'

type ZhihuExportTarget = Extract<ExportTarget, 'zhihu' | 'zhihu-draft'>

/** 默认图床仓库留空，由用户按需填写自己的公开仓库（owner/repo） */
const DEFAULT_BED_REPO = ''

interface Props {
  open: boolean
  editor: Editor | null
  docId?: string
  title: string
  zhihuSource?: ZhihuSourceMeta
  onClose(): void
  resumeExport?: ZhihuExportTarget
  onResumeHandled(): void
  onExportReady(target: ZhihuExportTarget): void
  onLocateExport(target: ExportTarget, pos: number): void
  /** 点「选图片文件夹修复」：父组件走修复流程（选文件夹 → 按文件名嵌进文档），完了回调 done() 让面板重新体检 */
  onRepairImages?: (done: () => void) => void
}

const TOKEN_KEY = 'md-editor-zhihu-v1'
const ADDR_KEY = 'md-editor-zhihu-addr-v1'
const DEFAULT_ADDR = 'http://127.0.0.1:5174'
const DRAFT_LIST_URL = 'https://www.zhihu.com/creator/manage/creation/draft?type=article'
const ZHIHU_WRITE_URL = 'https://zhuanlan.zhihu.com/write'

function sanitizeAssistantAddr(raw: string | null): string {
  if (!raw) return DEFAULT_ADDR
  try {
    const parsed = new URL(raw.trim())
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.origin
    }
  } catch {
    /* ignore malformed address */
  }
  return DEFAULT_ADDR
}

function loadAssistantConfig() {
  try {
    return {
      address: sanitizeAssistantAddr(localStorage.getItem(ADDR_KEY)),
      token: localStorage.getItem(TOKEN_KEY) || '',
    }
  } catch {
    return { address: DEFAULT_ADDR, token: '' }
  }
}

interface Result {
  ok: boolean
  saved?: boolean
  /** 这次是"更新了同名的旧草稿"（true）还是"新建了一篇"（false） */
  reusedDraft?: boolean
  /** 失败时助手存下来的现场目录（截图 + 页面 + 日志），发出去就能定位问题 */
  failureDir?: string | null
  title?: string
  previewText?: string
  formulasInserted?: number
  formulasFailed?: number
  formulasInDraft?: number
  imagesInserted?: number
  imagesFailed?: number
  imagesExpected?: number
  imagesInDraft?: number
  tablesInDraft?: number
  draftUrl?: string
  warnings?: string[]
  error?: string
  needLogin?: boolean
}

/** 自检结果：助手拿一篇临时草稿把正文 / 公式 / 图片 / 表格各跑一遍 */
interface SelfCheckResult {
  ok: boolean
  steps?: { name: string; ok: boolean; detail?: string }[]
  summary?: string
  note?: string
  error?: string
  title?: string
}

/** 图片：把 base64 留在 HTML 里交给助手处理（助手整篇一次粘过去，知乎自己接管托管） */
function prepareZhihuHtml(html: string): { html: string; images: number; videos: number } {
  const images = imageCountOf(html)
  const videos = (html.match(/data-video-src=/g) ?? []).length
  return { html, images, videos }
}

/** 内嵌 data: 图片的张数（这些知乎会接手托管） */
const imageCountOf = (html: string) => (html.match(/<img[^>]*src="data:/g) ?? []).length

interface DraftPreview { title: string; html: string; document: string; warnings: string[] }

function previewDocument(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html
  for (const formula of template.content.querySelectorAll('[data-latex]')) {
    formula.innerHTML = renderMathml(formula.getAttribute('data-latex') ?? '', formula.hasAttribute('data-math-block'))
  }
  for (const image of template.content.querySelectorAll('img')) {
    if (!(image.getAttribute('src') ?? '').startsWith('data:image/')) image.replaceWith(`〔外链图片${image.alt ? ` · ${image.alt}` : ''}〕`)
  }
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
    <style>body{font:16px/1.7 system-ui,sans-serif;margin:20px;color:#191b1f;background:white;overflow-wrap:anywhere}
    img{max-width:100%;height:auto}figure{margin:1em 0} table{border-collapse:collapse} td,th{border:1px solid #bbb;padding:4px 8px}
    pre{overflow:auto;background:#f5f5f5;padding:8px} math[display=block]{margin:1em 0} [data-video-src]::after{content:'〔嵌入视频〕'}</style>
    <body>${template.innerHTML}</body></html>`
}
/** 正文是不是真的空的（只去看 HTML 里的文字） */
function looksEmpty(html: string): boolean {
  const text = html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim()
  const hasMedia = /<img|data-video-src|data-latex/.test(html)
  return text.length === 0 && !hasMedia
}

/** 「存到知乎草稿箱」：通过本机助手（scripts/zhihu-assistant.mjs）驱动你已登录的知乎写作页 */
export default function ZhihuModal({ open, editor, docId, title, zhihuSource, resumeExport, onResumeHandled, onExportReady, onClose, onLocateExport, onRepairImages }: Props) {
  const onlineSimple = import.meta.env.MODE === 'online' && location.protocol !== 'file:'
  /** 导出 .md 的反馈（和助手上传的 result 分开，互不干扰） */
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [savedDraft, setSavedDraft] = useState<SavedZhihuDraft | null>(() => getSavedZhihuDraft(docId))
  const [addr, setAddr] = useState(() => loadAssistantConfig().address)
  const [token, setToken] = useState(() => loadAssistantConfig().token)
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [extState, setExtState] = useState<{ checked: boolean; available: boolean; version?: string }>({
    checked: false,
    available: false,
  })
  const [extGuideOpen, setExtGuideOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [diffBusy, setDiffBusy] = useState(false)
  const [diffError, setDiffError] = useState('')
  const [liveDiff, setLiveDiff] = useState<{
    liveTitle: string
    liveMarkdown: string
    localMarkdown: string
    sourceUrl: string
  } | null>(null)
  const extProbeSeq = useRef(0)
  const autoStartedRef = useRef(false)
  const pushViaExtensionRef = useRef<(version?: string) => Promise<void>>(() => Promise.resolve())
  const [assistantUp, setAssistantUp] = useState<boolean | null>(null)
  const [assistantOperation, setAssistantOperation] = useState<'start' | 'stop'>()
  const managedConnection = useRef<{ address: string; token: string } | null>(null)
  const managedAssistant = managedConnection.current !== null
  const [loginMsg, setLoginMsg] = useState<string | null>(null)
  const [selfChecking, setSelfChecking] = useState(false)
  const [selfCheck, setSelfCheck] = useState<SelfCheckResult | null>(null)
  /** 图床设置（不用助手时，编辑器直接用 GitHub 令牌上传） */
  const [bed, setBed] = useState<ImageBedConfig>(() => {
    const saved = loadImageBedConfig()
    return saved.repo ? saved : { repo: DEFAULT_BED_REPO, token: saved.token }
  })
  const [bedOpen, setBedOpen] = useState(false)
  /** 推送前的图片体检：本地路径的图片知乎拿不到，必须当场拦下来（见 zhihuImages.ts） */
  const [imgCheck, setImgCheck] = useState<ZhihuImageStats | null>(null)
  const [exportReview, setExportReview] = useState<ExportReview | null>(null)
  const [draftPreview, setDraftPreview] = useState<DraftPreview | null>(null)
  const previewSequence = useRef(0)
  const probeSeq = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  // 上传中不让 Esc 关掉面板（否则进度和结果都看不到，用户会以为没在跑）
  useEscapeClose(open && !busy && !exportReview, () => draftPreview ? setDraftPreview(null) : onClose())

  /* 探测助手（打开时、改地址时、令牌失焦时都会重测）
     - 令牌走请求头，不放 URL（避免留在日志/历史里）
     - 用序号丢弃过期响应：先发的慢响应不能覆盖后发的快响应 */
  const probe = useCallback((nextAddr: string, nextToken: string) => {
    const seq = ++probeSeq.current
    setAssistantUp(null)
    fetch(`${nextAddr}/status`, { method: 'GET', headers: { 'x-dadealbit-token': nextToken } })
      .then(async (r) => {
        const j = (await r.json().catch(() => null)) as { ok?: boolean } | null
        if (seq === probeSeq.current) setAssistantUp(r.ok && j?.ok === true)
      })
      .catch(() => {
        if (seq === probeSeq.current) setAssistantUp(false)
      })
  }, [])

  /** 图片体检：本地相对路径的图片知乎读不到，推送前必须拦住（面板打开时 / 修复完 / 推送前各查一次） */
  const recheckImages = useCallback(() => {
    setImgCheck(editor ? zhihuImageStats(editor.getHTML()) : null)
  }, [editor])

  const reprobeExtension = useCallback((allowAutoStart = false) => {
    const seq = ++extProbeSeq.current
    setExtState({ checked: false, available: false })
    void probeZhihuDraftExtension(onlineSimple ? 350 : 400).then((res) => {
      if (seq !== extProbeSeq.current) return
      setExtState({ checked: true, available: res.available, version: res.version })
      if (allowAutoStart && onlineSimple && res.available && !autoStartedRef.current) {
        autoStartedRef.current = true
        void pushViaExtensionRef.current(res.version)
      }
    })
  }, [onlineSimple])

  useEffect(() => {
    if (!open) {
      previewSequence.current++
      extProbeSeq.current++
      autoStartedRef.current = false
      setAdvancedOpen(false)
      setDraftPreview(null)
      setResult(null)
      setExportMsg(null)
      setPhase('')
      return
    }
    setResult(null)
    setExportMsg(null)
    setPhase('')
    setSavedDraft(getSavedZhihuDraft(docId))
    recheckImages()
    reprobeExtension(onlineSimple && !resumeExport)
    // 每次打开面板都重新读一遍配置：启动器可能刚把令牌写进 localStorage（见 DadealbitEditor 里的
    // 「#zhihu-token=…」处理），而面板是在编辑器第一次渲染时就挂载的，不重读会拿着旧值。
    const connection = managedConnection.current ?? loadAssistantConfig()
    setAddr(connection.address)
    setToken(connection.token)
    if (onlineSimple) {
      // 在线版默认隐藏本机助手，不在打开弹窗时探测 127.0.0.1:5174（避免无意义连接报错），仅在展开高级区时按需探测
      setAssistantUp(null)
    } else {
      probe(connection.address, connection.token)
    }
    // 依赖里**不要**放 addr / token：`save()` 只在失焦时才写 localStorage，
    // 一旦 addr 进了依赖，打字 → 重跑本效果 → 从 localStorage 读回旧值 → 把刚打的字改回去，
    // 地址栏会变成完全打不进字（audit:zhihu 逮到过这个）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, onlineSimple, probe, recheckImages, reprobeExtension])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const save = () => {
    if (managedConnection.current) return
    try {
      localStorage.setItem(TOKEN_KEY, token)
      localStorage.setItem(ADDR_KEY, addr)
    } catch {
      /* 存不下就算了 */
    }
  }

  const desktop = window.dadealbitDesktop
  const manageAssistant = async (operation: 'start' | 'stop') => {
    if (!desktop || assistantOperation) return
    setAssistantOperation(operation)
    setLoginMsg(null)
    try {
      if (operation === 'start') {
        const connection = await desktop.startZhihuAssistant()
        setAddr(connection.address)
        setToken(connection.token)
        managedConnection.current = connection.managed ? connection : null
        probe(connection.address, connection.token)
      } else {
        await desktop.stopZhihuAssistant()
        managedConnection.current = null
        const connection = loadAssistantConfig()
        setAddr(connection.address)
        setToken(connection.token)
        probe(connection.address, connection.token)
      }
    } catch (error) {
      setLoginMsg(error instanceof Error ? error.message : '无法管理知乎助手。')
    } finally {
      setAssistantOperation(undefined)
    }
  }

  const browserLauncher = !desktop && window.location.protocol === 'file:' && /Windows/i.test(navigator.userAgent)
  const startBrowserAssistant = async () => {
    if (assistantOperation) return
    if (addr !== DEFAULT_ADDR || !/^[0-9a-f]{32,64}$/.test(token)) {
      setLoginMsg('首次使用请运行「安装知乎助手.bat」，然后在同一浏览器打开安装包内的 HTML。')
      return
    }
    setAssistantOperation('start')
    setLoginMsg('如浏览器询问是否打开知乎助手，请选择「打开」。')
    const seq = ++probeSeq.current
    try {
      window.location.assign('dadealbit-zhihu://start')
      const deadline = Date.now() + 18000
      while (seq === probeSeq.current && Date.now() < deadline) {
        const response = await fetch(`${DEFAULT_ADDR}/status`, {
          headers: { 'x-dadealbit-token': token }, signal: AbortSignal.timeout(800),
        }).catch(() => null)
        if (response?.ok && (await response.json().catch(() => null))?.ok === true) {
          if (seq !== probeSeq.current) return
          setAssistantUp(true)
          setLoginMsg(null)
          return
        }
        await new Promise(resolve => window.setTimeout(resolve, 600))
      }
      if (seq === probeSeq.current) setLoginMsg('未连接到助手。请确认已允许浏览器打开助手，或重新运行安装程序配对。')
    } catch {
      if (seq === probeSeq.current) setLoginMsg('浏览器无法打开助手。请先运行「安装知乎助手.bat」。')
    } finally {
      setAssistantOperation(undefined)
    }
  }

  /** 一键复制知乎兼容富文本（含 <img eeimg> 公式）并打开知乎写作页（零安装方案） */
  const copyRichAndOpen = async () => {
    if (!editor || busy) return
    setBusy(true)
    setExportMsg(null)
    try {
      const projected = await exportDiagrams(buildExportBody(editor, 'zhihu'), 'docx')
      const { html: rawHtml, videos } = prepareZhihuHtml(projected.html)
      if (looksEmpty(rawHtml)) {
        setExportMsg({ ok: false, text: '正文为空，请先输入内容再复制。' })
        return
      }
      const { html, formulas } = toZhihuPasteHtml(rawHtml)
      const ok = await copyZhihuRichContent(html)
      if (!ok) {
        setExportMsg({ ok: false, text: '无法写入剪贴板，请允许浏览器剪贴板权限或改用「导出知乎用 Markdown」。' })
        return
      }
      window.open(ZHIHU_WRITE_URL, '_blank', 'noopener,noreferrer')
      const stats = zhihuImageStats(rawHtml)
      const hasTable = /<table\b/i.test(html)
      const tips: string[] = []
      if (formulas > 0) tips.push(`含 ${formulas} 个公式`)
      if (stats.embedded + stats.remote > 0) tips.push(`有 ${stats.embedded + stats.remote} 张图片/动图：剪贴板粘贴无法传递内嵌动图，请用扩展「一键存到知乎草稿箱」`)
      if (hasTable) tips.push('有表格建议用扩展一键导入以保留表格结构')
      if (videos > 0) tips.push(`${videos} 个视频以链接形式保留`)
      setExportMsg({
        ok: true,
        text: `已复制知乎格式正文${tips.length ? `（${tips.join('；')}）` : ''}并打开知乎写作页，切过去直接按 Ctrl+V 即可；标题可点「复制标题」。`,
      })
    } catch (e) {
      setExportMsg({ ok: false, text: '复制失败：' + String(e).slice(0, 120) })
    } finally {
      setBusy(false)
    }
  }

  /** 通过浏览器扩展一键直达知乎草稿箱（支持覆盖更新原草稿或新建草稿） */
  const pushViaExtension = async (preview?: DraftPreview, options?: { forceNew?: boolean; extVersion?: string }) => {
    if (!editor || busy) return
    setBusy(true)
    setResult(null)
    setDraftPreview(null)
    setPhase('正在准备正文与图表…')
    const controller = new AbortController()
    abortRef.current = controller
    const name = preview?.title ?? (title.trim() || '未命名文档')
    const currentLink = options?.forceNew ? null : getSavedZhihuDraft(docId)
    const activeExtVer = options?.extVersion ?? extState.version
    const targetDraftUrl = currentLink && supportsZhihuDraftUpdate(activeExtVer) ? currentLink.url : undefined
    try {
      const projectedHtml = preview?.html ?? (await exportDiagrams(buildExportBody(editor, 'zhihu'), 'docx')).html
      const { html: rawHtml, videos } = prepareZhihuHtml(projectedHtml)
      const stats = zhihuImageStats(rawHtml)
      setImgCheck(stats)
      if (stats.local > 0) {
        setResult({ ok: false, error: localImageBlockText(stats) })
        return
      }
      if (looksEmpty(rawHtml)) {
        setResult({ ok: false, error: '正文为空。请添加内容后再保存至知乎草稿箱。' })
        return
      }
      const { html } = toZhihuPasteHtml(rawHtml)
      setPhase(targetDraftUrl ? '正在通过扩展打开原知乎草稿并覆盖更新…' : '正在通过浏览器扩展打开知乎并写入草稿…')
      const res = await pushZhihuDraftViaExtension(
        { title: name, html, ...(targetDraftUrl ? { draftUrl: targetDraftUrl } : {}) },
        controller.signal,
        setPhase,
      )
      if ((res.ok || res.saved) && res.draftUrl) {
        const stored = saveZhihuDraftLink(docId, res.draftUrl, name)
        if (stored) setSavedDraft(stored)
      }
      const extra: string[] = [...(preview?.warnings ?? [])]
      if (currentLink && !targetDraftUrl && !options?.forceNew) {
        extra.push(`当前扩展版本（v${activeExtVer || '旧版'}）暂不支持覆盖原草稿，已新建草稿；更新扩展至 v${ZHIHU_EXT_VERSION} 后可自动覆盖更新原草稿。`)
      }
      if (videos > 0) extra.push(`${videos} 个视频以链接形式保存。`)
      setResult({
        ...res,
        title: name,
        imagesExpected: stats.embedded + stats.remote,
        warnings: [...(res.warnings ?? []), ...extra],
      })
    } catch (e) {
      setResult({
        ok: false,
        error: e instanceof Error ? e.message : String(e).slice(0, 160),
      })
    } finally {
      abortRef.current = null
      setBusy(false)
      setPhase('')
    }
  }
  pushViaExtensionRef.current = (extVersion?: string) => pushViaExtension(undefined, { extVersion })

  /** 导出「给知乎导入用的 .md」
   *  实现放在 saveFormats.ts —— 工具栏「保存」菜单、右下角按钮、这个面板用的是同一份逻辑，
   *  省得三处行为不一致（用户就因为"保存 .md 直接拿去知乎导入"踩过坑）。 */
  const exportZhihuMd = async () => {
    if (!editor) return
    save()
    setBusy(true)
    setExportMsg(null)
    // ⚠️ 必须 try/finally：中间任何一步抛错（序列化、非网络类异常）都要把 busy 放回去，
    // 否则按钮永久 disabled、面板关掉再开也没用，只能刷新页面
    try {
      const out = await exportZhihuMarkdown(editor, title, { onPhase: setPhase })
      setExportMsg(out)
    } catch (e) {
      setExportMsg({ ok: false, text: '导出失败：' + String(e).slice(0, 120) })
    } finally {
      setPhase('')
      setBusy(false)
    }
  }

  /** 自检：让助手拿一篇临时草稿真跑一遍（正文 / 公式 / 图片 / 表格），给一句人话结论 */
  const runSelfCheckNow = async () => {
    save()
    setSelfChecking(true)
    setSelfCheck(null)
    try {
      const ctrl = new AbortController()
      const timeoutId = window.setTimeout(() => ctrl.abort(), 180000)
      const res = await fetch(`${addr}/selfcheck`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dadealbit-token': token },
        body: '{}',
        signal: ctrl.signal,
      })
      window.clearTimeout(timeoutId)
      const json = (await res.json()) as SelfCheckResult
      setSelfCheck(json)
      probe(addr, token)
    } catch (e) {
      setSelfCheck({ ok: false, error: '连不上助手或自检超时：' + String(e).slice(0, 120) })
    } finally {
      setSelfChecking(false)
    }
  }

  /** 复制标题（知乎导入不带标题，需要在知乎里单独填） */
  const copyTitle = async () => {
    const t = title.trim() || '未命名文档'
    try {
      await navigator.clipboard.writeText(t)
      setExportMsg({ ok: true, text: '标题已复制。请粘贴到知乎的标题栏。' })
    } catch {
      setExportMsg({ ok: false, text: `无法访问剪贴板。请手动复制标题「${t}」。` })
    }
  }

  /** 打开一个浏览器窗口让你登录知乎（登录一次即可，助手会记住） */  const openLogin = async () => {
    save()
    setLoginMsg('正在打开浏览器窗口…')
    try {
      const res = await fetch(`${addr}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dadealbit-token': token },
        body: JSON.stringify({}),
      })
      const json = (await res.json()) as { ok?: boolean; loggedIn?: boolean; hint?: string; error?: string }
      setLoginMsg(json.hint ?? json.error ?? (json.loggedIn ? '已经登录了' : '请在弹出的窗口里扫码登录'))
    } catch {
      setLoginMsg(desktop ? '无法连接助手。请在面板中重新启动或检查助手连接。'
        : '无法连接助手。请从知乎面板启动助手。')
    }
  }

  const upload = async (preview?: DraftPreview) => {
    if (!editor) return
    const { html, images: hasImages, videos } = prepareZhihuHtml(preview?.html ?? buildExportBody(editor, 'zhihu'))

    // 本地路径的图片知乎拿不到：传过去只会得到「图片导入失败，请重新上传」，所以在这里就拦住
    // （助手那边也会拦一道，见 scripts/zhihu-assistant.mjs —— 两边都堵，才不会被绕过）
    const stats = zhihuImageStats(html)
    setImgCheck(stats)
    if (stats.local > 0) {
      setResult({ ok: false, error: localImageBlockText(stats) })
      return
    }

    // 空正文直接拦住：助手会先清空知乎草稿，空内容等于把草稿清掉
    if (looksEmpty(html)) {
      setResult({
        ok: false,
        error: '正文为空。请添加内容后再保存至知乎草稿箱。',
      })
      return
    }

    save()
    setDraftPreview(null)
    setBusy(true)
    setResult(null)
    setPhase('正在保存并核验知乎草稿，请保留助手窗口。')

    // 有图片时整篇要几分钟，超时给足；超时后明确告诉用户"可能还在跑"
    const controller = new AbortController()
    abortRef.current = controller
    const timeoutMs = hasImages ? 12 * 60 * 1000 : 5 * 60 * 1000
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs)

    try {
      const res = await fetch(`${addr}/draft`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dadealbit-token': token },
        body: JSON.stringify({ title: preview?.title ?? (title.trim() || '未命名文档'), html }),
        signal: controller.signal,
      })
      const json = (await res.json()) as Result
      const extra: string[] = [...(preview?.warnings ?? [])]
      if (videos > 0) extra.push(`${videos} 个视频以链接形式保存。`)
      if (!json.ok && !json.error && !json.saved) {
        json.error = '未能确认草稿已保存。请在知乎草稿箱中核对。'
      }
      json.warnings = [...(json.warnings ?? []), ...extra]
      setResult(json)
    } catch (e) {
      const aborted = (e as Error)?.name === 'AbortError'
      setResult({
        ok: false,
        error: aborted
          ? `等了 ${Math.round(timeoutMs / 60000)} 分钟还没结果。助手可能还在传（草稿箱里可能已经有了），可以先去知乎看一眼；如果一直没有，说明卡住了，重开一次助手再试。`
          : desktop
            ? '无法连接知乎助手。请在此面板重新启动助手后重试。'
            : '无法连接知乎助手。请从知乎面板启动助手后重试。',
      })
    } finally {
      window.clearTimeout(timeoutId)
      abortRef.current = null
      setBusy(false)
      setPhase('')
    }
  }

  const showDraftPreview = async () => {
    if (!editor || busy) return
    if (__BUILD_MODE__ !== 'effect') { await upload(); return }
    const sequence = ++previewSequence.current
    setBusy(true)
    setPhase('正在生成知乎草稿预览…')
    setResult(null)
    const name = title.trim() || '未命名文档'
    try {
      const projected = await exportDiagrams(buildExportBody(editor, 'zhihu'), 'docx')
      if (previewSequence.current !== sequence) return
      const stats = zhihuImageStats(projected.html)
      setImgCheck(stats)
      if (stats.local || looksEmpty(projected.html)) {
        setResult({ ok: false, error: stats.local ? localImageBlockText(stats) : '正文为空。请添加内容后再保存草稿。' })
        return
      }
      const count = (projected.html.match(/data-zhihu-macro-unresolved/g) ?? []).length
      const warnings = [projected.failed ? `${projected.failed} 个 Mermaid 图表无法转成图片，将保留代码。` : '',
        count ? `${count} 个公式使用了未能展开的文档宏。请核对预览。` : ''].filter(Boolean)
      setDraftPreview({ title: name, html: projected.html, document: previewDocument(projected.html), warnings })
    } catch {
      if (previewSequence.current === sequence) setResult({ ok: false, error: '无法生成知乎草稿预览。请重试。' })
    } finally {
      setBusy(false)
      setPhase('')
    }
  }

  const startZhihuExport = (target: ZhihuExportTarget) => {
    onExportReady(target)
    if (target === 'zhihu') void exportZhihuMd()
    else if (extState.available && assistantUp !== true) void pushViaExtension()
    else void showDraftPreview()
  }

  const requestZhihuExport = (target: ZhihuExportTarget) => {
    if (__BUILD_MODE__ === 'effect' && editor) {
      const issues = checkExport(editor, target)
      if (issues.length) {
        setExportReview({ target, issues })
        return
      }
    }
    startZhihuExport(target)
  }

  useEffect(() => {
    if (!open || !resumeExport || !editor) return
    onResumeHandled()
    requestZhihuExport(resumeExport)
    // Recheck once when returning from the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, resumeExport, editor])

  if (!open) return null

  if (exportReview && editor) return <ExportPreflightModal review={exportReview} backLabel="返回知乎面板"
    onClose={() => setExportReview(null)}
    onLocate={(pos) => {
      setExportReview(null)
      onLocateExport(exportReview.target, pos)
    }}
    onContinue={() => {
      setExportReview(null)
      startZhihuExport(exportReview.target === 'zhihu' ? 'zhihu' : 'zhihu-draft')
    }} />

  if (draftPreview) return <div className="zh-modal-mask">
    <section className="zh-modal zh-modal--source" role="dialog" aria-modal="true" aria-label="知乎草稿预览">
      <div className="zh-modal__head">知乎草稿预览<button type="button" className="zh-modal__close" aria-label="关闭预览" onClick={() => setDraftPreview(null)}>✕</button></div>
      <div className="zh-modal__body">
        <p className="zh-preflight__target">{draftPreview.title}</p>
        {draftPreview.warnings.map((warning) => <p className="zh-preflight__warning" key={warning}>{warning}</p>)}
        <iframe className="zh-zhihu-preview" title="知乎正文预览" sandbox="" srcDoc={draftPreview.document} />
      </div>
      <div className="zh-modal__footer">
        <button type="button" className="zh-btn-plain" onClick={() => setDraftPreview(null)}>返回知乎面板</button>
        <button type="button" className="zh-btn-solid" disabled={busy || !token.trim()} onClick={() => void upload(draftPreview)}>确认保存草稿</button>
      </div>
    </section>
  </div>

  const imageBedBlock = (
    <div className="zh-zhihu__bed">
      <button
        type="button"
        className="zh-zhihu__bed-toggle"
        onClick={() => setBedOpen((v) => !v)}
        aria-expanded={bedOpen}
      >
        {bedOpen ? '▾' : '▸'} 图床设置（不开助手也能让图片进知乎）
        <span className={`zh-zhihu__bed-dot${bed.repo && bed.token ? ' zh-zhihu__bed-dot--on' : ''}`} />
      </button>
      {bedOpen && (
        <div className="zh-zhihu__bed-body">
          <div className="zh-zhihu__tips">
            <div>
              · 开了助手时不用管这里：导出时图片会自动上传（助手走的是本机 git，不需要令牌）
            </div>
            <div>
              · 没开助手 / 用的是分享版：在这里填一次「图床仓库 + GitHub 令牌」，
              以后导出「导出知乎 .md」时图片会由编辑器直接传上去、换成公开网址，知乎导入就能把图带过去
            </div>
            <div>
              · 令牌只存在这台电脑的浏览器里，只发给 api.github.com；建议用 fine-grained 令牌，
              只勾选图床这一个仓库的 <b>Contents: Read and write</b>
            </div>
          </div>
          <label className="zh-zhihu__field">
            <span>图床仓库</span>
            <input
              type="text"
              value={bed.repo}
              placeholder={DEFAULT_BED_REPO}
              onChange={(e) => setBed({ ...bed, repo: e.target.value })}
              onBlur={() => saveImageBedConfig(bed)}
            />
          </label>
          <label className="zh-zhihu__field">
            <span>GitHub 令牌</span>
            <input
              type="password"
              value={bed.token}
              placeholder="粘贴 GitHub 令牌（只勾选图床仓库的 Contents 读写）"
              onChange={(e) => setBed({ ...bed, token: e.target.value })}
              onBlur={() => saveImageBedConfig(bed)}
            />
          </label>
          <div className="zh-zhihu__bed-actions">
            <button
              type="button"
              className="zh-pill"
              onClick={() => {
                saveImageBedConfig(bed)
                setExportMsg({
                  ok: true,
                  text: '图床设置已保存（存在这台电脑的浏览器里）。现在导出「导出知乎 .md」时，本机图片会自动上传换成公开网址。',
                })
              }}
            >
              保存图床设置
            </button>
            {bed.token && (
              <button
                type="button"
                className="zh-pill"
                onClick={() => {
                  const cleared = { ...bed, token: '' }
                  setBed(cleared)
                  saveImageBedConfig(cleared)
                  setExportMsg({ ok: true, text: '令牌已清掉（图床设置里的仓库名还留着）。' })
                }}
              >
                清掉令牌
              </button>
            )}
          </div>
          <div className="zh-zhihu__msg">
            {bed.repo && bed.token
              ? `已配置：${bed.repo}（不开助手也能上传）`
              : '还没配置完整：不配也能导出，只是本机图片换不到网址，会在每张图上面加一行提示'}
          </div>
        </div>
      )}
    </div>
  )

  const localAssistantBlock = (
    <>
      <div className="zh-zhihu__or">自动保存草稿（需要本机助手）</div>

      <div className={`zh-zhihu__state zh-zhihu__state--${assistantUp === null ? 'wait' : assistantUp ? 'ok' : 'bad'}`}>
        {assistantUp === null
          ? '正在检查助手…'
          : assistantUp
            ? '✅ 助手已连接'
            : '未连接知乎助手'}
        {assistantUp && (
          <button type="button" className="zh-zhihu__login" disabled={busy || !!assistantOperation} onClick={openLogin}>
            登录知乎 / 检查登录
          </button>
        )}
      </div>
      {desktop && <div className="zh-zhihu__row">
        {!assistantUp && !managedAssistant && <button type="button" className="zh-btn-plain"
          disabled={busy || !!assistantOperation} onClick={() => void manageAssistant('start')}>
          {assistantOperation === 'start' ? '正在启动助手…' : '启动知乎助手'}
        </button>}
        {managedAssistant && <button type="button" className="zh-btn-plain"
          disabled={busy || selfChecking || !!assistantOperation} onClick={() => void manageAssistant('stop')}>
          {assistantOperation === 'stop' ? '正在关闭助手…' : '停止知乎助手'}
        </button>}
      </div>}
      {browserLauncher && assistantUp !== true && (
        <div className="zh-zhihu__row">
          <button type="button" className="zh-btn-plain" disabled={busy || !!assistantOperation}
            onClick={() => void startBrowserAssistant()}>
            {assistantOperation === 'start' ? '正在启动助手…' : '启动知乎助手'}
          </button>
        </div>
      )}
      {!desktop && assistantUp === false && (
        <p className="zh-zhihu__msg">
          首次连接请下载并解压知乎助手包，运行「安装知乎助手.bat」。
          {' '}<a href="https://github.com/Dadeal167/Dadeal.bit-Markdown-Editor/releases/latest"
            target="_blank" rel="noopener noreferrer">下载知乎助手包</a>
        </p>
      )}
      {loginMsg && <div className="zh-zhihu__msg">{loginMsg}</div>}

      <label className="zh-zhihu__field">
        <span>助手地址</span>
        <input
          type="text"
          value={addr}
          readOnly={managedAssistant}
          placeholder={DEFAULT_ADDR}
          onChange={(e) => setAddr(e.target.value)}
          onBlur={save}
        />
      </label>

      <label className="zh-zhihu__field">
        <span>助手令牌</span>
        <input
          type="text"
          value={token}
          readOnly={managedAssistant}
          placeholder="粘贴助手窗口里显示的令牌（启动时会自动复制到剪贴板）"
          onChange={(e) => setToken(e.target.value)}
          onBlur={() => {
            save()
            probe(addr, token)
          }}
        />
      </label>
      <div className="zh-zhihu__row">
        <button type="button" className="zh-zhihu__recheck" onClick={() => probe(addr, token)}>
          重新检测助手
        </button>
        <button
          type="button"
          className="zh-zhihu__recheck"
          onClick={runSelfCheckNow}
          disabled={selfChecking}
          title="拿一篇临时草稿真跑一遍：正文 / 公式 / 图片 / 表格能不能存进知乎"
        >
          {selfChecking ? '正在自检…（约半分钟）' : '检查一下能不能用（自检）'}
        </button>
      </div>

      {selfCheck && (
        <div className={`zh-zhihu__result zh-zhihu__result--${selfCheck.ok ? 'ok' : 'bad'}`}>
          <div>{selfCheck.summary ?? selfCheck.error ?? '自检没通过'}</div>
          <ul className="zh-zhihu__warn">
            {selfCheck.steps?.map((s) => (
              <li key={s.name}>
                {s.ok ? '✅' : '❌'} {s.name}
                {s.detail ? `（${s.detail}）` : ''}
              </li>
            ))}
          </ul>
          {selfCheck.note && <div className="zh-zhihu__dim">{selfCheck.note}</div>}
          {!selfCheck.ok && (
            <div className="zh-zhihu__row">
              <button
                type="button"
                className="zh-zhihu__recheck"
                onClick={async () => {
                  try {
                    const r = await fetch(`${addr}/snapshot`, {
                      method: 'POST',
                      headers: { 'content-type': 'application/json', 'x-dadealbit-token': token },
                      body: '{}',
                    }).then((x) => x.json())
                    setExportMsg(
                      r?.ok
                        ? { ok: true, text: `现场已存到：${r.failureDir}（把整个文件夹发给开发者即可）` }
                        : { ok: false, text: '存现场失败：' + (r?.error ?? '看助手窗口的日志') },
                    )
                  } catch (e) {
                    setExportMsg({ ok: false, text: '存现场失败：' + String(e).slice(0, 100) })
                  }
                }}
              >
                把现场存下来（截图 + 页面 + 日志）
              </button>
            </div>
          )}
        </div>
      )}

      <div className="zh-zhihu__tips">
        <div>· 使用本机知乎登录会话保存草稿。草稿箱中已有同名文章时，助手会更新该草稿。</div>
        <div>· 保存后可在知乎草稿箱核对正文、公式、图片和表格。</div>
        <div>· 处理图片时，助手会打开浏览器窗口并临时使用剪贴板。</div>
      </div>
    </>
  )

  const localImageWarningBlock = imgCheck && imgCheck.local > 0 && (
    <div className="zh-zhihu__result zh-zhihu__result--bad zh-zhihu__imgwarn">
      <div>
        🖼 有 <b>{imgCheck.local}</b> 张图片还是本地路径
        {imgCheck.localNames.length ? `（${imgCheck.localNames.join('、')}${imgCheck.local > imgCheck.localNames.length ? ' 等' : ''}）` : ''}
        ：知乎读不到你电脑上的文件，这样传过去，草稿里只会显示「图片导入失败，请重新上传」。
      </div>
      <div className="zh-zhihu__row">
        {onRepairImages && (
          <button type="button" className="zh-zhihu__recheck" onClick={() => onRepairImages(recheckImages)}>
            选图片文件夹修复
          </button>
        )}
        <button type="button" className="zh-zhihu__recheck" onClick={recheckImages}>
          重新检查
        </button>
      </div>
      <div className="zh-zhihu__dim">
        点「选图片文件夹修复」，选那个装着 assets 的文件夹（例如「知乎导出_文章名」），
        编辑器会按文件名把图片嵌进文档 —— 嵌进去以后再传，图片由知乎自己托管。
      </div>
    </div>
  )

  const progressAndResultBlock = (
    <>
      {phase && (
        <div className="zh-zhihu__phase">
          {phase}
        </div>
      )}

      {result && (
        <div className={`zh-zhihu__result zh-zhihu__result--${result.ok ? 'ok' : 'bad'}`}>
          {result.saved || result.ok ? (
            <>
              <div>
                {result.reusedDraft ? '已更新同名草稿' : '已保存草稿'}「{result.title}」
                {!result.ok && '，部分内容未通过核验。'}
              </div>
              {result.draftUrl && /^https:\/\/zhuanlan\.zhihu\.com\/p\/\d+\/edit$/.test(result.draftUrl)
                ? <a href={result.draftUrl} target="_blank" rel="noopener noreferrer">打开这篇知乎草稿</a>
                : <a href={DRAFT_LIST_URL} target="_blank" rel="noopener noreferrer">打开知乎草稿箱</a>}
              <div className="zh-zhihu__dim">
                公式 {result.formulasInDraft ?? result.formulasInserted ?? 0} 个
                {typeof result.tablesInDraft === 'number' ? ` · 表格 ${result.tablesInDraft} 个` : ''}
                {typeof result.imagesExpected === 'number' && result.imagesExpected > 0
                  ? ` · 图片 ${result.imagesInDraft ?? 0}/${result.imagesExpected} 张`
                  : ''}
              </div>
            </>
          ) : (
            <div>{result.error ?? (result.needLogin ? '请先登录知乎，再保存草稿。' : '未能确认草稿已保存。')}</div>
          )}
          {!!result.warnings?.length && (
            <ul className="zh-zhihu__warn">
              {result.warnings.slice(0, 4).map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {result.failureDir && (
            <div className="zh-zhihu__dim">
              失败现场已经存下来了
              <button
                type="button"
                className="zh-zhihu__recheck"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(String(result.failureDir))
                    setExportMsg({ ok: true, text: '失败现场的文件夹路径已复制到剪贴板。' })
                  } catch {
                    setExportMsg({ ok: false, text: '复制失败，可以到用户目录下的 .dadealbit\\failures 里找。' })
                  }
                }}
              >
                复制路径
              </button>
              （里面有截图、当时的页面和日志 —— 把整个文件夹发给开发者，就能直接看出是不是知乎改版了。
              界面上不直接显示完整路径，免得截图把用户名带出去。）
            </div>
          )}
        </div>
      )}
    </>
  )

  return (
    <div
      className="zh-modal-mask"
      onMouseDown={(e) => {
        // 上传中不允许点遮罩关闭：否则进度和结果都看不到，用户会以为没在跑
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div className="zh-modal zh-modal--zhihu" role="dialog" aria-modal="true" aria-label={onlineSimple ? '发到知乎草稿箱' : '存到知乎草稿箱'}>
        <div className="zh-modal__head">
          <span>
            {onlineSimple ? '发到知乎草稿箱' : '存到知乎草稿箱'}
            <span className="zh-modal__sub">保存后可在知乎草稿箱继续编辑</span>
          </span>
          <button type="button" className="zh-modal__close" onClick={onClose} disabled={busy} aria-label="关闭">
            ✕
          </button>
        </div>

        <div className="zh-modal__body">
          {zhihuSource?.url && (
            <div className="zh-zhihu__ext-state zh-zhihu__ext-state--ok" data-zhihu-source-card>
              <div>
                <strong>源自知乎</strong>：{zhihuSource.title || title}
                {typeof zhihuSource.likeCount === 'number' && ` · 赞 ${zhihuSource.likeCount}`}
                {typeof zhihuSource.commentCount === 'number' && ` · 评 ${zhihuSource.commentCount}`}
                {typeof zhihuSource.favoriteCount === 'number' && ` · 藏 ${zhihuSource.favoriteCount}`}
              </div>
              <div className="zh-zhihu__ext-actions">
                <a className="zh-zhihu__ext-link" href={zhihuSource.url} target="_blank" rel="noopener noreferrer">
                  查看知乎原文 ↗
                </a>
                {zhihuImportUrl(zhihuSource.url) && editor && (
                  <button
                    type="button"
                    className="zh-btn-plain"
                    data-zhihu-modal-live-diff
                    disabled={diffBusy}
                    onClick={async () => {
                      const importable = zhihuImportUrl(zhihuSource.url)
                      if (!importable) return
                      setDiffBusy(true)
                      setDiffError('')
                      try {
                        const live = await requestZhihuArticle(importable, new AbortController().signal, () => {})
                        setLiveDiff({
                          liveTitle: live.title,
                          liveMarkdown: live.markdown,
                          localMarkdown: getMarkdown(editor),
                          sourceUrl: importable,
                        })
                      } catch (cause) {
                        setDiffError(cause instanceof Error ? cause.message : '拉取线上原文失败，请确认扩展已启用。')
                      } finally {
                        setDiffBusy(false)
                      }
                    }}
                  >
                    {diffBusy ? '正在拉取线上原文…' : '对比线上原文'}
                  </button>
                )}
                {diffError && <p className="zh-zhihu__hint" role="alert" style={{ margin: '4px 0 0', width: '100%' }}>{diffError}</p>}
                {zhihuSource.summary && (
                  <details style={{ marginTop: 4, width: '100%' }}>
                    <summary style={{ cursor: 'pointer', fontSize: 12 }}>查看导入时的原文摘要对照</summary>
                    <p style={{ margin: '4px 0 0', fontSize: 12, opacity: 0.85, lineHeight: 1.5 }}>{zhihuSource.summary}</p>
                  </details>
                )}
              </div>
            </div>
          )}
          {onlineSimple ? (
            <>
              <div className={`zh-zhihu__ext-state${extState.available ? ' zh-zhihu__ext-state--ok' : ''}`}>
                <div>
                  {!extState.checked
                    ? '正在连接 Dadealbit Markdown编辑器专用拓展…'
                    : extState.available
                      ? `✅ 已连接 Dadealbit Markdown编辑器专用拓展${extState.version ? ` v${extState.version}` : ''}`
                      : `未检测到 Dadealbit Markdown编辑器专用拓展（v${ZHIHU_EXT_VERSION}）· 安装后可一键写入知乎草稿箱`}
                </div>
                {extState.available && savedDraft && (
                  <div className="zh-zhihu__ext-actions">
                    <span>已关联知乎原草稿</span>
                    <a className="zh-zhihu__ext-link" href={savedDraft.url} target="_blank" rel="noopener noreferrer">
                      打开原草稿
                    </a>
                    <button
                      type="button"
                      className="zh-zhihu__ext-btn"
                      disabled={busy}
                      onClick={() => void pushViaExtension(undefined, { forceNew: true })}
                    >
                      另存为新草稿
                    </button>
                    <button
                      type="button"
                      className="zh-zhihu__ext-btn"
                      disabled={busy}
                      onClick={() => {
                        clearZhihuDraftLink(docId)
                        setSavedDraft(null)
                      }}
                    >
                      解除关联
                    </button>
                  </div>
                )}
                {extState.checked && !extState.available && (
                  <>
                    <div className="zh-zhihu__ext-actions">
                      <a
                        className="zh-zhihu__ext-link"
                        href={ZHIHU_EXT_EDGE_STORE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        前往 Edge 商店一键安装
                      </a>
                      <a
                        className="zh-zhihu__ext-link zh-zhihu__ext-link--sub"
                        href={ZHIHU_EXT_DOWNLOAD_URL}
                        download={`Dadealbit-Browser-Extension-v${ZHIHU_EXT_VERSION}.zip`}
                      >
                        离线 ZIP（Chrome / 手动 v{ZHIHU_EXT_VERSION}）
                      </a>
                      <button
                        type="button"
                        className="zh-zhihu__ext-btn"
                        aria-expanded={extGuideOpen}
                        onClick={() => setExtGuideOpen((v) => !v)}
                      >
                        {extGuideOpen ? '▾ 收起安装步骤' : '▸ 手动安装步骤'}
                      </button>
                      <button type="button" className="zh-zhihu__ext-btn" onClick={() => reprobeExtension(false)}>
                        重新检测扩展
                      </button>
                      <a
                        className="zh-zhihu__ext-link zh-zhihu__ext-link--sub"
                        href={ZHIHU_EXT_REPO_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        问题反馈
                      </a>
                    </div>
                    {extGuideOpen && (
                      <ol className="zh-zhihu__ext-guide">
                        <li>Edge 浏览器可直接点上方「前往 Edge 商店一键安装」；Chrome 或手动安装请下载并解压 <code>Dadealbit-Browser-Extension-v{ZHIHU_EXT_VERSION}.zip</code>（确保当前浏览器已登录知乎）。</li>
                        <li>手动安装：在地址栏打开 <code>edge://extensions</code>（或 <code>chrome://extensions</code>），打开右上角「开发人员模式」，点「加载解压缩的扩展」并选择解压后的文件夹。</li>
                        <li>安装完成后回到编辑器点「重新检测扩展」（或刷新页面），再次点「发到知乎草稿箱」即可自动写入。</li>
                      </ol>
                    )}
                  </>
                )}
              </div>

              {extState.checked && !extState.available && (
                <>
                  <div className="zh-zhihu__export-btns">
                    <button
                      type="button"
                      className="zh-pill zh-pill--primary"
                      disabled={busy}
                      onClick={() => void copyRichAndOpen()}
                    >
                      一键复制并打开知乎写作页
                    </button>
                    <button type="button" className="zh-pill" onClick={copyTitle}>
                      复制标题
                    </button>
                  </div>
                  <div className="zh-zhihu__tips">
                    <div>纯文字与公式可直接粘贴（Ctrl+V）；含多张图片、GIF 动图或表格，建议安装上方专用拓展一键直达。</div>
                  </div>
                </>
              )}

              {localImageWarningBlock}
              {exportMsg && (
                <div className={`zh-zhihu__result zh-zhihu__result--${exportMsg.ok ? 'ok' : 'bad'}`}>{exportMsg.text}</div>
              )}
              {progressAndResultBlock}

              <div className="zh-zhihu__bed">
                <button
                  type="button"
                  className="zh-zhihu__bed-toggle"
                  aria-expanded={advancedOpen}
                  onClick={() => {
                    const next = !advancedOpen
                    setAdvancedOpen(next)
                    if (next && assistantUp === null) probe(addr, token)
                  }}
                >
                  {advancedOpen ? '▾' : '▸'} 高级与备用方式（导出知乎 .md / 图床 / Windows 助手）
                </button>
                {advancedOpen && (
                  <div className="zh-zhihu__bed-body">
                    <div className="zh-zhihu__export-btns">
                      <button type="button" className="zh-pill" disabled={busy} onClick={() => requestZhihuExport('zhihu')}>
                        导出知乎用 Markdown
                      </button>
                      {extState.available && (
                        <>
                          <button type="button" className="zh-pill" disabled={busy} onClick={() => void copyRichAndOpen()}>
                            一键复制并打开知乎写作页
                          </button>
                          <button type="button" className="zh-pill" onClick={copyTitle}>
                            复制标题
                          </button>
                        </>
                      )}
                    </div>
                    {imageBedBlock}
                    <div style={{ marginTop: 12 }}>
                      {localAssistantBlock}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {/* 网页端快捷路线：浏览器扩展一键直达草稿箱 / 零安装一键复制并打开写作页 / 导出 .md */}
              <div className="zh-zhihu__export">
                <div className="zh-zhihu__export-title">网页端一键导入知乎草稿箱</div>
                <div className={`zh-zhihu__ext-state${extState.available ? ' zh-zhihu__ext-state--ok' : ''}`}>
                  <div>
                    {!extState.checked
                      ? '正在检测 Dadealbit Markdown编辑器专用拓展…'
                      : extState.available
                        ? `✅ 已连接 Dadealbit Markdown编辑器专用拓展${extState.version ? ` v${extState.version}` : ''}（无需本机助手，点击下方按钮一键直达知乎草稿箱）`
                        : `未检测到 Dadealbit Markdown编辑器专用拓展（v${ZHIHU_EXT_VERSION}，含知乎与方程描图）· 安装后可一键写入知乎草稿箱`}
                  </div>
                  {extState.available && savedDraft && (
                  <div className="zh-zhihu__ext-actions">
                    <span>已关联知乎原草稿</span>
                    <a className="zh-zhihu__ext-link" href={savedDraft.url} target="_blank" rel="noopener noreferrer">
                      打开原草稿
                    </a>
                    <button
                      type="button"
                      className="zh-zhihu__ext-btn"
                      disabled={busy}
                      onClick={() => void pushViaExtension(undefined, { forceNew: true })}
                    >
                      另存为新草稿
                    </button>
                    <button
                      type="button"
                      className="zh-zhihu__ext-btn"
                      disabled={busy}
                      onClick={() => {
                        clearZhihuDraftLink(docId)
                        setSavedDraft(null)
                      }}
                    >
                      解除关联
                    </button>
                  </div>
                )}
                {extState.checked && !extState.available && (
                    <>
                      <div className="zh-zhihu__ext-actions">
                        <a
                          className="zh-zhihu__ext-link"
                          href={ZHIHU_EXT_EDGE_STORE_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          前往 Edge 商店一键安装
                        </a>
                        <a
                          className="zh-zhihu__ext-link zh-zhihu__ext-link--sub"
                          href={ZHIHU_EXT_DOWNLOAD_URL}
                          download={`Dadealbit-Browser-Extension-v${ZHIHU_EXT_VERSION}.zip`}
                        >
                          离线 ZIP（v{ZHIHU_EXT_VERSION}）
                        </a>
                        <a
                          className="zh-zhihu__ext-link zh-zhihu__ext-link--sub"
                          href={ZHIHU_EXT_REPO_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          问题反馈
                        </a>
                        <button
                          type="button"
                          className="zh-zhihu__ext-btn"
                          aria-expanded={extGuideOpen}
                          onClick={() => setExtGuideOpen((v) => !v)}
                        >
                          {extGuideOpen ? '▾ 收起安装步骤' : '▸ 手动安装步骤'}
                        </button>
                        <button type="button" className="zh-zhihu__ext-btn" onClick={() => reprobeExtension(false)}>
                          重新检测扩展
                        </button>
                      </div>
                      {extGuideOpen && (
                        <ol className="zh-zhihu__ext-guide">
                          <li>Edge 浏览器可直接点上方「前往 Edge 商店一键安装」；Chrome 或手动安装请下载并解压 <code>Dadealbit-Browser-Extension-v{ZHIHU_EXT_VERSION}.zip</code>（确保当前浏览器已登录知乎）。</li>
                          <li>手动安装：在地址栏打开 <code>edge://extensions</code>（或 <code>chrome://extensions</code>），打开右上角「开发人员模式」，点「加载解压缩的扩展」并选择解压后的文件夹。</li>
                          <li>回到编辑器刷新页面（或点「重新检测扩展」），即可直接点「一键存到知乎草稿箱（扩展）」。</li>
                        </ol>
                      )}
                    </>
                  )}
                </div>
                <div className="zh-zhihu__export-btns">
                  {extState.available && (
                    <button type="button" className="zh-pill zh-pill--primary" disabled={busy} onClick={() => void pushViaExtension()}>
                      {busy ? '正在写入草稿…' : '一键存到知乎草稿箱（扩展）'}
                    </button>
                  )}
                  <button
                    type="button"
                    className={extState.available ? 'zh-pill' : 'zh-pill zh-pill--primary'}
                    disabled={busy}
                    onClick={() => void copyRichAndOpen()}
                  >
                    一键复制并打开知乎写作页
                  </button>
                  <button type="button" className="zh-pill" disabled={busy} onClick={() => requestZhihuExport('zhihu')}>
                    导出知乎用 Markdown
                  </button>
                  <button type="button" className="zh-pill" onClick={copyTitle}>
                    复制标题
                  </button>
                </div>
                <div className="zh-zhihu__tips">
                  <div>· <b>扩展一键直达（推荐）</b>：安装 Dadealbit Markdown编辑器专用拓展（v{ZHIHU_EXT_VERSION}，含知乎与方程描图）后，直接复用浏览器已登录的知乎账号，自动填标题、正文、公式、表格与内嵌图片（含动图）并保存草稿。</div>
                  <div>· <b>零安装快捷粘贴</b>：点「一键复制并打开知乎写作页」，切到新页面按 <b>Ctrl+V</b> 即可（纯文字与公式直接生效；含多张图片或表格建议用扩展一键导入）。</div>
                  <div>· <b>备用方案</b>：也可点「导出知乎用 Markdown」，再在知乎写作页点「导入」选择该文件。</div>
                </div>
                {exportMsg && (
                  <div className={`zh-zhihu__result zh-zhihu__result--${exportMsg.ok ? 'ok' : 'bad'}`}>{exportMsg.text}</div>
                )}

                {/* 图床设置：不开助手也能把图片换成公开网址（编辑器直接用你的 GitHub 令牌上传） */}
                {imageBedBlock}
              </div>

              {localAssistantBlock}

              {/* 本地路径的图片：知乎读不到，传过去只会是「图片导入失败」——所以在按钮上面就摆明 */}
              {localImageWarningBlock}

              {progressAndResultBlock}
            </>
          )}
        </div>

        <div className="zh-modal__footer">
          <button type="button" className="zh-btn-plain" onClick={onClose} disabled={busy}>
            关闭
          </button>
          {onlineSimple ? (
            extState.available ? (
              <button
                type="button"
                className="zh-btn-solid"
                disabled={busy}
                onClick={() => void pushViaExtension()}
              >
                {busy
                  ? '正在写入草稿…'
                  : savedDraft && supportsZhihuDraftUpdate(extState.version)
                    ? '覆盖更新原草稿'
                    : result?.ok || result?.saved
                      ? '再次存到知乎草稿箱'
                      : '一键存到知乎草稿箱'}
              </button>
            ) : advancedOpen && assistantUp ? (
              <button
                type="button"
                className="zh-btn-solid"
                disabled={busy || (__BUILD_MODE__ !== 'effect' && !token.trim())}
                onClick={() => requestZhihuExport('zhihu-draft')}
              >
                {busy ? '正在上传…' : '用本机助手存草稿'}
              </button>
            ) : null
          ) : (
            <button
              type="button"
              className="zh-btn-solid"
              disabled={busy || (!extState.available && __BUILD_MODE__ !== 'effect' && !token.trim())}
              title={
                extState.available
                  ? '通过浏览器扩展一键写入知乎草稿箱'
                  : assistantUp === false
                    ? '未连接知乎助手。可启用知乎浏览器扩展，或启动本机助手并检查地址与令牌。'
                    : ''
              }
              onClick={() => requestZhihuExport('zhihu-draft')}
            >
              {busy ? '正在上传…' : extState.available && assistantUp !== true ? '一键存到草稿箱（扩展）' : '存到草稿箱'}
            </button>
          )}
        </div>
      </div>
      {liveDiff && editor && (
        <ZhihuLiveDiffModal
          liveTitle={liveDiff.liveTitle}
          liveMarkdown={liveDiff.liveMarkdown}
          localTitle={title}
          localMarkdown={liveDiff.localMarkdown}
          sourceUrl={liveDiff.sourceUrl}
          onApplyHunk={(nextMd) => { setMarkdown(editor, nextMd) }}
          onPublishDraft={() => setLiveDiff(null)}
          onClose={() => setLiveDiff(null)}
        />
      )}
    </div>
  )
}
