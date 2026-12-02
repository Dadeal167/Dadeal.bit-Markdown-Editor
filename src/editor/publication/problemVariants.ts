import { evaluateAlgebraExpression } from '../math/algebra'

export const VARIANT_LANGUAGE = 'dadealbit-variant'
export const VARIANT_SAMPLE = JSON.stringify({
  parameters: { a: [1, 2, 3], x: { min: 2, max: 6, step: 2 } },
  question: '已知 $y = {{a}}x^2$，当 $x = {{x}}$ 时，求 $y$ 的值。',
  steps: ['将 $x = {{x}}$ 代入，得到 $y = {{a}} \\times {{x}}^2 = {{a*x^2}}$。'],
  answer: 'a*x^2',
  plot: { expression: '{{a}}*x^2', x: [-3, 3], y: [-2, 30] },
}, null, 2)

const decimalScale = 1_000_000
const maxValue = 1_000_000
const maxDomainSize = 64
const maxCombinations = 384
const parameterName = /^[A-Za-z]$/
const placeholder = /\{\{([^{}\n]{1,160})\}\}/g

type Range = [number, number]
type VariantPlot = { expression: string; x?: Range; y?: Range }
type Variant = { question: string; steps: string[]; answer: string; plot?: VariantPlot }
type VariantDefinition = {
  parameters: [name: string, choices: number[]][]
  question: string
  steps: string[]
  answer: string
  plot?: VariantPlot
}
type VariantResult = { variants: Variant[]; skipped: number } | { error: string }
type PlotValidator = (source: string) => boolean

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function limitedText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && Boolean(value.trim())
}

function scaled(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > maxValue) return null
  const steps = Math.round(value * decimalScale)
  return steps / decimalScale === value ? steps : null
}

function domain(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    if (!value.length || value.length > maxDomainSize) return null
    const values = value.map(scaled)
    if (values.includes(null)) return null
    return [...new Set(values as number[])].map((number) => number / decimalScale)
  }
  if (!isRecord(value) || Object.keys(value).some((key) => !['min', 'max', 'step'].includes(key))) return null
  const min = scaled(value.min)
  const max = scaled(value.max)
  const step = scaled(value.step ?? 1)
  if (min === null || max === null || step === null || max < min || step <= 0) return null
  const count = Math.floor((max - min) / step) + 1
  if (count > maxDomainSize) return null
  return Array.from({ length: count }, (_, index) => (min + index * step) / decimalScale)
}

function graphRange(value: unknown): Range | undefined | null {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length !== 2 || !value.every((edge) => scaled(edge) !== null)
    || value[1] - value[0] < 1e-6) return null
  return [value[0], value[1]]
}

function parseVariant(source: string): VariantDefinition | string {
  if (source.length > 12_000) return '模板内容过长。'
  let value: unknown
  try { value = JSON.parse(source) } catch { return '请检查模板 JSON 中的引号、逗号和花括号。' }
  if (!isRecord(value) || !isRecord(value.parameters)) return '请在 parameters 中给出每个参数的取值。'
  const parameters: VariantDefinition['parameters'] = []
  let combinations = 1
  for (const [name, definition] of Object.entries(value.parameters)) {
    if (!parameterName.test(name)) return '参数名须为一个英文字母。'
    const choices = domain(definition)
    if (!choices) return '参数 ' + name + ' 的取值无效。请填写数字列表，或填写 min、max、step。'
    combinations *= choices.length
    if (combinations > maxCombinations) return '参数组合太多。请缩小取值范围。'
    parameters.push([name, choices])
  }
  if (!parameters.length || parameters.length > 6) return '每道题可设置 1 至 6 个参数。'
  if (!limitedText(value.question, 1800)) return '请在 question 中填写题干。'
  if (!limitedText(value.answer, 320)) return '请在 answer 中填写计算答案的表达式。'
  const steps = value.steps === undefined ? [] : value.steps
  if (!Array.isArray(steps) || steps.length > 10 || !steps.every((step) => limitedText(step, 600))) return '请将解题步骤写成 steps 文字列表。'
  let plot: VariantPlot | undefined
  if (value.plot !== undefined) {
    if (!isRecord(value.plot) || !limitedText(value.plot.expression, 240)) return '请在 plot.expression 中填写绘图表达式。'
    const x = graphRange(value.plot.x)
    const y = graphRange(value.plot.y)
    if (x === null || y === null) return '绘图范围 x、y 应为由小到大的两个数。'
    plot = { expression: value.plot.expression, x, y }
  }
  return { parameters, question: value.question, steps, answer: value.answer, plot }
}

function exactText(value: NonNullable<ReturnType<typeof evaluateAlgebraExpression>>) {
  return value.denominator === 1n ? String(value.numerator) : String(value.numerator) + '/' + value.denominator
}

function renderTemplate(text: string, values: Record<string, number>, graph = false) {
  let failed = false
  const rendered = text.replace(placeholder, (_, expression: string) => {
    const evaluated = evaluateAlgebraExpression(expression, values)
    if (!evaluated) { failed = true; return '' }
    const value = exactText(evaluated)
    return graph || evaluated.numerator < 0n || evaluated.denominator !== 1n ? '(' + value + ')' : value
  })
  return failed ? null : rendered
}

function renderVariant(template: VariantDefinition, values: Record<string, number>, validatePlot: PlotValidator): Variant | null {
  const question = renderTemplate(template.question, values)
  const steps = template.steps.map((step) => renderTemplate(step, values))
  const answer = evaluateAlgebraExpression(template.answer, values)
  if (question === null || steps.some((step) => step === null) || !answer) return null
  let plot: VariantPlot | undefined
  if (template.plot) {
    const expression = renderTemplate(template.plot.expression, values, true)
    if (!expression) return null
    plot = { ...template.plot, expression }
    if (!validatePlot(JSON.stringify(plot))) return null
  }
  return { question, steps: steps as string[], answer: exactText(answer), plot }
}

export function problemVariants(source: string, validatePlot: PlotValidator): VariantResult {
  const parsed = parseVariant(source)
  if (typeof parsed === 'string') return { error: parsed }
  const size = parsed.parameters.reduce((total, [, choices]) => total * choices.length, 1)
  const variants: Variant[] = []
  const fingerprints = new Set<string>()
  let skipped = 0
  for (let combination = 0; combination < size && variants.length < 3; combination++) {
    let position = combination
    const values: Record<string, number> = {}
    for (const [name, choices] of parsed.parameters) {
      values[name] = choices[position % choices.length]
      position = Math.floor(position / choices.length)
    }
    const variant = renderVariant(parsed, values, validatePlot)
    if (!variant) { skipped++; continue }
    const fingerprint = JSON.stringify([variant.question, variant.plot])
    if (fingerprints.has(fingerprint)) continue
    fingerprints.add(fingerprint)
    variants.push(variant)
  }
  return variants.length ? { variants, skipped }
    : { error: '没有可生成的题目。请检查 {{表达式}}、答案和图像配置使用的参数是否已声明。' }
}

export type VariantPaper = { label: string; problems: Variant[] }
export function organizeVariantPapers(sourceBlocks: string[], validatePlot: PlotValidator): { papers: VariantPaper[]; issues: string[] } {
  if (sourceBlocks.length > 16) return { papers: [], issues: ['一组试卷最多可包含 16 道参数题。'] }
  const problemSets: Variant[][] = []
  const issues: string[] = []
  let invalid = false
  for (const [index, source] of sourceBlocks.entries()) {
    const result = problemVariants(source, validatePlot)
    const label = '第 ' + (index + 1) + ' 道题'
    if ('error' in result) {
      issues.push(label + ' · ' + result.error)
      invalid = true
    } else {
      problemSets.push(result.variants)
      if (result.skipped) issues.push(label + ' · 跳过了无法计算的参数组合。')
    }
  }
  if (invalid || !problemSets.length) return { papers: [], issues }
  const count = Math.min(...problemSets.map((variants) => variants.length))
  return {
    papers: ['A', 'B', 'C'].slice(0, count).map((label, index) => ({ label, problems: problemSets.map((variants) => variants[index]) })),
    issues,
  }
}

export function paperMarkdown(title: string, paper: VariantPaper, includeAnswers: boolean) {
  const heading = title.trim().replace(/\s+/g, ' ') || '练习'
  const lines = ['# ' + heading + ' · ' + paper.label + ' 卷' + (includeAnswers ? '教师答案' : '')]
  for (const [index, problem] of paper.problems.entries()) {
    lines.push('', '## 第 ' + (index + 1) + ' 题', '', problem.question)
    if (problem.plot) lines.push('', String.fromCharCode(96).repeat(3) + 'dadealbit-plot', JSON.stringify(problem.plot), String.fromCharCode(96).repeat(3))
    if (includeAnswers) lines.push('', ...problem.steps.flatMap((step) => [step, '']), '**答案** $' + problem.answer + '$')
  }
  return lines.join('\n') + '\n'
}
