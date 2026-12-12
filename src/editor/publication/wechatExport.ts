import type { Editor } from '@tiptap/core'
import { buildExportBody } from '../editorActions'
import { exportDiagrams } from '../mermaidDiagrams'
import { copyZhihuRichContent } from '../zhihuExtensionDraft'
import { ensureMathJaxSvg, renderTexToStandaloneSvg } from './mathjaxSvg'

export interface WechatCopyResult {
  ok: boolean
  formulas: number
  images: number
  text: string
}

const FONT_STACK = '-apple-system,BlinkMacSystemFont,"Helvetica Neue","PingFang SC","Hiragino Sans GB","Microsoft YaHei UI","Microsoft YaHei",Arial,sans-serif'
const MONO_STACK = '"SFMono-Regular",Consolas,"Liberation Mono",Menlo,Courier,monospace'
const ALERT_COLORS: Record<string, string> = {
  NOTE: '#3158d7', TIP: '#26723e', IMPORTANT: '#7045aa', WARNING: '#8f560d', CAUTION: '#ad3442',
}

function applyStyle(el: Element, style: string) {
  const prev = el.getAttribute('style')?.trim()
  el.setAttribute('style', prev ? `${style};${prev}` : style)
}

/**
 * 将正文 HTML 转为微信公众号编辑器完全兼容的内联样式 HTML：
 * - 所有 LaTeX 公式转为独立无全局 defs 的纯矢量 <svg>
 * - 所有标题、段落、引用、代码块、表格、列表全部写入行内 style（零 class 依赖）
 */
export async function buildWechatHtml(rawHtml: string, title?: string): Promise<{ html: string; formulas: number; images: number }> {
  const tpl = document.createElement('template')
  tpl.innerHTML = rawHtml

  const formulaNodes = [...tpl.content.querySelectorAll('[data-latex]')]
  let formulas = 0
  if (formulaNodes.length > 0) {
    const mj = await ensureMathJaxSvg()
    for (const node of formulaNodes) {
      const latex = (node.getAttribute('data-latex') ?? node.textContent ?? '').trim()
      if (!latex) continue
      const display = node.hasAttribute('data-math-block') || node.tagName === 'DIV'
      const svgMarkup = renderTexToStandaloneSvg(mj, latex, display, 'currentColor')
      if (!svgMarkup) continue
      formulas++
      const wrapper = document.createElement(display ? 'section' : 'span')
      wrapper.setAttribute(
        'style',
        display
          ? 'text-align:center;margin:16px 0;padding:4px 0;overflow-x:auto;line-height:normal;'
          : 'display:inline-block;vertical-align:middle;margin:0 2px;line-height:normal;',
      )
      wrapper.innerHTML = svgMarkup
      node.replaceWith(wrapper)
    }
  }

  for (const alert of tpl.content.querySelectorAll<HTMLElement>('blockquote[data-github-alert]')) {
    const accent = ALERT_COLORS[alert.dataset.githubAlert ?? ''] ?? ALERT_COLORS.NOTE
    applyStyle(alert, `border-left-color:${accent}`)
    const caption = alert.querySelector(':scope > .zh-alert-caption')
    if (caption) applyStyle(caption, 'margin:0 0 4px')
    const label = alert.querySelector(':scope > .zh-alert-caption .zh-alert-label')
    if (label) applyStyle(label, `color:${accent}`)
  }
  for (const ul of tpl.content.querySelectorAll('ul')) {
    if (ul.querySelector(':scope > li[data-task-checked]')) {
      applyStyle(ul, 'list-style:none;padding-left:4px')
    }
  }
  for (const task of tpl.content.querySelectorAll('li[data-task-checked]')) applyStyle(task, 'list-style-type:none')

  // 清除多余 class/data-*（保留刚生成的 <svg> 属性）
  for (const el of tpl.content.querySelectorAll('*')) {
    if (el.closest('svg')) continue
    el.removeAttribute('class')
    for (const attr of [...el.attributes]) {
      if (attr.name.startsWith('data-')) el.removeAttribute(attr.name)
    }
  }

  // 逐类元素写入微信友好行内样式
  for (const h1 of tpl.content.querySelectorAll('h1')) {
    applyStyle(h1, `margin:24px 0 14px;font-size:21px;font-weight:700;line-height:1.4;color:#1a2233;border-bottom:2px solid #3158d7;padding-bottom:6px;font-family:${FONT_STACK}`)
  }
  for (const h2 of tpl.content.querySelectorAll('h2')) {
    applyStyle(h2, `margin:22px 0 12px;font-size:18px;font-weight:700;line-height:1.45;color:#1a2233;border-left:4px solid #3158d7;padding-left:10px;font-family:${FONT_STACK}`)
  }
  for (const h3 of tpl.content.querySelectorAll('h3,h4,h5,h6')) {
    applyStyle(h3, `margin:18px 0 10px;font-size:16px;font-weight:700;line-height:1.5;color:#26324d;font-family:${FONT_STACK}`)
  }
  for (const p of tpl.content.querySelectorAll('p')) {
    if (p.closest('blockquote') || p.closest('li')) {
      applyStyle(p, `margin:0 0 8px;line-height:1.75;font-size:15px;color:#374151;font-family:${FONT_STACK}`)
    } else {
      applyStyle(p, `margin:0 0 14px;line-height:1.8;font-size:15.5px;color:#2b2f3a;letter-spacing:0.02em;text-align:justify;font-family:${FONT_STACK}`)
    }
  }
  for (const bq of tpl.content.querySelectorAll('blockquote')) {
    applyStyle(bq, `margin:14px 0;padding:12px 14px;border-left:3.5px solid #3158d7;background:#f4f7ff;border-radius:0 6px 6px 0;color:#475069;font-size:15px;line-height:1.75;font-family:${FONT_STACK}`)
  }
  for (const ul of tpl.content.querySelectorAll('ul')) {
    applyStyle(ul, `margin:0 0 14px;padding-left:22px;color:#2b2f3a;font-size:15.5px;line-height:1.8;font-family:${FONT_STACK}`)
  }
  for (const ol of tpl.content.querySelectorAll('ol')) {
    applyStyle(ol, `margin:0 0 14px;padding-left:22px;color:#2b2f3a;font-size:15.5px;line-height:1.8;font-family:${FONT_STACK}`)
  }
  for (const li of tpl.content.querySelectorAll('li')) {
    applyStyle(li, 'margin:4px 0;')
  }
  for (const pre of tpl.content.querySelectorAll('pre')) {
    applyStyle(pre, `margin:14px 0;padding:12px 14px;background:#f6f8fa;border:1px solid #e5e9f2;border-radius:8px;overflow-x:auto;font-family:${MONO_STACK};font-size:13px;line-height:1.65;color:#1f2329;white-space:pre-wrap;word-break:break-word;`)
  }
  for (const code of tpl.content.querySelectorAll('code')) {
    if (code.closest('pre')) {
      applyStyle(code, `font-family:${MONO_STACK};font-size:13px;background:transparent;color:inherit;padding:0;`)
    } else {
      applyStyle(code, `font-family:${MONO_STACK};font-size:13.5px;background:#f1f4fb;color:#c7254e;padding:2px 5px;border-radius:4px;margin:0 2px;`)
    }
  }
  for (const table of tpl.content.querySelectorAll('table')) {
    applyStyle(table, `width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;line-height:1.6;color:#2b2f3a;font-family:${FONT_STACK}`)
  }
  for (const th of tpl.content.querySelectorAll('th')) {
    applyStyle(th, 'border:1px solid #d9e1f2;background:#f3f6fc;padding:8px 10px;text-align:left;font-weight:700;color:#1f2937;')
  }
  for (const td of tpl.content.querySelectorAll('td')) {
    applyStyle(td, 'border:1px solid #d9e1f2;padding:8px 10px;text-align:left;')
  }
  for (const hr of tpl.content.querySelectorAll('hr')) {
    applyStyle(hr, 'border:none;border-top:1px solid #e2e8f0;margin:20px 0;')
  }
  for (const strong of tpl.content.querySelectorAll('strong,b')) {
    applyStyle(strong, 'font-weight:700;color:#1a2233;')
  }
  for (const a of tpl.content.querySelectorAll('a')) {
    applyStyle(a, 'color:#3158d7;text-decoration:underline;word-break:break-all;')
  }
  let images = 0
  for (const img of tpl.content.querySelectorAll('img')) {
    if (img.closest('svg')) continue
    images++
    applyStyle(img, 'max-width:100%;height:auto;display:block;margin:14px auto;border-radius:6px;')
  }

  const titleHtml = title?.trim()
    ? `<h1 style="margin:0 0 18px;font-size:22px;font-weight:700;line-height:1.4;color:#1a2233;font-family:${FONT_STACK}">${title.trim().replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] || c))}</h1>`
    : ''

  const container = document.createElement('section')
  container.setAttribute('style', `font-family:${FONT_STACK};font-size:15.5px;line-height:1.8;color:#2b2f3a;word-break:break-word;`)
  container.innerHTML = titleHtml
  container.appendChild(tpl.content)

  return { html: container.outerHTML, formulas, images }
}

/** 一键复制微信公众号排版（含纯矢量 SVG 公式） */
export async function copyForWechatOfficialAccount(editor: Editor, title: string): Promise<WechatCopyResult> {
  const projected = await exportDiagrams(buildExportBody(editor, 'zhihu'), 'docx')
  const rawHtml = projected.html
  const textOnly = rawHtml.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()
  if (!textOnly && !/<img|data-latex/.test(rawHtml)) {
    return { ok: false, formulas: 0, images: 0, text: '正文为空，请先输入内容再复制微信公众号排版。' }
  }
  const { html, formulas, images } = await buildWechatHtml(rawHtml, title)
  const copied = await copyZhihuRichContent(html)
  if (!copied) {
    return { ok: false, formulas, images, text: '无法写入剪贴板，请允许浏览器剪贴板权限后重试。' }
  }
  const parts: string[] = []
  if (formulas > 0) parts.push(`${formulas} 个公式已转纯矢量 SVG`)
  if (images > 0) parts.push(`含 ${images} 张图片`)
  return {
    ok: true,
    formulas,
    images,
    text: `已复制微信公众号排版${parts.length ? `（${parts.join('，')}）` : ''}，直接切到公众号后台按 Ctrl+V 即可。`,
  }
}
