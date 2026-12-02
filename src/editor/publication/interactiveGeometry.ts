import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { handoutGeometryData, initializeHandoutGeometry } from './interactiveGeometryRuntime.js'
import geometryRuntime from './interactiveGeometryRuntime.js?raw'
import interactiveGeometryCss from './interactiveGeometry.css?raw'

export { initializeHandoutGeometry, interactiveGeometryCss }

export const interactiveGeometryScript = '\n;(() => {\n' +
  geometryRuntime.replace(/\bexport (?=function (?:handoutGeometryData|initializeHandoutGeometry)\b)/g, '') +
  '\ninitializeHandoutGeometry(document)\n})()'

/** Mark serialised editor images only, in the same document order as their source nodes. */
export function markHandoutGeometryImages(root: ParentNode, content: ProseMirrorNode) {
  const images = [...root.querySelectorAll('img')]
  let index = 0
  content.descendants((node) => {
    if (node.type.name !== 'image') return true
    const image = images[index++]
    const state = node.attrs.plotState
    if (image?.getAttribute('src') !== node.attrs.src || typeof state !== 'string' || !state) return false
    const data = handoutGeometryData(state)
    if (data) image.setAttribute('data-handout-geometry', JSON.stringify(data))
    return false
  })
}
