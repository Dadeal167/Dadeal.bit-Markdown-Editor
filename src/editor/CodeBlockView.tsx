import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { enableCodeHighlighting } from './tiptap/codeHighlighting'
import { AUTO_LABEL, CODE_LANGUAGES, languageLabel, resolveLanguage } from './codeLanguages'
import { documentMacros, MACRO_LANGUAGE } from './math/documentMacros'
import { diagramResult, diagramUrl, loadDiagram, MERMAID_LANGUAGE, watchDiagram } from './mermaidDiagrams'
import { createInteractiveWidget, initializeHandoutWidgets } from './publication/interactiveHandout'
import QuantityPreview from './math/QuantityPreview'
import { QUANTITY_LANGUAGE } from './math/quantity'

/**
 * 代码块的语言选择器（挂在代码块自己头上，像 Notion / Typora 那样）。
 *
 * 为什么不用工具栏按钮：工具栏按钮有精确的数量断言（见 button-audit 那套），
 * 而且语言是"这一块代码的属性"，长在块上最直观。
 *
 * 注意：这里渲染的东西（那行语言栏）**不属于文档内容** —— 导出 .md / .html 走的是
 * 文档序列化（renderHTML），所以导出结果里不会出现这行 UI。
 */
export default function CodeBlockView({ node, getPos, updateAttributes, editor }: NodeViewProps) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [wrapped, setWrapped] = useState(false)
  const [showConfiguration, setShowConfiguration] = useState(false)
  const [invalidWidget, setInvalidWidget] = useState(false)
  const copyTimer = useRef<number | undefined>(undefined)
  const wrapRef = useRef<HTMLDivElement>(null)
  const widgetRef = useRef<HTMLDivElement>(null)
  const language = (node.attrs.language as string | null) ?? null
  const isDiagram = __BUILD_MODE__ === 'effect' && language === MERMAID_LANGUAGE
  const isMacro = __BUILD_MODE__ === 'effect' && language === MACRO_LANGUAGE
  const isQuantity = language === QUANTITY_LANGUAGE
  const isWidget = language === 'dadealbit-plot'
  useEffect(() => {
    if (!isDiagram && !isQuantity && !isWidget && !isMacro) enableCodeHighlighting(editor)
  }, [editor, isDiagram, isQuantity, isWidget, isMacro])
  const widgetSource = isWidget ? node.textContent : ''
  const source = isDiagram ? node.textContent : ''
  const subscribeDiagram = useCallback((refresh: () => void) => isDiagram ? watchDiagram(source, refresh) : () => {}, [isDiagram, source])
  const activePreview = useSyncExternalStore(subscribeDiagram, () => isDiagram ? diagramResult(source) : undefined)
  useEffect(() => {
    const host = widgetRef.current
    if (!isWidget || !host) return
    const widget = createInteractiveWidget(host.ownerDocument, language, widgetSource)
    host.replaceChildren(...(widget ? [widget] : []))
    setInvalidWidget(!widget)
    if (widget) initializeHandoutWidgets(host)
  }, [isWidget, language, widgetSource])
  useEffect(() => {
    if (!isDiagram) return
    const task = window.setTimeout(() => void loadDiagram(source), 180)
    return () => window.clearTimeout(task)
  }, [isDiagram, source])
  const subscribe = useCallback((refresh: () => void) => {
    if (!isMacro) return () => {}
    editor.on('transaction', refresh)
    return () => { editor.off('transaction', refresh) }
  }, [editor, isMacro])
  const macroStatus = useSyncExternalStore(subscribe, () => {
    if (!isMacro) return ''
    const definitions = documentMacros(editor.state.doc)
    const index = definitions.positions.findIndex((pos) => pos === getPos())
    if (index < 0) return '请将宏定义块放在文档顶层。'
    return definitions.problems[index] || '此块中的宏可在当前文档的公式中使用。'
  })

  // 点外面 / 按 Esc 关掉
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const pick = (value: string | null) => {
    // 空值 = 不指定语言（Markdown 里就是没有语言标记的 ```），导出后由阅读器/知乎自己识别
    updateAttributes({ language: value })
    setOpen(false)
    editor.commands.focus()
  }

  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  const copyCode = async () => {
    const text = node.textContent
    if (!text) return
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      const area = document.createElement('textarea')
      area.value = text
      area.style.cssText = 'position:fixed;left:-9999px;top:0'
      document.body.append(area)
      try {
        area.select()
        ok = document.execCommand('copy')
      } catch { ok = false } finally { area.remove() }
    }
    if (ok) {
      setCopied(true)
      window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(false), 1500)
    }
  }

  const current = resolveLanguage(language)
  const showCopy = !(isWidget && !showConfiguration && !invalidWidget)

  const showWrap = showCopy && !isQuantity && !isWidget

  return (
    <NodeViewWrapper className="zh-codeblock" data-language={language ?? ''} data-wrap={wrapped ? 'true' : undefined} data-diagram-ready={activePreview?.image ? 'true' : undefined} ref={wrapRef}>
      <div className="zh-codeblock__bar" contentEditable={false}>
        {showWrap && (
          <button
            type="button"
            className={`zh-codeblock__copy zh-codeblock__wrap${wrapped ? ' zh-codeblock__wrap--active' : ''}`}
            title={wrapped ? '取消长行自动换行' : '开启长行自动换行'}
            aria-pressed={wrapped}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setWrapped((v) => !v)}
          >
            {wrapped ? '不折行' : '折行'}
          </button>
        )}
        {showCopy && (
          <button
            type="button"
            className="zh-codeblock__copy"
            title="复制代码"
            aria-label={copied ? '已复制代码' : '复制代码'}
            disabled={!node.textContent}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void copyCode()}
          >
            {copied ? '已复制 ✓' : '复制'}
          </button>
        )}
        {isQuantity ? <span className="zh-codeblock__lang zh-codeblock__lang--label">带单位的计算</span> : isWidget ? <button type="button" className="zh-codeblock__lang" aria-expanded={showConfiguration || invalidWidget}
          onClick={() => setShowConfiguration((value) => !value)}>
          {isWidget ? '函数图设置' : ''}
        </button> : <button
          type="button"
          className="zh-codeblock__lang"
          title="选代码语言（会按这门语言的语法上色）"
          aria-haspopup="menu"
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen((v) => !v)}
        >
          {languageLabel(language)}
          <span className="zh-codeblock__caret" aria-hidden="true" />
        </button>}
        {open && (
          <div className="zh-menu zh-codeblock__menu" role="menu">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={current === null}
              className={`zh-menu__item zh-codeblock__item zh-codeblock__item--auto${current === null ? ' zh-codeblock__item--active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(null)}
            >
              {AUTO_LABEL}
            </button>
            <div className="zh-codeblock__sep" aria-hidden="true" />
            {CODE_LANGUAGES.map((l) => (
              <button
                key={l.value}
                type="button"
                role="menuitemradio"
                aria-checked={current === l.value}
                className={`zh-menu__item zh-codeblock__item${current === l.value ? ' zh-codeblock__item--active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(l.value)}
              >
                {l.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <pre hidden={isWidget && !showConfiguration && !invalidWidget}>
        {/* 运行时支持任意标签；@tiptap/react 的类型这里只写了 'div'，所以转一下。
            用 <code> 是为了让 highlight.js 的 .hljs-* 样式和 .zh-prose code 的排版都照旧生效。 */}
        <NodeViewContent as={'code' as 'div'} />
      </pre>
      {isWidget && <div className="zh-lecture-widget" contentEditable={false} ref={widgetRef} />}
      {isWidget && invalidWidget && <p className="zh-codeblock__note" role="status" contentEditable={false}>配置暂时无法读取，请检查源代码。</p>}
      {isQuantity && <QuantityPreview editor={editor} node={node} getPos={getPos} />}
      {isMacro && <p className="zh-codeblock__note" role="status" contentEditable={false}>{macroStatus}</p>}
      {isDiagram && <div className="zh-diagram" contentEditable={false}>
        {activePreview?.image ? <img src={diagramUrl(activePreview.image)} alt={activePreview.image.alt} draggable={false} />
          : <p className="zh-codeblock__note" role="status">{activePreview?.error ?? '正在生成图表…'}</p>}
      </div>}
    </NodeViewWrapper>
  )
}
