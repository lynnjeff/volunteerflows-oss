"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Bottom-sheet behaviour for touch devices:
 *  - locks background scroll while open (body position:fixed, exact scroll restored on close),
 *  - swipe down on the handle/header (any element with data-sheet-drag), or on the content when it
 *    is scrolled to the top, drags the sheet and dismisses it past a threshold (distance or velocity),
 *  - an early release snaps back,
 *  - content inside the sheet still scrolls; touches that would only rubber-band (scrim, sheet edges)
 *    are cancelled so nothing leaks to the page behind,
 *  - Escape closes.
 * `canDismiss` false (e.g. while saving) blocks dismissal; the sheet snaps back instead.
 */
const DIST_PX = 120;
const DIST_FRAC = 0.3;
const VELOCITY = 0.5; // px per ms
const ANIM_MS = 200;

export function useSheetGestures(
  ref: RefObject<HTMLElement | null>,
  { open, onClose, canDismiss = true }: { open: boolean; onClose: () => void; canDismiss?: boolean },
) {
  const latest = useRef({ onClose, canDismiss });
  latest.current = { onClose, canDismiss };

  // Background scroll lock.
  useEffect(() => {
    if (!open) return;
    const body = document.body;
    const y = window.scrollY;
    const x = window.scrollX;
    const prev = {
      position: body.style.position, top: body.style.top, left: body.style.left,
      right: body.style.right, width: body.style.width, overflow: body.style.overflow,
    };
    body.style.position = "fixed";
    body.style.top = `-${y}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    return () => {
      body.style.position = prev.position;
      body.style.top = prev.top;
      body.style.left = prev.left;
      body.style.right = prev.right;
      body.style.width = prev.width;
      body.style.overflow = prev.overflow;
      window.scrollTo(x, y);
    };
  }, [open]);

  // Escape closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && latest.current.canDismiss) latest.current.onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // Touch drag + rubber-band guard.
  useEffect(() => {
    if (!open) return;
    const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let g: {
      y0: number; fromHandle: boolean; inside: boolean; dragging: boolean; dy: number;
      lastY: number; lastT: number; v: number;
    } | null = null;
    let timer: number | undefined;

    const sheetEl = () => ref.current;
    const setY = (el: HTMLElement, dy: number, animate: boolean) => {
      el.style.transition = animate && !reduced() ? `transform ${ANIM_MS}ms ease-out` : "none";
      el.style.transform = `translateX(-50%) translateY(${dy}px)`;
    };
    const clear = (el: HTMLElement) => { el.style.transition = ""; el.style.transform = ""; };

    const onStart = (e: TouchEvent) => {
      const el = sheetEl();
      if (!el || e.touches.length !== 1) { g = null; return; }
      window.clearTimeout(timer);
      clear(el);
      const t = e.touches[0];
      const target = e.target as Element | null;
      const inside = !!target && el.contains(target);
      g = {
        y0: t.clientY, inside, dragging: false, dy: 0, lastY: t.clientY, lastT: e.timeStamp, v: 0,
        fromHandle: inside && !!target!.closest("[data-sheet-drag]"),
      };
    };

    const onMove = (e: TouchEvent) => {
      const el = sheetEl();
      if (!el) return;
      if (e.touches.length !== 1 || !g) { if (e.cancelable) e.preventDefault(); return; }
      const t = e.touches[0];
      const dy = t.clientY - g.y0;
      if (!g.inside) { if (e.cancelable) e.preventDefault(); return; } // scrim / outside: never scroll the page
      const atTop = el.scrollTop <= 0;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      if (!g.dragging) {
        if (dy > 0 && (g.fromHandle || atTop)) g.dragging = true;
      }
      if (g.dragging) {
        if (e.cancelable) e.preventDefault();
        g.dy = Math.max(0, dy);
        const dt = e.timeStamp - g.lastT;
        if (dt > 0) g.v = (t.clientY - g.lastY) / dt;
        g.lastY = t.clientY; g.lastT = e.timeStamp;
        setY(el, g.dy, false);
        return;
      }
      // Not dragging: allow native scroll only when the sheet can actually scroll that way.
      const scrollsUp = dy < 0 && !atBottom;   // finger up = content moves up = scrollTop grows
      const scrollsDown = dy > 0 && !atTop;
      if (g.fromHandle || (!scrollsUp && !scrollsDown)) { if (e.cancelable) e.preventDefault(); }
    };

    const finish = (cancelled: boolean) => {
      const el = sheetEl();
      const cur = g;
      g = null;
      if (!el || !cur || !cur.dragging) return;
      const far = cur.dy >= Math.min(DIST_PX, el.offsetHeight * DIST_FRAC);
      const fast = cur.v > VELOCITY && cur.dy > 8;
      if (!cancelled && (far || fast) && latest.current.canDismiss) {
        if (reduced()) { latest.current.onClose(); return; }
        setY(el, el.offsetHeight, true);
        timer = window.setTimeout(() => latest.current.onClose(), ANIM_MS);
      } else if (reduced()) {
        clear(el);
      } else {
        setY(el, 0, true);
        timer = window.setTimeout(() => { if (sheetEl() === el) clear(el); }, ANIM_MS);
      }
    };
    const onEnd = () => finish(false);
    const onCancel = () => finish(true);

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd, { passive: true });
    document.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onCancel);
      const el = sheetEl();
      if (el) clear(el);
    };
  }, [open, ref]);
}
