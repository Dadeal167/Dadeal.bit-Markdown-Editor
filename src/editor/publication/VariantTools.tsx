import { useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { buildStandaloneHtml, downloadBlob } from '../editorActions'
import ExportFeedback from '../ExportFeedback'
import { useEscapeClose } from '../useEscapeClose'
import { renderSourcePreview } from '../workspace/sourceReview'
import { createInteractiveWidget, initializeHandoutWidgets, parsePlot, PLOT_LANGUAGE, projectInteractiveHandout } from './interactiveHandout'
import { organizeVariantPapers, paperMarkdown, VARIANT_LANGUAGE, VARIANT_SAMPLE } from './problemVariants'
import './variantTools.css'

export { VARIANT_LANGUAGE, VARIANT_SAMPLE }

function sourceBlocks(editor: Editor) {
  const blocks: string[] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'codeBlock' && node.attrs.language === VARIANT_LANGUAGE) blocks.push(node.textContent)
  })
  return blocks
}

function PlotPreview({ source }: { source: string }) {
  const mount = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!mount.current) return
    const plot = createInteractiveWidget(mount.current.ownerDocument, PLOT_LANGUAGE, source)
    if (!plot) return
    mount.current.replaceChildren(plot)
    initializeHandoutWidgets(mount.current)
  }, [source])
  return <div ref={mount} />
}

export default function VariantTools({ editor, title, onClose }: { editor: Editor; title: string; onClose(): void }) {
  const [selected, setSelected] = useState(0)
  const [teacher, setTeacher] = useState(false)
  const [format, setFormat] = useState<'md' | 'html'>('html')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ text: string; exported?: boolean } | null>(null)
  const { papers, issues } = useMemo(() => organizeVariantPapers(sourceBlocks(editor), (source) => Boolean(parsePlot(source))), [editor])
  useEscapeClose(!busy, onClose)
  const paper = papers[selected]

  const insertSample = () => {
    editor.chain().focus().insertContent({
      type: 'codeBlock',
      attrs: { language: VARIANT_LANGUAGE },
      content: [{ type: 'text', text: VARIANT_SAMPLE }],
    }).run()
    onClose()
  }

  const exportPapers = async () => {
    if (!papers.length || busy) return
    setBusy(true)
    setStatus(null)
    try {
      const files: Record<string, Uint8Array> = {}
      const encoder = new TextEncoder()
      for (const item of papers) {
        for (const includeAnswers of [false, true]) {
          const filename = item.label + '卷' + (includeAnswers ? '-教师答案' : '')
          const markdown = paperMarkdown(title, item, includeAnswers)
          if (format === 'md') {
            files[filename + '.md'] = encoder.encode(markdown)
            continue
          }
          const prepared = new DOMParser().parseFromString(await renderSourcePreview(editor, markdown), 'text/html')
          const heading = prepared.body.querySelector('h1')
          const caption = heading?.textContent || filename
          heading?.remove()
          const interactive = projectInteractiveHandout(prepared.body.innerHTML)
          files[filename + '.html'] = encoder.encode(buildStandaloneHtml(caption, interactive.html, undefined, { interactive }))
        }
      }
      const { zipSync } = await import('fflate')
      const zip = zipSync(files, { level: 6 })
      const basename = title.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^[ .]+|[ .]+$/g, '').slice(0, 80) || '练习'
      downloadBlob(basename + '-参数试卷.zip', new Blob([new Uint8Array(zip)], { type: 'application/zip' }))
      setStatus({ text: '已导出 ' + papers.length + ' 套试卷及对应教师答案。', exported: true })
    } catch {
      setStatus({ text: '无法导出试卷。请检查模板后重试。' })
    } finally {
      setBusy(false)
    }
  }

  return <div className="zh-modal-mask">
    <section className="zh-modal zh-modal--source" role="dialog" aria-modal="true" aria-label="参数化出题">
      <div className="zh-modal__head">
        参数化出题
        <button className="zh-modal__close" type="button" aria-label="关闭" disabled={busy} onClick={onClose}>✕</button>
      </div>
      <div className="zh-modal__body zh-variant">
        {issues.length > 0 && <ul className="zh-variant__issues" aria-label="模板检查">
          {issues.map((issue) => <li key={issue}>{issue}</li>)}
        </ul>}
        {!papers.length && !issues.length && <p>插入参数题模板后，修改取值、题干、解题步骤和答案。用双花括号包裹要替换的参数或算式。</p>}
        {paper && <>
          <div className="zh-edition-options">
            <label>预览<select className="zh-input" value={selected} autoFocus onChange={(event) => setSelected(Number(event.target.value))}>
              {papers.map((item, index) => <option key={item.label} value={index}>{item.label} 卷</option>)}
            </select></label>
            <label><input type="checkbox" checked={teacher} onChange={(event) => setTeacher(event.target.checked)} />显示教师答案</label>
            <label>导出格式<select className="zh-input" value={format} disabled={busy}
              onChange={(event) => setFormat(event.target.value === 'md' ? 'md' : 'html')}>
              <option value="html">离线网页（.html）</option>
              <option value="md">Markdown（.md）</option>
            </select></label>
          </div>
          {papers.length < 3 && <p>当前参数可生成 {papers.length} 套不同试卷。增加取值可生成更多套。</p>}
          <ol className="zh-variant__problems">
            {paper.problems.map((problem, index) => <li key={index}>
              <p>{problem.question}</p>
              {problem.plot && <PlotPreview source={JSON.stringify(problem.plot)} />}
              {teacher && <div>
                {problem.steps.map((step, stepIndex) => <p key={stepIndex}>{step}</p>)}
                <p><strong>答案</strong> {problem.answer}</p>
              </div>}
            </li>)}
          </ol>
        </>}
        <div className="zh-variant__export-status">
          {status?.exported && <ExportFeedback effect="batch" />}
          <span role="status">{status?.text}</span>
        </div>
      </div>
      <div className="zh-modal__footer">
        <button className="zh-btn-plain" type="button" disabled={busy} onClick={insertSample}>插入参数题模板</button>
        <button className="zh-btn-solid" type="button" disabled={!papers.length || busy} onClick={() => void exportPapers()}>
          {busy ? '正在生成试卷…' : '导出试卷与答案 ZIP'}
        </button>
      </div>
    </section>
  </div>
}
