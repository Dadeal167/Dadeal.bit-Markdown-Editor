import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { compareAlgebraExpressions, getAlgebraExpressionKey } from '../math/algebra'

const checkKey = new PluginKey<DecorationSet>('derivationCheck')
const simpleVariable = /^[a-zA-Z](?:_\{?[a-zA-Z0-9]+\}?)?$/
const variablePattern = /[a-z]/i

function comparableIdentity(left: string, right: string) {
  if (simpleVariable.test(left) || simpleVariable.test(right)) return false
  const hasVariables = (value: string) => variablePattern.test(value.replace(/\\[a-z]+/gi, ''))
  return hasVariables(left) === hasVariables(right)
}

export function checkDerivation(source: string, previous?: string) {
  const environment = /^\\begin\{(aligned|gathered)\}([\s\S]*)\\end\{\1\}$/.exec(source.trim())
  const rows = (environment?.[2] ?? source).split(environment ? /\\\\(?:\[[^\]]*\])?/ : /\n/)
  const warnings: number[] = []
  let last = previous
  for (const [index, raw] of rows.entries()) {
    const row = raw.replace(/[&]/g, '').trim()
    if (!row || /[<>]|\\(?:text|implies|iff|ne|le|ge|approx|Long)/.test(row)) {
      last = undefined
      continue
    }

    const parts = row.split('=').map((part) => part.trim())
    let check = parts[0] === '' ? last : undefined
    let errored = false
    if (parts.length === 1 && last && environment?.[1] === 'aligned' &&
      comparableIdentity(last, row) && compareAlgebraExpressions(last, row) === 'different') errored = true
    for (const [partIndex, part] of parts.entries()) {
      if (!part) {
        if (partIndex > 0) check = undefined
        continue
      }
      if (check && (partIndex > 1 || parts[0] === '' || comparableIdentity(check, part)) &&
        compareAlgebraExpressions(check, part) === 'different') errored = true
      check = part
    }
    if (errored) warnings.push(index + 1)
    last = check && getAlgebraExpressionKey(check) !== null ? check : undefined
  }
  return { warnings, last, multiline: rows.length > 1 }
}

function isMath(node: ProseMirrorNode) {
  return node.type.name === 'mathInline' || node.type.name === 'mathBlock'
}

function inspectDocument(doc: ProseMirrorNode) {
  const decorations: Decoration[] = []
  let checked = 0
  function inspectMath(node: ProseMirrorNode, position: number, previous?: string) {
    if (++checked > 500) return undefined
    const latex = String(node.attrs.latex ?? '')
    if (latex.length > 2400) return undefined
    const result = checkDerivation(latex, previous)
    if (result.warnings.length) {
      const text = result.multiline ? '第 ' + result.warnings.join('、') + ' 行可能有误' : '这一步可能有误'
      decorations.push(Decoration.node(position, position + node.nodeSize, { class: 'zh-derivation-warning' }))
      decorations.push(Decoration.widget(position + node.nodeSize, (view) => {
        const message = view.dom.ownerDocument.createElement('span')
        message.className = 'zh-derivation-note'
        message.title = '按代数恒等式检查。若这里是在建立或求解方程，请结合上下文判断。'
        message.textContent = text
        return message
      }, { key: 'derivation:' + text, side: -1, stopEvent: () => true }))
    }
    return result.last
  }

  function visit(parent: ProseMirrorNode, start: number) {
    let last: string | undefined
    parent.forEach((node, offset) => {
      if (checked >= 500) return
      const position = start + offset
      if (isMath(node)) {
        last = inspectMath(node, position, last)
      } else if (node.type.name === 'paragraph' && node.childCount === 1 && isMath(node.firstChild!)) {
        last = inspectMath(node.firstChild!, position + 1, last)
      } else if (node.type.name !== 'hardBreak') {
        last = undefined
        if (!node.isLeaf) visit(node, position + 1)
      }
    })
  }

  visit(doc, 0)
  return DecorationSet.create(doc, decorations)
}

export const DerivationCheck = Extension.create({
  name: 'derivationCheck',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: checkKey,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, decorations) {
          return transaction.getMeta(checkKey) ?? decorations.map(transaction.mapping, transaction.doc)
        },
      },
      props: { decorations: (state) => checkKey.getState(state) },
      view(view) {
        let timer: ReturnType<typeof setTimeout>
        const schedule = () => {
          clearTimeout(timer)
          timer = setTimeout(() => {
            const { state } = view
            view.dispatch(state.tr.setMeta(checkKey, inspectDocument(state.doc)).setMeta('addToHistory', false))
          }, 450)
        }
        schedule()
        return {
          update: (view, previous) => { if (view.state.doc !== previous.doc) schedule() },
          destroy: () => clearTimeout(timer),
        }
      },
    })]
  },
})
