import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

interface SlashRange {
  from: number
  to: number
  query: string
}

export interface SlashCommandMatch extends SlashRange {
  anchor: { left: number; top: number; bottom: number }
}

interface Options {
  onChange(match: SlashCommandMatch | null): void
  onKeyDown(event: KeyboardEvent, match: SlashCommandMatch): boolean
}

const slashCommandsKey = new PluginKey<SlashRange | null>('slashCommands')
const completeQuery = /^[\/／](?:[\p{L}\p{M}\p{N}_-][\p{L}\p{M}\p{N} _-]{0,39})?$/u

function readMatch(state: EditorState, from: number): SlashRange | null {
  const { selection } = state
  if (!(selection instanceof TextSelection) || !selection.empty) return null
  const { $head } = selection
  if ($head.parent.type.name !== 'paragraph' || $head.start() !== from ||
      $head.parentOffset !== $head.parent.content.size) return null
  const text = $head.parent.textBetween(0, $head.parentOffset, '', '\uFFFC')
  return completeQuery.test(text) ? { from, to: $head.pos, query: text.slice(1).trimEnd() } : null
}

function locateMenu(view: EditorView): SlashCommandMatch | null {
  const match = slashCommandsKey.getState(view.state)
  if (!match || !view.editable) return null
  const { left, top, bottom } = view.coordsAtPos(match.to)
  return { ...match, anchor: { left, top, bottom } }
}

export function dismissSlashCommands(editor: Editor): void {
  if (!editor.isDestroyed && slashCommandsKey.getState(editor.state)) {
    editor.view.dispatch(editor.state.tr.setMeta(slashCommandsKey, null))
  }
}

export function removeSlashCommand(editor: Editor, match: SlashCommandMatch): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const { state, view } = editor
  const active = slashCommandsKey.getState(state)
  if (!active || active.from !== match.from || active.to !== match.to || active.query !== match.query) return false
  view.dispatch(state.tr.delete(active.from, active.to).setMeta(slashCommandsKey, null))
  return true
}

export const SlashCommands = Extension.create<Options>({
  name: 'slashCommands',
  priority: 110,

  addOptions() {
    return { onChange: () => {}, onKeyDown: () => false }
  },

  addProseMirrorPlugins() {
    const options = this.options
    return [new Plugin<SlashRange | null>({
      key: slashCommandsKey,
      state: {
        init: () => null,
        apply(tr, previous, _oldState, state) {
          const requested = tr.getMeta(slashCommandsKey) as number | null | undefined
          if (requested !== undefined) return requested === null ? null : readMatch(state, requested)
          if (!previous || tr.getMeta('paste')) return null
          const slash = tr.mapping.mapResult(previous.from, 1)
          return slash.deleted ? null : readMatch(state, slash.pos)
        },
      },
      props: {
        handleTextInput(view, from, to, text) {
          if (from !== to || !completeQuery.test(text)) return false
          const { state } = view
          const point = state.doc.resolve(from)
          if (!view.editable || point.parent.type.name !== 'paragraph' || point.parent.content.size) return false
          view.dispatch(state.tr.insertText(text, from, to).setMeta(slashCommandsKey, from))
          return true
        },
        handleKeyDown(view, event) {
          if (event.isComposing || view.composing || event.keyCode === 229 ||
              event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
          if (!['Escape', 'ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return false
          const match = locateMenu(view)
          if (!match) return false
          if (event.key === 'Escape') {
            view.dispatch(view.state.tr.setMeta(slashCommandsKey, null))
            return true
          }
          return options.onKeyDown(event, match)
        },
        handleDOMEvents: {
          blur(view) {
            if (slashCommandsKey.getState(view.state)) view.dispatch(view.state.tr.setMeta(slashCommandsKey, null))
            return false
          },
        },
      },
      view(view) {
        const window = view.dom.ownerDocument.defaultView
        let previous: SlashCommandMatch | null = null
        let animationFrame: number | undefined
        const emit = () => {
          const match = locateMenu(view)
          if (match?.from === previous?.from && match?.to === previous?.to && match?.query === previous?.query &&
              match?.anchor.left === previous?.anchor.left && match?.anchor.top === previous?.anchor.top &&
              match?.anchor.bottom === previous?.anchor.bottom) return
          previous = match
          options.onChange(match)
        }
        const afterLayout = () => {
          if (!window || !previous || animationFrame !== undefined) return
          animationFrame = window.requestAnimationFrame(() => {
            animationFrame = undefined
            emit()
          })
        }
        window?.addEventListener('scroll', afterLayout, { capture: true, passive: true })
        window?.addEventListener('resize', afterLayout)
        return {
          update: emit,
          destroy() {
            window?.removeEventListener('scroll', afterLayout, true)
            window?.removeEventListener('resize', afterLayout)
            if (animationFrame !== undefined) window?.cancelAnimationFrame(animationFrame)
            if (previous) options.onChange(null)
          },
        }
      },
    })]
  },
})
