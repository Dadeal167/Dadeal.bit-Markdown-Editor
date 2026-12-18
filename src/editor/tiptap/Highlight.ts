import { Mark, type Editor } from '@tiptap/core'

export const highlights = [
  { id: 'yellow', name: '浅黄', color: '#fff0a8' },
  { id: 'green', name: '薄荷绿', color: '#bcf0d6' },
  { id: 'blue', name: '淡天蓝', color: '#c5e5ff' },
  { id: 'pink', name: '浅樱粉', color: '#ffd5e4' },
] as const
type Shade = typeof highlights[number]['id']
const shade = (id: unknown) => highlights.find(item => item.id === id) ?? highlights[0]

export const Highlight = Mark.create({
  name: 'highlight',
  addAttributes() {
    return { shade: { default: 'yellow', rendered: false,
      parseHTML: element => shade(element.getAttribute('data-highlight')).id } }
  },
  parseHTML() { return [{ tag: 'mark[data-highlight]' }] },
  renderHTML({ mark }) {
    const { id, color } = shade(mark.attrs.shade)
    return ['mark', { 'data-highlight': id, style: 'background-color:' + color + ';color:inherit' }, 0]
  },
  addStorage() {
    return { markdown: { serialize: {
      open: (_state: unknown, mark: { attrs: { shade?: string } }) =>
        '<mark data-highlight="' + shade(mark.attrs.shade).id + '">',
      close: '</mark>',
      expelEnclosingWhitespace: true,
    } } }
  },
})

export function applyHighlight(editor: Editor, color?: Shade) {
  if (editor.state.selection.empty) return
  const chain = editor.chain().focus()
  if (color) chain.setMark('highlight', { shade: color }).run()
  else chain.unsetMark('highlight').run()
}
