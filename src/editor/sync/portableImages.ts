import type { Editor } from '@tiptap/core'
import { readFileAsDataUrl } from '../editorActions'
import { resolveProjectAsset, type AssetScope } from '../workspace/documentAssets'

/** Project a document snapshot. The current editor and its local file stay untouched. */
export async function embedLocalImages(editor: Editor, scope?: AssetScope) {
  const transaction = editor.state.tr
  const images: { position: number; attrs: Record<string, unknown> }[] = []
  transaction.doc.descendants((node, position) => {
    if (node.type.name === 'image') images.push({ position, attrs: node.attrs })
  })
  const resolved = new Map<string, string>()
  for (const { position, attrs } of images) {
    const source = String(attrs.src || '')
    const local = String(attrs.localAsset || '')
    if (/^data:image\//i.test(source)) {
      if (local) transaction.setNodeMarkup(position, undefined, { ...attrs, localAsset: '' })
      continue
    }
    if (!local && /^(?:https?:)?\/\//i.test(source)) continue
    const path = local || source
    let data = resolved.get(path)
    if (!data) {
      const file = scope ? await resolveProjectAsset(scope, path) : null
      if (!file?.type.startsWith('image/')) {
        throw new Error('无法读取本地图片「' + (path || String(attrs.alt || '未命名')) + '」。请在素材管理中修复链接后重试。')
      }
      data = await readFileAsDataUrl(file)
      resolved.set(path, data)
    }
    transaction.setNodeMarkup(position, undefined, { ...attrs, src: data, localAsset: '' })
  }
  return transaction.doc
}
