import { InputRule, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import type MarkdownIt from 'markdown-it'
import { Fragment, type Node as PMNode, type ResolvedPos } from '@tiptap/pm/model'
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { ScholarSerializer } from './scholarMarkdown'
import { markdownFrontMatter } from '../markdownFrontMatter'

export const FrontMatter = Node.create({
  name: 'markdownFrontMatter', group: 'block', atom: true, selectable: false,
  addAttributes() {
    return { source: { default: '', rendered: false, parseHTML: (element: HTMLElement) => {
      try {
        const source = decodeURIComponent(element.dataset.markdownFrontMatter ?? '')
        return markdownFrontMatter(source) === source ? source : ''
      } catch { return '' }
    } } }
  },
  parseHTML() { return [{ tag: 'div[data-markdown-front-matter]' }] },
  renderHTML({ node }) {
    return ['div', { 'data-markdown-front-matter': encodeURIComponent(node.attrs.source), hidden: 'hidden' }]
  },
  addStorage() {
    // editorActions emits the header before applying Markdown and LaTeX normalization to the body.
    return { markdown: { serialize() {} } }
  },
})

const alertLabels = { NOTE: '说明', TIP: '提示', IMPORTANT: '重要', WARNING: '警告', CAUTION: '注意' }
type AlertKind = keyof typeof alertLabels
const alertKind = (value: string | undefined): AlertKind =>
  value && Object.hasOwn(alertLabels, value) ? value as AlertKind : 'NOTE'
const alertFold = (value: string | undefined) => value === '+' || value === '-' ? value : ''
const alertTitle = (value: string | undefined) => (value ?? '').split(/[\r\n]/, 1)[0].trim()
const alertLabel = (node: PMNode) => alertTitle(node.attrs.title) || alertLabels[alertKind(node.attrs.kind)]
const alertMarker = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]([+-])?(?:[ \t]+([^\r\n]*))?(?:\r?\n|$)/i

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    taskList: { toggleTaskList: () => ReturnType }
  }
}

const installed = new WeakSet<MarkdownIt>()
function registerPortableBlocks(md: MarkdownIt) {
  if (installed.has(md)) return
  installed.add(md)
  // Treat legacy metadata as visible text. Fenced and inline code are already separate tokens.
  const legacy = /^<!--\s*\/?dadealbit:edition\b[^<>]*-->$/i
  const escapeMarker = (raw: string) => md.utils.escapeHtml(raw.trim())
  for (const rule of ['html_block', 'html_inline'] as const) {
    const render = md.renderer.rules[rule]!
    md.renderer.rules[rule] = (tokens, index, options, env, self) => {
      const raw = tokens[index].content
      if (!legacy.test(raw.trim())) return render(tokens, index, options, env, self)
      return rule === 'html_block' ? '<p>' + escapeMarker(raw) + '</p>\n' : escapeMarker(raw)
    }
  }
  md.core.ruler.before('inline', 'dadealbit_portable_blocks', ({ tokens }) => {
    for (let index = 0; index < tokens.length - 2; index++) {
      const opening = tokens[index]
      const paragraph = tokens[index + 1]
      const inline = tokens[index + 2]
      if (paragraph.type !== 'paragraph_open' || inline.type !== 'inline') continue
      if (opening.type === 'list_item_open') {
        const task = /^\[([ xX])\](?:[ \t]+|(?=\n|$))/.exec(inline.content)
        if (!task) continue
        opening.attrSet('data-task-checked', String(task[1].toLowerCase() === 'x'))
        inline.content = inline.content.slice(task[0].length).replace(/^\n/, '')
      } else if (opening.type === 'blockquote_open') {
        const alert = alertMarker.exec(inline.content)
        if (!alert) continue
        opening.attrSet('data-github-alert', alert[1].toUpperCase())
        if (alert[2]) opening.attrSet('data-alert-fold', alert[2])
        if (alertTitle(alert[3])) opening.attrSet('data-alert-title', alertTitle(alert[3]))
        inline.content = inline.content.slice(alert[0].length)
        if (!inline.content && tokens[index + 4]?.type !== 'blockquote_close') tokens.splice(index + 1, 3)
      }
    }
  })
}

export const GithubAlert = Node.create({
  name: 'githubAlert', group: 'block', content: 'block+', defining: true,
  addAttributes() {
    return {
      kind: { default: 'NOTE', rendered: false, parseHTML: (element: HTMLElement) => alertKind(element.dataset.githubAlert) },
      fold: { default: '', rendered: false, parseHTML: (element: HTMLElement) => alertFold(element.dataset.alertFold) },
      title: { default: '', rendered: false, parseHTML: (element: HTMLElement) => alertTitle(element.dataset.alertTitle) },
    }
  },
  parseHTML() {
    return [{ tag: 'blockquote[data-github-alert]', priority: 60,
      contentElement: (element) => element.querySelector<HTMLElement>('[data-alert-content]') ?? element }]
  },
  renderHTML({ node }) {
    return ['blockquote', { 'data-github-alert': alertKind(node.attrs.kind),
      'data-alert-fold': alertFold(node.attrs.fold) || undefined, 'data-alert-title': alertTitle(node.attrs.title) || undefined },
      ['strong', { class: 'zh-alert-label' }, alertLabel(node)],
      ['div', { 'data-alert-content': '' }, 0]]
  },
  addNodeView() {
    return ({ editor, node, getPos }) => {
      const dom = document.createElement('blockquote')
      const button = document.createElement('button')
      const contentDOM = document.createElement('div')
      button.type = 'button'
      button.className = 'zh-alert-label'
      button.contentEditable = 'false'
      contentDOM.setAttribute('data-alert-content', '')
      dom.append(button, contentDOM)
      const setCollapsed = (collapsed: boolean) => {
        contentDOM.hidden = collapsed
        button.setAttribute('aria-expanded', String(!collapsed))
      }
      const update = (next: PMNode) => {
        if (next.type !== this.type) return false
        dom.dataset.githubAlert = alertKind(next.attrs.kind)
        button.textContent = alertLabel(next)
        setCollapsed(next.attrs.fold === '-')
        return true
      }
      update(node)
      button.addEventListener('click', () => {
        const pos = getPos()
        if (pos === undefined || editor.isDestroyed) return
        const current = editor.state.doc.nodeAt(pos)
        if (current?.type !== this.type) return
        const collapse = !contentDOM.hidden
        if (!editor.isEditable) { setCollapsed(collapse); return }
        const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, fold: collapse ? '-' : '+' })
        if (collapse && tr.selection.from > pos && tr.selection.from < pos + current.nodeSize) {
          tr.setSelection(NodeSelection.create(tr.doc, pos))
        }
        editor.view.dispatch(tr)
      })
      return {
        dom, contentDOM, update,
        stopEvent: (event) => event.target instanceof globalThis.Node && button.contains(event.target),
        ignoreMutation: (mutation) => mutation.type !== 'selection' &&
          (button.contains(mutation.target) || mutation.type === 'attributes' &&
            (mutation.target === dom || mutation.target === contentDOM)),
      }
    }
  },
  addKeyboardShortcuts() {
    return { Enter: ({ editor }) => {
      if (editor.view.composing || !editor.options.enableInputRules) return false
      const { selection, schema } = editor.state
      const { $from } = selection
      if (!selection.empty || $from.depth < 2 || $from.parentOffset !== $from.parent.content.size) return false
      const depth = $from.depth - 1
      const quote = $from.node(depth)
      if (quote.type.name !== 'blockquote' || quote.childCount !== 1 || $from.parent.type.name !== 'paragraph') return false
      const raw = $from.parent.textContent
      const typed = alertMarker.exec(raw)
      if (!typed || typed[0] !== raw) return false
      const at = $from.before(depth)
      const alert = this.type.create({ kind: typed[1].toUpperCase(), fold: alertFold(typed[2]), title: alertTitle(typed[3]) },
        schema.nodes.paragraph.create())
      const tr = editor.state.tr.replaceWith(at, $from.after(depth), alert)
      tr.setSelection(typed[2] === '-' ? NodeSelection.create(tr.doc, at) : TextSelection.create(tr.doc, at + 2))
      editor.view.dispatch(tr.scrollIntoView())
      return true
    } }
  },
  addStorage() {
    return { markdown: { parse: { setup: registerPortableBlocks }, serialize(state: ScholarSerializer, node: PMNode) {
      state.wrapBlock('> ', '> ', node, () => {
        const title = alertTitle(node.attrs.title)
        state.write(`[!${alertKind(node.attrs.kind)}]${alertFold(node.attrs.fold)}${title ? ` ${title}` : ''}\n`)
        state.renderContent(node)
      })
    } } }
  },
})

function taskItemAt($pos: ResolvedPos) {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth)
    if (node.type.name === 'listItem') return { node, pos: $pos.before(depth), depth }
  }
}

function taskWidgets(doc: PMNode, editable: () => boolean): DecorationSet {
  const widgets: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.isTextblock) return false
    if (node.type.name !== 'listItem' || typeof node.attrs.taskChecked !== 'boolean' || !node.firstChild?.isTextblock) return
    widgets.push(Decoration.widget(pos + 2, (view, getPos) => {
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.className = 'zh-task-checkbox'
      checkbox.checked = node.attrs.taskChecked
      checkbox.setAttribute('aria-label', '任务完成状态')
      checkbox.addEventListener('click', (event) => {
        const at = getPos()
        if (at === undefined || !editable()) {
          event.preventDefault()
          return
        }
        const location = view.state.doc.resolve(at)
        const depth = location.depth - 1
        if (depth < 1) {
          event.preventDefault()
          return
        }
        const item = location.node(depth)
        if (item.type.name !== 'listItem' || typeof item.attrs.taskChecked !== 'boolean') {
          event.preventDefault()
          return
        }
        view.dispatch(view.state.tr.setNodeMarkup(location.before(depth), undefined, { ...item.attrs, taskChecked: checkbox.checked }))
      })
      return checkbox
    }, { side: -1, key: `task-${node.attrs.taskChecked}`, stopEvent: () => true }))
  })
  return DecorationSet.create(doc, widgets)
}

// Keep StarterKit's listItem commands and schema so checked and ordinary items can share a list.
export const StarterKitWithTasks = StarterKit.extend({
  addCommands() {
    return {
      ...this.parent?.(),
      toggleTaskList: () => ({ state, chain }) => {
        const item = taskItemAt(state.selection.$from)
        const update = chain()
        if (!item) update.toggleBulletList()
        return update.command(({ state, tr, dispatch }) => {
          const current = taskItemAt(state.selection.$from)
          if (!current) return false
          if (dispatch) tr.setNodeMarkup(current.pos, undefined, { ...current.node.attrs,
            taskChecked: typeof current.node.attrs.taskChecked === 'boolean' ? null : false })
          return true
        }).run()
      },
    }
  },
  addExtensions() {
    return this.parent?.().map((extension) => extension instanceof Node && extension.name === 'listItem' ? extension.extend({
      addAttributes() {
        return { ...this.parent?.(), taskChecked: { default: null,
          parseHTML: (element: HTMLElement) => element.hasAttribute('data-task-checked') ? element.dataset.taskChecked === 'true' : null,
          renderHTML: (attrs: Record<string, unknown>) => typeof attrs.taskChecked === 'boolean'
            ? { 'data-task-checked': String(attrs.taskChecked) } : {},
        } }
      },
      addStorage() {
        return { ...this.parent?.(), markdown: { serialize(state: ScholarSerializer, node: PMNode) {
          if (typeof node.attrs.taskChecked === 'boolean') state.write(node.attrs.taskChecked ? '[x] ' : '[ ] ')
          state.renderContent(node)
        } } }
      },
      addInputRules() {
        return [...(this.parent?.() ?? []), new InputRule({
          find: /^\[([ xX])\][ \t]$/,
          handler: ({ state, range, match }) => {
            const at = state.doc.resolve(range.from)
            const item = taskItemAt(at)
            if (!item || item.depth !== at.depth - 1 || at.index(item.depth) !== 0 || at.parentOffset !== 0) return null
            state.tr.delete(range.from, range.to).setNodeMarkup(item.pos, undefined, {
              ...item.node.attrs, taskChecked: match[1].toLowerCase() === 'x',
            })
          },
        })]
      },
      addKeyboardShortcuts() {
        const shortcuts = this.parent?.()
        return { ...shortcuts, Enter: ({ editor }) => {
          const item = taskItemAt(editor.state.selection.$from)
          return typeof item?.node.attrs.taskChecked === 'boolean'
            ? editor.commands.splitListItem(this.name, { taskChecked: false })
            : shortcuts?.Enter?.({ editor }) ?? false
        } }
      },
      addProseMirrorPlugins() {
        const editable = () => this.editor.isEditable
        return [...(this.parent?.() ?? []), new Plugin<DecorationSet>({
          state: {
            init: (_, state) => taskWidgets(state.doc, editable),
            apply: (tr, current) => tr.docChanged ? taskWidgets(tr.doc, editable) : current,
          },
          props: { decorations(state) { return this.getState(state) } },
        })]
      },
    }) : extension) ?? []
  },
})

const taskMark = (isChecked: boolean) => isChecked ? '☑ ' : '☐ '

/** 知乎的 Markdown 导入用普通引用、加粗标题和字符复选框。 */
export function projectPortableMarkdown(node: PMNode): PMNode {
  if (node.isLeaf) return node
  const children: PMNode[] = []
  node.forEach((child) => children.push(projectPortableMarkdown(child)))
  const schema = node.type.schema
  if (node.type.name === 'githubAlert') {
    const label = schema.text(alertLabel(node), [schema.marks.bold.create()])
    return schema.nodes.blockquote.create(null, [schema.nodes.paragraph.create(null, label), ...children])
  }
  if (node.type.name === 'listItem' && typeof node.attrs.taskChecked === 'boolean' && children[0]?.isTextblock) {
    children[0] = children[0].copy(children[0].content.addToStart(schema.text(taskMark(node.attrs.taskChecked))))
    return node.type.create({ ...node.attrs, taskChecked: null }, children, node.marks)
  }
  return node.copy(Fragment.fromArray(children))
}

export function projectPortableBlocks(root: ParentNode, useFlatQuote = false) {
  for (const metadata of root.querySelectorAll('[data-markdown-front-matter]')) metadata.remove()
  for (const item of root.querySelectorAll<HTMLElement>('li[data-task-checked]')) {
    const paragraph = item.firstElementChild?.matches('p') ? item.firstElementChild : item
    if (paragraph.querySelector(':scope > .zh-task-mark')) continue
    const mark = item.ownerDocument.createElement('span')
    mark.className = 'zh-task-mark'
    mark.textContent = taskMark(item.dataset.taskChecked === 'true')
    paragraph.prepend(mark)
  }
  for (const quote of root.querySelectorAll<HTMLElement>('blockquote[data-github-alert]')) {
    if (!quote.querySelector(':scope > .zh-alert-label, :scope > .zh-alert-caption')) {
      const label = quote.ownerDocument.createElement('strong')
      label.className = 'zh-alert-label'
      label.textContent = alertTitle(quote.dataset.alertTitle) || alertLabels[alertKind(quote.dataset.githubAlert)]
      quote.prepend(label)
    }
    const label = quote.querySelector(':scope > .zh-alert-label')
    if (label) {
      const caption = quote.ownerDocument.createElement('p')
      caption.className = 'zh-alert-caption'
      label.replaceWith(caption)
      caption.append(label)
    }
    if (useFlatQuote) {
      const body = quote.querySelector(':scope > [data-alert-content]')
      if (body) body.replaceWith(...body.childNodes)
    }
  }
}
