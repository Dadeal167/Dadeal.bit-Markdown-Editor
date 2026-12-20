import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model'
import { Table, TableCell, TableHeader, TableView } from '@tiptap/extension-table'
import { decodeObjectCaption, objectId } from './objectMarkup'

export type TableColumnAlign = 'left' | 'center' | 'right'

function readCellAlign(el: HTMLElement): TableColumnAlign | null {
  const raw = (el.style.textAlign || el.getAttribute('align') || '').trim().toLowerCase()
  return raw === 'left' || raw === 'center' || raw === 'right' ? raw : null
}

const cellAlignAttrs = {
  align: {
    default: null as TableColumnAlign | null,
    parseHTML: (el: HTMLElement) => readCellAlign(el),
    renderHTML: (attrs: Record<string, unknown>) => {
      const align = attrs.align
      return align === 'left' || align === 'center' || align === 'right'
        ? { style: `text-align: ${align}` }
        : {}
    },
  },
}

export const AlignedTableCell = TableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellAlignAttrs }
  },
})

export const AlignedTableHeader = TableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellAlignAttrs }
  },
})

export class CaptionedTableView extends TableView {
  constructor(...args: ConstructorParameters<typeof TableView>) {
    super(...args)
    this.updateCaption(args[0])
  }

  update(node: PMNode) {
    if (!super.update(node)) return false
    this.updateCaption(node)
    return true
  }

  private updateCaption(node: PMNode) {
    const id = objectId(node.attrs.objectId, 'tab')
    if (!id) {
      this.table.deleteCaption()
      this.table.removeAttribute('data-dadealbit-object')
      return
    }
    this.table.setAttribute('data-dadealbit-object', id)
    const caption = this.table.createCaption()
    caption.className = 'zh-caption zh-object-caption'
    caption.contentEditable = 'false'
    const text = String(node.attrs.caption ?? '')
    if (caption.textContent !== text) caption.textContent = text
  }
}

/**
 * 修 tiptap-markdown 的表格序列化：它写单元格时只渲染**第一个孩子**，
 * 而且要求 `textContent.trim()` 非空 —— 于是"整格只有一个公式"或"整格只有一张图"时，
 * 整格被跳过（实测：`| $p_{1}$ | 内容 |` 导出后公式那格变成空的，内容直接丢）。
 * 这里改成：有孩子就渲染整格，多个段落用 `<br>` 连起来。
 */
export const MarkdownTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...(__BUILD_MODE__ === 'effect' ? {
        objectId: {
          default: '',
          parseHTML: (el: HTMLElement) => objectId(el.getAttribute('data-dadealbit-object'), 'tab'),
          renderHTML: (attrs: Record<string, unknown>) => {
            const id = objectId(attrs.objectId, 'tab')
            return id ? { 'data-dadealbit-object': id, 'data-caption': String(attrs.caption ?? '') } : {}
          },
        },
        caption: { default: '', rendered: false, parseHTML: (el: HTMLElement) => el.getAttribute('data-caption') ?? '' },
      } : {}),
    }
  },
  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            inTable: boolean
            out: string
            write: (s: string) => void
            ensureNewLine: () => void
            closeBlock: (n: unknown) => void
            renderInline: (n: unknown) => void
          },
          node: PMNode,
        ) {
          // GFM has no representation for row or column spans.
          const merged = node.content.content.some((row) =>
            row.content.content.some(({ attrs }) => attrs.colspan > 1 || attrs.rowspan > 1))
          if (merged) {
            const table = DOMSerializer.fromSchema(node.type.schema).serializeNode(node) as HTMLElement
            state.write(table.outerHTML.replaceAll('$', '&#36;').replaceAll('\n', '&#10;'))
            state.closeBlock(node)
            return
          }
          const id = objectId(node.attrs.objectId, 'tab')
          const marker = id ? `<span data-dadealbit-table="${id}" data-caption="${encodeURIComponent(node.attrs.caption ?? '')}"></span>` : ''
          state.inTable = true
          node.forEach((row, _p, i) => {
            state.write('| ')
            row.forEach((cell, _p2, j) => {
              if (j) state.write(' | ')
              if (!i && !j && marker) state.write(marker)
              const start = state.out.length
              cell.forEach((child, _p3, k) => {
                if (k) state.write('<br>')
                state.renderInline(child)
              })
              const content = state.out.slice(start)
              if (content.includes('|')) {
                const escaped = content.replace(/(?<!\\)(?:\\\\)*\|/g, (pipe) => '\\' + pipe)
                if (escaped !== content) state.out = state.out.slice(0, start) + escaped
              }
            })
            state.write(' |')
            state.ensureNewLine()
            if (!i) {
              const columns: string[] = []
              row.forEach((cell) => {
                const align = cell.attrs.align
                columns.push(__BUILD_MODE__ === 'effect'
                  ? (align === 'left' || align === 'center' ? ':' : '') + '---' + (align === 'right' || align === 'center' ? ':' : '')
                  : '---')
              })
              const delimiterRow = columns.join(' | ')
              state.write(`| ${delimiterRow} |`)
              state.ensureNewLine()
            }
          })
          state.closeBlock(node)
          state.inTable = false
        },
        parse: {
          updateDOM(root: HTMLElement) {
            if (__BUILD_MODE__ !== 'effect') return
            for (const table of root.querySelectorAll('table')) {
              const mark = table.rows[0]?.cells[0]?.firstElementChild
              if (!mark?.matches('span[data-dadealbit-table]')) continue
              const id = objectId(mark.getAttribute('data-dadealbit-table'), 'tab')
              if (!id) continue
              table.setAttribute('data-dadealbit-object', id)
              table.setAttribute('data-caption', decodeObjectCaption(mark.getAttribute('data-caption') ?? ''))
              mark.remove()
            }
          },
        },
      },
    }
  },
})
