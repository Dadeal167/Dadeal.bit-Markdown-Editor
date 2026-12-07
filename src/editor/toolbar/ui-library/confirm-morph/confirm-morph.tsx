"use client";

import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import styles from "./confirm-morph.module.css";

export interface ConfirmMorphProps {
  /** The trigger's label, such as "Delete project". */
  children: ReactNode;
  /** An icon shown before the trigger's label. */
  icon?: ReactNode;
  /** The question that replaces the trigger. */
  prompt?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  pendingLabel?: string;
  doneLabel?: string;
  undoLabel?: string;
  undoingLabel?: string;
  failedLabel?: string;
  retryLabel?: string;
  /** "press" confirms on a click. "hold" asks for the confirm button to be held down. */
  mode?: "press" | "hold";
  /** How long the confirm button must be held, in milliseconds. */
  holdMs?: number;
  /** Runs the action. Return a promise to show the pending state until it settles. */
  onConfirm?: () => void | Promise<void>;
  /** Reverses the action. Without it the result shows no undo. */
  onUndo?: () => void | Promise<void>;
  /** Called when the result goes away without an undo: the action is now final. */
  onCommit?: () => void;
  /** How long the result and its undo stay, in milliseconds. */
  undoMs?: number;
  /** Dismisses the question after this many milliseconds, shown as a line running out under it. 0 keeps it open. */
  timeout?: number;
  disabled?: boolean;
  className?: string;
}

type Face = "idle" | "confirming" | "pending" | "done" | "failed";
// held and busy are how a face looked when it left: a filled button stays filled while it goes.
interface Shown { id: number; face: Face; restoring: boolean; lead: boolean; held?: boolean; busy?: boolean }

// The old face fades for 100 ms, or 160 ms when the question closes on a result; it is dropped just after that.
const LEAVE_MS = 120, CLOSE_MS = 200;

/** A destructive button that turns into its own confirmation, works in place, and closes on a result that can be undone. */
export function ConfirmMorph({
  children, icon, prompt = "Are you sure?", confirmLabel = "Delete", cancelLabel = "Cancel", pendingLabel = "Deleting", doneLabel = "Deleted",
  undoLabel = "Undo", undoingLabel = "Restoring", failedLabel = "Couldn’t delete", retryLabel = "Retry", mode = "press", holdMs = 1000,
  onConfirm, onUndo, onCommit, undoMs = 5000, timeout = 5000, disabled = false, className,
}: ConfirmMorphProps) {
  const [shown, setShown] = useState<Shown>({ id: 0, face: "idle", restoring: false, lead: false });
  const [leaving, setLeaving] = useState<Shown | null>(null);
  const [size, setSize] = useState<{ width: number; grow: boolean } | null>(null);
  const [holding, setHolding] = useState(false);
  // The action is running: the question stays, its confirm button turns into a spinner.
  const [busy, setBusy] = useState(false);
  const now = useRef({ holding: false, busy: false });
  // How far the fill had got when a hold was let go early, as the inset it springs back from.
  const [released, setReleased] = useState<number | null>(null);
  const holdStart = useRef(0);
  // The face on screen, for code that runs after an await and would otherwise see an old one.
  const live = useRef(shown);
  const root = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const run = useRef(0);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Focus follows the faces only when it was already inside, and shows a ring only when the keyboard drove the change.
  const follow = useRef<"none" | "pointer" | "keyboard">("none");
  const promptId = useId();

  // lead: the change comes straight from a press, so its motion counts from the press itself.
  const go = (face: Face, restoring = false, lead = false) => {
    const inside = !!root.current?.contains(document.activeElement);
    if (follow.current === "none" && inside) follow.current = "pointer";
    if (!inside && follow.current !== "keyboard") follow.current = "none";
    const next = { id: nextId.current++, face, restoring, lead };
    setLeaving({ ...live.current, held: now.current.holding, busy: now.current.busy });
    now.current = { holding: false, busy: false };
    setHolding(false);
    setBusy(false);
    setReleased(null);
    clearTimeout(holdTimer.current);
    live.current = next;
    setShown(next);
    clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setLeaving(null), face === "done" ? CLOSE_MS : LEAVE_MS);
  };

  const settle = async (work: (() => void | Promise<void>) | undefined, restoring: boolean, lead: boolean) => {
    const id = ++run.current;
    let ok = true, waited = false;
    try {
      const result = work?.();
      if (result instanceof Promise) {
        // Deleting happens inside the question. Only an undo gets a face of its own.
        if (restoring) go("pending", true, lead);
        else { now.current.busy = true; setBusy(true); }
        waited = true;
        await result;
      }
    } catch {
      ok = false;
    }
    if (id !== run.current) return;
    // A failed undo leaves the result, and its undo, where they were.
    if (!ok) return go(restoring ? "done" : "failed", false, lead && !waited);
    go(restoring ? "idle" : "done", false, lead && !waited);
  };
  const ask = (keyboard: boolean) => {
    follow.current = keyboard ? "keyboard" : "pointer";
    go("confirming", false, true);
  };
  const cancel = (refocus = true) => {
    if (now.current.busy || (live.current.face !== "confirming" && live.current.face !== "failed")) return;
    if (!refocus) follow.current = "none";
    go("idle", false, true);
  };
  const confirm = (lead: boolean) => { if (!now.current.busy && (live.current.face === "confirming" || live.current.face === "failed")) settle(onConfirm, false, lead); };
  const undo = () => { if (live.current.face === "done") settle(onUndo, true, true); };

  const press = () => {
    if (now.current.holding || now.current.busy || live.current.face !== "confirming") return;
    holdStart.current = performance.now();
    setReleased(null);
    now.current.holding = true;
    setHolding(true);
    clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => confirm(false), holdMs);
  };
  const release = () => {
    // Once the hold has run its course the button stays filled.
    if (!now.current.holding || now.current.busy || live.current.face !== "confirming") return;
    clearTimeout(holdTimer.current);
    setReleased(100 - Math.min(1, (performance.now() - holdStart.current) / holdMs) * 100);
    now.current.holding = false;
    setHolding(false);
  };

  useEffect(() => () => {
    run.current += 1;
    clearTimeout(leaveTimer.current);
    clearTimeout(holdTimer.current);
  }, []);

  // The surface is as wide as the face it shows. Each new face is measured before paint, so the width springs from the old one.
  useLayoutEffect(() => {
    const face = current.current;
    if (!face) return;
    const measure = () => {
      const width = parseFloat(getComputedStyle(face).width);
      setSize(prev => (prev && prev.width === width ? prev : { width, grow: !!prev && width > prev.width }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(face);
    return () => observer.disconnect();
  }, [shown.id]);

  useEffect(() => {
    if (follow.current === "none" || shown.id === 0) return;
    const target = current.current?.querySelector<HTMLElement>("[data-autofocus]:not(:disabled)") ?? root.current;
    target?.focus({ preventScroll: true, focusVisible: follow.current === "keyboard" } as FocusOptions);
    if (shown.face === "idle") follow.current = "none";
  }, [shown.id, shown.face]);

  const dismiss = useEffectEvent(() => cancel(false));
  const asking = shown.face === "confirming" || shown.face === "failed";
  useEffect(() => {
    if (!asking) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) dismiss();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [asking]);

  // The result steps aside on its own. With an undo on offer, that is the moment the action becomes final.
  const commit = useEffectEvent(() => {
    onCommit?.();
    follow.current = "none";
    go("idle");
  });
  const canUndo = !!onUndo;
  useEffect(() => {
    if (shown.face !== "done") return;
    const id = setTimeout(() => commit(), canUndo ? undoMs : 1600);
    return () => clearTimeout(id);
  }, [shown.face, shown.id, undoMs, canUndo]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || !asking) return;
    event.stopPropagation();
    follow.current = "keyboard";
    cancel();
  };

  const hold = mode === "hold";
  const face = (item: Shown, onStage: boolean) => {
    // The first face is simply there; every later one arrives.
    const arrive = onStage && item.id > 0 ? "" : undefined;
    const props = { className: styles.face, "data-face": item.face, "data-enter": arrive, "data-leaving": onStage ? undefined : "", inert: !onStage };
    const held = onStage ? holding : !!item.held, working = onStage ? busy : !!item.busy;
    if (item.face === "idle") {
      return (
        <div key={item.id} ref={onStage ? current : undefined} {...props}>
          <span className={styles.part}>
            <button type="button" className={styles.trigger} data-autofocus disabled={disabled} onClick={event => ask(event.detail === 0)}>
              {icon && <span className={styles.icon} aria-hidden="true">{icon}</span>}
              <span>{children}</span>
            </button>
          </span>
        </div>
      );
    }
    if (item.face === "confirming" || item.face === "failed") {
      const failed = item.face === "failed";
      return (
        <div key={item.id} ref={onStage ? current : undefined} {...props} role="group" aria-labelledby={promptId}>
          <span className={`${styles.part} ${styles.prompt}`} data-failed={failed || undefined}>
            <span id={promptId}>{failed ? failedLabel : prompt}</span>
            {timeout > 0 && (
              // The line is the timer: when it has run out, the question goes. It waits while Delete is held or working.
              <span className={styles.countdown} data-paused={held || working || !onStage || undefined} data-off={working || undefined} aria-hidden="true" onAnimationEnd={onStage ? () => { follow.current = "none"; cancel(false); } : undefined} />
            )}
          </span>
          <span className={styles.part}><button type="button" className={styles.secondary} disabled={working} onClick={() => cancel()}>{cancelLabel}</button></span>
          <span className={styles.part}>
            <button
              type="button"
              className={styles.confirm}
              data-autofocus
              data-holding={(hold && held && !failed) || undefined}
              data-releasing={hold && !held && released !== null ? "" : undefined}
              data-busy={working || undefined}
              aria-busy={working || undefined}
              // aria-disabled keeps focus on the button while the action runs. A disabled button would drop it.
              aria-disabled={working || undefined}
              style={released === null ? undefined : ({ "--cm-held": `${released}%` } as CSSProperties)}
              aria-describedby={promptId}
              onClick={() => { if (!hold || failed) confirm(true); }}
              onPointerDown={hold && !failed ? event => { if (event.button === 0) press(); } : undefined}
              onPointerUp={hold ? release : undefined}
              onPointerLeave={hold ? release : undefined}
              onPointerCancel={hold ? release : undefined}
              onBlur={hold ? release : undefined}
              onKeyDown={event => {
                // Enter held on the trigger keeps repeating after focus arrives here. A repeat is never a decision.
                if (event.repeat) return event.preventDefault();
                if (hold && !failed && (event.key === " " || event.key === "Enter")) { event.preventDefault(); press(); }
              }}
              onKeyUp={hold ? event => { if (event.key === " " || event.key === "Enter") release(); } : undefined}
            >
              <span className={styles.confirmLabel}>{failed ? retryLabel : confirmLabel}</span>
              <span className={styles.working} aria-hidden="true" />
              {hold && !failed && (
                <span className={styles.fill} aria-hidden="true">
                  <span className={styles.confirmLabel}>{confirmLabel}</span>
                  <span className={styles.working} />
                </span>
              )}
            </button>
          </span>
        </div>
      );
    }
    if (item.face === "pending") {
      return (
        <div key={item.id} ref={onStage ? current : undefined} {...props}>
          <span className={`${styles.part} ${styles.status}`}>
            <svg className={styles.spinner} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
            <span>{item.restoring ? undoingLabel : pendingLabel}</span>
          </span>
        </div>
      );
    }
    return (
      <div key={item.id} ref={onStage ? current : undefined} {...props}>
        <span className={`${styles.part} ${styles.status}`}>
          <svg className={styles.check} viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <circle className={styles.checkDisc} cx="9" cy="9" r="8" />
            <path className={styles.checkTick} d="M5.6 9.3 7.8 11.4 12.4 6.7" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
          </svg>
          <span>{doneLabel}</span>
        </span>
        {canUndo && <span className={styles.part}><button type="button" className={styles.secondary} data-autofocus onClick={undo}>{undoLabel}</button></span>}
      </div>
    );
  };

  const said = busy ? pendingLabel : shown.face === "confirming" ? prompt : shown.face === "pending" ? (shown.restoring ? undoingLabel : pendingLabel) : shown.face === "done" ? (canUndo ? `${doneLabel}. ${undoLabel} is available.` : doneLabel) : shown.face === "failed" ? failedLabel : "";
  return (
    <div
      ref={root}
      className={[styles.root, className].filter(Boolean).join(" ")}
      data-state={shown.face}
      data-mode={mode}
      data-disabled={disabled || undefined}
      data-lead={shown.lead || undefined}
      data-busy={busy || undefined}
      aria-busy={busy || shown.face === "pending" || undefined}
      tabIndex={-1}
      style={{ "--cm-hold": `${holdMs}ms`, "--cm-timeout": `${timeout}ms` } as CSSProperties}
      onKeyDown={onKeyDown}
    >
      <div className={styles.surface} data-grow={size?.grow || undefined} style={{ width: size ? `${size.width}px` : "auto" }}>
        {leaving && face(leaving, false)}
        {face(shown, true)}
      </div>
      <span className={styles.srOnly} role="status" aria-live="polite">{said}</span>
    </div>
  );
}
