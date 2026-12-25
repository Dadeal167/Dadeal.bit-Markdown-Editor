import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import { diffArrays } from 'diff'
import { loadFormulaOcrConfig, type FormulaOcrConfig } from '../math/formulaOcr'
import { insertMarkdownFragment } from '../editorActions'
import { cloudConfig } from '../sync/cloudConfig'
import {
  loadZhihuKnowledgeOnDemand,
  searchZhihuKnowledge,
  type ZhihuKnowledgeEntry,
} from '../sync/zhihuKnowledge'
import {
  applyProposal, applyProposals, ASSISTANT_PROVIDER_PRESETS, assistantDestination, assistantEndpoint, assistantPreset, captureSelection, mapSelection, maskedParts, maskLabels,
  MAX_ASSISTANT_INPUT, readAssistantSession, readDiagnostics, readProposals, requestAssistant, requestAssistantQuestion, sameSelection, saveAssistantSession,
  updateProposal, type AskMessage, type AssistantConfig, type AssistantMode, type AssistantProviderId, type AssistantSelection, type Diagnostic, type Proposal,
} from './academicAssistant'
import AssistantRichText from './AssistantRichText'
import './academicAssistant.css'

export type AssistantTab = 'ai' | 'pet'
export type AssistantLiveStatus = 'generating' | 'ready' | 'error' | 'stopped'

interface Props {
  editor: Editor
  documentId: string
  getDocumentId(): string
  activeTab?: AssistantTab
  onTabChange?(tab: AssistantTab): void
  petOpen?: boolean
  reading?: boolean
  droppedAsk?: { id: number; text: string; image?: string } | null
  onClearDroppedAsk?(): void
  onSpeakAnswer?(text: string): void
  onPetPanelHost?(el: HTMLDivElement | null): void
  onAssistantStatus?(status: AssistantLiveStatus, mode: AssistantMode): void
  onClose(): void
}

type Review = {
  source: AssistantSelection
  destination: string
  mode: AssistantMode
  status: 'generating' | 'ready' | 'stale' | 'stopped' | 'error'
  partial: string
  proposals?: (Proposal & { accepted?: boolean })[]
  diagnostics?: Diagnostic[]
  notice?: string
}

function MaskedText({ text, labels }: { text: string; labels: ReadonlyMap<string, string> }) {
  return <>{maskedParts(text).map((part, index) => {
    const label = labels.get(part)
    return label ? <span className="zh-ai-lock" key={index}>[{label}]</span> : part
  })}</>
}

function ProposalDiff({ proposal, labels }: { proposal: Proposal; labels: ReadonlyMap<string, string> }) {
  const changes = useMemo(() => {
    const units = (text: string) => maskedParts(text).flatMap((part) => labels.has(part) ? [part] : Array.from(part))
    return diffArrays(units(proposal.original), units(proposal.revised), { timeout: 100 })
  }, [labels, proposal.original, proposal.revised])
  return <p className="zh-ai-diff" aria-label="文字修订对比">{changes ? changes.map(({ value, added, removed }, index) => {
    const content = <MaskedText text={value.join('')} labels={labels} />
    if (added) return <ins key={index}>{content}</ins>
    if (removed) return <del key={index}>{content}</del>
    return <span key={index}>{content}</span>
  }) : <>
    <del><MaskedText text={proposal.original} labels={labels} /></del>
    <ins><MaskedText text={proposal.revised} labels={labels} /></ins>
  </>}</p>
}

function isConfigured(config: AssistantConfig | FormulaOcrConfig) {
  try {
    const { endpoint } = assistantDestination(config)
    return Boolean(config.apiKey.trim()) || ['127.0.0.1', 'localhost'].includes(endpoint.hostname)
  } catch { return false }
}

export default function AcademicAssistantDrawer({
  editor,
  documentId,
  getDocumentId,
  activeTab = 'ai',
  onTabChange,
  petOpen = false,
  reading = false,
  droppedAsk = null,
  onClearDroppedAsk,
  onSpeakAnswer,
  onPetPanelHost,
  onAssistantStatus,
  onClose,
}: Props) {
  const [config, setConfig] = useState(readAssistantSession)
  const [settingsOpen, setSettingsOpen] = useState(() => !isConfigured(config))
  const settingsSummary = useRef<HTMLElement>(null)
  const askInputRef = useRef<HTMLTextAreaElement>(null)
  const [mode, setMode] = useState<AssistantMode>('polish')
  const [notice, setNotice] = useState('')
  const [review, setReview] = useState<Review>()
  const [askExcerpt, setAskExcerpt] = useState('')
  const [askImage, setAskImage] = useState('')
  const hasSource = Boolean(askImage || askExcerpt.trim())
  const textOnly = /^deepseek-(chat|reasoner)$/i.test(config.model.trim())
  const [askQuestion, setAskQuestion] = useState('')
  const [askHistory, setAskHistory] = useState<AskMessage[]>([])
  const [askPartial, setAskPartial] = useState('')
  const [askBusy, setAskBusy] = useState(false)
  const [askError, setAskError] = useState('')
  const [kbOpen, setKbOpen] = useState(false)
  const [kbLoading, setKbLoading] = useState(false)
  const [kbError, setKbError] = useState('')
  const [kbQuery, setKbQuery] = useState('')
  const [kbEntries, setKbEntries] = useState<ZhihuKnowledgeEntry[]>([])
  const current = useRef<Review>(undefined)
  const request = useRef<AbortController>(undefined)
  const applying = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const headingId = useId()
  const aiPanelId = useId()
  const petPanelId = useId()
  const aiTabId = useId()
  const petTabId = useId()
  const effectiveTab: AssistantTab = reading ? 'pet' : activeTab
  const readSelection = useCallback(() => {
    if (editor.isDestroyed) return null
    const { selection, doc } = editor.state
    return selection instanceof TextSelection && !selection.empty
      ? captureSelection(doc, getDocumentId(), selection.from, selection.to) : null
  }, [editor, getDocumentId])
  const [selected, setSelected] = useState(readSelection)
  const selectedLabels = useMemo(() => maskLabels(selected), [selected])
  const reviewLabels = useMemo(() => maskLabels(review?.source ?? null), [review?.source])
  const destination = useMemo(() => {
    try { return { value: assistantDestination(config), error: '' } }
    catch (error) { return { value: undefined, error: (error as Error).message } }
  }, [config])

  const publish = useCallback((next: Review | undefined) => {
    current.current = next
    setReview(next)
  }, [])

  const abort = useCallback(() => {
    const controller = request.current
    request.current = undefined
    controller?.abort()
  }, [])

  const expire = useCallback(() => {
    const active = current.current
    if (!active || active.status === 'stale') return
    abort()
    publish({ ...active, status: 'stale' })
  }, [abort, publish])

  useLayoutEffect(() => {
    setSelected(readSelection())
    if (current.current && current.current.source.documentId !== getDocumentId()) expire()
  }, [documentId, expire, getDocumentId, readSelection])

  useLayoutEffect(() => {
    const observe = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged || transaction.selectionSet) setSelected(readSelection())
      const active = current.current
      if (!active || applying.current || (active.status !== 'ready' && active.status !== 'generating')) return
      if (active.source.documentId !== getDocumentId()) { expire(); return }
      if (!transaction.docChanged && transaction.doc.eq(editor.state.doc)) return
      const mapped = mapSelection(active.source, transaction, editor.state.doc, getDocumentId())
      if (!mapped) expire()
      else if (mapped.from !== active.source.from || mapped.to !== active.source.to) publish({ ...active, source: mapped })
    }
    const stop = () => expire()
    editor.on('transaction', observe)
    editor.on('destroy', stop)
    return () => {
      editor.off('transaction', observe)
      editor.off('destroy', stop)
      abort()
    }
  }, [editor, abort, expire, getDocumentId, publish, readSelection])

  const dismiss = useCallback(() => {
    abort()
    onClose()
  }, [abort, onClose])

  useEffect(() => {
    return () => { onPetPanelHost?.(null) }
  }, [onPetPanelHost])

  useLayoutEffect(() => {
    setAskImage('')
    setAskExcerpt('')
    setAskQuestion('')
    setAskHistory([])
    setAskPartial('')
    setAskError('')
    setAskBusy(false)
    return abort
  }, [documentId, abort])

  useEffect(() => {
    if (!droppedAsk?.text && !droppedAsk?.image) return
    abort()
    publish(undefined)
    setAskImage(droppedAsk.image ?? '')
    setAskBusy(false)
    setMode('ask')
    setAskExcerpt(droppedAsk.text.slice(0, MAX_ASSISTANT_INPUT))
    setAskQuestion('')
    setAskHistory([])
    setAskPartial('')
    setAskError('')
    if (droppedAsk.image && textOnly) {
      setSettingsOpen(true)
      setNotice('图片已载入，请先切换到支持图片的模型。')
    } else if (!isConfigured(config)) {
      setSettingsOpen(true)
      setNotice('已收到拖入的内容！请先填写上方 API Key（或从公式 OCR 导入），填好后就能直接提问。')
    } else {
      setSettingsOpen(false)
      setNotice('已收到拖入的内容，输入问题按 Enter 或点击快捷提问即可。')
      requestAnimationFrame(() => askInputRef.current?.focus({ preventScroll: true }))
    }
    onClearDroppedAsk?.()
  }, [abort, config, droppedAsk, onClearDroppedAsk, publish, textOnly])

  useEffect(() => {
    const frame = requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      if (document.querySelector('dialog[open], .zh-modal-mask, .zh-menu')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const restorePetTrigger = effectiveTab === 'pet'
        ? document.querySelector<HTMLButtonElement>('[data-pet-drawer-toggle]')
        : null
      dismiss()
      if (restorePetTrigger) {
        requestAnimationFrame(() => restorePetTrigger.focus({ preventScroll: true }))
      } else if (!editor.isDestroyed && editor.isEditable) {
        editor.view.focus()
      }
    }
    window.addEventListener('keydown', escape, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('keydown', escape, true)
    }
  }, [dismiss, editor, effectiveTab])

  const kbMatches = useMemo(
    () => (kbOpen ? searchZhihuKnowledge(kbQuery || askQuestion, kbEntries, 6) : []),
    [kbOpen, kbQuery, askQuestion, kbEntries],
  )

  const openZhihuKnowledge = async () => {
    if (!cloudConfig) return
    if (kbOpen && kbEntries.length) {
      setKbOpen(false)
      return
    }
    setKbOpen(true)
    setKbLoading(true)
    setKbError('')
    try {
      const res = await loadZhihuKnowledgeOnDemand(cloudConfig)
      setKbEntries(res.entries)
      if (!res.connected && res.error) setKbError(res.error)
      else if (!res.entries.length) setKbError('暂无可检索的知乎公开创作或收藏记录。')
    } catch (cause) {
      setKbError(cause instanceof Error ? cause.message : '暂时无法读取知乎知识库。')
    } finally {
      setKbLoading(false)
    }
  }

  const appendKnowledgeToAsk = (entries: readonly ZhihuKnowledgeEntry[]) => {
    if (!entries.length) return
    const block = entries
      .map((entry, idx) =>
        `${idx + 1}. 《${entry.title}》（${entry.sourceLabel} · ${entry.url}）${entry.summary ? `\n   摘要：${entry.summary.replace(/\s+/g, ' ').slice(0, 220)}` : ''}`,
      )
      .join('\n')
    setAskImage('')
    setAskExcerpt((prev) => {
      const joined = prev.trim() ? `${prev.trim()}\n\n${block}` : block
      return joined.slice(0, MAX_ASSISTANT_INPUT)
    })
    setNotice(`已将 ${entries.length} 条知乎笔记摘要载入提问上下文。`)
  }

  const insertKnowledgeQuote = (entry: ZhihuKnowledgeEntry) => {
    if (editor.isDestroyed) return
    const nodes: Record<string, unknown>[] = [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: entry.title, marks: [{ type: 'link', attrs: { href: entry.url } }] }],
      },
    ]
    if (entry.summary) {
      nodes.push({
        type: 'blockquote',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: entry.summary }] }],
      })
    }
    editor.chain().focus().insertContent(nodes).run()
    setNotice(`已将「${entry.title}」插入文档引用。`)
  }

  function updateConfig(next: AssistantConfig | FormulaOcrConfig) {
    setConfig(next)
    saveAssistantSession(next)
  }

  function changeEndpoint(endpoint: string) {
    let sameOrigin = false
    try { sameOrigin = assistantEndpoint(endpoint).origin === assistantEndpoint(config.endpoint).origin }
    catch { /* Incomplete or invalid destinations never retain the old key. */ }
    updateConfig({ ...config, endpoint, apiKey: sameOrigin ? config.apiKey : '' })
    if (!sameOrigin && config.apiKey) setNotice('接口来源已变更，请重新填写该服务的 API Key。')
  }

  function importOcr() {
    const existing = loadFormulaOcrConfig()
    try {
      assistantDestination(existing)
      updateConfig(existing)
      if (isConfigured(existing)) foldSettings()
      setNotice('已导入 OCR 配置，本次页面会话有效。')
    } catch (error) {
      setNotice((error as Error).message)
    }
  }

  function foldSettings() {
    if (settingsSummary.current?.parentElement?.contains(document.activeElement)) {
      settingsSummary.current.focus({ preventScroll: true })
    }
    setSettingsOpen(false)
  }

  async function send() {
    const target = destination.value
    if (mode === 'ask' || !selected || !target || request.current) return
    const live = readSelection()
    if (!live || live.from !== selected.from || live.to !== selected.to ||
      !sameSelection(selected, editor.state.doc, getDocumentId())) {
      setSelected(live)
      setNotice('选区刚刚变更，请核对发送范围后再发送。')
      return
    }
    const controller = new AbortController()
    request.current = controller
    foldSettings()
    setNotice('')
    publish({ source: live, destination: target.endpoint.origin + target.endpoint.pathname + ' · ' + target.model, mode, status: 'generating', partial: '' })
    onAssistantStatus?.('generating', mode)
    try {
      const raw = await requestAssistant(config, mode, live, controller.signal, (partial) => {
        if (request.current === controller && current.current) publish({ ...current.current, partial })
      })
      if (request.current !== controller || !current.current || editor.isDestroyed) return
      const last = current.current
      if (!sameSelection(last.source, editor.state.doc, getDocumentId())) { expire(); return }
      if (mode === 'polish') publish({ ...last, status: 'ready', partial: '', proposals: readProposals(raw, last.source) })
      else publish({ ...last, status: 'ready', partial: '', diagnostics: readDiagnostics(raw) })
      onAssistantStatus?.('ready', mode)
    } catch (error) {
      if (request.current === controller && current.current) {
        const message = error instanceof TypeError ? '无法连接服务商。请检查接口地址、网络与跨域设置。'
          : error instanceof Error ? error.message : '请求失败，请重试。'
        publish({ ...current.current, status: 'error', partial: '', notice: message })
        onAssistantStatus?.('error', mode)
      }
    } finally {
      if (request.current === controller) request.current = undefined
    }
  }

  async function sendAsk(customQuestion?: string) {
    const target = destination.value
    const excerpt = askExcerpt.trim()
    if (!canAsk || !target || request.current) return
    const questionText = (customQuestion ?? askQuestion).trim() || (askImage ? '请解答图中的题目并写出关键步骤。' : '请简要解释这段内容的核心含义与要点。')
    const controller = new AbortController()
    request.current = controller
    foldSettings()
    setNotice('')
    setAskError('')
    setAskPartial('')
    setAskBusy(true)
    const prior = askHistory
    setAskHistory([...prior, { role: 'user', content: questionText }])
    if (customQuestion === undefined) setAskQuestion('')
    onAssistantStatus?.('generating', 'ask')
    try {
      const answer = await requestAssistantQuestion(
        config,
        excerpt,
        questionText,
        prior,
        controller.signal,
        (partial) => {
          if (request.current === controller) setAskPartial(partial)
        },
        askImage,
      )
      if (request.current !== controller) return
      setAskHistory((prev) => [...prev, { role: 'assistant', content: answer }])
      setAskPartial('')
      onAssistantStatus?.('ready', 'ask')
    } catch (error) {
      if (request.current === controller) {
        const message = error instanceof TypeError ? '无法连接服务商。请检查接口地址、网络与跨域设置。'
          : error instanceof Error ? error.message : '提问失败，请重试。'
        setAskError(message)
        onAssistantStatus?.('error', 'ask')
      }
    } finally {
      if (request.current === controller) {
        request.current = undefined
        setAskBusy(false)
      }
    }
  }

  function stop() {
    abort()
    if (askBusy) {
      setAskBusy(false)
      setAskPartial('')
      setNotice('已停止生成。')
      onAssistantStatus?.('stopped', 'ask')
      return
    }
    if (current.current?.status === 'generating') {
      publish({ ...current.current, status: 'stopped', partial: '' })
      onAssistantStatus?.('stopped', current.current.mode)
    }
  }

  function accept(index: number) {
    const active = current.current
    const proposal = active?.proposals?.[index]
    if (active?.status !== 'ready' || active.mode !== 'polish' || !proposal?.plan || proposal.accepted ||
      !editor.isEditable || editor.isDestroyed) return
    const source = active.source
    const transaction = applyProposal(editor.state, source, proposal, getDocumentId())
    if (!transaction) { expire(); return }
    const before = transaction.mapping.map(source.from, -1)
    const after = transaction.mapping.map(source.to, 1)
    applying.current = true
    try {
      editor.view.dispatch(transaction)
      editor.view.dispatch(closeHistory(editor.state.tr))
    }
    finally { applying.current = false }
    const newSource = captureSelection(editor.state.doc, getDocumentId(), before, after)
    if (!newSource || source.documentId !== getDocumentId() || !editor.state.doc.eq(transaction.doc)) { expire(); return }
    const proposals = active.proposals!.map((item, indexOfItem) => {
      if (indexOfItem === index) return { ...item, accepted: true }
      return item.accepted ? item : updateProposal(item, proposal.plan!, source, newSource, transaction)
    })
    publish({ ...active, source: newSource, proposals })
    setNotice('已接受建议，可在正文按 Ctrl+Z 或 ⌘Z 撤销。')
    editor.view.focus()
  }

  function acceptAll() {
    const active = current.current
    if (active?.status !== 'ready' || active.mode !== 'polish' || !active.proposals?.length ||
      !editor.isEditable || editor.isDestroyed) return
    const source = active.source
    const batch = applyProposals(editor.state, source, active.proposals, getDocumentId())
    if (!batch) { expire(); return }
    const { transaction, appliedIndices, overlapped } = batch
    const before = transaction.mapping.map(source.from, -1)
    const after = transaction.mapping.map(source.to, 1)
    applying.current = true
    try {
      editor.view.dispatch(transaction)
      editor.view.dispatch(closeHistory(editor.state.tr))
    } finally {
      applying.current = false
    }
    const newSource = captureSelection(editor.state.doc, getDocumentId(), before, after)
    if (!newSource || source.documentId !== getDocumentId() || !editor.state.doc.eq(transaction.doc)) {
      expire()
      return
    }
    const proposals = active.proposals.map((item, idx) => {
      if (appliedIndices.has(idx)) return { ...item, accepted: true }
      if (overlapped.has(idx)) return { original: item.original, revised: item.revised, reason: item.reason, error: '与已接受的建议重叠。' }
      return item
    })
    publish({ ...active, source: newSource, proposals })
    setNotice(`已批量接受 ${appliedIndices.size} 条建议，可在正文按 Ctrl+Z 或 ⌘Z 一次撤销。`)
    editor.view.focus()
  }

  async function copyDiagnostics() {
    const diagnostics = current.current?.diagnostics
    if (!diagnostics?.length) return
    const text = diagnostics.map((card, i) =>
      [String(i + 1) + '. ' + card.step, card.type, card.explanation, card.suggestion].join('\n')).join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      setNotice('已复制诊断清单。')
    } catch { setNotice('无法访问剪贴板，可选中诊断文字手动复制。') }
  }

  const busy = review?.status === 'generating' || askBusy
  const hasText = selected?.hasText && selected.text.length <= MAX_ASSISTANT_INPUT
  const needsKey = destination.value && !['127.0.0.1', 'localhost'].includes(destination.value.endpoint.hostname) && !config.apiKey.trim()
  const unsupportedImage = Boolean(askImage && textOnly)
  const canAsk = hasSource && !busy && !!destination.value && !needsKey && !unsupportedImage
  const provider = destination.value?.preset.label ?? ASSISTANT_PROVIDER_PRESETS.find((item) => item.id === config.provider)?.label
  const settingsLabel = config.provider === 'custom' && destination.value
    ? destination.value.endpoint.host : provider

  return createPortal(<aside className="zh-ai-drawer" data-academic-assistant data-assistant-tab={effectiveTab} aria-labelledby={headingId}>
    <header className="zh-ai-header">
      <h2 ref={heading} id={headingId} tabIndex={-1}>AI 学术助手</h2>
      <button type="button" className="zh-btn-plain" onClick={dismiss}>关闭助手</button>
    </header>
    <div className="zh-ai-tabs" role="tablist" aria-label="助手功能切换">
      <button
        type="button"
        role="tab"
        id={aiTabId}
        className="zh-ai-tab"
        aria-selected={effectiveTab === 'ai'}
        aria-controls={aiPanelId}
        disabled={reading}
        data-assistant-tab-btn="ai"
        onClick={() => onTabChange?.('ai')}
      >
        润色与检查
      </button>
      <button
        type="button"
        role="tab"
        id={petTabId}
        className="zh-ai-tab"
        aria-selected={effectiveTab === 'pet'}
        aria-controls={petPanelId}
        data-assistant-tab-btn="pet"
        onClick={() => onTabChange?.('pet')}
      >
        {petOpen && <span className="zh-ai-tab__dot" aria-hidden="true" />}
        桌宠与语音
      </button>
    </div>
    <div id={aiPanelId} role="tabpanel" aria-labelledby={aiTabId} className="zh-ai-tabpanel" hidden={effectiveTab !== 'ai'}>
    <details className="zh-ai-settings-fold" open={settingsOpen} onToggle={(event) => setSettingsOpen(event.currentTarget.open)}>
      <summary ref={settingsSummary}>
        {settingsOpen ? <strong>服务商与凭证</strong> : <strong title={settingsLabel + ' · ' + (destination.value?.model ?? config.model)}>
          {settingsLabel} · {destination.value?.model ?? config.model}</strong>}
        {!settingsOpen && <span>修改配置</span>}
      </summary>
    <fieldset className="zh-ai-settings" aria-label="服务商与凭证" disabled={busy} onKeyDown={(event) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement) || !isConfigured(config)) return
      event.preventDefault()
      foldSettings()
    }}>
      <p>凭证仅保存在当前页面会话。请求直发所选服务商，由其处理选区内容。</p>
      <label>服务商 <select value={config.provider} onChange={(event) => {
        const next = assistantPreset(event.target.value as AssistantProviderId)
        updateConfig(next)
        if (isConfigured(next)) foldSettings()
        setNotice('')
      }}>
        {ASSISTANT_PROVIDER_PRESETS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>接口地址 <input value={config.endpoint} spellCheck={false} onChange={(event) => changeEndpoint(event.target.value)} /></label>
      <label>模型 <input value={config.model} spellCheck={false} onChange={(event) => updateConfig({ ...config, model: event.target.value })} /></label>
      <label>API Key <input type="password" autoComplete="off" value={config.apiKey}
        onChange={(event) => updateConfig({ ...config, apiKey: event.target.value })} /></label>
      <button type="button" className="zh-btn-plain" onClick={importOcr}>从公式 OCR 导入配置（仅本次会话生效）</button>
      {destination.error && <p role="alert">{destination.error}</p>}
    </fieldset>
    </details>
    <div className="zh-ai-actions" role="group" aria-label="助手模式">
      {([
        { id: 'polish', label: '学术润色' },
        { id: 'check', label: '推导检查（只读）' },
        { id: 'ask', label: '拖入提问' },
      ] as const).map((option) =>
        <button type="button" key={option.id} className="zh-btn-plain" disabled={busy}
          aria-pressed={mode === option.id} onClick={() => {
            if (mode !== option.id) {
              setMode(option.id)
              if (option.id !== 'ask') publish(undefined)
              setNotice('')
            }
          }}>{option.label}</button>)}
    </div>
    {mode === 'ask' ? (
      <section className="zh-ai-scope" aria-label="拖入内容提问" data-ai-ask-panel>
        <div className="zh-ai-header">
          <h3>引用内容提问</h3>
          <div className="zh-ai-actions">
            {cloudConfig && (
              <button
                type="button"
                className="zh-btn-plain"
                data-ai-zhihu-kb-btn
                aria-expanded={kbOpen}
                disabled={busy}
                onClick={() => void openZhihuKnowledge()}
              >
                检索知乎知识库
              </button>
            )}
            {selected?.hasText && (
              <button
                type="button"
                className="zh-btn-plain"
                disabled={busy}
                onClick={() => {
                  const text = editor.state.doc.textBetween(selected.from, selected.to, '\n', ' ').trim()
                  if (text) {
                    setAskImage('')
                    setAskPartial('')
                    setAskExcerpt(text.slice(0, MAX_ASSISTANT_INPUT))
                    setAskHistory([])
                    setAskError('')
                  }
                }}
              >
                载入当前选区
              </button>
            )}
            {hasSource && (
              <button
                type="button"
                className="zh-btn-plain"
                disabled={busy}
                onClick={() => {
                  setAskImage('')
                  setNotice('')
                  setAskQuestion('')
                  setAskExcerpt('')
                  setAskHistory([])
                  setAskPartial('')
                  setAskError('')
                }}
              >
                清空
              </button>
            )}
          </div>
        </div>
        {kbOpen && (
          <div className="zh-ai-kb" data-ai-zhihu-kb>
            <div className="zh-ai-kb__head">
              <input
                type="search"
                className="zh-ai-kb__search"
                placeholder="搜我的知乎创作与收藏夹关键词…"
                aria-label="检索知乎知识库"
                value={kbQuery}
                onChange={(e) => setKbQuery(e.target.value)}
              />
              {kbMatches.length >= 2 && (
                <button
                  type="button"
                  className="zh-btn-plain"
                  data-ai-zhihu-kb-all
                  onClick={() => appendKnowledgeToAsk(kbMatches)}
                >
                  全部喂给 AI
                </button>
              )}
            </div>
            {kbLoading ? (
              <p className="zh-ai-kb__muted" role="status">正在读取知乎创作与收藏夹…</p>
            ) : kbError ? (
              <p className="zh-ai-kb__muted" role="alert">{kbError}</p>
            ) : !kbMatches.length ? (
              <p className="zh-ai-kb__muted">没有匹配的知乎条目，换个关键词试试。</p>
            ) : (
              <ul className="zh-ai-kb__list">
                {kbMatches.map((entry) => (
                  <li key={entry.url} className="zh-ai-kb__item">
                    <div className="zh-ai-kb__meta">
                      <span className="zh-ai-kb__tag">{entry.sourceLabel}</span>
                      <strong>{entry.title}</strong>
                    </div>
                    {entry.summary && <p className="zh-ai-kb__sum">{entry.summary}</p>}
                    <div className="zh-ai-kb__ops">
                      <button type="button" className="zh-btn-plain" data-ai-zhihu-kb-use onClick={() => appendKnowledgeToAsk([entry])}>
                        喂给 AI
                      </button>
                      <button type="button" className="zh-btn-plain" onClick={() => insertKnowledgeQuote(entry)}>
                        插入引用
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {askImage ? (
          <figure className="zh-ai-ask-image">
            <img src={askImage} alt="待提问的题目或解析" draggable={false} />
            <figcaption>{unsupportedImage
              ? '当前模型仅支持文字，请在上方选择支持图片的视觉模型。'
              : destination.value && `每次发送时，图片、提问和近期对话将发往 ${destination.value.endpoint.host} · ${destination.value.model}。请确认图片中没有隐私信息。`}</figcaption>
          </figure>
        ) : askExcerpt ? (
          <blockquote className="zh-ai-ask-quote" data-ai-ask-quote>
            <AssistantRichText text={askExcerpt} />
          </blockquote>
        ) : (
          <p>把正文图片或选中的文字拖到桌宠上即可提问；也可以先选中正文再点上方「载入当前选区」。</p>
        )}
        <textarea
          ref={askInputRef}
          className="zh-ai-ask-input"
          data-ai-ask-input
          placeholder={askImage ? '例如，第二步为什么能这样变形？按 Enter 发送' : '输入你想问的问题（留空默认讲解要点），按 Enter 发送，Shift+Enter 换行…'}
          value={askQuestion}
          disabled={busy}
          onChange={(e) => setAskQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (canAsk) {
                void sendAsk()
              }
            }
          }}
        />
        {hasSource && (
          <div className="zh-ai-actions">
            {(askImage ? ['解这道题', '解释这段解析', '只给提示'] : ['讲解一下', '总结要点', '举个例子', '翻译成中文']).map((presetQ) => (
              <button
                key={presetQ}
                type="button"
                className="zh-btn-plain"
                disabled={!canAsk}
                onClick={() => void sendAsk(presetQ)}
              >
                {presetQ}
              </button>
            ))}
          </div>
        )}
        {needsKey && <p>请先在上方填写当前服务商的 API Key（或选择本机接口）。</p>}
        <div className="zh-ai-actions">
          <button
            type="button"
            className="zh-btn-solid"
            data-ai-ask-send
            disabled={!canAsk}
            onClick={() => void sendAsk()}
          >
            发送提问
          </button>
          {askBusy && <button type="button" className="zh-btn-plain" onClick={stop}>停止生成</button>}
        </div>
        {askError && <p role="alert">{askError}</p>}
        {notice && <p role="status">{notice}</p>}
        {(askHistory.length > 0 || askPartial) && (
          <div className="zh-ai-ask-thread" data-ai-ask-thread>
            {askHistory.map((msg, idx) => (
              <article
                key={idx}
                className={`zh-ai-ask-msg${msg.role === 'assistant' ? ' zh-ai-ask-msg--assistant' : ''}`}
              >
                <span className="zh-ai-ask-msg__role">{msg.role === 'user' ? '你' : 'AI 回答'}</span>
                {msg.role === 'assistant' ? (
                  <AssistantRichText text={msg.content} className="zh-ai-ask-msg__body" />
                ) : (
                  <p className="zh-ai-ask-msg__body">{msg.content}</p>
                )}
                {msg.role === 'assistant' && (
                  <div className="zh-ai-actions">
                    <button
                      type="button"
                      className="zh-btn-solid"
                      disabled={!editor.isEditable || editor.isDestroyed}
                      title="将回答（含公式与排版）插入到正文当前位置下方"
                      onClick={() => {
                        if (insertMarkdownFragment(editor, msg.content, { afterSelection: true })) {
                          setNotice('已插入正文（可按 Ctrl+Z 撤销）。')
                        } else {
                          setNotice('当前文档不可编辑，无法插入。')
                        }
                      }}
                    >
                      插入正文
                    </button>
                    <button
                      type="button"
                      className="zh-btn-plain"
                      onClick={() => {
                        void navigator.clipboard.writeText(msg.content)
                          .then(() => setNotice('已复制 AI 回答。'))
                          .catch(() => setNotice('无法访问剪贴板，请手动复制。'))
                      }}
                    >
                      复制回答
                    </button>
                    {petOpen && onSpeakAnswer && (
                      <button
                        type="button"
                        className="zh-btn-plain"
                        onClick={() => onSpeakAnswer(msg.content.slice(0, 500))}
                      >
                        让桌宠朗读
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))}
            {askPartial && (
              <article className="zh-ai-ask-msg zh-ai-ask-msg--assistant">
                <span className="zh-ai-ask-msg__role">AI 回答（生成中…）</span>
                <AssistantRichText text={askPartial} className="zh-ai-ask-msg__body" />
              </article>
            )}
          </div>
        )}
      </section>
    ) : (
    <>
    <section className="zh-ai-scope" aria-label="发送确认">
      <h3>发送范围</h3>
      {hasText ? <>
        <p>当前正文选区 · {selected.characters} 个文字字符 · {selectedLabels.size} 个保护标记</p>
        <p>发送至 {destination.value ? destination.value.endpoint.origin + destination.value.endpoint.pathname : '未设定'} · 模型 {destination.value?.model ?? '未设定'}</p>
        <details><summary>预览将发送的正文</summary>
          <p className="zh-ai-preview"><MaskedText text={selected.text} labels={selectedLabels} /></p>
        </details>
      </> : <p>请在正文框选含文字的句子或段落。每次最多发送 {MAX_ASSISTANT_INPUT} 个字符（含保护标记）。</p>}
      {mode === 'check' && <p>只检查文字说明，不验证等式是否正确。保护标记里的内容不外发。</p>}
      {needsKey && <p>请填写该服务商的 API Key，或选择本机接口。</p>}
      <div className="zh-ai-actions">
        <button type="button" className="zh-btn-solid" disabled={busy || !hasText || !destination.value || Boolean(needsKey)}
          onClick={() => void send()}>发送选区</button>
        {busy && <button type="button" className="zh-btn-plain" onClick={stop}>停止生成</button>}
      </div>
    </section>
    {notice && <p role="status">{notice}</p>}
    {review && <section className="zh-ai-results" aria-label={review.mode === 'polish' ? '润色建议' : '推导诊断'}>
      <h3>{review.mode === 'polish' ? '润色建议' : '推导诊断'}</h3>
      <p>{review.destination}</p>
      {review.status === 'generating' && <>
        <p role="status">正在生成…</p>
        {review.partial && <pre className="zh-ai-stream" aria-label="正在生成的内容">{review.partial}</pre>}
      </>}
      {review.status === 'stale' && <p role="status">已过期（原文已变更）</p>}
      {review.status === 'stopped' && <p role="status">已停止生成。</p>}
      {review.notice && <p role="alert">{review.notice}</p>}
      {review.proposals?.length === 0 && <p>服务商没有返回润色建议。</p>}
      {review.status === 'ready' && review.mode === 'polish' &&
        (review.proposals?.filter((item) => item.plan && !item.accepted).length ?? 0) >= 2 && (
        <div className="zh-ai-actions">
          <button type="button" className="zh-btn-solid" onClick={acceptAll}>
            全部接受（{review.proposals!.filter((item) => item.plan && !item.accepted).length} 条）
          </button>
        </div>
      )}
      {review.proposals?.map((proposal, index) => <article className="zh-ai-result" key={index}>
        <h4>建议 {index + 1}</h4>
        {(proposal.original || proposal.revised) && <ProposalDiff proposal={proposal} labels={reviewLabels} />}
        {proposal.reason && <p>{proposal.reason}</p>}
        {proposal.error && <p role="alert">{proposal.error}</p>}
        <button type="button" className="zh-btn-plain" disabled={review.status !== 'ready' || !proposal.plan || proposal.accepted}
          onClick={() => accept(index)}>{proposal.accepted ? '已接受' : '接受'}</button>
      </article>)}
      {review.diagnostics?.length === 0 && <p>服务商没有返回需要核查的步骤。</p>}
      {review.diagnostics?.map((card, index) => <article className="zh-ai-result" key={index}>
        <h4>{index + 1}. <MaskedText text={card.step} labels={reviewLabels} /></h4>
        <dl>
          <dt>问题类型</dt><dd>{card.type}</dd>
          <dt>说明与缺失条件</dt><dd><MaskedText text={card.explanation} labels={reviewLabels} /></dd>
          <dt>核查建议</dt><dd><MaskedText text={card.suggestion} labels={reviewLabels} /></dd>
        </dl>
      </article>)}
      {!!review.diagnostics?.length && <button type="button" className="zh-btn-plain" onClick={() => void copyDiagnostics()}>复制诊断清单</button>}
    </section>}
    </>
    )}
    </div>
    <div id={petPanelId} role="tabpanel" aria-labelledby={petTabId} className="zh-ai-tabpanel" hidden={effectiveTab !== 'pet'}>
      <div ref={onPetPanelHost} className="zh-ai-pet-slot" data-pet-drawer-panel />
    </div>
  </aside>, document.body)
}
