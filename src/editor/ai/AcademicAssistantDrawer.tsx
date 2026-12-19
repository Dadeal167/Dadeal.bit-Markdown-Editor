import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import { diffArrays } from 'diff'
import { loadFormulaOcrConfig, OCR_PROVIDER_PRESETS, type FormulaOcrConfig } from '../math/formulaOcr'
import {
  applyProposal, applyProposals, assistantDestination, assistantEndpoint, assistantPreset, captureSelection, mapSelection, maskedParts, maskLabels,
  MAX_ASSISTANT_INPUT, readAssistantSession, readDiagnostics, readProposals, requestAssistant, sameSelection, saveAssistantSession,
  updateProposal, type AssistantMode, type AssistantSelection, type Diagnostic, type Proposal,
} from './academicAssistant'
import './academicAssistant.css'

interface Props {
  editor: Editor
  documentId: string
  getDocumentId(): string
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

function isConfigured(config: FormulaOcrConfig) {
  try {
    const { endpoint } = assistantDestination(config)
    return Boolean(config.apiKey.trim()) || ['127.0.0.1', 'localhost'].includes(endpoint.hostname)
  } catch { return false }
}

export default function AcademicAssistantDrawer({ editor, documentId, getDocumentId, onClose }: Props) {
  const [config, setConfig] = useState(readAssistantSession)
  const [settingsOpen, setSettingsOpen] = useState(() => !isConfigured(config))
  const settingsSummary = useRef<HTMLElement>(null)
  const [mode, setMode] = useState<AssistantMode>('polish')
  const [notice, setNotice] = useState('')
  const [review, setReview] = useState<Review>()
  const current = useRef<Review>(undefined)
  const request = useRef<AbortController>(undefined)
  const applying = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const headingId = useId()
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
    const frame = requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      if (document.querySelector('dialog[open], .zh-modal-mask, .zh-menu')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      dismiss()
      if (!editor.isDestroyed && editor.isEditable) editor.view.focus()
    }
    window.addEventListener('keydown', escape, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('keydown', escape, true)
    }
  }, [dismiss, editor])

  function updateConfig(next: FormulaOcrConfig) {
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
    if (!selected || !target || request.current) return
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
    try {
      const raw = await requestAssistant(config, mode, live, controller.signal, (partial) => {
        if (request.current === controller && current.current) publish({ ...current.current, partial })
      })
      if (request.current !== controller || !current.current || editor.isDestroyed) return
      const last = current.current
      if (!sameSelection(last.source, editor.state.doc, getDocumentId())) { expire(); return }
      if (mode === 'polish') publish({ ...last, status: 'ready', partial: '', proposals: readProposals(raw, last.source) })
      else publish({ ...last, status: 'ready', partial: '', diagnostics: readDiagnostics(raw) })
    } catch (error) {
      if (request.current === controller && current.current) {
        const message = error instanceof TypeError ? '无法连接服务商。请检查接口地址、网络与跨域设置。'
          : error instanceof Error ? error.message : '请求失败，请重试。'
        publish({ ...current.current, status: 'error', partial: '', notice: message })
      }
    } finally {
      if (request.current === controller) request.current = undefined
    }
  }

  function stop() {
    abort()
    if (current.current?.status === 'generating') publish({ ...current.current, status: 'stopped', partial: '' })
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

  const busy = review?.status === 'generating'
  const hasText = selected?.hasText && selected.text.length <= MAX_ASSISTANT_INPUT
  const needsKey = destination.value && !['127.0.0.1', 'localhost'].includes(destination.value.endpoint.hostname) && !config.apiKey.trim()
  const provider = destination.value?.preset.label ?? OCR_PROVIDER_PRESETS.find((item) => item.id === config.provider)?.label
  const settingsLabel = config.provider === 'custom' && destination.value
    ? destination.value.endpoint.host : provider

  return createPortal(<aside className="zh-ai-drawer" data-academic-assistant aria-labelledby={headingId}>
    <header className="zh-ai-header">
      <h2 ref={heading} id={headingId} tabIndex={-1}>AI 学术助手</h2>
      <button type="button" className="zh-btn-plain" onClick={dismiss}>关闭助手</button>
    </header>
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
        const next = assistantPreset(event.target.value as FormulaOcrConfig['provider'])
        updateConfig(next)
        if (isConfigured(next)) foldSettings()
        setNotice('')
      }}>
        {OCR_PROVIDER_PRESETS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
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
      {([{ id: 'polish', label: '学术润色' }, { id: 'check', label: '推导检查（只读）' }] as const).map((option) =>
        <button type="button" key={option.id} className="zh-btn-plain" disabled={busy}
          aria-pressed={mode === option.id} onClick={() => {
            if (mode !== option.id) { setMode(option.id); publish(undefined); setNotice('') }
          }}>{option.label}</button>)}
    </div>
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
  </aside>, document.body)
}
