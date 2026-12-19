import { initializeHandoutWidgets } from './interactiveHandoutRuntime.js'
import interactiveHandoutCss from './interactiveHandout.css?raw'
import interactiveGeometryCss from './interactiveGeometry.css?raw'

export { initializeHandoutWidgets }
export const interactivePublicationCss = interactiveHandoutCss + '\n' + interactiveGeometryCss
export const PLOT_LANGUAGE = 'dadealbit-plot'

export interface InteractiveHandout {
  html: string
  css: string
  script: string
}

type Range = [number, number]
type Instruction = number | string
type PlotParameter = { min: number; max: number; step: number; value: number }

interface PlotSpec {
  expression: string
  instructions: Instruction[]
  x: Range
  y: Range
  parameters: Record<string, PlotParameter>
}

function hasFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).every((key) => fields.includes(key))
}

function readJson(source: string): unknown {
  if (source.length > 8_192) return null
  try { return JSON.parse(source) } catch { return null }
}

function isText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && value.trim().length > 0
}

const plotFunctions = new Set(['abs', 'asin', 'acos', 'atan', 'cos', 'exp', 'ln', 'log', 'sin', 'sqrt', 'tan'])
const numberPattern = /^(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?$/

/** Compile limited mathematical syntax to postfix instructions. Exported files only evaluate these instructions. */
function plotInstructions(expression: string, parameters: ReadonlySet<string>): Instruction[] | null {
  const source = expression.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (power) => '^' + power.normalize('NFKC'))
    .normalize('NFKC').toLowerCase().replace(/^\s*y\s*=/, '')
    .replace(/\\(?:left|right)\b/g, '').replace(/\\(?:cdot|times)\b/g, '*')
    .replace(/\\(sin|cos|tan|exp|ln|log|pi)\b/g, '$1').replace(/[{}]/g, (brace) => brace === '{' ? '(' : ')')
    .replaceAll('−', '-').replaceAll('×', '*').replaceAll('·', '*').replaceAll('÷', '/').replaceAll('π', 'pi')
  const tokens = (source.match(/(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?|[a-z]+|\S/g) ?? [])
    .flatMap((token) => /^[a-z]{2,}$/.test(token) && token !== 'pi' && !plotFunctions.has(token) &&
      [...token].every((char) => char === 'x' || parameters.has(char)) ? [...token] : [token])
  if (!tokens.length || tokens.length > 96) return null
  let index = 0
  const instructions: Instruction[] = []

  function group() {
    sum()
    if (tokens[index++] !== ')') throw new Error('缺少右括号')
  }

  function atom() {
    const token = tokens[index++]
    if (token === '(') {
      group()
    } else if (numberPattern.test(token ?? '') && Number.isFinite(Number(token))) {
      instructions.push(Number(token))
    } else if (token === 'pi' || token === 'e') {
      instructions.push(token === 'pi' ? Math.PI : Math.E)
    } else if (token === 'x' || parameters.has(token)) {
      instructions.push(token)
    } else if (plotFunctions.has(token) && tokens[index++] === '(') {
      group()
      instructions.push(token)
    } else {
      throw new Error('表达式中有无法识别的字符')
    }
  }

  function signed() {
    const token = tokens[index]
    if (token === '-' || token === '+') {
      index++
      signed()
      if (token === '-') instructions.push('negate')
      return
    }
    atom()
    if (tokens[index] === '^') {
      index++
      signed()
      instructions.push('^')
    }
  }

  function product() {
    signed()
    while (index < tokens.length) {
      const token = tokens[index]
      const explicit = token === '*' || token === '/'
      const implicit = token === '(' || /^[a-z]$/.test(token) || token === 'pi' || plotFunctions.has(token)
      if (!explicit && !implicit) return
      if (explicit) index++
      signed()
      instructions.push(explicit ? token : '*')
    }
  }

  function sum() {
    product()
    while (tokens[index] === '+' || tokens[index] === '-') {
      const token = tokens[index++]
      product()
      instructions.push(token)
    }
  }

  try {
    sum()
    return index === tokens.length ? instructions : null
  } catch {
    return null
  }
}

function isBoundedNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000
}

function graphRange(value: unknown): Range | null {
  if (value === undefined) return [-10, 10]
  if (!Array.isArray(value) || value.length !== 2 || !value.every(isBoundedNumber)) return null
  const [min, max] = value
  return max - min >= 1e-6 ? [min, max] : null
}

export function parsePlot(source: string): PlotSpec | null {
  const plot = readJson(source)
  if (!hasFields(plot, ['expression', 'x', 'y', 'parameter', 'parameters']) || !isText(plot.expression, 240)) return null
  const x = graphRange(plot.x)
  const y = graphRange(plot.y)
  if (plot.parameter !== undefined && plot.parameters !== undefined) return null
  const requested = plot.parameters !== undefined ? plot.parameters : (plot.parameter === undefined ? {} : { a: plot.parameter })
  if (typeof requested !== 'object' || !requested || Array.isArray(requested)) return null
  const entries = Object.entries(requested)
  if (entries.length > 3) return null
  const parameters: PlotSpec['parameters'] = {}
  for (const [name, parameter] of entries) {
    if (!/^[a-df-wz]$/.test(name) || !hasFields(parameter, ['min', 'max', 'step', 'value'])) return null
    const { min, max, step, value } = parameter
    if (!isBoundedNumber(min) || !isBoundedNumber(max) || !isBoundedNumber(step) || !isBoundedNumber(value)
      || min >= max || step < 1e-9 || step > max - min || value < min || value > max) return null
    parameters[name] = { min, max, step, value }
  }
  const instructions = plotInstructions(plot.expression, new Set(Object.keys(parameters)))
  return x && y && instructions ? { expression: plot.expression.trim(), instructions, x, y, parameters } : null
}

function createPlot(doc: Document, plot: PlotSpec): HTMLElement {
  const widget = doc.createElement('figure')
  widget.className = 'handout-widget handout-plot'
  widget.dataset.handoutPlot = JSON.stringify({ x: plot.x, y: plot.y, instructions: plot.instructions })
  const caption = doc.createElement('figcaption')
  const equation = doc.createElement('code')
  equation.textContent = /^y\s*=/i.test(plot.expression) ? plot.expression : `y = ${plot.expression}`
  caption.append('函数图像　', equation)
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 560 300')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', `函数图像，${equation.textContent}，x 从 ${plot.x[0]} 到 ${plot.x[1]}，y 从 ${plot.y[0]} 到 ${plot.y[1]}`)
  widget.append(caption, svg)
  for (const [name, parameter] of Object.entries(plot.parameters)) {
    const label = doc.createElement('label')
    label.className = 'handout-slider'
    const input = doc.createElement('input')
    input.type = 'range'
    input.min = String(parameter.min)
    input.max = String(parameter.max)
    input.step = String(parameter.step)
    input.defaultValue = String(parameter.value)
    input.dataset.parameter = name
    input.setAttribute('aria-label', '参数 ' + name)
    const value = doc.createElement('output')
    value.textContent = name + ' = ' + input.value
    label.append(value, input)
    widget.append(label)
  }
  return widget
}

export function createInteractiveWidget(doc: Document, language: string, source: string): HTMLElement | null {
  if (language === PLOT_LANGUAGE) {
    const plot = parsePlot(source)
    return plot ? createPlot(doc, plot) : null
  }
  return null
}

export async function projectInteractiveHandout(html: string): Promise<InteractiveHandout> {
  const template = document.createElement('template')
  template.innerHTML = html
  for (const block of template.content.querySelectorAll('pre > code.language-' + PLOT_LANGUAGE)) {
    const widget = createInteractiveWidget(document, PLOT_LANGUAGE, block.textContent ?? '')
    if (widget) block.parentElement?.replaceWith(widget)
  }
  const hasGeometry = Boolean(template.content.querySelector('[data-handout-geometry]'))
  const [{ default: runtimeSource }, geometry] = await Promise.all([
    import('./interactiveHandoutRuntime.js?raw'),
    hasGeometry ? import('./interactiveGeometry') : Promise.resolve(null),
  ])
  return {
    html: template.innerHTML,
    css: interactivePublicationCss,
    script: runtimeSource.replace(/\bexport (?=function initializeHandoutWidgets\b)/, '') + '\ninitializeHandoutWidgets(document)' +
      (geometry ? geometry.interactiveGeometryScript : ''),
  }
}

export function projectStaticHandoutGraphs(html: string): string {
  if (!html.includes('language-' + PLOT_LANGUAGE)) return html
  const template = document.createElement('template')
  template.innerHTML = html
  for (const source of template.content.querySelectorAll('pre > code.language-' + PLOT_LANGUAGE)) {
    const plot = parsePlot(source.textContent ?? '')
    if (!plot) continue
    const graph = createPlot(document, plot)
    initializeHandoutWidgets(graph)
    const svg = graph.querySelector('svg')
    if (!svg?.querySelector('path')) continue
    svg.setAttribute('width', '560')
    svg.setAttribute('height', '300')
    const image = document.createElement('img')
    image.alt = graph.querySelector('figcaption')?.textContent ?? '函数图像'
    image.width = 560
    image.height = 300
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg))
    const figure = document.createElement('figure')
    const caption = graph.querySelector('figcaption')!
    const defaults = Object.entries(plot.parameters).map(([name, value]) => name + ' = ' + value.value)
    if (defaults.length) caption.append('（' + defaults.join('，') + '）')
    figure.append(image, caption)
    source.parentElement?.replaceWith(figure)
  }
  return template.innerHTML
}
