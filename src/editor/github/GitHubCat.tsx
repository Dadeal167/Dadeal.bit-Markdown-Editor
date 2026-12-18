import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { bolt, clamp, comeBack, SIT, smooth, watching, type Pose } from "./cat";
import { Disc, Figure, type FigureHandle } from "./figure";
import styles from "./github-cat.module.css";

const MARK = "M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.46-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z";

/** How long it stares before it bolts, in seconds: less when the pointer is on the mark itself. */
const STARE = .5, STARE_NEAR = .22;
/** How long the button has to be left alone before it dares to come back. */
const ALONE = .55;
/** How long a tap counts as pointing at the button, in milliseconds. */
const TAP = 900;

/**
 * A "GitHub" button whose mark is alive. Point at the button and the Octocat in the mark opens its eyes and turns
 * its head to the pointer; a moment later it takes fright, jumps out of the mark and runs off the left end of the
 * button. Leave the button alone and it looks back in round the edge, trots home and is the
 * mark again. Use a native link for feedback, and a button for Supabase OAuth.
 */
type Props = { children: ReactNode; className?: string } & (
  | { href: string; onClick?: never; disabled?: never }
  | { href?: never; onClick: () => void; disabled: boolean }
)

export function GitHubCat({ href, onClick, disabled, children, className = '' }: Props) {
  const button = useRef<HTMLElement | null>(null)
  const mark = useRef<HTMLSpanElement>(null)
  const frame = useRef<SVGGElement>(null)
  const hole = useRef<FigureHandle>(null)
  const ink = useRef<FigureHandle>(null)
  const size = 22

  useEffect(() => {
    // Held here, not read from the refs later: leaving the page empties those a moment before the observer below stops.
    const el = button.current!, spot = mark.current!, place = frame.current!, unit = size / 24;
    if (disabled) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let mode: "rest" | "watch" | "calm" | "bolt" | "gone" | "back" = "rest";
    let raf = 0, last = 0, since = 0, alone = 0, inside = false, px = 0, py = 0;
    let yaw = 0, pitch = 0, yawSpeed = 0, pitchSpeed = 0, open = 0, fear = 0, from: Pose = SIT, start = SIT.x;
    // It always runs off to the left, where the button has the room, and comes back from there.
    const way = -1;
    let left = 0, top = 0, width = 0;

    // Where the mark is in the button, so the cat can be drawn in the mark's own units. Layout sizes, not what is
    // on screen: a page scaled by a camera must not change them.
    const measure = () => {
      left = spot.offsetLeft; top = spot.offsetTop; width = el.offsetWidth;
      place.setAttribute("transform", `translate(${left} ${top}) scale(${unit})`);
    };
    const edge = (which: number) => (which < 0 ? -left / unit : (width - left) / unit);
    const draw = (pose: Pose | null) => { hole.current?.draw(pose); ink.current?.draw(pose); };
    const rest = () => { mode = "rest"; open = 0; fear = 0; delete el.dataset.alive; };

    const tick = (ms: number) => {
      const now = ms / 1000, dt = last ? Math.min(.05, now - last) : 1 / 60;
      last = now;
      // Its head follows the pointer on a spring, so a turn is quick but never a snap.
      const yawTo = inside ? clamp((px - 12) / 40, -1, 1) : 0, pitchTo = inside ? clamp((py - 12) / 26, -1, 1) : 0;
      yawSpeed += ((yawTo - yaw) * 300 - yawSpeed * 27) * dt; yaw += yawSpeed * dt;
      pitchSpeed += ((pitchTo - pitch) * 300 - pitchSpeed * 27) * dt; pitch += pitchSpeed * dt;
      let pose: Pose | null = null, more = true;

      if (mode === "watch") {
        open = Math.min(1, open + dt / .09);
        fear = Math.min(1, fear + dt / (Math.hypot(px - 12, py - 12) < 13 ? STARE_NEAR : STARE));
        pose = watching(yaw, pitch, open, smooth(.4, 1, fear), now);
        if (!inside) { mode = "calm"; since = now; }
        else if (fear >= 1) { mode = "bolt"; since = now; from = pose; start = SIT.x; }
      } else if (mode === "calm") {
        // Nothing came of it: it looks a moment longer, then is the mark again.
        fear = Math.max(0, fear - dt / .3);
        if (now - since > .45) open = Math.max(0, open - dt / .12);
        pose = watching(yaw, pitch, open, smooth(.4, 1, fear), now);
        if (inside) mode = "watch";
        else if (open <= 0) { rest(); more = false; pose = null; }
      } else if (mode === "bolt") {
        const step = bolt(now - since, way, from, start, edge(way) + way * 9);
        pose = step.pose;
        if (step.done) { mode = "gone"; since = now; pose = null; }
      } else if (mode === "gone") {
        if (inside) more = false;
        else if (now - Math.max(since, alone) > ALONE) { mode = "back"; since = now; }
      } else if (mode === "back") {
        const step = comeBack(now - since, way, edge(way));
        pose = step.pose;
        // Caught before it is home: off again.
        if (inside && !step.busy) { mode = "bolt"; since = now; from = pose; start = step.x; }
        else if (step.done) {
          if (inside) { mode = "watch"; open = 0; fear = .3; } else { rest(); more = false; pose = null; }
        }
      }

      if (mode !== "rest") draw(pose);
      raf = more ? requestAnimationFrame(tick) : 0;
    };
    const wake = () => { if (!raf) { last = 0; raf = requestAnimationFrame(tick); } };

    const point = (event: PointerEvent) => {
      const box = el.getBoundingClientRect(), scale = el.offsetWidth / box.width;
      px = ((event.clientX - box.left) * scale - left) / unit; py = ((event.clientY - box.top) * scale - top) / unit;
    };
    // A finger has no hover: a tap counts as pointing at the button for as long as it takes to frighten the cat.
    let lifted = 0;
    const release = () => { if (!inside) return; inside = false; alone = performance.now() / 1000; wake(); };
    const enter = (event: PointerEvent) => {
      if (motion.matches || !el.offsetWidth) return;
      window.clearTimeout(lifted);
      if (event.pointerType !== "mouse") lifted = window.setTimeout(release, TAP);
      if (mode === "rest") { measure(); draw(SIT); el.dataset.alive = ""; mode = "watch"; }
      point(event);
      inside = true;
      wake();
    };
    const move = (event: PointerEvent) => { if (inside) point(event); };
    const leave = (event: PointerEvent) => { if (event.pointerType === "mouse") release(); };

    const stop = () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(lifted)
      raf = 0
      inside = false
      rest()
    }
    motion.addEventListener('change', stop)
    el.addEventListener("pointercancel", release)
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    const sized = new ResizeObserver(measure);
    sized.observe(el);
    return () => {
      stop()
      motion.removeEventListener('change', stop)
      el.removeEventListener('pointercancel', release)
      sized.disconnect();
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, [disabled]);

  const ref = (node: HTMLElement | null) => { button.current = node }
  const classes = [styles.button, 'zh-github-cat', className].join(' ')
  const content = (
    <>
      <span ref={mark} className={styles.mark} style={{ width: size, height: size }} aria-hidden="true">
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
          <path className={styles.whole} d={MARK} />
          <Disc ref={hole} className={styles.disc} />
        </svg>
      </span>
      {children}
      <svg className={styles.cat} aria-hidden="true"><g ref={frame}><Figure ref={ink} tone="ink" /></g></svg>
    </>
  )
  return href !== undefined
    ? <a ref={ref} className={classes} href={href} target="_blank" rel="noopener noreferrer">{content}</a>
    : <button ref={ref} type="button" className={classes} onClick={onClick} disabled={disabled}>{content}</button>
}
