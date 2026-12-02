import { Extension, type Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { compareAlgebraExpressions, getAlgebraExpressionKey } from '../math/algebra'

interface CheckState {
  documentId?: string
  enabled: boolean
  ignored: ReadonlyMap<number, number>
  storedIgnores: string
  decorations: DecorationSet
}

const checkKey = new PluginKey<CheckState>('derivationCheck')
const ignoredKey = 'dadealbit-derivation-ignored-v1:'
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
  let usesPrevious = false
  for (const [index, raw] of rows.entries()) {
    const row = raw.replace(/[&]/g, '').trim()
    if (!row || /[<>]|\\(?:text|implies|iff|ne|le|ge|approx|Long)/.test(row)) {
      last = undefined
      continue
    }

    const parts = row.split('=').map((part) => part.trim())
    let check = parts[0] === '' ? last : undefined
    let errored = false
    if (!index && check) usesPrevious = true
    if (parts.length === 1 && last && environment?.[1] === 'aligned' && comparableIdentity(last, row)) {
      if (!index) usesPrevious = true
      if (compareAlgebraExpressions(last, row) === 'different') errored = true
    }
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
  return { warnings, last, multiline: rows.length > 1, usesPrevious }
}

function isMath(node: ProseMirrorNode) {
  return node.type.name === 'mathInline' || node.type.name === 'mathBlock'
}

function warningSignature(latex: string, previous?: string) {
  const source = JSON.stringify([latex, previous])
  let hash = 2166136261
  for (let index = 0; index < source.length; index++) hash = Math.imul(hash ^ source.charCodeAt(index), 16777619)
  return hash >>> 0
}

function readIgnored(documentId: string) {
  try {
    const storedIgnores = localStorage.getItem(ignoredKey + documentId) ?? '[]'
    const saved: unknown = JSON.parse(storedIgnores)
    const ignored = new Map<number, number>(Array.isArray(saved) ? saved.filter((entry) =>
      Array.isArray(entry) && entry.length === 2 && entry.every(Number.isInteger),
    ).slice(0, 500) : [])
    return { ignored, storedIgnores }
  } catch {
    return { ignored: new Map<number, number>(), storedIgnores: '[]' }
  }
}

function writeIgnored(current: CheckState, ignored = current.ignored) {
  const { documentId, storedIgnores } = current
  if (!documentId) return storedIgnores
  const next = JSON.stringify([...ignored])
  if (next === storedIgnores) return storedIgnores
  try {
    const key = ignoredKey + documentId
    // 旧标签页的自动检查不覆盖另一个标签页刚保存的决定。
    if ((localStorage.getItem(key) ?? '[]') !== storedIgnores) return storedIgnores
    if (ignored.size) localStorage.setItem(key, next)
    else localStorage.removeItem(key)
    return next
  } catch {
    return storedIgnores
  }
}

export function setDerivationCheck(editor: Editor, documentId: string, enabled: boolean) {
  const current = checkKey.getState(editor.state)
  if (!current || (current.documentId === documentId && current.enabled === enabled)) return
  const saved = current.documentId === documentId ? current : readIgnored(documentId)
  editor.view.dispatch(editor.state.tr.setMeta(checkKey, {
    ...saved, documentId, enabled, decorations: DecorationSet.empty,
  } satisfies CheckState).setMeta('addToHistory', false))
}

export function persistDerivationIgnores(editor: Editor, documentId: string) {
  const current = checkKey.getState(editor.state)
  if (!current || current.documentId !== documentId) return
  const storedIgnores = writeIgnored(current)
  if (storedIgnores === current.storedIgnores) return
  editor.view.dispatch(editor.state.tr.setMeta(checkKey, { ...current, storedIgnores }).setMeta('addToHistory', false))
}

function refreshWarnings(view: EditorView, current: CheckState) {
  const { decorations, ignored } = inspectDocument(view.state.doc, current.ignored)
  const storedIgnores = writeIgnored(current, ignored)
  view.dispatch(view.state.tr.setMeta(checkKey, { ...current, decorations, ignored, storedIgnores }).setMeta('addToHistory', false))
}

function inspectDocument(doc: ProseMirrorNode, saved: ReadonlyMap<number, number>) {
  const decorations: Decoration[] = []
  const ignored = new Map<number, number>()
  let checked = 0
  function inspectMath(node: ProseMirrorNode, position: number, previous?: string) {
    if (++checked > 500) return undefined
    const latex = String(node.attrs.latex ?? '')
    if (latex.length > 2400) return undefined
    const result = checkDerivation(latex, previous)
    if (result.warnings.length) {
      const signature = warningSignature(latex, result.usesPrevious ? previous : undefined)
      if (saved.get(position) === signature) {
        ignored.set(position, signature)
        return result.last
      }
      const text = result.multiline ? '第 ' + result.warnings.join('、') + ' 行可能有误' : '这一步可能有误'
      decorations.push(Decoration.node(position, position + node.nodeSize, { class: 'zh-derivation-warning' }))
      decorations.push(Decoration.widget(position + node.nodeSize, (view, getPos) => {
        const message = view.dom.ownerDocument.createElement('span')
        message.className = 'zh-derivation-note'
        message.contentEditable = 'false'
        message.title = '按代数恒等式检查。若这里是在建立或求解方程，请结合上下文判断。'
        message.append(text)
        const dismiss = message.ownerDocument.createElement('button')
        dismiss.type = 'button'
        dismiss.className = 'zh-derivation-dismiss'
        dismiss.textContent = '×'
        dismiss.title = '忽略此处'
        dismiss.setAttribute('aria-label', '忽略此处的推导提示')
        dismiss.addEventListener('mousedown', (event) => event.preventDefault())
        dismiss.addEventListener('click', () => {
          const current = checkKey.getState(view.state)
          const end = getPos()
          if (!current?.enabled || end === undefined) return
          const formula = view.state.doc.resolve(end).nodeBefore
          if (!formula || !isMath(formula)) return
          const saved = current.documentId ? readIgnored(current.documentId) : current
          const next = new Map([...saved.ignored, ...current.ignored]).set(end - formula.nodeSize, signature)
          const hadFocus = message.ownerDocument.activeElement === dismiss
          refreshWarnings(view, { ...current, ignored: next, storedIgnores: saved.storedIgnores })
          if (hadFocus) view.focus()
        })
        message.append(dismiss)
        return message
      }, { key: `derivation:${signature}:${text}`, side: -1, stopEvent: () => true }))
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
  return { decorations: DecorationSet.create(doc, decorations), ignored }
}

export const DerivationCheck = Extension.create({
  name: 'derivationCheck',
  addProseMirrorPlugins() {
    return [new Plugin<CheckState>({
      key: checkKey,
      state: {
        init: () => ({ enabled: true, ignored: new Map(), storedIgnores: '[]', decorations: DecorationSet.empty }),
        apply(transaction, current) {
          const next = transaction.getMeta(checkKey) as CheckState | undefined
          if (next || !transaction.docChanged) return next ?? current
          const ignored = new Map<number, number>()
          for (const [position, signature] of current.ignored) {
            const mapped = transaction.mapping.mapResult(position, 1)
            if (!mapped.deleted) ignored.set(mapped.pos, signature)
          }
          return { ...current, ignored, decorations: current.decorations.map(transaction.mapping, transaction.doc) }
        },
      },
      props: { decorations: (state) => checkKey.getState(state)?.decorations },
      view(view) {
        let timer: ReturnType<typeof setTimeout>
        const schedule = () => {
          clearTimeout(timer)
          timer = setTimeout(() => {
            const current = checkKey.getState(view.state)
            if (current?.enabled) refreshWarnings(view, current)
          }, 450)
        }
        schedule()
        return {
          update: (view, previous) => {
            const before = checkKey.getState(previous)
            const current = checkKey.getState(view.state)
            if (current?.enabled && (view.state.doc !== previous.doc || current.documentId !== before?.documentId || !before?.enabled)) schedule()
          },
          destroy: () => clearTimeout(timer),
        }
      },
    })]
  },
})
