/**
 * 按需加载自托管 MathJax 3 TeX-to-SVG 引擎（svg.fontCache = 'none'），
 * 把任意 LaTeX 转为 100% 自包含、无外部字体/CSS/foreignObject 依赖的纯矢量内联 <svg>，
 * 同时服务于「微信公众号一键排版复制」与「高清长图 / 3:4 知识卡片导出」。
 */

interface MathJaxGlobal {
  tex2svg?: (latex: string, options?: { display?: boolean; em?: number; ex?: number; containerWidth?: number }) => HTMLElement
  startup?: {
    promise?: Promise<void>
    typeset?: boolean
  }
  svg?: {
    fontCache?: string
  }
  tex?: Record<string, unknown>
}

declare global {
  interface Window {
    MathJax?: MathJaxGlobal
  }
}

let loaderPromise: Promise<MathJaxGlobal> | null = null

function candidateScriptUrls(): string[] {
  const urls: string[] = []
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    try {
      urls.push(new URL('../assets/vendor/tex-svg-full.js', location.href).href)
      urls.push(new URL('/assets/vendor/tex-svg-full.js', location.origin).href)
    } catch { /* ignore */ }
  }
  urls.push('https://dadealbit.xyz/assets/vendor/tex-svg-full.js')
  return [...new Set(urls)]
}

function loadScript(src: string, timeoutMs = 20000): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.async = true
    const timer = window.setTimeout(() => {
      script.remove()
      reject(new Error(`加载公式矢量引擎超时：${src}`))
    }, timeoutMs)
    script.onload = () => {
      window.clearTimeout(timer)
      resolve()
    }
    script.onerror = () => {
      window.clearTimeout(timer)
      script.remove()
      reject(new Error(`无法加载公式矢量引擎：${src}`))
    }
    document.head.appendChild(script)
  })
}

export async function ensureMathJaxSvg(): Promise<MathJaxGlobal> {
  if (typeof window.MathJax?.tex2svg === 'function') return window.MathJax
  if (loaderPromise) return loaderPromise

  loaderPromise = (async () => {
    if (!window.MathJax) {
      window.MathJax = {
        tex: {
          inlineMath: [['$', '$'], ['\\(', '\\)']],
          displayMath: [['$$', '$$'], ['\\[', '\\]']],
        },
        svg: {
          // 关键：禁用全局 fontCache，让每个 <svg> 独立内嵌全部路径，防止微信公众号粘贴后公式空白
          fontCache: 'none',
        },
        startup: {
          typeset: false,
        },
      }
    }
    let lastError: unknown = null
    for (const url of candidateScriptUrls()) {
      try {
        await loadScript(url)
        if (window.MathJax?.startup?.promise) {
          await window.MathJax.startup.promise
        }
        if (typeof window.MathJax?.tex2svg === 'function') {
          return window.MathJax
        }
      } catch (err) {
        lastError = err
      }
    }
    loaderPromise = null
    throw lastError instanceof Error ? lastError : new Error('公式矢量引擎加载失败，请检查网络连接后重试。')
  })()

  return loaderPromise
}

/**
 * 将单个 LaTeX 公式渲染为自包含纯矢量 <svg> 字符串（可直接粘贴进微信公众号或嵌入卡片 PNG）。
 */
export function renderTexToStandaloneSvg(
  mj: MathJaxGlobal,
  latex: string,
  display: boolean,
  color = 'currentColor',
): string {
  const clean = latex.trim()
  if (!clean || typeof mj.tex2svg !== 'function') return ''
  try {
    const container = mj.tex2svg(clean, { display, em: 16, ex: 8, containerWidth: 640 })
    const svg = container.querySelector('svg')
    if (!svg) return ''
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    svg.removeAttribute('role')
    svg.removeAttribute('focusable')
    svg.removeAttribute('aria-hidden')
    const existingStyle = svg.getAttribute('style') || ''
    const baseStyle = display
      ? `display:inline-block;max-width:100%;height:auto;color:${color};fill:currentColor;`
      : `display:inline-block;max-width:100%;height:auto;color:${color};fill:currentColor;`
    svg.setAttribute('style', `${baseStyle}${existingStyle}`)
    return svg.outerHTML
  } catch {
    return ''
  }
}
