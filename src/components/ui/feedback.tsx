"use client";

import { useEffect, useRef, useState } from "react";

/* ---------- Toasts ---------- */
export type ToastOpts = { kind?: "ok" | "error"; action?: { label: string; run: () => void | Promise<void> }; ms?: number };
type ToastItem = ToastOpts & { id: number; msg: string };
let toastSink: ((t: ToastItem) => void) | null = null;
let nextId = 1;
export function toast(msg: string, opts: ToastOpts = {}) {
  toastSink?.({ id: nextId++, msg, ...opts });
}

/* ---------- Confirm dialog ---------- */
export type ConfirmOpts = { title: string; body?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean };
type Pending = ConfirmOpts & { resolve: (ok: boolean) => void };
let confirmSink: ((p: Pending) => void) | null = null;
/** In-app replacement for window.confirm(). Resolves true when confirmed. */
export function confirmDialog(opts: ConfirmOpts): Promise<boolean> {
  return new Promise((resolve) => {
    if (!confirmSink) return resolve(window.confirm(opts.body ? `${opts.title}\n\n${opts.body}` : opts.title));
    confirmSink({ ...opts, resolve });
  });
}

/** Mounted once in the root layout. */
export function FeedbackHost() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [ask, setAsk] = useState<Pending | null>(null);
  const dlg = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    toastSink = (t) => {
      setToasts((xs) => [...xs.slice(-2), t]);
    };
    confirmSink = (p) => setAsk(p);
    return () => { toastSink = null; confirmSink = null; };
  }, []);

  useEffect(() => {
    const d = dlg.current;
    if (!d) return;
    if (ask && !d.open) d.showModal?.();
    if (!ask && d.open) d.close();
  }, [ask]);

  const answer = (ok: boolean) => {
    ask?.resolve(ok);
    setAsk(null);
  };

  return (
    <>
      <dialog ref={dlg} className="vf-dialog" aria-labelledby="vf-dlg-t" onCancel={(e) => { e.preventDefault(); answer(false); }}>
        {ask ? (
          <form method="dialog" onSubmit={(e) => { e.preventDefault(); answer(true); }}>
            <h2 id="vf-dlg-t">{ask.title}</h2>
            {ask.body ? <p>{ask.body}</p> : null}
            <div className="vf-dialog-acts">
              <button type="button" className="btn btn-secondary" onClick={() => answer(false)}>{ask.cancelLabel ?? "Keep"}</button>
              <button type="submit" className={`btn ${ask.danger ? "btn-danger" : "btn-primary"}`} autoFocus>{ask.confirmLabel ?? "Confirm"}</button>
            </div>
          </form>
        ) : null}
      </dialog>
      <div className="vf-toasts" aria-live="polite" role="status">
        {toasts.map((t) => (
          <Toast key={t.id} t={t} dismiss={() => setToasts((xs) => xs.filter((x) => x.id !== t.id))} />
        ))}
      </div>
    </>
  );
}

/** One toast: 7s with an action (4s otherwise); the timer pauses while hovered or focused. */
function Toast({ t, dismiss }: { t: ToastItem; dismiss: () => void }) {
  const left = useRef(t.ms ?? (t.action ? 7000 : 4000));
  const started = useRef(0);
  const timer = useRef<number | null>(null);
  const hold = useRef({ hover: false, focus: false });
  const start = () => {
    if (timer.current != null || hold.current.hover || hold.current.focus) return;
    started.current = Date.now();
    timer.current = window.setTimeout(dismiss, left.current);
  };
  const pause = () => {
    if (timer.current == null) return;
    window.clearTimeout(timer.current);
    timer.current = null;
    left.current = Math.max(1500, left.current - (Date.now() - started.current));
  };
  useEffect(() => {
    start();
    return () => { if (timer.current != null) window.clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (k: "hover" | "focus", v: boolean) => { hold.current[k] = v; if (v) pause(); else start(); };
  return (
    <div
      className={`vf-toast${t.kind === "error" ? " err" : ""}`}
      onMouseEnter={() => set("hover", true)}
      onMouseLeave={() => set("hover", false)}
      onFocus={() => set("focus", true)}
      onBlur={() => set("focus", false)}
    >
      <span>{t.msg}</span>
      {t.action ? (
        <button type="button" onClick={async () => { dismiss(); await t.action!.run(); }}>{t.action.label}</button>
      ) : null}
    </div>
  );
}
