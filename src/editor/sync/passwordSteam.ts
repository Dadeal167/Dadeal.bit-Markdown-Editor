type Point = { x: number; y: number };

/** Steam is kept on a grid of 2px cells (1 is fogged, 0 is clear). */
const CELL = 2;
/** The wipe: a fingertip's radius. */
const WIPE = 14;
/** How the steam comes back: how long the glass stays clear first (ms), and steam regained per ms at an average spot (blotchy: some spots fog up about twice as fast as others). */
const HOLD = 300, BACK = 1 / 1000;
/** How far the vapour drifts each way, in px. */
const SWAY = 46;
const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const ease = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), u = ease(x - xi), v = ease(y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x: number, y: number) => .6 * noise(x, y) + .3 * noise(x * 2.1, y * 2.1) + .1 * noise(x * 4.3, y * 4.3);
const step = (a: number, b: number, v: number) => ease(Math.min(1, Math.max(0, (v - a) / (b - a))));

/** There is no plaintext mirror in the DOM. Only a wiped patch can show real characters. */
function startSteam(field: HTMLInputElement, canvas: HTMLCanvasElement, W: number, H: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const style = getComputedStyle(field)
  const clear = style.backgroundColor
  const ink = style.color
  const dark = document.documentElement.dataset.theme === 'dark'
  const wisps = dark ? [.3, .2] : [.85, .55]
  const DPR = Math.max(1, Math.min(2, window.devicePixelRatio || 1))
  canvas.width = Math.ceil(W * DPR)
  canvas.height = Math.ceil(H * DPR)
  ctx.scale(DPR, DPR)
  const gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL);
  const fog = new Float32Array(gw * gh).fill(1);
  const pace = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) pace[y * gw + x] = .35 + 1.3 * fbm(x * .07, y * .11);

  const layer = () => {
    const c = document.createElement("canvas");
    c.width = W * DPR; c.height = H * DPR;
    const x = c.getContext("2d")!;
    x.scale(DPR, DPR);
    return [c, x] as const;
  };
  const [held, hx] = layer()
  const [dots, dx] = layer()
  const mask = document.createElement("canvas");
  mask.width = gw; mask.height = gh;
  const mx = mask.getContext("2d")!;
  const img = mx.createImageData(gw, gh);

  // Steam is not even: soft clouds of it, thicker in some places than others.
  // The vapour: soft white wisps, stretched sideways, on a sheet a little larger than the glass so it can drift.
  // Drawn once at a third of the size and scaled up, which keeps it soft.
  const VW = W + 2 * SWAY, VH = H + 24;
  const vapour = document.createElement("canvas");
  vapour.width = Math.ceil(VW / 3); vapour.height = Math.ceil(VH / 3);
  {
    const vx = vapour.getContext("2d")!, data = vx.createImageData(vapour.width, vapour.height), seed = Math.random() * 100;
    for (let y = 0; y < vapour.height; y++) for (let x = 0; x < vapour.width; x++) {
      const n = fbm(x * .085 + seed, y * .2 + seed), i = (y * vapour.width + x) * 4;
      data.data[i] = data.data[i + 1] = data.data[i + 2] = 255;
      data.data[i + 3] = 255 * .62 * step(.32, .78, n);
    }
    vx.putImageData(data, 0, 0);
  }
  const born = performance.now();

  const left = parseFloat(style.paddingLeft)
  const baseline = H / 2 + 1
  for (const target of [dx, hx]) {
    target.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
    target.letterSpacing = style.letterSpacing
    target.textBaseline = 'middle'
  }
  let blinkFrom = born
  const resetBlink = () => { blinkFrom = performance.now() }
  const drawText = (target: CanvasRenderingContext2D, text: string, caret: number) => {
    const x = left - field.scrollLeft
    target.fillStyle = ink
    target.fillText(text, x, baseline)
    if (caret >= 0) target.fillRect(x + target.measureText(text.slice(0, caret)).width - .75, baseline - 10, 1.5, 20)
  }

  /** One step of the finger: clears a soft round spot, fully in the middle, feathered at the rim. One pass is enough. */
  const rub = (p: Point, radius: number) => {
    const x0 = Math.max(0, Math.floor((p.x - radius) / CELL)), x1 = Math.min(gw - 1, Math.ceil((p.x + radius) / CELL));
    const y0 = Math.max(0, Math.floor((p.y - radius) / CELL)), y1 = Math.min(gh - 1, Math.ceil((p.y + radius) / CELL));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = Math.hypot((x + .5) * CELL - p.x, (y + .5) * CELL - p.y);
      if (d >= radius) continue;
      const i = y * gw + x;
      fog[i] = Math.min(fog[i], step(radius * .45, radius, d));
    }
  };

  let last: Point | null = null, wiped = -Infinity
  const move = (event: PointerEvent) => {
    const r = field.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const k = W / r.width;
    const p = { x: (event.clientX - r.left) * k, y: (event.clientY - r.top) * k };
    const from = last ?? p, len = Math.hypot(p.x - from.x, p.y - from.y);
    last = p; wiped = performance.now();
    const n = Math.max(1, Math.ceil(len / 2));
    for (let s = 1; s <= n; s++) rub({ x: from.x + (p.x - from.x) * s / n, y: from.y + (p.y - from.y) * s / n }, WIPE);
  };
  const leave = () => { last = null }
  const events = ['focus', 'input', 'select', 'keydown', 'pointerdown']
  for (const name of events) field.addEventListener(name, resetBlink)
  field.addEventListener('pointermove', move)
  field.addEventListener('pointerenter', move)
  field.addEventListener('pointerleave', leave)
  field.addEventListener('pointercancel', leave)

  let frame = 0, prev = 0, masked = ''
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick)
    // The drifting layers need only 30fps. Skip mask processing entirely when the glass is fogged.
    if (now - prev < 32 && prev > wiped) return
    const dt = Math.max(0, now - Math.max(prev, wiped + HOLD))
    prev = now
    const caret = document.activeElement === field && field.selectionStart === field.selectionEnd &&
      (now - blinkFrom) % 1060 < 530 ? field.selectionStart ?? 0 : -1
    ctx.fillStyle = clear
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = dark ? 'rgb(255 255 255 / .07)' : 'rgb(255 255 255 / .42)'
    ctx.fillRect(0, 0, W, H)
    const turn = ((now - born) / 10000) * Math.PI * 2;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.globalAlpha = wisps[0];
    ctx.drawImage(vapour, -SWAY + SWAY * Math.sin(turn), -12 + 5 * Math.sin(2 * turn + 1), VW, VH);
    ctx.globalAlpha = wisps[1];
    ctx.drawImage(vapour, -SWAY - SWAY * Math.sin(turn + 1.9), -12 - 6 * Math.sin(turn + .7), VW, VH);
    ctx.globalAlpha = 1
    // Cache only bullets and the caret. Never cache the password itself.
    const key = [field.value.length, field.scrollLeft, caret].join('/')
    if (key !== masked) {
      masked = key
      dx.clearRect(0, 0, W, H)
      dx.globalAlpha = .65
      dx.filter = 'blur(1px)'
      drawText(dx, '•'.repeat(field.value.length), caret)
    }
    ctx.drawImage(dots, 0, 0, W, H)
    if (wiped === -Infinity) return

    let visible = false
    for (let i = 0; i < fog.length; i++) {
      fog[i] = Math.min(1, fog[i] + pace[i] * BACK * dt)
      if (fog[i] < 1) visible = true
      img.data[i * 4 + 3] = (1 - fog[i]) * 255
    }
    if (!visible) { wiped = -Infinity; return }
    mx.putImageData(img, 0, 0)
    hx.globalCompositeOperation = 'copy'
    hx.drawImage(mask, 0, 0, W, H)
    hx.globalCompositeOperation = 'source-in'
    hx.fillStyle = clear
    hx.fillRect(0, 0, W, H)
    hx.globalCompositeOperation = 'source-atop'
    drawText(hx, field.value, caret)
    ctx.drawImage(held, 0, 0, W, H)
    hx.clearRect(0, 0, W, H)
  }
  tick(born)
  return () => {
    cancelAnimationFrame(frame)
    for (const name of events) field.removeEventListener(name, resetBlink)
    field.removeEventListener('pointermove', move)
    field.removeEventListener('pointerenter', move)
    field.removeEventListener('pointerleave', leave)
    field.removeEventListener('pointercancel', leave)
    canvas.width = canvas.height = 0
  }
}

/** Only allocate a surface when the real field can be seen. A closed dialog has zero layout size. */
export function attachSteam(field: HTMLInputElement, canvas: HTMLCanvasElement) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let stop: (() => void) | undefined
  let disposed = false
  let visible = false
  let previous = ''
  const update = () => {
    if (disposed) return
    const width = field.offsetWidth, height = field.offsetHeight
    const enabled = visible && width > 0 && height > 0 && !motion.matches &&
      !document.hidden && field.closest('dialog')?.open
    const key = enabled ? [width, height, devicePixelRatio, document.documentElement.dataset.theme].join('/') : ''
    if (key === previous) return
    previous = key
    stop?.()
    stop = enabled ? startSteam(field, canvas, width, height) : undefined
  }
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    update()
  })
  const size = new ResizeObserver(update)
  const theme = new MutationObserver(update)
  visibility.observe(field)
  size.observe(field)
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  motion.addEventListener('change', update)
  document.addEventListener('visibilitychange', update)
  return () => {
    disposed = true
    visibility.disconnect()
    size.disconnect()
    theme.disconnect()
    motion.removeEventListener('change', update)
    document.removeEventListener('visibilitychange', update)
    stop?.()
  }
}
