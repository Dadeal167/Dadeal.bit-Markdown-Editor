import type { Editor } from '@tiptap/core'
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'
import { TableMap } from '@tiptap/pm/tables'
import { Cite } from '@citation-js/core'
import { sniffImage } from '../../../scripts/imageFormat.mjs'
import { documentMacros, MACRO_LANGUAGE, type MathMacros } from '../math/documentMacros'
import { editorEquations } from '../math/equationIndex'
import { equationLabels, equationMarkup } from '../math/equationSyntax'
import { diagramPng, MERMAID_LANGUAGE } from '../mermaidDiagrams'
import { BIB_LANGUAGE, parseBibTeX, scholarIndex, STATEMENT_NAMES, statementKind } from '../scholarIndex'
import { indexObjects } from '../tiptap/objectReferences'
import { videoPageUrl } from '../tiptap/VideoNode'
import { parseWikiLink } from '../tiptap/WikiLink'
import { editionDocument, hasEditionBlocks } from './editions'

const specialCharacters: Record<string, string> = {
  '\\': '\\textbackslash{}', '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#', '_': '\\_',
  '{': '\\{', '}': '\\}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
}
const escapeText = (text: string) => text.replace(/[\\&%$#_{}~^]/g, (character) => specialCharacters[character])
const headingNames = ['section', 'subsection', 'subsubsection', 'paragraph', 'paragraph', 'paragraph']
const alertNames: Record<string, string> = { NOTE: '说明', TIP: '提示', WARNING: '警告', IMPORTANT: '重要', CAUTION: '注意' }
const statementEnvironments = { THEOREM: 'theorem', LEMMA: 'lemma', DEFINITION: 'definition', EXAMPLE: 'example', PROOF: 'proof' } as const
const displayEnvironment = /^\\begin\{((?:equation|align|alignat|flalign|gather|multline)\*?|subequations)\}[\s\S]*\\end\{\1\}$/u

function basename(title: string): string {
  const safe = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 100).replace(/^[ .]+|[ .]+$/g, '') || '文档'
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe) ? `_${safe}` : safe
}

function latexUrl(value: string): string | null {
  try {
    const url = new URL(value)
    if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) return null
    return url.href.replace(/[{}\\]/g, (character) => encodeURIComponent(character)).replace(/[%#]/g, '\\$&')
  } catch { return null }
}

function verbatim(source: string, compact: boolean, packages: Set<string>): string {
  if (compact) return source.split(/\r?\n/u).map((line) => `\\texttt{${escapeText(line)}}`).join('\\newline{}')
  if (!source.includes('\\end{verbatim}')) return `\\begin{verbatim}\n${source}\n\\end{verbatim}`
  if (!source.includes('\\end{lstlisting}')) {
    packages.add('listings')
    return `\\begin{lstlisting}\n${source}\n\\end{lstlisting}`
  }
  return source.split(/(.*\\end\{verbatim\}.*)(?:\r?\n|$)/u).map((part, index) => index % 2
    ? `\\noindent\\texttt{${escapeText(part)}}\\par`
    : part ? `\\begin{verbatim}\n${part}\n\\end{verbatim}` : '').filter(Boolean).join('\n')
}

function macrosForExport(doc: PMNode) {
  const original = documentMacros(doc)
  let parsed = original
  let current = doc
  for (let attempt = 0; attempt < 16 && parsed.problems.some(Boolean); attempt++) {
    const conflicts = new Map(parsed.positions.flatMap((pos, index) => {
      const name = /\\newcommand\{(\\[A-Za-z]+)\} attempting to redefine/.exec(parsed.problems[index] ?? '')?.[1]
      return name ? [[pos, name] as const] : []
    }))
    if (!conflicts.size) break

    let changed = false
    const blocks: PMNode[] = []
    current.forEach((block, pos) => {
      const conflict = conflicts.get(pos)
      if (!conflict) { blocks.push(block); return }
      // KaTeX reserves shortcuts such as \R that need a normal macro in XeLaTeX.
      const updated = block.textContent.replace(/(?<!\\)\\newcommand(?=\s*\{?\s*(\\[A-Za-z]+))/gu,
        (command, name: string) => name === conflict ? '\\renewcommand' : command)
      if (updated === block.textContent) { blocks.push(block); return }
      blocks.push(block.type.create(block.attrs, block.type.schema.text(updated)))
      changed = true
    })
    if (!changed) break
    current = current.copy(Fragment.fromArray(blocks))
    parsed = documentMacros(current)
  }
  return { ...parsed, positions: original.positions }
}

function macroDefinitions(macros: MathMacros, warnings: Set<string>): string[] {
  return Object.entries(macros).flatMap(([name, macro]) => {
    if (!/^\\[A-Za-z]+$/u.test(name)) return []
    type Expansion = { tokens?: { text: string }[]; numArgs?: number; delimiters?: unknown[][]; unexpandable?: boolean }
    const expansion = typeof macro === 'object' && macro !== null ? macro as Expansion : undefined
    const tokens = expansion?.tokens && [...expansion.tokens].reverse()
    const body = typeof macro === 'string' ? macro : tokens?.map(({ text }, index) =>
      /^\\[A-Za-z]+$/u.test(text) && /^[A-Za-z]/u.test(tokens[index + 1]?.text ?? '') ? `${text} ` : text).join('')
    if (body === undefined || expansion?.unexpandable || expansion?.delimiters?.some((delimiter) => delimiter.length)) {
      warnings.add(`宏 ${name} 无法转换为标准定义。`)
      return []
    }
    const count = expansion?.numArgs ?? Math.max(0, ...[...body.matchAll(/#([1-9])/g)].map((match) => Number(match[1])))
    const definition = `{${name}}${count ? `[${count}]` : ''}{${body}}`
    return [`\\ifdefined${name}\n\\renewcommand${definition}\n\\else\n\\newcommand${definition}\n\\fi`]
  })
}

function collectBibliography(doc: PMNode, warnings: Set<string>) {
  const sources: string[] = []
  doc.descendants((node) => {
    if (node.type.name === 'codeBlock' && node.attrs.language === BIB_LANGUAGE) sources.push(node.textContent)
  })
  if (!sources.length) return null
  const source = sources.join('\n\n').trim()
  const parsed = parseBibTeX(source)
  if (parsed.error || !parsed.entries.length) {
    warnings.add('未识别有效的 BibTeX 文献，已保留为代码。')
    return null
  }
  const keys = new Set(parsed.entries.map((entry) => entry.key))
  if (parsed.entries.length === keys.size) return { source: `${source}\n`, keys }
  const records = new Cite(source, { forceType: '@bibtex/text' }).data
  const seen = new Set<string>()
  const unique = records.filter(({ id }) => {
    if (typeof id !== 'string' || seen.has(id)) return false
    seen.add(id)
    return true
  })
  warnings.add('重复的 BibTeX 引用键仅保留首条。')
  return { source: new Cite(unique).format('bibtex'), keys }
}

interface ImageAttachment { bytes: Uint8Array; ext: 'png' | 'jpg' }

async function decodeImage(source: string): Promise<ImageAttachment | null> {
  if (!/^data:image\//i.test(source)) return null
  try {
    const blob = await (await fetch(source)).blob()
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const image = sniffImage(bytes)
    if (image?.ext === 'jpg') return { bytes, ext: 'jpg' }
    if (image?.ext === 'png' && !image.animated) return { bytes, ext: 'png' }

    const bitmap = await createImageBitmap(blob).catch(() => null)
    let objectUrl: string | undefined
    try {
      const raster = bitmap ?? await (async () => {
        objectUrl = URL.createObjectURL(blob)
        const element = new Image()
        element.src = objectUrl
        await element.decode()
        return element
      })()
      const width = bitmap?.width ?? (raster as HTMLImageElement).naturalWidth
      const height = bitmap?.height ?? (raster as HTMLImageElement).naturalHeight
      if (!(width > 0 && height > 0)) return null
      const scale = Math.min(1, 2600 / Math.max(width, height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      const context = canvas.getContext('2d')
      if (!context) return null
      context.drawImage(raster, 0, 0, canvas.width, canvas.height)
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      return png ? { bytes: new Uint8Array(await png.arrayBuffer()), ext: 'png' } : null
    } finally {
      bitmap?.close()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  } catch { return null }
}

/** Export from a single AST snapshot. The caller owns download and progress UI. */
export async function exportLatex(editor: Editor, title: string, source = editor.state.doc) {
  const doc = hasEditionBlocks(source) ? editionDocument(source, 'teacher') : source
  const equations = editorEquations(editor, doc)
  const macros = macrosForExport(doc)
  const scholar = scholarIndex(doc)
  const objects = indexObjects(doc)
  const warnings = new Set<string>()
  const packages = new Set(['amsmath', 'amssymb', 'geometry'])
  const statements = new Set<keyof typeof statementEnvironments>()
  const bibliography = collectBibliography(doc, warnings)
  const assets: Record<string, Uint8Array> = {}
  const images = new Map<number, string | null>()
  const pendingImages: { pos: number; promise: Promise<ImageAttachment | null> }[] = []
  if (macros.problems.some(Boolean)) warnings.add('存在解析失败的文档宏，请检查 LaTeX 源码。')

  doc.descendants((node, pos) => {
    if (node.type.name === 'image') pendingImages.push({ pos, promise: decodeImage(String(node.attrs.src ?? '')) })
    else if (node.type.name === 'codeBlock' && node.attrs.language === MERMAID_LANGUAGE) {
      pendingImages.push({ pos, promise: diagramPng(node.textContent).then((png) => png ? decodeImage(png) : null).catch(() => null) })
    }
  })
  let figures = 0
  for (const image of pendingImages) {
    const file = await image.promise
    if (!file) { images.set(image.pos, null); continue }
    const name = `images/fig-${String(++figures).padStart(2, '0')}.${file.ext}`
    images.set(image.pos, name)
    assets[name] = file.bytes
  }

  type Context = 'body' | 'compact' | 'heading'
  const citeKeys = new Set<string>()
  const renderedNotes = new Set<string>()
  const primaryLabel = (entry: (typeof equations.entries)[number]) => equationLabels(entry.latex)
    .find((label) => equations.byLabel.get(label) === entry)
  function references(latex: string): string {
    return latex.replace(/(?<!\\)\\(eqref|ref)\s*\{([a-zA-Z0-9][a-zA-Z0-9:._/-]{0,95})\}/g, (match, command: string, name: string) => {
      const entry = equations.byLabel.get(name)
      if (!entry || entry.suppressed || displayEnvironment.test(entry.latex.trim())) return match
      const alias = primaryLabel(entry)
      return alias && alias !== name ? `\\${command}{${alias}}` : match
    })
  }

  function children(node: PMNode, pos: number, context: Context, separator = ''): string {
    const out: string[] = []
    node.forEach((child, offset) => out.push(render(child, pos + 1 + offset, context)))
    return out.filter(Boolean).join(separator)
  }

  function href(url: string, text: string): string {
    const destination = latexUrl(url)
    if (!destination) return text
    packages.add('hyperref')
    return `\\href{${destination}}{${text}}`
  }

  function figure(name: string, caption: string, id: string, context: Context): string {
    packages.add('graphicx')
    const image = `\\includegraphics[width=0.88\\linewidth,height=0.78\\textheight,keepaspectratio]{${name}}`
    if (context !== 'body') return image + (caption ? `\\par ${escapeText(caption)}` : '')
    return ['\\begin{figure}[htbp]', '\\centering', image,
      caption || id ? `\\caption{${escapeText(caption)}}` : '', id ? `\\label{${id}}` : '', '\\end{figure}'].filter(Boolean).join('\n')
  }

  function table(node: PMNode, pos: number, context: Context): string {
    packages.add('booktabs')
    const { width, height, map } = TableMap.get(node)
    if (!width || !height) return ''
    const column = (span: number) => `p{${(0.86 * span / width).toFixed(5)}\\linewidth}`
    const rows: string[] = []
    for (let row = 0; row < height; row++) {
      const cells: string[] = []
      let header = row === 0
      for (let col = 0; col < width;) {
        const index = row * width + col
        const offset = map[index]
        const cell = offset ? node.nodeAt(offset) : null
        let span = 1
        while (cell && col + span < width && map[index + span] === offset) span++
        const firstRow = row === 0 || map[index - width] !== offset
        const content = cell && firstRow ? children(cell, pos + 1 + offset, 'compact', '\\newline{}') : ''
        const safeContent = col === 0 && content.startsWith('[') ? `{}${content}` : content
        let value = cell?.type.name === 'tableHeader' ? `\\textbf{${safeContent}}` : safeContent
        header &&= cell?.type.name === 'tableHeader'
        if (cell && firstRow && cell.attrs.rowspan > 1) {
          packages.add('multirow')
          value = `\\multirow{${cell.attrs.rowspan}}{=}{${value}}`
        }
        cells.push(span > 1 ? `\\multicolumn{${span}}{${column(span)}}{${value}}` : value)
        col += span
      }
      rows.push(`${cells.join(' & ')} \\\\`)
      if (header && height > 1) rows.push('\\midrule')
    }
    const grid = [`\\begin{tabular}{@{}${column(1).repeat(width)}@{}}`, '\\toprule', ...rows, '\\bottomrule', '\\end{tabular}'].join('\n')
    const item = objects.byPos.get(pos)
    const caption = item?.caption || ''
    const id = item && objects.byId.get(item.id) === item ? item.id : ''
    return context === 'body' && (caption || id) ?
      `\\begin{table}[htbp]\n\\centering\n\\caption{${escapeText(caption)}}\n${id ? `\\label{${id}}\n` : ''}${grid}\n\\end{table}` : grid
  }

  function render(node: PMNode, pos: number, context: Context): string {
    const kind = node.type.name
    if (node.isText) {
      let text = escapeText(node.text ?? '')
      for (const mark of node.marks) {
        if (mark.type.name === 'bold') text = `\\textbf{${text}}`
        else if (mark.type.name === 'italic') text = `\\emph{${text}}`
        else if (mark.type.name === 'underline') text = `\\underline{${text}}`
        else if (mark.type.name === 'strike') {
          packages.add('ulem')
          text = `\\sout{${text}}`
        }
        else if (mark.type.name === 'code') text = `\\texttt{${text}}`
        else if (mark.type.name === 'link') text = href(String(mark.attrs.href ?? ''), text)
        else if (mark.type.name === 'textColor' && /^#[0-9a-f]{6}$/i.test(mark.attrs.color)) {
          packages.add('xcolor')
          text = `\\textcolor[HTML]{${mark.attrs.color.slice(1).toUpperCase()}}{${text}}`
        }
      }
      return text
    }

    switch (kind) {
      case 'paragraph': return children(node, pos, context)
      case 'heading': {
        const text = children(node, pos, 'heading')
        return context === 'body' ? `\\${headingNames[node.attrs.level - 1] ?? 'paragraph'}{${text}}` : `\\textbf{${text}}`
      }
      case 'hardBreak': return context === 'heading' ? ' ' : '\\newline{}'
      case 'horizontalRule': return '\\par\\medskip\\noindent\\rule{\\linewidth}{0.4pt}\\par\\medskip'
      case 'mathInline': {
        const raw = references(String(node.attrs.latex ?? ''))
        return raw.trim() ? `$${raw}${/(?<!\\)%[^\r\n]*$/u.test(raw) ? '\n' : ''}$` : ''
      }
      case 'mathBlock': {
        const raw = String(node.attrs.latex ?? '').trim()
        if (!raw) return ''
        if (displayEnvironment.test(raw)) return references(raw)
        const { core, suppressed } = equationMarkup(raw)
        const entry = equations.byPos.get(pos)
        const label = entry && !suppressed ? primaryLabel(entry) : undefined
        return entry?.number && !suppressed ?
          `\\begin{equation}\n${label ? `\\label{${label}}\n` : ''}${references(core)}\n\\end{equation}` : `\\[\n${references(core)}\n\\]`
      }
      case 'blockquote': return `\\begin{quote}\n${children(node, pos, context, '\n\n')}\n\\end{quote}`
      case 'githubAlert': {
        const label = String(node.attrs.title || alertNames[node.attrs.kind] || '说明')
        return `\\begin{quote}\n\\textbf{${escapeText(label)}}\\par\n${children(node, pos, context, '\n\n')}\n\\end{quote}`
      }
      case 'orderedList':
      case 'bulletList': {
        const env = kind === 'orderedList' ? 'enumerate' : 'itemize'
        return `\\begin{${env}}\n${children(node, pos, context, '\n')}\n\\end{${env}}`
      }
      case 'listItem': {
        const check = node.attrs.taskChecked
        const marker = typeof check === 'boolean' ? `[$\\${check ? 'boxtimes' : 'square'}$]` : ''
        const body = children(node, pos, context, '\n\n')
        const safeBody = !marker && body.startsWith('[') ? `{}${body}` : body
        return `\\item${marker} ${safeBody}`
      }
      case 'table': return table(node, pos, context)
      case 'codeBlock': {
        if (node.attrs.language === MACRO_LANGUAGE) {
          const index = macros.positions.indexOf(pos)
          if (index >= 0 && !macros.problems[index]) return ''
        }
        if (node.attrs.language === BIB_LANGUAGE && bibliography) return ''
        if (node.attrs.language === MERMAID_LANGUAGE) {
          const image = images.get(pos)
          if (image) return figure(image, '', '', context)
          warnings.add('部分 Mermaid 图表未能渲染，已保留为代码。')
        }
        return verbatim(node.textContent, context !== 'body', packages)
      }
      case 'image': {
        const image = images.get(pos)
        const item = objects.byPos.get(pos)
        const description = String(node.attrs.alt || node.attrs.caption || '图片')
        const id = item && objects.byId.get(item.id) === item ? item.id : ''
        if (image) return figure(image, String(node.attrs.caption || ''), id, context)
        warnings.add('部分图片未嵌入或无法读取，已保留图片说明或原链接。')
        const placeholder = `\\textit{${escapeText(description)}}`
        return `${id ? `\\refstepcounter{figure}\\label{${id}}` : ''}${href(String(node.attrs.src), placeholder)}`
      }
      case 'videoEmbed': return href(videoPageUrl(String(node.attrs.src ?? '')) ?? '', '在网页打开视频')
      case 'wikiLink': return escapeText(parseWikiLink(String(node.attrs.raw ?? ''))?.label ?? String(node.attrs.raw ?? ''))
      case 'objectReference': {
        const target = objects.byId.get(String(node.attrs.target))
        return target ? `${target.kind === 'fig' ? '图' : '表'}~\\ref{${target.id}}` : '图表 [?]'
      }
      case 'mathStatement': {
        const statement = statementKind(node.attrs.kind)
        statements.add(statement)
        const env = statementEnvironments[statement]
        const key = String(node.attrs.key ?? '')
        const label = scholar.statements.get(key)?.pos === pos ? `stmt:${key}` : ''
        const custom = node.attrs.title ? `[{${escapeText(String(node.attrs.title))}}]` : ''
        if (statement === 'PROOF' && label) packages.add('hyperref')
        const anchor = label ? statement === 'PROOF' ? `\\hypertarget{${label}}{}` : `\\label{${label}}` : ''
        return [`\\begin{${env}}${custom}`, anchor, children(node, pos, context, '\n\n'), `\\end{${env}}`].filter(Boolean).join('\n')
      }
      case 'scholarReference': {
        const { target, key } = scholar.links.get(pos) ?? { target: undefined, key: String(node.attrs.key ?? '') }
        if (node.attrs.kind === 'citation') {
          if (!bibliography?.keys.has(key)) return `[${escapeText(key || '?')}]`
          citeKeys.add(key)
          return `\\cite{${key}}`
        }
        if (node.attrs.kind === 'statement') {
          if (!target) return `引用 [${escapeText(key || '?')}]`
          if (target.kind !== 'PROOF') return `${STATEMENT_NAMES[target.kind ?? 'THEOREM']}~\\ref{stmt:${target.key}}`
          packages.add('hyperref')
          return `\\hyperlink{stmt:${target.key}}{${escapeText(target.label)}}`
        }
        if (!target) return '\\textsuperscript{?}'
        const marker = `\\textsuperscript{${target.label}}`
        if (context !== 'body') return marker
        if (renderedNotes.has(key)) {
          packages.add('hyperref')
          return `\\hyperref[note:${key}]{${marker}}`
        }
        renderedNotes.add(key)
        const note = doc.nodeAt(target.pos)
        return `\\footnote{\\label{note:${key}}${note ? children(note, target.pos, 'compact', ' ') : ''}}`
      }
      case 'footnoteDefinition': {
        const key = String(node.attrs.key ?? '')
        return scholar.footnotes.get(key) && scholar.backlinks.has(scholar.footnotes.get(key)!.anchor)
          ? '' : `\\textbf{脚注 ${escapeText(key)}}\\par\n${children(node, pos, context, '\n\n')}`
      }
      case 'markdownFrontMatter': return ''
      default: return children(node, pos, context, node.isBlock ? '\n\n' : '')
    }
  }

  const body = children(doc, -1, 'body', '\n\n')
  if (statements.size) packages.add('amsthm')
  const macroSource = macroDefinitions(macros.macros, warnings)
  const mathStatements = [...statements].filter((statement) => statement !== 'PROOF').flatMap((statement) => [
    `\\theoremstyle{${statement === 'THEOREM' || statement === 'LEMMA' ? 'plain' : 'definition'}}`,
    `\\newtheorem{${statementEnvironments[statement]}}{${STATEMENT_NAMES[statement]}}`,
  ])
  // hyperref must follow amsthm and the other packages it patches.
  const usePackages = [...packages].filter((name) => name !== 'hyperref')
  if (packages.has('hyperref')) usePackages.push('hyperref')
  const packageOption = (name: string) => {
    if (name === 'geometry') return '[margin=2.5cm]'
    if (name === 'ulem') return '[normalem]'
    if (name === 'hyperref') return '[hidelinks]'
    return ''
  }
  const safeTitle = title.trim() || '文档'
  const tex = [
    '% !TeX program = xelatex', '\\documentclass[11pt,a4paper]{ctexart}',
    ...usePackages.map((name) => `\\usepackage${packageOption(name)}{${name}}`),
    ...mathStatements, ...macroSource, `\\title{${escapeText(safeTitle)}}`, '\\author{}', '\\date{}',
    '\\begin{document}', '\\maketitle', body,
    ...(bibliography ? [...(!citeKeys.size ? ['\\nocite{*}'] : []), '\\bibliographystyle{plain}', '\\bibliography{references}'] : []),
    '\\end{document}', '',
  ].join('\n')
  const name = basename(safeTitle)
  if (!bibliography && !figures) return { blob: new Blob([tex], { type: 'application/x-tex;charset=utf-8' }),
    filename: `${name}.tex`, warnings: [...warnings] }

  const { strToU8, zipSync } = await import('fflate')
  const zip = zipSync({ 'main.tex': strToU8(tex), ...assets,
    ...(bibliography ? { 'references.bib': strToU8(bibliography.source) } : {}) }, { level: 0 })
  return { blob: new Blob([new Uint8Array(zip)], { type: 'application/zip' }), filename: `${name}-Overleaf.zip`, warnings: [...warnings] }
}
