import type { Editor } from '@tiptap/core'
import { getMarkdown } from '../editorActions'
import { projectImportedImages } from '../localMarkdownFile'
import { documentMacros, MACRO_LANGUAGE } from '../math/documentMacros'
import { createEquationExportResolver } from '../math/equationIndex'
import { expandDocumentMacros } from '../math/expandDocumentMacros'
import { BIB_LANGUAGE, scholarIndex } from '../scholarIndex'
import { projectPortableMarkdown } from '../tiptap/portableMarkdown'
import { mdToZhihuMarkdown } from '../zhihuMarkdown'

export type TargetPlatform = 'juejin' | 'csdn' | 'yuque' | 'wechat' | 'zhihu'

export interface PlatformSpec {
  id: TargetPlatform
  label: string
  badge: string
  hint: string
  supportsDownload: boolean
}

export const PLATFORM_SPECS: readonly PlatformSpec[] = [
  {
    id: 'juejin',
    label: '掘金',
    badge: 'KaTeX / Markdown',
    hint: '自动展开跨文档宏、规范块公式空行与提示块，可选顶部掘金主题 Frontmatter，直接粘贴进掘金编辑器。',
    supportsDownload: true,
  },
  {
    id: 'csdn',
    label: 'CSDN',
    badge: 'KaTeX + [TOC]',
    hint: '自动展开自定义宏、兼容 CSDN 行内/行间公式格式，可选在文首插入 [TOC] 自动目录标记。',
    supportsDownload: true,
  },
  {
    id: 'yuque',
    label: '语雀',
    badge: '标准 Markdown',
    hint: '自动展开自定义宏、标准化公式与引用块格式，适合直接粘贴或作为 .md 导入语雀知识库。',
    supportsDownload: true,
  },
  {
    id: 'wechat',
    label: '微信公众号',
    badge: '矢量 SVG 富文本',
    hint: '将所有 LaTeX 公式转为纯矢量内联 SVG 并带内联排版样式复制到剪贴板，直接 Ctrl+V 进公众号后台。',
    supportsDownload: false,
  },
  {
    id: 'zhihu',
    label: '知乎',
    badge: '知乎公式语法',
    hint: '将公式转为知乎导入/粘贴兼容语法并自动展开自定义宏（若需自动托管本地图片，推荐使用「发到知乎草稿箱」）。',
    supportsDownload: true,
  },
]

export interface PlatformAdaptOptions {
  includeTitle: boolean
  expandMacros: boolean
  juejinFrontmatter: boolean
  csdnToc: boolean
}

export interface AdaptedPlatformOutput {
  markdown: string
  formulaCount: number
  macrosExpanded: number
  localImageCount: number
}

const ALERT_LABELS: Record<string, string> = {
  NOTE: '说明',
  TIP: '提示',
  IMPORTANT: '重点',
  WARNING: '注意',
  CAUTION: '警示',
}

function stripMacroCodeBlocks(md: string): string {
  return md.replace(new RegExp(`(?:^|\\n)\`\`\`${MACRO_LANGUAGE}[^\\n]*\\n[\\s\\S]*?\\n\`\`\`(?:\\n|$)`, 'g'), '\n')
}

function normalizeGithubAlerts(md: string): string {
  return md.replace(/^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][+-]?(?:\s+(.*))?$/gim, (_m, kind: string, custom?: string) => {
    const label = custom?.trim() || ALERT_LABELS[kind.toUpperCase()] || kind
    return `> **${label}**`
  })
}

function processMathFormulas(
  md: string,
  transform: (tex: string, display: boolean) => { tex: string; expanded: boolean },
  padBlocks: boolean,
): { md: string; formulaCount: number; macrosExpanded: number } {
  let formulaCount = 0
  let macrosExpanded = 0
  const codeTokens: string[] = []
  let work = md.replace(/(^|\n)(```[\s\S]*?\n```|~~~[\s\S]*?\n~~~)/g, (m) => {
    const idx = codeTokens.push(m) - 1
    return `\uE000PCODE${idx}\uE001`
  })
  work = work.replace(/`[^`\n]+`/g, (m) => {
    const idx = codeTokens.push(m) - 1
    return `\uE000PCODE${idx}\uE001`
  })

  work = work.replace(/\$\$([\s\S]+?)\$\$/g, (_m, inner: string) => {
    formulaCount++
    const res = transform(inner.trim(), true)
    if (res.expanded) macrosExpanded++
    return padBlocks ? `\n\n$$\n${res.tex}\n$$\n\n` : `$$\n${res.tex}\n$$`
  })

  work = work.replace(/(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_m, inner: string) => {
    if (/^\d+(?:[.,]\d+)?$/.test(inner.trim())) return `$${inner}$`
    formulaCount++
    const res = transform(inner.trim(), false)
    if (res.expanded) macrosExpanded++
    return `$${res.tex}$`
  })

  work = work.replace(/\uE000PCODE(\d+)\uE001/g, (_m, i: string) => codeTokens[Number(i)] ?? '')
  work = work.replace(/\n{3,}/g, '\n\n')
  return { md: work.trim() + '\n', formulaCount, macrosExpanded }
}

function resolveCitationsForExternalPlatform(md: string, doc: Editor['state']['doc']): string {
  const index = scholarIndex(doc)
  if (!index.bibliography.size && !index.library.size) return md
  let out = md.replace(/\[@([^\]]+)\]/g, (whole, key: string) => {
    const target = index.bibliography.get(key.trim())
    return target ? target.label : whole
  })
  const entries = index.bibliography.size
    ? [...index.bibliography.values()].map((t) => `- ${t.label} ${t.text || t.title || t.key}`)
    : [...index.library.values()].map((e, i) => `- [${i + 1}] ${e.text || e.title}`)
  if (entries.length) {
    out = out.replace(new RegExp(`(?:^|\\n)\`\`\`${BIB_LANGUAGE}[^\\n]*\\n[\\s\\S]*?\\n\`\`\`(?:\\n|$)`, 'g'), '\n')
    out = `${out.trimEnd()}\n\n## 参考文献\n\n${entries.join('\n')}\n`
  }
  return out
}

export function adaptMarkdownForPlatform(
  editor: Editor,
  title: string,
  platform: TargetPlatform,
  opts: PlatformAdaptOptions,
): AdaptedPlatformOutput {
  const doc = editor.state.doc
  const raw = projectImportedImages(getMarkdown(editor, projectPortableMarkdown(doc)), false)
  const macros = opts.expandMacros ? documentMacros(doc).macros : {}
  const hasMacros = Object.keys(macros).length > 0
  const localImageCount = (raw.match(/!\[(?:\\.|[^\]\\])*\]\(data:image\//g) ?? []).length

  if (platform === 'zhihu') {
    const stripped = resolveCitationsForExternalPlatform(hasMacros ? stripMacroCodeBlocks(raw) : raw, doc)
    const resolveEq = createEquationExportResolver(
      editor,
      (latex) => (hasMacros ? expandDocumentMacros(latex, macros).latex : latex),
      doc,
    )
    const converted = mdToZhihuMarkdown(stripped, resolveEq)
    const prefix = opts.includeTitle && title.trim() ? `# ${title.trim()}\n\n` : ''
    return {
      markdown: prefix + converted.md.trim() + '\n',
      formulaCount: converted.formulas,
      macrosExpanded: hasMacros ? converted.formulas : 0,
      localImageCount,
    }
  }

  let body = resolveCitationsForExternalPlatform(hasMacros ? stripMacroCodeBlocks(raw) : raw, doc)
  body = normalizeGithubAlerts(body)
  const processed = processMathFormulas(
    body,
    (tex) => {
      if (!hasMacros) return { tex, expanded: false }
      const out = expandDocumentMacros(tex, macros)
      return { tex: out.latex, expanded: out.latex !== tex }
    },
    platform === 'juejin' || platform === 'yuque',
  )

  const headerParts: string[] = []
  if (platform === 'juejin' && opts.juejinFrontmatter) {
    headerParts.push('---\ntheme: smartblue\nhighlight: atom-one-dark\n---')
  }
  if (platform === 'csdn' && opts.csdnToc) {
    headerParts.push('@[TOC](目录)')
  }
  if (opts.includeTitle && title.trim() && !/^\s*#\s+/.test(processed.md)) {
    headerParts.push(`# ${title.trim()}`)
  }
  const finalMd = (headerParts.length ? `${headerParts.join('\n\n')}\n\n` : '') + processed.md

  return {
    markdown: finalMd,
    formulaCount: processed.formulaCount,
    macrosExpanded: processed.macrosExpanded,
    localImageCount,
  }
}
