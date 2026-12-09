"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { FILL, ICONS, Spring, VERT, play, useOpen } from "./shared";
import type { LiquidProps, Tone } from "./shared";
import styles from "./liquid-plus.module.css";

// Sizes in CSS px. A 56px + button; above it four 48px bubbles, one per icon, 8px apart, each joined to the one below
// by a liquid neck. They come out one after another, each pulled up out of the one below it, and go back the same way,
// the top one first.
const R = 28;
const B = 24;
const GAP = 10;
const N = ICONS.length;
type StackAction = { id: string; label: string; glyph: ReactNode };

const defaultActions: readonly StackAction[] = ICONS.map(icon => ({
  id: icon.label.toLowerCase(),
  label: icon.label,
  glyph: <svg viewBox="0 0 24 24" width="22" height="22">{icon.glyph}</svg>,
}));
/** Under the pointer a bubble lifts a little: a shade lighter on the dark tone, a shade deeper on the light one. */
const LIFT: Record<Tone, [number, number, number]> = { dark: [44 / 255, 44 / 255, 49 / 255], light: [222 / 255, 222 / 255, 227 / 255] };
/** While shut, a bubble is a small drop held inside the one below, far enough in that it adds nothing to its edge. */
const DROP = 13;
/** How far each bubble's centre sits above the one below it, at rest. */
const STEP = [R + GAP + B, ...Array(N - 1).fill(2 * B + GAP)] as number[];
const BOX = { w: 120, h: 310 };
const C = { x: BOX.w / 2, y: BOX.h - 10 - R };
/** Neck radius at a gap of GAP; it thins as the gap opens and fills out as it closes. */
const NECK = 4.5;
/** Between one bubble setting off and the next (s). */
const STAGGER = { open: 0.15, close: 0.08 };
/**
 * A bubble's neck lets go a moment after the bubble is out (s after it set off), while the next one is still coming
 * out above it, so the necks break one by one, up the stack, in step with the bubbles: each thins to a thread and
 * breaks. A neck's radius goes past zero (to RELEASED) so the last of the thread recedes instead of vanishing.
 */
const RELEASE = 0.32;
const RELEASED = -9;

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uScale;
uniform vec3 uS[${N + 1}];
uniform vec3 uN[${N}];
uniform vec3 uColor;
uniform vec4 uGlow;
uniform vec3 uTint;
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0); return length(pa - ba * h); }
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale;
  float d = length(p - uS[0].xy) - uS[0].z;
  for (int i = 1; i <= ${N}; i++) {
    d = smin(d, length(p - uS[i].xy) - uS[i].z, 6.0);
    vec3 n = uN[i - 1];
    if (n.z > -11.9) d = smin(d, sdSeg(p, vec2(uS[0].x, n.x), vec2(uS[0].x, n.y)) - n.z, 12.0);
  }
  float a = clamp(0.5 - d * uScale, 0.0, 1.0);
  // The hover shade: a soft spot that fills the hovered bubble and fades out at its edge.
  float m = uGlow.w * (1.0 - smoothstep(uGlow.z * 0.2, uGlow.z, length(p - uGlow.xy)));
  gl_FragColor = vec4(mix(uColor, uTint, m) * a, a);
}`;

/**
 * A + button that lets its actions out one at a time: pressed, the + turns to ×, and a bubble is pulled up out of the
 * button, the next out of that one, and so on up, each held to the one below by a neck of the same liquid. Closed, the
 * top one is drawn back in first and each is swallowed by the one below.
 */
export function LiquidStack({ tone = "dark", defaultOpen = false, open: openProp, onOpenChange, actions }:
  LiquidProps & { actions?: readonly StackAction[] }) {
  const [open, setOpen, controlled] = useOpen(defaultOpen, openProp, onOpenChange);
  const [hover, setHover] = useState(-1);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const mark = useRef<HTMLSpanElement>(null);
  const press = useRef<HTMLButtonElement>(null);
  const state = useRef({ open, hover, down: false });
  const wake = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    state.current.open = open;
    state.current.hover = hover;
    wake.current?.();
  }, [open, hover]);

  const setDown = (down: boolean) => {
    if (state.current.down === down) return;
    state.current.down = down;
    wake.current?.();
  };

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
    const uRes = u("uRes"), uScale = u("uScale"), uS = u("uS"), uN = u("uN"), uColor = u("uColor"), uGlow = u("uGlow"), uTint = u("uTint");
    const fill = FILL[tone].map(v => v / 255) as [number, number, number];

    const o = defaultOpen;
    // Per bubble: how far it sits above the one below, its radius, the neck to the one below, its swell on hover and
    // its swell when the one above lands back in it. Index 0 of `gulp` is the button.
    const lift = STEP.map(d => new Spring(o ? d : 0, o ? d : 0, 340, 21));
    const size = STEP.map(() => new Spring(o ? B : DROP, o ? B : DROP, 420, 24));
    const neck = STEP.map(() => new Spring(o ? RELEASED : DROP, o ? RELEASED : DROP, 520, 20));
    const joined = STEP.map(() => !o);
    const swell = STEP.map(() => new Spring(0, 0, 300, 24));
    // The hover shade glides from bubble to bubble.
    const glowY = new Spring(C.y, C.y, 230, 27), glowOn = new Spring(0, 0, 200, 26);
    const gulp = [...STEP, 0].map(() => new Spring(0, 0, 420, 13));
    const squash = new Spring(1, 1, 700, 26), turn = new Spring(o ? 45 : 0, o ? 45 : 0, 340, 17);
    const all = [...lift, ...size, ...neck, ...swell, ...gulp, squash, turn, glowY, glowOn];
    let hoverWas = -1;
    const centre = (k: number) => { let y = C.y; for (let i = 0; i <= k; i++) y -= lift[i]!.x; return y; };
    let wasOpen = o, clock = 0;
    const gapWas = STEP.map(() => (o ? GAP : -B));
    const later: { at: number; run: () => void }[] = [];
    let last = performance.now();
    let raf: number | null = null;
    const S = new Float32Array(3 * (N + 1)), NK = new Float32Array(3 * N);

    const step = (dt: number) => {
      const st = state.current;
      if (st.open !== wasOpen) {
        wasOpen = st.open;
        later.length = 0;
        turn.to(st.open ? 45 : 0);
        if (st.open) {
          // From the bottom up: each one sets off a moment after the one below it.
          gulp[0]!.v -= 1.4;
          STEP.forEach((d, i) => later.push({ at: clock + i * STAGGER.open, run: () => { lift[i]!.to(d, 340, 21); size[i]!.to(B, 420, 24); } }));
          STEP.forEach((_, i) => later.push({ at: clock + i * STAGGER.open + RELEASE, run: () => { joined[i] = false; } }));
        } else {
          // From the top down: the top one is drawn in first, then each one below it.
          // Each neck grows back as its bubble sets off downward, so it is drawn back in by it.
          STEP.forEach((_, i) => later.push({ at: clock + (N - 1 - i) * STAGGER.close, run: () => { joined[i] = true; lift[i]!.to(0, 420, 32); size[i]!.to(DROP, 420, 32); } }));
        }
      }
      for (let i = later.length - 1; i >= 0; i--) if (later[i]!.at <= clock) { later[i]!.run(); later.splice(i, 1); }
      squash.to(st.down ? 0.9 : 1);
      swell.forEach((s, i) => s.to(st.hover === i ? 3 : 0));
      if (st.hover >= 0) {
        glowY.to(centre(st.hover));
        // Coming from no hover, the shade starts where the pointer is instead of sliding in from the last place.
        if (hoverWas < 0 && glowOn.x < 0.05) { glowY.x = glowY.t; glowY.v = 0; }
      }
      glowOn.to(st.hover >= 0 && st.open ? 1 : 0);
      hoverWas = st.hover;
      for (const sp of all) sp.step(dt);
      // Each neck: as thick as the smaller of its two shapes while one is still coming out of the other (kept inside
      // while it is all the way in), thinner the further their gap opens. A bubble landing back makes the one below swell.
      for (let i = 0; i < N; i++) {
        const rp = i === 0 ? R : size[i - 1]!.x, rc = size[i]!.x, D = lift[i]!.x, g = D - rp - rc, rm = Math.min(rp, rc);
        if (!joined[i]) neck[i]!.to(RELEASED, 150, 22);
        else neck[i]!.to(g <= 0 ? rm * Math.min(1, 0.5 + D / (2 * rm)) : Math.min(rm, NECK * Math.sqrt(GAP / g)), 520, 20);
        if (gapWas[i]! > 0 && g <= 0 && !st.open) gulp[i]!.v += 2.2;
        gapWas[i] = g;
      }
      clock += dt;
    };

    const paint = () => {
      const r = cv.getBoundingClientRect();
      const scale = (r.width / BOX.w) * devicePixelRatio;
      const W = Math.round(BOX.w * scale), H = Math.round(BOX.h * scale);
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const rb = R * squash.x * (1 + gulp[0]!.x * 0.05);
      S.set([C.x, C.y, rb], 0);
      let y = C.y, rp = rb;
      for (let i = 0; i < N; i++) {
        const yc = y - lift[i]!.x, rc = size[i]!.x * (1 + gulp[i + 1]!.x * 0.05) + swell[i]!.x;
        S.set([C.x, yc, rc], 3 * (i + 1));
        // The neck runs between the two centres, its ends held well inside each shape so they never bulge an edge.
        const inset = Math.min(i === 0 ? 14 : 10, lift[i]!.x / 2);
        NK.set([y - inset, yc + inset, Math.min(neck[i]!.x, rp, rc)], 3 * i);
        // The icon rides on its bubble; it comes in once the bubble is most of the way out and leaves as it goes back.
        const el = items.current[i];
        if (el) {
          el.style.transform = `translate3d(${C.x}px, ${yc}px, 0)`;
          el.toggleAttribute("data-shown", lift[i]!.t > 0 && lift[i]!.x > 0.6 * STEP[i]!);
        }
        y = yc; rp = rc;
      }
      gl.uniform2f(uRes, W, H);
      gl.uniform1f(uScale, W / BOX.w);
      gl.uniform3fv(uS, S);
      gl.uniform3fv(uN, NK);
      gl.uniform3f(uColor, ...fill);
      gl.uniform4f(uGlow, C.x, glowY.x, 30, Math.max(0, glowOn.x));
      gl.uniform3f(uTint, ...LIFT[tone]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (mark.current) mark.current.style.transform = `rotate(${turn.x}deg)`;
      if (press.current) press.current.style.transform = `scale(${rb / R})`;
    };

    const frame = (now: number) => {
      let dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      do {
        const h = Math.min(dt, 1 / 240);
        step(h);
        dt -= h;
      } while (dt > 1e-6);
      paint();
      raf = later.length || all.some(spring => !spring.still) ? requestAnimationFrame(frame) : null;
    };
    const wakeAnimation = () => {
      if (raf !== null) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const resize = new ResizeObserver(wakeAnimation);
    resize.observe(cv);
    window.addEventListener("resize", wakeAnimation);
    wake.current = wakeAnimation;
    paint();
    wakeAnimation();
    return () => {
      wake.current = null;
      resize.disconnect();
      window.removeEventListener("resize", wakeAnimation);
      if (raf !== null) cancelAnimationFrame(raf);
    };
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
      <div role="menu" aria-hidden={!open} onPointerLeave={() => setHover(-1)}>
        {(actions ?? defaultActions).map((action, i) => (
          <button
            key={action.id}
            ref={el => { items.current[i] = el; }}
            type="button"
            role="menuitem"
            aria-label={action.label}
            tabIndex={open ? 0 : -1}
            className={styles.bubble}
            data-hover={hover === i || undefined}
            data-icon={action.id}
            data-insert-label={actions ? action.label : undefined}
            onPointerEnter={e => { setHover(i); play(e.currentTarget); }}
            onClick={() => { setHover(-1); setOpen(false); }}
          >
            <span className={styles.glyph} aria-hidden="true">
              {action.glyph}
            </span>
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
        onPointerDown={() => setDown(true)}
        onPointerUp={() => setDown(false)}
        onPointerLeave={() => setDown(false)}
        onPointerCancel={() => setDown(false)}
        onClick={() => setOpen(!open)}
      >
        <span ref={mark} className={styles.mark}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </span>
      </button>
    </div>
  );
}
