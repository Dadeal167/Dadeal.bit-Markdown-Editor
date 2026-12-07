"use client";

import { useState } from "react";
import type { ReactNode } from "react";

export class Spring {
  v = 0;
  constructor(public x: number, public t: number, public k: number, public c: number) {}
  to(t: number, k = this.k, c = this.c) { this.t = t; this.k = k; this.c = c; }
  step(dt: number) { const a = -this.k * (this.x - this.t) - this.c * this.v; this.v += a * dt; this.x += this.v * dt; }
  get still() { return Math.abs(this.x - this.t) < 0.01 && Math.abs(this.v) < 0.01; }
}

export type Tone = "dark" | "light";
export const FILL: Record<Tone, [number, number, number]> = { dark: [17, 17, 19], light: [236, 236, 239] };

export const VERT = "attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }";
/** The actions (the stack lists them bottom to top), each with a little animation of its own, played once on hover. */
export const ICONS: { label: string; glyph: ReactNode }[] = [
  {
    label: "Camera",
    glyph: <><path data-part="body" d="M3.5 9.5a2.5 2.5 0 0 1 2.5-2.5h1.6l1.5-2.1a1.5 1.5 0 0 1 1.2-.6h3.4a1.5 1.5 0 0 1 1.2.6L16.4 7H18a2.5 2.5 0 0 1 2.5 2.5v7.2A2.5 2.5 0 0 1 18 19.2H6a2.5 2.5 0 0 1-2.5-2.5Z" /><circle data-part="lens" cx="12" cy="13" r="3.4" /><circle data-part="flash" cx="17.6" cy="9.9" r=".9" /></>,
  },
  {
    label: "Photo",
    glyph: <><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle data-part="sun" cx="9" cy="9.8" r="1.5" /><path data-part="hill" pathLength={1} d="m20.5 15.4-4.3-4.3a1.4 1.4 0 0 0-2 0L5.8 19.4" /></>,
  },
  {
    label: "Voice",
    glyph: <><rect data-part="head" x="9" y="3.2" width="6" height="11" rx="3" /><path d="M5.6 11.2a6.4 6.4 0 0 0 12.8 0M12 17.6v3.2" /><path data-part="wave" d="M2.6 8.4a5 5 0 0 0 0 5.6M21.4 8.4a5 5 0 0 1 0 5.6" /></>,
  },
  {
    label: "File",
    glyph: <path data-part="clip" pathLength={1} d="m19.6 11.6-7.7 7.7a4.9 4.9 0 0 1-6.9-6.9l8-8a3.2 3.2 0 0 1 4.6 4.6l-7.9 7.9a1.6 1.6 0 0 1-2.3-2.3l7.2-7.2" />,
  },
];

/** Open state that a parent may hold instead (the video's screen opens and closes both together). */
export function useOpen(defaultOpen: boolean, open?: boolean, onOpenChange?: (open: boolean) => void) {
  const [inner, setInner] = useState(defaultOpen);
  const controlled = open !== undefined;
  return [controlled ? open : inner, (v: boolean) => (onOpenChange ? onOpenChange(v) : setInner(v)), controlled] as const;
}

/** An icon's animation plays once, to its end, however quickly the pointer moves on. */
export function play(el: HTMLElement) {
  if (el.hasAttribute("data-play")) return;
  el.setAttribute("data-play", "");
  setTimeout(() => el.removeAttribute("data-play"), 760);
}

export interface LiquidProps { tone?: Tone; defaultOpen?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void }
