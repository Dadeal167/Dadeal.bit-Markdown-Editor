const initializedWidgets = new WeakSet()
const mathFunctions = {
  abs: Math.abs,
  acos: Math.acos,
  asin: Math.asin,
  atan: Math.atan,
  cos: Math.cos,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  negate: (value) => -value,
  sin: Math.sin,
  sqrt: Math.sqrt,
  tan: Math.tan,
}
const operators = {
  '+': (left, right) => left + right,
  '-': (left, right) => left - right,
  '*': (left, right) => left * right,
  '/': (left, right) => left / right,
  '^': (left, right) => left ** right,
}

function evaluate(instructions, x, parameters) {
  const stack = []
  for (const instruction of instructions) {
    if (typeof instruction === 'number') stack.push(instruction)
    else if (instruction === 'x') stack.push(x)
    else if (Object.hasOwn(parameters, instruction)) stack.push(parameters[instruction])
    else if (Object.hasOwn(mathFunctions, instruction)) stack.push(mathFunctions[instruction](stack.pop()))
    else if (Object.hasOwn(operators, instruction)) {
      const right = stack.pop()
      stack.push(operators[instruction](stack.pop(), right))
    }
  }
  return stack.length === 1 ? stack[0] : NaN
}

function svgElement(svg, name, attributes) {
  const element = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', name)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value))
  svg.append(element)
  return element
}

function tickValues(min, max, count) {
  const raw = (max - min) / count
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 5, 10].find((factor) => factor * magnitude >= raw) ?? 10) * magnitude
  const first = Math.ceil(min / step)
  const last = Math.floor(max / step)
  return Array.from({ length: Math.min(count + 1, last - first + 1) }, (_, offset) => (first + offset) * step)
}

function tickLabel(value) {
  const magnitude = Math.abs(value)
  return value !== 0 && (magnitude >= 100_000 || magnitude < 0.001)
    ? value.toExponential(1)
    : String(Number(value.toPrecision(8)))
}

function setupPlot(widget) {
  const svg = widget.querySelector('svg')
  const sliders = [...widget.querySelectorAll('input[type="range"][data-parameter]')]
  const { x: [minX, maxX], y: [minY, maxY], instructions } = JSON.parse(widget.dataset.handoutPlot)
  const left = 48
  const top = 12
  const width = 492
  const height = 260
  const xPixel = (x) => (x - minX) / (maxX - minX) * width
  const yPixel = (y) => (maxY - y) / (maxY - minY) * height
  const plot = svgElement(svg, 'svg', { x: left, y: top, width, height, overflow: 'hidden' })
  const grid = svgElement(plot, 'g', { class: 'handout-plot__grid', stroke: '#dbe4f3', 'stroke-width': 1, 'aria-hidden': true })
  for (const x of tickValues(minX, maxX, 8)) {
    const pixel = xPixel(x)
    svgElement(grid, 'line', { x1: pixel, y1: 0, x2: pixel, y2: height })
    svgElement(svg, 'text', { class: 'handout-plot__tick', x: left + pixel, y: top + height + 16, 'text-anchor': 'middle', fill: '#3f506a', 'font-size': 13 }).textContent = tickLabel(x)
  }
  for (const y of tickValues(minY, maxY, 6)) {
    const pixel = yPixel(y)
    svgElement(grid, 'line', { x1: 0, y1: pixel, x2: width, y2: pixel })
    svgElement(svg, 'text', { class: 'handout-plot__tick', x: left - 6, y: top + pixel, 'text-anchor': 'end', 'dominant-baseline': 'middle', fill: '#3f506a', 'font-size': 13 }).textContent = tickLabel(y)
  }
  svgElement(plot, 'rect', { class: 'handout-plot__frame', x: 0, y: 0, width, height, fill: 'none', stroke: '#aebcd1' })
  if (minX <= 0 && maxX >= 0) svgElement(plot, 'line', { class: 'handout-plot__axis', x1: xPixel(0), y1: 0, x2: xPixel(0), y2: height, stroke: '#71859f' })
  if (minY <= 0 && maxY >= 0) svgElement(plot, 'line', { class: 'handout-plot__axis', x1: 0, y1: yPixel(0), x2: width, y2: yPixel(0), stroke: '#71859f' })
  const curve = svgElement(plot, 'path', { class: 'handout-plot__curve', fill: 'none', stroke: '#2457b9', 'stroke-width': 2.5, 'stroke-linejoin': 'round' })
  const update = () => {
    const parameters = Object.create(null)
    for (const slider of sliders) {
      const name = slider.dataset.parameter
      parameters[name] = Number(slider.value)
      const output = slider.parentElement.querySelector('output')
      if (output) output.textContent = name + ' = ' + slider.value
    }
    const points = []
    let previous = null
    const sampleCount = 560
    for (let sample = 0; sample <= sampleCount; sample++) {
      const x = minX + (maxX - minX) * sample / sampleCount
      const y = yPixel(evaluate(instructions, x, parameters))
      if (!Number.isFinite(y)) {
        previous = null
        continue
      }
      const connect = previous !== null && Math.abs(previous - y) < height * 1.2
      const boundedY = Math.max(-height * 10, Math.min(height * 11, y))
      points.push((connect ? 'L' : 'M') + xPixel(x).toFixed(2) + ' ' + boundedY.toFixed(2))
      previous = y
    }
    curve.setAttribute('d', points.join(' '))
  }
  update()
  for (const slider of sliders) slider.addEventListener('input', update)
}

export function initializeHandoutWidgets(root) {
  const selector = '.handout-plot[data-handout-plot]'
  const widgets = root.querySelectorAll(selector)
  const candidates = root.matches?.(selector) ? [root, ...widgets] : widgets
  for (const widget of candidates) {
    if (initializedWidgets.has(widget)) continue
    try {
      setupPlot(widget)
      initializedWidgets.add(widget)
    } catch {
      // Keep the rest of the handout usable if a widget's markup has been modified.
    }
  }
}
