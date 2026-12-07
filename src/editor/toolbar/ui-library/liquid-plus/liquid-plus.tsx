"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { FILL, ICONS, Spring, VERT, play, useOpen } from "./shared";
import type { LiquidProps, Tone } from "./shared";
import styles from "./liquid-plus.module.css";

// Sizes in CSS px. The button is a 56px circle; the popup a 200 x 56 pill that sits 10px above it, joined to it by a
// liquid neck. The box leaves room above for the popup's overshoot.
const R = 28;
const POP = { w: 200, h: 56 };
const GAP = 10;
const RISE = R + GAP + POP.h / 2;
const BOX = { w: 248, h: 176 };
const C = { x: BOX.w / 2, y: BOX.h - 10 - R };
// The icons' places along the pill: the outer two sit concentric with its round ends.
const SLOTS = [-72, -24, 24, 72];
/** While shut, the popup is a smaller drop held inside the button, far enough in that it adds nothing to its edge. */
const DROP = 40;

/** Neck radius at rest; it thins as the gap opens (a liquid bridge keeps its volume) and fills out as the gap closes. */
const NECK = 9.5;
/**
 * Under the pointer, an icon sits on a lighter drop. Moving to another icon, the drop's front runs ahead and its back
 * follows more slowly, so it stretches across, joined by a neck while the two are close, and pulls together again.
 */
const LIGHT = { r: 21, front: [170, 24], back: [70, 16.7] } as const;
const SHINE: Record<Tone, [number, number, number]> = { dark: [48 / 255, 48 / 255, 53 / 255], light: [1, 1, 1] };

// The shape is a distance field: the button's circle, the popup's pill and the neck between them, joined with a smooth
// minimum so every join is a rounded, liquid flare. Coverage comes from the distance in device pixels, so the edge is
// sharp at any zoom.
const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uScale;
uniform vec3 uBtn;
uniform vec4 uPop;
uniform vec3 uNeck;
uniform vec3 uColor;
uniform vec4 uHi;
uniform vec2 uHiR;
uniform vec3 uShine;
float sdPill(vec2 p, vec2 b) { float r = min(b.x, b.y); vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0); return length(pa - ba * h); }
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale;
  float d = smin(length(p - uBtn.xy) - uBtn.z, sdPill(p - uPop.xy, uPop.zw), 8.0);
  if (uNeck.z > 0.05) d = smin(d, sdSeg(p, vec2(uBtn.x, uNeck.x), vec2(uBtn.x, uNeck.y)) - uNeck.z, 14.0);
  float a = clamp(0.5 - d * uScale, 0.0, 1.0);
  // The hover light: two circles, front and back, joined by the same smooth minimum.
  float hd = smin(length(p - vec2(uHi.x, uHi.z)) - uHiR.x, length(p - vec2(uHi.y, uHi.z)) - uHiR.y, 22.0);
  float hi = clamp(0.5 - hd * uScale, 0.0, 1.0) * uHi.w;
  gl_FragColor = vec4(mix(uColor, uShine, hi) * a, a);
}`;

/**
 * A + button whose popup is poured out of it: pressed, the + turns to ×, a drop is pulled up out of the button on a
 * neck of the same liquid and spreads into a pill of actions. Closed, the pill draws back into a drop and is swallowed.
 */
export function LiquidPlus({ tone = "dark", defaultOpen = false, open: openProp, onOpenChange }: LiquidProps) {
  const [open, setOpen, controlled] = useOpen(defaultOpen, openProp, onOpenChange);
  const [shown, setShown] = useState(defaultOpen);
  const [hover, setHover] = useState(-1);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const mark = useRef<HTMLSpanElement>(null);
  const press = useRef<HTMLButtonElement>(null);
  const state = useRef<{ open: boolean; hover: number; down: boolean; shown: boolean; setShown: (v: boolean) => void }>({ open, hover, down: false, shown, setShown });
  // The animation loop reads the latest state from here.
  useLayoutEffect(() => { state.current.open = open; state.current.hover = hover; }, [open, hover]);

  useEffect(() => {
    const cv = canvas.current!;
    const gl = cv.getContext("webgl", { premultipliedAlpha: true, antialias: false, alpha: true });
    if (!gl) return;
    const shader = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, "a");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uRes = u("uRes"), uScale = u("uScale"), uBtn = u("uBtn"), uPop = u("uPop"), uNeck = u("uNeck"), uColor = u("uColor"), uHi = u("uHi"), uHiR = u("uHiR"), uShine = u("uShine");
    const fill = FILL[tone].map(v => v / 255) as [number, number, number];

    const o = defaultOpen;
    const s = {
      rise: new Spring(o ? -RISE : 0, o ? -RISE : 0, 300, 20),
      width: new Spring(o ? POP.w : DROP, o ? POP.w : DROP, 360, 25),
      height: new Spring(o ? POP.h : DROP, o ? POP.h : DROP, 420, 26),
      neck: new Spring(o ? NECK : R, o ? NECK : R, 520, 20),
      squash: new Spring(1, 1, 700, 26),
      gulp: new Spring(0, 0, 420, 13),
      turn: new Spring(o ? 45 : 0, o ? 45 : 0, 340, 17),
      front: new Spring(0, 0, ...LIGHT.front),
      back: new Spring(0, 0, ...LIGHT.back),
      lit: new Spring(0, 0, 180, 25),
    };
    let wasOpen = o, clock = 0, gapWas = o ? GAP : -2 * R, hoverWas = -1;
    const later: { at: number; run: () => void }[] = [];
    let last = performance.now(), raf = 0;

    const step = (dt: number) => {
      const st = state.current;
      if (st.open !== wasOpen) {
        wasOpen = st.open;
        later.length = 0;
        if (st.open) {
          // The drop leaves first and the button gives up a little of itself; the pill spreads once the drop is out.
          s.rise.to(-RISE, 300, 20);
          s.height.to(POP.h, 420, 26);
          s.gulp.v -= 1.6;
          s.turn.to(45);
          later.push({ at: clock + 0.07, run: () => s.width.to(POP.w, 360, 25) });
        } else {
          // The pill draws back into a drop first, then the drop falls back in and the button swallows it.
          // The icons leave first; the pill starts to draw in a moment later, so they are gone before it is narrow.
          s.turn.to(0);
          later.push({ at: clock + 0.06, run: () => s.width.to(DROP, 520, 38) });
          later.push({ at: clock + 0.15, run: () => { s.rise.to(0, 380, 30); s.height.to(DROP, 380, 30); } });
        }
      }
      for (let i = later.length - 1; i >= 0; i--) if (later[i]!.at <= clock) { later[i]!.run(); later.splice(i, 1); }
      s.squash.to(st.down ? 0.9 : 1);
      // The light appears under the first icon touched and runs from there to the next.
      if (st.hover >= 0) {
        const x = SLOTS[st.hover]!;
        s.front.to(x); s.back.to(x);
        if (hoverWas < 0 && s.lit.x < 0.05) { s.front.x = s.back.x = x; s.front.v = s.back.v = 0; }
      }
      s.lit.to(st.hover >= 0 && st.open ? 1 : 0);
      hoverWas = st.hover;
      for (const sp of Object.values(s)) sp.step(dt);
      // The neck: as thick as the button while the drop is still coming out of it (but kept inside the button while the
      // drop is all the way in), thinner the further the gap opens.
      const g = -s.rise.x - R - s.height.x / 2;
      s.neck.t = g <= 0 ? R * Math.min(1, 0.5 - s.rise.x / 56) : Math.min(R, NECK * Math.sqrt(GAP / g));
      // The drop landing back in the button makes it swell for a moment.
      if (gapWas > 0 && g <= 0 && !st.open) s.gulp.v += 2.4;
      gapWas = g;
      clock += dt;
    };

    const paint = () => {
      const st = state.current;
      const r = cv.getBoundingClientRect();
      const scale = (r.width / BOX.w) * devicePixelRatio;
      const W = Math.round(BOX.w * scale), H = Math.round(BOX.h * scale);
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // A fast rise stretches the drop a little along its way, and narrows it as much.
      const stretch = Math.max(-0.08, Math.min(0.14, -s.rise.v * 0.00028));
      const rb = R * s.squash.x * (1 + s.gulp.x * 0.05);
      const w = s.width.x * (1 - stretch * 0.5), h = s.height.x * (1 + stretch);
      const py = C.y + s.rise.x;
      // The neck runs between the two centres, its ends held well inside each shape so they never bulge an edge.
      const inset = Math.min(14, -s.rise.x / 2);
      gl.uniform2f(uRes, W, H);
      gl.uniform1f(uScale, W / BOX.w);
      gl.uniform3f(uBtn, C.x, C.y, rb);
      gl.uniform4f(uPop, C.x, py, w / 2, h / 2);
      gl.uniform3f(uNeck, C.y - inset, py + inset, Math.max(0, Math.min(s.neck.x, rb)));
      gl.uniform3f(uColor, ...fill);
      // The icons ride on the pill and spread with it; they come in once it is half spread and leave as soon as it closes.
      const spread = Math.max(0, (s.width.x - DROP) / (POP.w - DROP));
      // The back of the light gets smaller the further it trails, as a drop thins when it is drawn out.
      const trail = Math.abs(s.front.x - s.back.x);
      gl.uniform4f(uHi, C.x + s.front.x * spread, C.x + s.back.x * spread, py, Math.max(0, Math.min(1, s.lit.x)));
      gl.uniform2f(uHiR, LIGHT.r, LIGHT.r * Math.max(0.6, 1 - trail / 170));
      gl.uniform3f(uShine, ...SHINE[tone]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (layer.current) layer.current.style.transform = `translate3d(${C.x}px, ${py}px, 0)`;
      items.current.forEach((el, i) => { if (el) el.style.transform = `translate3d(${SLOTS[i]! * spread}px, 0, 0)`; });
      const want = st.open && spread > 0.42;
      if (want !== st.shown) { st.shown = want; st.setShown(want); }
      if (mark.current) mark.current.style.transform = `rotate(${s.turn.x}deg)`;
      if (press.current) press.current.style.transform = `scale(${rb / R})`;
    };

    const frame = (now: number) => {
      let dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      while (dt > 1e-6) { const h = Math.min(dt, 1 / 240); step(h); dt -= h; }
      paint();
      raf = requestAnimationFrame(frame);
    };
    paint();
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [tone, defaultOpen]);

  // A press anywhere else, or Escape, closes it (unless a parent holds the open state).
  useEffect(() => {
    if (!open || controlled) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [open, controlled, setOpen]);

  return (
    <div ref={root} className={styles.root} data-tone={tone} style={{ width: BOX.w, height: BOX.h }}>
      <canvas ref={canvas} className={styles.canvas} style={{ width: BOX.w, height: BOX.h }} aria-hidden="true" />
      <div ref={layer} className={styles.layer} data-shown={shown || undefined} role="menu" aria-hidden={!shown} onPointerLeave={() => setHover(-1)}>
        {ICONS.map((icon, i) => (
          <button
            key={icon.label}
            ref={el => { items.current[i] = el; }}
            type="button"
            role="menuitem"
            aria-label={icon.label}
            tabIndex={shown ? 0 : -1}
            className={styles.item}
            data-icon={icon.label.toLowerCase()}
            data-hover={hover === i || undefined}
            style={{ "--d": `${Math.abs(SLOTS[i]!) > 40 ? 45 : 0}ms` } as CSSProperties}
            onPointerEnter={e => { setHover(i); play(e.currentTarget); }}
            onClick={() => { setHover(-1); setOpen(false); }}
          >
            <svg className={styles.glyph} viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">{icon.glyph}</svg>
          </button>
        ))}
      </div>
      <button
        ref={press}
        type="button"
        className={styles.button}
        style={{ left: C.x - R, top: C.y - R }}
        aria-label={open ? "Close" : "Add"}
        aria-expanded={open}
        onPointerDown={() => { state.current.down = true; }}
        onPointerUp={() => { state.current.down = false; }}
        onPointerLeave={() => { state.current.down = false; }}
        onClick={() => setOpen(!open)}
      >
        <span ref={mark} className={styles.mark}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </span>
      </button>
    </div>
  );
}
