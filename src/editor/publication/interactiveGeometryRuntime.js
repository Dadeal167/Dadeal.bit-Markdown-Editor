const geometrySelector = 'img[data-handout-geometry]'
const geometryInitialized = new WeakSet()
const geometryWidth = 640
const geometryHeight = 360
const geometryHex = /^#[0-9a-f]{6}$/i
const geometryTypes = new Map([
  ['point', [0, 0]], ['midpoint', [2, 2]], ['segment', [2, 2]], ['line', [2, 2]],
  ['ray', [2, 2]], ['vector', [2, 2]], ['fixedSegment', [1, 1]], ['polygon', [3, 80]],
  ['polyline', [2, 80]], ['triangle', [3, 3]], ['rectangle', [2, 2]], ['circle', [2, 2]],
  ['radiusCircle', [1, 1]], ['circumcircle', [3, 3]], ['perpendicular', [2, 2]], ['parallel', [2, 2]],
  ['perpendicularBisector', [2, 2]], ['angleBisector', [3, 3]], ['text', [1, 1]],
])
const geometryPoint = (x, y) => ({ x, y })
const geometryAdd = (a, b) => geometryPoint(a.x + b.x, a.y + b.y)
const geometrySubtract = (a, b) => geometryPoint(a.x - b.x, a.y - b.y)
const geometryScale = (a, factor) => geometryPoint(a.x * factor, a.y * factor)
const geometryLength = (a) => Math.hypot(a.x, a.y)
const geometryMiddle = (a, b) => geometryScale(geometryAdd(a, b), .5)
const geometryPerpendicular = (a) => geometryPoint(-a.y, a.x)
const geometryNormalized = (a) => geometryLength(a) > 1e-10 ? geometryScale(a, 1 / geometryLength(a)) : null
const geometryBounded = (value) => Number.isFinite(value) && Math.abs(value) <= 1_000_000

/** Extract only declarative data needed by the offline renderer. */
export function handoutGeometryData(snapshot) {
  if (typeof snapshot !== 'string' || snapshot.length > 256 * 1024) return null
  let state
  try { state = JSON.parse(snapshot) } catch { return null }
  if (state?.version !== 1 || !Array.isArray(state.objects) || state.objects.length > 240) return null
  const original = new Map()
  for (const item of state.objects) {
    if (!item || !Number.isSafeInteger(item.id) || item.id < 1 || original.has(item.id)) return null
    if (item.hidden !== undefined && typeof item.hidden !== 'boolean') return null
    if (item.refs !== undefined && (!Array.isArray(item.refs) || item.refs.length > 80 ||
      item.refs.some((ref) => !original.has(ref)))) return null
    original.set(item.id, item)
  }

  // A hidden object can still define a visible construction. Retain its full dependency chain.
  const required = new Set()
  function add(id) {
    if (required.has(id)) return
    required.add(id)
    for (const ref of original.get(id).refs ?? []) add(ref)
  }
  for (const item of original.values()) if (!item.hidden) add(item.id)

  const objects = []
  const kinds = new Map()
  for (const item of original.values()) {
    if (!required.has(item.id)) continue
    const rule = geometryTypes.get(item.kind)
    const refs = item.refs ?? []
    if (!rule || refs.length < rule[0] || refs.length > rule[1]) return null
    const point = item.kind === 'point'
    const needsValue = item.kind === 'radiusCircle' || item.kind === 'fixedSegment'
    if (point && (!geometryBounded(item.x) || !geometryBounded(item.y))) return null
    if (needsValue && (!geometryBounded(item.value) || item.value <= 0)) return null
    const parallel = item.kind === 'parallel' || item.kind === 'perpendicular'
    if (refs.some((ref, index) => {
      const kind = kinds.get(ref)
      return parallel && index === 1
        ? !['linear', 'segment', 'line', 'ray', 'vector'].includes(kind)
        : kind !== 'point'
    })) return null
    kinds.set(item.id, ['fixedSegment', 'perpendicular', 'parallel', 'perpendicularBisector', 'angleBisector'].includes(item.kind)
      ? 'linear'
      : item.kind === 'midpoint' ? 'point' : item.kind)
    objects.push({
      id: item.id, kind: item.kind, refs,
      color: typeof item.color === 'string' && geometryHex.test(item.color) ? item.color : '#245cb0',
      name: typeof item.name === 'string' ? item.name.slice(0, 40) : '',
      hidden: item.hidden === true, label: item.label !== false,
      ...(point ? { x: item.x, y: item.y } : {}),
      ...(needsValue ? { value: item.value } : {}),
      ...(item.kind === 'text' && typeof item.text === 'string' ? { text: item.text.slice(0, 90) } : {}),
    })
  }
  if (!objects.some((item) => item.kind === 'point' && !item.hidden)) return null
  const options = state.options
  return {
    version: 1,
    objects,
    options: {
      axesColor: typeof options?.axesColor === 'string' && geometryHex.test(options.axesColor) ? options.axesColor : '#526a87',
      gridColor: typeof options?.gridColor === 'string' && geometryHex.test(options.gridColor) ? options.gridColor : '#d3dfed',
      background: typeof options?.background === 'string' && geometryHex.test(options.background) ? options.background : '#fcfdff',
      grid: options?.grid !== 'off' && options?.grid !== false,
      axisX: options?.axisX !== false, axisY: options?.axisY !== false, labels: options?.labels !== false,
    },
  }
}

function handoutGeometryShapes(objects, locations) {
  const shapes = new Map()
  for (const item of objects) {
    const refs = item.refs.map((reference) => shapes.get(reference))
    if (refs.some((shape) => !shape)) continue
    const [a, b, c] = refs.map((shape) => shape.position)
    const point = (position) => ({ position, type: 'point' })
    const line = (start, end, span = 'line') => ({ start, end, span, type: 'line' })
    let result
    switch (item.kind) {
      case 'point': result = point(locations.get(item.id)); break
      case 'midpoint': result = point(geometryMiddle(a, b)); break
      case 'segment': case 'line': case 'ray': case 'vector': result = line(a, b, item.kind); break
      case 'fixedSegment': result = line(a, geometryAdd(a, geometryPoint(item.value, 0)), 'segment'); break
      case 'parallel': case 'perpendicular': {
        const reference = refs[1]
        const delta = geometrySubtract(reference.end, reference.start)
        const direction = item.kind === 'parallel' ? delta : geometryPerpendicular(delta)
        result = line(a, geometryAdd(a, direction))
        break
      }
      case 'perpendicularBisector': {
        const center = geometryMiddle(a, b)
        result = line(center, geometryAdd(center, geometryPerpendicular(geometrySubtract(b, a))))
        break
      }
      case 'angleBisector': {
        const first = geometryNormalized(geometrySubtract(a, b))
        const second = geometryNormalized(geometrySubtract(c, b))
        if (first && second) {
          const direction = geometryNormalized(geometryAdd(first, second)) ?? geometryPerpendicular(first)
          result = line(b, geometryAdd(b, direction), 'ray')
        }
        break
      }
      case 'rectangle':
        result = { type: 'path', points: [a, geometryPoint(b.x, a.y), b, geometryPoint(a.x, b.y)], closed: true }
        break
      case 'polygon': case 'polyline': case 'triangle':
        result = { type: 'path', points: refs.map((shape) => shape.position), closed: item.kind !== 'polyline' }
        break
      case 'circle': case 'radiusCircle':
        result = { type: 'circle', center: a, radius: item.kind === 'circle' ? geometryLength(geometrySubtract(b, a)) : item.value }
        break
      case 'circumcircle': {
        const u = geometrySubtract(b, a)
        const v = geometrySubtract(c, a)
        const determinant = 2 * (u.x * v.y - u.y * v.x)
        if (Math.abs(determinant) > 1e-10) {
          const lu = u.x ** 2 + u.y ** 2
          const lv = v.x ** 2 + v.y ** 2
          const relative = geometryPoint((lu * v.y - lv * u.y) / determinant, (u.x * lv - v.x * lu) / determinant)
          const radius = geometryLength(relative)
          if (geometryBounded(radius)) result = { type: 'circle', center: geometryAdd(a, relative), radius }
        }
        break
      }
      case 'text': result = { type: 'label', position: a, text: item.text }; break
    }
    if (result) shapes.set(item.id, result)
  }
  return shapes
}

function handoutGeometryFrame(objects, shapes) {
  const points = []
  for (const item of objects) {
    const shape = shapes.get(item.id)
    if (!shape || item.hidden) continue
    if (shape.position) points.push(shape.position)
    if (shape.type === 'line') points.push(shape.start, shape.end)
    if (shape.type === 'path') points.push(...shape.points)
    if (shape.type === 'circle') {
      const edge = geometryPoint(shape.radius, shape.radius)
      points.push(geometrySubtract(shape.center, edge), geometryAdd(shape.center, edge))
    }
  }
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  const left = Math.min(...xs), right = Math.max(...xs)
  const bottom = Math.min(...ys), top = Math.max(...ys)
  const zoom = Math.min(100, (geometryWidth - 112) / Math.max(right - left, 1), (geometryHeight - 90) / Math.max(top - bottom, 1))
  return { x: (left + right) / 2, y: (bottom + top) / 2, zoom }
}

function geometryCaption(name, point) {
  const round = (number) => Number(number.toPrecision(5))
  return name + ' (' + round(point.x) + ', ' + round(point.y) + ')'
}

function prepareHandoutGeometryImage(image) {
  const data = handoutGeometryData(image.dataset.handoutGeometry)
  if (!data) return
  const { objects, options } = data
  const doc = image.ownerDocument
  const canvas = doc.createElement('canvas')
  canvas.width = geometryWidth * 2
  canvas.height = geometryHeight * 2
  canvas.setAttribute('aria-label', image.alt || '互动坐标图')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(2, 2)
  const figure = doc.createElement('span')
  figure.className = 'handout-geometry'
  const surface = doc.createElement('span')
  surface.className = 'handout-geometry-surface'
  const operation = doc.createElement('span')
  operation.className = 'handout-geometry-controls'
  const clear = doc.createElement('button')
  clear.type = 'button'
  clear.textContent = '复位'
  const instructions = doc.createElement('span')
  instructions.textContent = '拖动自由点，或聚焦后用方向键移动。'
  const status = doc.createElement('output')
  status.className = 'handout-geometry-status'
  operation.append(instructions, clear, status)
  surface.append(canvas)
  figure.append(surface, operation)
  const positions = new Map(objects.filter(({ kind }) => kind === 'point').map(({ id, x, y }) => [id, geometryPoint(x, y)]))
  let current = new Map(positions)
  const frame = handoutGeometryFrame(objects, handoutGeometryShapes(objects, current))
  const screen = (p) => geometryPoint(geometryWidth / 2 + (p.x - frame.x) * frame.zoom,
    geometryHeight / 2 - (p.y - frame.y) * frame.zoom)
  const world = (p) => geometryPoint(frame.x + (p.x - geometryWidth / 2) / frame.zoom,
    frame.y - (p.y - geometryHeight / 2) / frame.zoom)
  const controls = new Map()
  const paintOrder = [...objects.filter(({ kind }) => kind !== 'point' && kind !== 'midpoint'),
    ...objects.filter(({ kind }) => kind === 'point' || kind === 'midpoint')]

  function stroke(a, b) {
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }

  function paintGrid() {
    ctx.fillStyle = options.background
    ctx.fillRect(0, 0, geometryWidth, geometryHeight)
    const origin = screen(geometryPoint(0, 0))
    ctx.lineWidth = 1
    const unit = 10 ** Math.floor(Math.log10(50 / frame.zoom))
    const scale = [1, 2, 5, 10].find((value) => value * unit * frame.zoom >= 42) ?? 10
    const step = unit * scale * frame.zoom
    if (options.grid) {
      ctx.strokeStyle = options.gridColor
      for (let x = origin.x % step; x <= geometryWidth; x += step) stroke(geometryPoint(x, 0), geometryPoint(x, geometryHeight))
      for (let y = origin.y % step; y <= geometryHeight; y += step) stroke(geometryPoint(0, y), geometryPoint(geometryWidth, y))
    }
    ctx.strokeStyle = options.axesColor
    ctx.fillStyle = options.axesColor
    if (options.axisX && origin.y >= 0 && origin.y < geometryHeight) {
      stroke(geometryPoint(0, origin.y), geometryPoint(geometryWidth, origin.y))
      ctx.fillText('x', geometryWidth - 14, Math.max(13, origin.y - 6))
    }
    if (options.axisY && origin.x >= 0 && origin.x < geometryWidth) {
      stroke(geometryPoint(origin.x, 0), geometryPoint(origin.x, geometryHeight))
      ctx.fillText('y', Math.min(geometryWidth - 14, origin.x + 6), 13)
    }
  }

  function paint() {
    ctx.font = '13px system-ui, sans-serif'
    paintGrid()
    const shapes = handoutGeometryShapes(objects, current)
    for (const item of paintOrder) {
      const shape = shapes.get(item.id)
      if (item.hidden || !shape) continue
      ctx.strokeStyle = item.color
      ctx.fillStyle = item.color
      ctx.lineWidth = 2
      if (shape.type === 'point') {
        const at = screen(shape.position)
        ctx.beginPath()
        ctx.arc(at.x, at.y, item.kind === 'point' ? 5 : 3.5, 0, Math.PI * 2)
        ctx.fill()
        if (options.labels && item.label && item.name) ctx.fillText(item.name, at.x + 8, at.y - 8)
        const button = controls.get(item.id)
        if (button) {
          button.style.left = (at.x / geometryWidth * 100) + '%'
          button.style.top = (at.y / geometryHeight * 100) + '%'
          button.setAttribute('aria-label', geometryCaption(button.dataset.pointName, shape.position))
        }
      } else if (shape.type === 'line') {
        const delta = geometrySubtract(shape.end, shape.start)
        const direction = geometryNormalized(delta)
        if (!direction) continue
        const first = shape.span === 'line' ? geometrySubtract(shape.start, geometryScale(direction, 1600 / frame.zoom)) : shape.start
        const end = shape.span === 'line' || shape.span === 'ray'
          ? geometryAdd(shape.start, geometryScale(direction, 1600 / frame.zoom)) : shape.end
        stroke(screen(first), screen(end))
        if (shape.span === 'vector') {
          const wing = geometryScale(direction, 11 / frame.zoom)
          const side = geometryScale(geometryPerpendicular(wing), .45)
          const tip = screen(end)
          stroke(tip, screen(geometryAdd(geometrySubtract(end, wing), side)))
          stroke(tip, screen(geometrySubtract(geometrySubtract(end, wing), side)))
        }
      } else if (shape.type === 'path') {
        ctx.beginPath()
        const first = screen(shape.points[0])
        ctx.moveTo(first.x, first.y)
        for (const p of shape.points.slice(1)) {
          const at = screen(p)
          ctx.lineTo(at.x, at.y)
        }
        if (shape.closed) {
          ctx.closePath()
          ctx.globalAlpha = .12
          ctx.fill()
          ctx.globalAlpha = 1
        }
        ctx.stroke()
      } else if (shape.type === 'circle') {
        const center = screen(shape.center)
        ctx.beginPath()
        ctx.arc(center.x, center.y, shape.radius * frame.zoom, 0, Math.PI * 2)
        ctx.stroke()
      } else if (shape.text) {
        const at = screen(shape.position)
        ctx.fillText(shape.text, at.x + 8, at.y - 8)
      }
    }
  }

  function move(id, x, y) {
    const clamped = geometryPoint(Math.max(12, Math.min(geometryWidth - 12, x)),
      Math.max(12, Math.min(geometryHeight - 12, y)))
    const at = world(clamped)
    current.set(id, at)
    paint()
    status.value = geometryCaption(controls.get(id).dataset.pointName, at)
  }

  for (const item of objects) {
    if (item.kind !== 'point' || item.hidden) continue
    const button = doc.createElement('button')
    button.type = 'button'
    button.className = 'handout-geometry-point'
    button.dataset.pointName = item.name || '自由点 ' + item.id
    controls.set(item.id, button)
    surface.append(button)
    let active = null
    function relativePointer(event) {
      const bounds = surface.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return null
      return geometryPoint((event.clientX - bounds.left) / bounds.width * geometryWidth,
        (event.clientY - bounds.top) / bounds.height * geometryHeight)
    }
    button.addEventListener('pointerdown', (event) => {
      const pointer = relativePointer(event)
      if (active !== null || event.button !== 0 || !pointer) return
      button.setPointerCapture(event.pointerId)
      active = { id: event.pointerId, offset: geometrySubtract(screen(current.get(item.id)), pointer) }
    })
    button.addEventListener('pointermove', (event) => {
      if (active?.id !== event.pointerId) return
      const pointer = relativePointer(event)
      if (pointer) move(item.id, pointer.x + active.offset.x, pointer.y + active.offset.y)
    })
    button.addEventListener('lostpointercapture', () => { active = null })
    button.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 20 : 4
      const delta = { ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step] }[event.key]
      if (!delta || !Array.isArray(delta)) return
      event.preventDefault()
      event.stopPropagation()
      const point = screen(current.get(item.id))
      move(item.id, point.x + delta[0], point.y + delta[1])
    })
  }
  clear.addEventListener('click', () => {
    current = new Map(positions)
    paint()
    status.value = '已复位'
  })
  paint()
  image.before(figure)
  image.hidden = true
}

export function initializeHandoutGeometry(root) {
  const images = [...root.querySelectorAll(geometrySelector)]
  for (const image of images) {
    if (geometryInitialized.has(image)) continue
    geometryInitialized.add(image)
    prepareHandoutGeometryImage(image)
  }
}
