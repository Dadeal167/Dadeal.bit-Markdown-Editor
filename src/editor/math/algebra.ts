type Fraction = readonly [numerator: bigint, denominator: bigint]
type Polynomial = Map<string, Fraction>
type Variables = Readonly<Record<string, string | number>>

// Keep interactive checks bounded even for large powers of long sums.
const MAX_LENGTH = 320
const MAX_DEGREE = 24
const MAX_TERMS = 128
const MAX_WORK = 5000
const MAX_COEFFICIENT = 2n ** 512n
const UNSUPPORTED = new Error('Unsupported algebra expression')
const ONE: Fraction = [1n, 1n]
const ZERO: Fraction = [0n, 1n]
const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹'
const GREEK = 'αβγδεζηθικλμνξοπρστυφχψωΓΔΘΛΞΠΣΥΦΨΩ'
const GREEK_NAMES = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega'
const greekCommands = new Map(GREEK_NAMES.split(' ').map((name, index) => [name, GREEK[index]]))
const tokenize = /\\[a-zA-Z]+|\d+(?:\.\d*)?|\.\d+|[A-Za-zα-ωΓΔΘΛΞΠΣΥΦΨΩ]|[+\-*/^()[\]{}_]/gy
const variable = /^[A-Za-zα-ωΓΔΘΛΞΠΣΥΦΨΩ]$/
const plainFunction = /(?<![a-zA-Z\\])(?:sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp|sqrt|abs|det|gcd|lcm|min|max|lim)(?![a-zA-Z])/i
const groupClose: Record<string, string> = { '(': ')', '[': ']', '{': '}' }

function abs(n: bigint): bigint {
  return n < 0n ? -n : n
}

function reduce(numerator: bigint, denominator: bigint): Fraction {
  if (denominator === 0n) throw UNSUPPORTED
  if (numerator === 0n) return ZERO
  let a = abs(numerator)
  let b = abs(denominator)
  while (b !== 0n) [a, b] = [b, a % b]
  const sign = denominator < 0n ? -1n : 1n
  const n = sign * numerator / a
  const d = sign * denominator / a
  if (abs(n) > MAX_COEFFICIENT || d > MAX_COEFFICIENT) throw UNSUPPORTED
  return [n, d]
}

function multiplyFraction([a, b]: Fraction, [c, d]: Fraction): Fraction {
  return reduce(a * c, b * d)
}

function addTerm(result: Polynomial, monomial: string, [a, b]: Fraction) {
  const previous = result.get(monomial)
  const value = previous ? reduce(a * previous[1] + previous[0] * b, b * previous[1]) : [a, b] as const
  if (value[0] === 0n) result.delete(monomial)
  else result.set(monomial, value)
  if (result.size > MAX_TERMS) throw UNSUPPORTED
}

function constant(value: Fraction): Polynomial {
  return value[0] === 0n ? new Map() : new Map([['', value]])
}

function constantTerm(value: Polynomial): Fraction {
  if (value.size === 0) return ZERO
  if (value.size === 1 && value.has('')) return value.get('')!
  throw UNSUPPORTED
}

function normalizeMath(source: string): string {
  const text = source.trim().replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g, (digits) => {
    const converted = [...digits].map((digit) => {
      if (digit === '⁺') return '+'
      if (digit === '⁻') return '-'
      return SUPERSCRIPTS.indexOf(digit)
    })
    return '^{' + converted.join('') + '}'
  }).normalize('NFKC')
  const unwrapped = /^(?:\$\$([\s\S]*)\$\$|\$([\s\S]*)\$|\\\(([\s\S]*)\\\)|\\\[([\s\S]*)\\\])$/.exec(text)
  return (unwrapped ? unwrapped.slice(1).find((group) => group !== undefined)! : text)
    .replace(/\\(?:left|right|[bB]igg?[lr]?)(?=\s*[()[\]{}])/g, '')
    .replace(/\\(?:cdot|times)(?![a-zA-Z])|[×·⋅]/g, '*')
    .replace(/\\div(?![a-zA-Z])|÷/g, '/')
    .replace(/\\[,;:! ]|\\(?:quad|qquad)(?![a-zA-Z])/g, ' ')
    .replace(/[−–]/g, '-')
}

function tokensOf(source: string): string[] {
  const text = normalizeMath(source)
  if (plainFunction.test(text)) throw UNSUPPORTED
  const tokens: string[] = []
  let cursor = 0
  while (cursor < text.length) {
    if (/\s/.test(text[cursor])) {
      cursor++
      continue
    }
    tokenize.lastIndex = cursor
    const match = tokenize.exec(text)
    if (!match) throw UNSUPPORTED
    const token = match[0]
    tokens.push(token[0] === '\\' ? greekCommands.get(token.slice(1)) ?? token : token)
    cursor += token.length
  }
  return tokens
}

class PolynomialParser {
  private index = 0
  private work = 0
  private readonly assignments = new Map<string, Fraction>()

  constructor(private readonly tokens: readonly string[], private readonly variables?: Variables) {}

  parse(): Polynomial {
    const value = this.sum()
    if (this.index !== this.tokens.length) throw UNSUPPORTED
    return value
  }

  private peek(): string {
    return this.tokens[this.index] ?? ''
  }

  private take(token: string) {
    if (this.peek() !== token) return false
    this.index++
    return true
  }

  private expect(token: string) {
    if (!this.take(token)) throw UNSUPPORTED
  }

  private sum(): Polynomial {
    const result = this.product()
    while (this.peek() === '+' || this.peek() === '-') {
      const negative = this.take('-')
      if (!negative) this.expect('+')
      for (const [monomial, [n, d]] of this.product()) {
        addTerm(result, monomial, [negative ? -n : n, d])
      }
    }
    return result
  }

  private product(): Polynomial {
    let result = this.signedPower()
    let divided = false
    for (;;) {
      if (this.take('*')) {
        result = this.multiply(result, this.signedPower())
        divided = false
      } else if (this.take('/')) {
        result = this.divide(result, this.signedPower())
        divided = true
      } else if (this.startsImplicitFactor()) {
        // Slash followed by juxtaposition has ambiguous grouping.
        if (divided) throw UNSUPPORTED
        result = this.multiply(result, this.power())
      } else {
        return result
      }
    }
  }

  private startsImplicitFactor() {
    const token = this.peek()
    return variable.test(token) || token in groupClose || /^\\[dt]?frac$/.test(token)
  }

  private signedPower(): Polynomial {
    if (this.take('+')) return this.signedPower()
    if (!this.take('-')) return this.power()
    const value = this.signedPower()
    for (const [monomial, [n, d]] of value) value.set(monomial, [-n, d])
    return value
  }

  private power(): Polynomial {
    const mayBeFunction = variable.test(this.peek())
    let base = this.atom()
    if (!this.take('^')) {
      if (mayBeFunction && this.peek() in groupClose) throw UNSUPPORTED
      return base
    }
    let exponent: Fraction
    if (this.peek() in groupClose) {
      exponent = constantTerm(this.group())
    } else {
      const token = this.peek()
      // Unbraced TeX powers use a single token, so require braces for
      // multi-digit or compound exponents.
      if (!/^\d$/.test(token)) throw UNSUPPORTED
      this.index++
      exponent = [BigInt(token), 1n]
    }
    const [n, d] = exponent
    // A symbolic denominator may change the expression's domain.
    if (d !== 1n || abs(n) > MAX_DEGREE) throw UNSUPPORTED
    if (mayBeFunction && this.peek() in groupClose) throw UNSUPPORTED
    if (n === 0n && constantTerm(base)[0] === 0n) throw UNSUPPORTED
    if (n < 0n) base = this.divide(constant(ONE), base)

    let result = constant(ONE)
    for (let remaining = abs(n); remaining > 0n; remaining /= 2n) {
      if (remaining % 2n === 1n) result = this.multiply(result, base)
      if (remaining > 1n) base = this.multiply(base, base)
    }
    return result
  }

  private atom(): Polynomial {
    const token = this.peek()
    if (token in groupClose) return this.group()
    this.index++
    if (variable.test(token)) {
      // Subscripted names remain distinct from juxtaposition and exponents.
      const name = this.take('_') ? this.subscript(token) : token
      if (this.variables) {
        let assignment = this.assignments.get(name)
        if (!assignment) {
          if (!Object.hasOwn(this.variables, name)) throw UNSUPPORTED
          const value = String(this.variables[name])
          if (value.length > MAX_LENGTH) throw UNSUPPORTED
          assignment = constantTerm(new PolynomialParser(tokensOf(value)).parse())
          this.assignments.set(name, assignment)
        }
        return constant(assignment)
      }
      return new Map([[name, ONE]])
    }
    if (/^\d|^\./.test(token)) {
      const [digits, decimals = ''] = token.split('.')
      if (token.length > 32) throw UNSUPPORTED
      return constant(reduce(BigInt(digits + decimals), 10n ** BigInt(decimals.length)))
    }
    if (/^\\[dt]?frac$/.test(token)) return this.divide(this.group('{'), this.group('{'))
    throw UNSUPPORTED
  }

  private subscript(name: string) {
    const grouped = this.take('{')
    let label = this.peek()
    if (!variable.test(label) && !/^\d+$/.test(label)) throw UNSUPPORTED
    if (!grouped && label.length !== 1) throw UNSUPPORTED
    this.index++
    if (grouped) {
      while (variable.test(this.peek()) || /^\d+$/.test(this.peek())) label += this.tokens[this.index++]
      this.expect('}')
    }
    return name + '_' + label
  }

  private group(open = this.peek()): Polynomial {
    this.expect(open)
    const value = this.sum()
    this.expect(groupClose[open])
    return value
  }

  private divide(value: Polynomial, divisor: Polynomial): Polynomial {
    const [n, d] = constantTerm(divisor)
    const inverse = reduce(d, n)
    for (const [monomial, coefficient] of value) {
      value.set(monomial, multiplyFraction(coefficient, inverse))
    }
    return value
  }

  private multiply(left: Polynomial, right: Polynomial): Polynomial {
    this.work += left.size * right.size
    if (this.work > MAX_WORK) throw UNSUPPORTED
    const result: Polynomial = new Map()
    for (const [la, a] of left) {
      for (const [rb, b] of right) {
        const variables = [la, rb].filter(Boolean).join(',').split(',')
        if (variables.length > MAX_DEGREE) throw UNSUPPORTED
        addTerm(result, variables.sort().join(','), multiplyFraction(a, b))
      }
    }
    return result
  }
}

/** Canonical form for bounded polynomials with exact rational coefficients. */
export function getAlgebraExpressionKey(source: string): string | null {
  if (!source.trim() || source.length > MAX_LENGTH) return null
  try {
    const value = new PolynomialParser(tokensOf(source)).parse()
    return Array.from(value.keys()).sort().map((term) => {
      const [n, d] = value.get(term)!
      return term + ':' + n + '/' + d
    }).join(';')
  } catch (error) {
    if (error !== UNSUPPORTED) throw error
    return null
  }
}

export function compareAlgebraExpressions(first: string, second: string): 'equivalent' | 'different' | 'unsupported' {
  const left = getAlgebraExpressionKey(first)
  const right = getAlgebraExpressionKey(second)
  if (left === null || right === null) return 'unsupported'
  return left === right ? 'equivalent' : 'different'
}

/** Evaluate an exact number with explicitly assigned variables. */
export function evaluateAlgebraExpression(source: string, variables: Variables = {}): { numerator: bigint; denominator: bigint } | null {
  if (!source.trim() || source.length > MAX_LENGTH) return null
  try {
    const [numerator, denominator] = constantTerm(new PolynomialParser(tokensOf(source), variables).parse())
    return { numerator, denominator }
  } catch (error) {
    if (error !== UNSUPPORTED) throw error
    return null
  }
}
