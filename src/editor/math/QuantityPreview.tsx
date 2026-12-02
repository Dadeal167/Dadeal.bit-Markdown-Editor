import { useCallback, useSyncExternalStore } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { calculateQuantities, QUANTITY_LANGUAGE, type Quantity, type QuantityRow } from './quantity'
import './quantityPreview.css'

interface Block {
  at: number
  node: ProseMirrorNode
}

interface CalculationCache {
  doc: ProseMirrorNode
  blocks: Block[]
  rows: QuantityRow[][]
  byPosition: Map<number, QuantityRow[]>
}

const calculations = new WeakMap<Editor, CalculationCache>()
const maxDocumentRows = 1800
const limitRow: QuantityRow = { line: 1, error: '已达到当前文档的计算行数上限。' }

function resultsFor(editor: Editor): Map<number, QuantityRow[]> {
  const { doc } = editor.state
  const previous = calculations.get(editor)
  if (previous?.doc === doc) return previous.byPosition
  const blocks: Block[] = []
  doc.descendants((node, at) => {
    if (node.type.name === 'codeBlock' && node.attrs.language === QUANTITY_LANGUAGE) blocks.push({ at, node })
    return !node.isTextblock
  })

  let rows: QuantityRow[][]
  if (previous && blocks.length === previous.blocks.length && blocks.every((block, index) => block.node === previous.blocks[index].node)) {
    rows = previous.rows
  } else {
    const variables = new Map<string, Quantity>()
    let totalRows = 0
    rows = blocks.map(({ node }) => {
      totalRows += Math.min(161, node.textContent.split(/\r?\n/, 161).length)
      return totalRows > maxDocumentRows ? [limitRow] : calculateQuantities(node.textContent, variables)
    })
  }

  const byPosition = new Map(blocks.map(({ at }, index) => [at, rows[index]]))
  calculations.set(editor, { doc, blocks, rows, byPosition })
  return byPosition
}

export default function QuantityPreview({ editor, getPos }: {
  editor: Editor
  node: ProseMirrorNode
  getPos: () => number | undefined
}) {
  const subscribe = useCallback((refresh: () => void) => {
    editor.on('transaction', refresh)
    return () => { editor.off('transaction', refresh) }
  }, [editor])
  const rows = useSyncExternalStore(subscribe, () => resultsFor(editor).get(getPos() ?? -1))
  return (
    <section className="zh-quantity-preview" contentEditable={false} aria-label="单位计算结果">
      {rows?.length ? <ul>{rows.map((row) => (
        <li key={row.line} className={'error' in row ? 'zh-quantity-error' : undefined}>
          <small>第 {row.line} 行</small>
          {'error' in row
            ? <span>{row.name && <b>{row.name}　</b>}{row.error}</span>
            : <output>{row.name && <b>{row.name} = </b>}{row.result}</output>}
        </li>
      ))}</ul> : <p>填写数值和单位，例如 12 cm、3.5 m/s²。</p>}
    </section>
  )
}
