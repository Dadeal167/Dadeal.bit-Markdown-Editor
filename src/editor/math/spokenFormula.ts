const identifier = /^[a-z]$/i
const number = /^-?(?:\d{1,8}(?:\.\d{1,6})?|零|〇|一|二|两|三|四|五|六|七|八|九|十)$/

function atom(value: string): string | null {
  if (identifier.test(value)) return value
  if (number.test(value)) {
    const index = '零一二三四五六七八九十'.indexOf(value)
    return index >= 0 ? String(index) : value === '两' ? '2' : value === '〇' ? '0' : value
  }
  return value === '无穷' || value === '无穷大' ? '\\infty'
    : value === '负无穷' || value === '负无穷大' ? '-\\infty'
      : value === '圆周率' || value === 'π' ? '\\pi' : null
}

function term(value: string): string | null {
  const simple = atom(value)
  if (simple) return simple
  const power = /^(.+?)(?:的)?(平方|立方)$/.exec(value)
  if (!power) return null
  const base = atom(power[1])
  if (!base) return null
  return (/^-/.test(base) ? '(' + base + ')' : base) + (power[2] === '平方' ? '^2' : '^3')
}

function expression(value: string): string | null {
  const simple = term(value)
  if (simple) return simple
  const pieces = value.split(/(加上?|减去?|乘以?|除以)/)
  const operators: Record<string, string> = { 加: '+', 加上: '+', 减: '-', 减去: '-', 乘: '\\cdot', 乘以: '\\cdot', 除以: '\\div' }
  if (pieces.length < 3) return null
  const rendered = pieces.map((piece, index) => index % 2 ? operators[piece] : term(piece))
  return rendered.every(Boolean) ? rendered.join(' ') : null
}

export function spokenFormula(value: string): string | null {
  if (value.length > 140 || !/[\u3400-\u9fff]/.test(value)) return null
  const text = value.normalize('NFKC').replace(/\s+/g, '').replace(/[。；;]+$/, '')
  const integral = /^从(.+?)到(.+?)对(.+?)(?:关于([a-z]))?积分$/i.exec(text)
  if (integral) {
    const lower = atom(integral[1])
    const upper = atom(integral[2])
    const body = expression(integral[3])
    const variables = new Set(integral[3].match(/[a-z]/gi) ?? [])
    const variable = integral[4] ?? (variables.size === 1 ? variables.values().next().value : undefined)
    return lower && upper && body && variable ? '\\int_{' + lower + '}^{' + upper + '} ' + body + ' \\, d' + variable : null
  }
  const tendency = /^([a-z])趋[于向](.+)$/i.exec(text)
  if (tendency) {
    const target = atom(tendency[2])
    return target ? tendency[1] + ' \\to ' + target : null
  }
  const fraction = /^(.+?)分之(.+)$/.exec(text)
  if (fraction) {
    const bottom = expression(fraction[1])
    const top = expression(fraction[2])
    return bottom && top ? '\\frac{' + top + '}{' + bottom + '}' : null
  }
  const root = /^(?:根号下?|平方根)(.+)$/.exec(text)
  if (root) {
    const inside = expression(root[1])
    return inside ? '\\sqrt{' + inside + '}' : null
  }
  return expression(text)
}
