export const QUANTITY_LANGUAGE = 'dadealbit-calc'
export const QUANTITY_SAMPLE = 'm = 2 kg\na = 3.5 m/s²\nF = m·a ='

type Dimensions = readonly [mass: number, length: number, time: number, current: number, temperature: number, amount: number, light: number]
export type Quantity = { value: number; dimensions: Dimensions }

export type QuantityRow =
  | { line: number; name?: string; result: string }
  | { line: number; name?: string; error: string }

const scalar: Dimensions = [0, 0, 0, 0, 0, 0, 0]
const baseDimensions: Dimensions[] = scalar.map((_, index) =>
  scalar.map((_, dimension) => Number(dimension === index)) as unknown as Dimensions,
)
const baseSymbols = ['kg', 'm', 's', 'A', 'K', 'mol', 'cd']
const unitSymbols = new Map<string, Quantity>()
const derivedSymbols = new Map<string, string>()
function register(symbols: string, dimensions: Dimensions, named = false) {
  for (const entry of symbols.split(' ')) {
    const [symbol, scale] = entry.split(':')
    unitSymbols.set(symbol, { value: Number(scale ?? 1), dimensions })
    if (named && !scale) derivedSymbols.set(dimensions.join(','), symbol)
  }
}
register('kg g:0.001 mg:0.000001 t:1000', baseDimensions[0])
register('m km:1000 cm:0.01 mm:0.001 μm:0.000001 nm:0.000000001', baseDimensions[1])
register('s ms:0.001 μs:0.000001 min:60 h:3600', baseDimensions[2])
register('A mA:0.001', baseDimensions[3])
register('K', baseDimensions[4])
register('mol mmol:0.001', baseDimensions[5])
register('cd', baseDimensions[6])
register('N kN:1000', [1, 1, -2, 0, 0, 0, 0], true)
register('Pa kPa:1000 MPa:1000000', [1, -1, -2, 0, 0, 0, 0], true)
register('J kJ:1000', [1, 2, -2, 0, 0, 0, 0], true)
register('W kW:1000', [1, 2, -3, 0, 0, 0, 0], true)
register('C', [0, 0, 1, 1, 0, 0, 0], true)
register('V mV:0.001', [1, 2, -3, -1, 0, 0, 0], true)
register('Ω kΩ:1000', [1, 2, -3, -2, 0, 0, 0], true)
register('Hz kHz:1000', [0, 0, -1, 0, 0, 0, 0], true)
register('L:0.001 mL:0.000001', [0, 3, 0, 0, 0, 0, 0])

const superscriptDigits = '⁰¹²³⁴⁵⁶⁷⁸⁹'
const renderExponent = (exponent: number) => String(exponent).replace(/[0-9]/g, (digit) => superscriptDigits[Number(digit)])
const identifiers = /^[\p{L}][\p{L}\p{N}_]*$/u
const numberToken = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
const tokenPattern = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[\p{L}][\p{L}\p{N}_]*|[()+\-*/^]|\S/gu
const maxRows = 160
const maxBlockLength = 16_000
const maxLineLength = 320

class QuantityError extends Error {}

function normalize(text: string) {
  return text.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g, (digits) =>
    '^' + [...digits].map((digit) => digit === '⁺' ? '+' : digit === '⁻' ? '-' : superscriptDigits.indexOf(digit)).join(''),
  ).normalize('NFKC').replace(/\\(?:cdot|times)\b|[·⋅×]/g, '*').replace(/[−–]/g, '-').replace(/÷/g, '/')
}

function combineDimensions(left: Dimensions, right: Dimensions, multiplier: number): Dimensions {
  return left.map((exponent, index) => exponent + multiplier * right[index]) as unknown as Dimensions
}

function safeQuantity(value: number, dimensions: Dimensions): Quantity {
  if (!Number.isFinite(value) || dimensions.some((exponent) => Math.abs(exponent) > 48)) {
    throw new QuantityError('数值或单位指数超出范围。')
  }
  return { value, dimensions }
}

function product(left: Quantity, right: Quantity, operator: '*' | '/'): Quantity {
  if (operator === '/' && right.value === 0) throw new QuantityError('除数不能为零。')
  return operator === '*'
    ? safeQuantity(left.value * right.value, combineDimensions(left.dimensions, right.dimensions, 1))
    : safeQuantity(left.value / right.value, combineDimensions(left.dimensions, right.dimensions, -1))
}

function unitExpression(dimensions: Dimensions): string {
  const named = derivedSymbols.get(dimensions.join(','))
  if (named) return named
  const side = (negative: boolean) => dimensions.flatMap((power, index) => {
    if (power === 0 || (power < 0) !== negative) return []
    return [baseSymbols[index] + (Math.abs(power) > 1 ? renderExponent(Math.abs(power)) : '')]
  })
  const numerator = side(false)
  const denominator = side(true)
  if (!denominator.length) return numerator.join('·')
  const divisor = denominator.length > 1 ? '(' + denominator.join('·') + ')' : denominator[0]
  return (numerator.join('·') || '1') + '/' + divisor
}

function formatQuantity(quantity: Quantity): string {
  const value = String(Number(quantity.value.toPrecision(12)))
  const unit = unitExpression(quantity.dimensions)
  return unit ? value + ' ' + unit : value
}

class Parser {
  private index = 0

  constructor(private readonly tokens: string[], private readonly variables: ReadonlyMap<string, Quantity>) {}

  parse() {
    const value = this.sum()
    if (this.peek()) throw new QuantityError('无法读取「' + this.peek() + '」，请检查运算格式。')
    return value
  }

  private peek(ahead = 0) { return this.tokens[this.index + ahead] ?? '' }
  private take(token: string) {
    if (this.peek() !== token) return false
    this.index++
    return true
  }

  private sum(): Quantity {
    let value = this.terms()
    while (this.peek() === '+' || this.peek() === '-') {
      const operator = this.tokens[this.index++]
      const right = this.terms()
      if (value.dimensions.some((dimension, index) => dimension !== right.dimensions[index])) {
        throw new QuantityError('单位不匹配，不能相加或相减。')
      }
      value = safeQuantity(value.value + (operator === '+' ? right.value : -right.value), value.dimensions)
    }
    return value
  }

  private terms(): Quantity {
    let value = this.signed()
    while (this.peek() === '*' || this.peek() === '/') {
      const operator = this.tokens[this.index++] as '*' | '/'
      value = product(value, this.signed(), operator)
    }
    return value
  }

  private signed(): Quantity {
    if (this.take('+')) return this.signed()
    if (this.take('-')) {
      const { value, dimensions } = this.signed()
      return { value: -value, dimensions }
    }
    return this.power(this.atom())
  }

  private power(base: Quantity): Quantity {
    if (!this.take('^')) return base
    const grouped = this.take('(')
    const sign = this.take('-') ? -1 : 1
    if (sign === 1) this.take('+')
    const exponent = this.tokens[this.index++] ?? ''
    if (!/^\d{1,2}$/.test(exponent) || Number(exponent) > 12 || (grouped && !this.take(')'))) {
      throw new QuantityError('指数需要是 −12 到 12 的整数。')
    }
    const power = Number(exponent) * sign
    if (base.value === 0 && power < 0) throw new QuantityError('除数不能为零。')
    return safeQuantity(base.value ** power, combineDimensions(scalar, base.dimensions, power))
  }

  private atom(): Quantity {
    if (this.take('(')) {
      const value = this.sum()
      if (!this.take(')')) throw new QuantityError('缺少右括号。')
      return value
    }
    const token = this.tokens[this.index++] ?? ''
    if (numberToken.test(token)) {
      const number = safeQuantity(Number(token), scalar)
      const firstUnit = unitSymbols.get(this.peek())
      if (!firstUnit) {
        if (identifiers.test(this.peek()) && !this.variables.has(this.peek())) {
          throw new QuantityError('暂不支持单位「' + this.peek() + '」。')
        }
        return number
      }
      this.index++
      let unit = this.power(firstUnit)
      while (this.peek()) {
        const separator = this.peek()
        const explicitOperator = separator === '*' || separator === '/'
        const next = unitSymbols.get(this.peek(Number(explicitOperator)))
        if (!next) break
        const operator = separator === '/' ? '/' : '*'
        this.index += explicitOperator ? 2 : 1
        unit = product(unit, this.power(next), operator)
      }
      return product(number, unit, '*')
    }
    if (!identifiers.test(token)) throw new QuantityError('请填写有效的数值、变量或运算式。')
    const value = this.variables.get(token)
    if (!value) throw new QuantityError('变量「' + token + '」尚未定义。')
    return value
  }
}

export function calculateQuantities(source: string, variables = new Map<string, Quantity>()): QuantityRow[] {
  if (source.length > maxBlockLength) return [{ line: 1, error: '计算块过长，请拆成多个计算块。' }]
  const lines = source.split(/\r?\n/)
  const rows: QuantityRow[] = []
  for (let index = 0; index < Math.min(lines.length, maxRows); index++) {
    const input = normalize(lines[index]).trim()
    if (!input || input.startsWith('#')) continue
    const line = index + 1
    const assignment = /^([\p{L}][\p{L}\p{N}_]{0,31})\s*=\s*/u.exec(input)
    const name = assignment?.[1]
    const expression = input.slice(assignment?.[0].length ?? 0).replace(/=\s*$/, '').trim()
    try {
      if (input.length > maxLineLength) throw new QuantityError('计算式过长。')
      const result = new Parser(expression.match(tokenPattern) ?? [], variables).parse()
      if (name) variables.set(name, result)
      rows.push({ line, name, result: formatQuantity(result) })
    } catch (error) {
      if (name) variables.delete(name)
      if (!(error instanceof QuantityError)) throw error
      rows.push({ line, name, error: error.message })
    }
  }
  if (lines.length > maxRows) rows.push({ line: maxRows + 1, error: '每个计算块最多 160 行。' })
  return rows
}
