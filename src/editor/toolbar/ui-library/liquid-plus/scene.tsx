"use client";

import { useEffect, useState } from "react";
import { LiquidPlus } from "./liquid-plus";
import { LiquidStack } from "./liquid-stack";
import type { Tone } from "./shared";
import styles from "./scene.module.css";

export function Scene({ tone, open, both, layout, show }: { tone: Tone; open: boolean; both: boolean; layout: "stack" | "pill"; show?: { light: number; dark: number } }) {
  if (show) return <Show {...show} first={tone} />;
  const One = layout === "pill" ? LiquidPlus : LiquidStack;
  return (
    <main className={styles.stage} data-preview="ready">
      <div className={styles.row}>
        {both ? (<><One tone="dark" defaultOpen={open} /><One tone="light" defaultOpen={open} /></>) : <One tone={tone} defaultOpen={open} />}
      </div>
    </main>
  );
}

/**
 * The pill and the stack side by side, their + buttons level, for a video: a dark pair and a light pair on top of each
 * other, one shown at a time. The two open and close together: either + opens both, × or an action closes both, and so
 * does a press anywhere else. Started by an "lp-show" event (the recorder sends it once its clock is frozen), it fades
 * to the light pair `light` seconds in and back to the dark pair `dark` seconds in, so the video ends as it began.
 */
function Show({ light, dark, first }: { light: number; dark: number; first: Tone }) {
  const [tone, setTone] = useState<Tone>(first);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest?.("[data-which]")) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [open]);
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const start = () => {
      timers.push(setTimeout(() => setTone("light"), light * 1000));
      timers.push(setTimeout(() => setTone("dark"), dark * 1000));
    };
    addEventListener("lp-show", start);
    return () => { removeEventListener("lp-show", start); timers.forEach(clearTimeout); };
  }, [light, dark]);
  const pair = (t: Tone) => (
    // Only the pair on show opens; the other is out of reach of the pointer.
    <div className={styles.layer} data-layer={t} data-off={tone !== t || undefined} inert={tone !== t}>
      <div data-which="pill"><LiquidPlus tone={t} open={open && tone === t} onOpenChange={setOpen} /></div>
      <div data-which="stack"><LiquidStack tone={t} open={open && tone === t} onOpenChange={setOpen} /></div>
    </div>
  );
  return (
    <main className={styles.stage} data-preview="ready">
      <div className={styles.show}>{pair("dark")}{pair("light")}</div>
    </main>
  );
}
