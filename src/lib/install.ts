"use client";

import { useEffect, useState } from "react";

type BIPEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
type W = Window & { __vfBip?: BIPEvent | null; __vfInstalled?: boolean };

export type InstallMode = "hidden" | "prompt" | "ios-safari" | "ios-other";

// Module-level store survives client navigations. The inline script in
// layout.tsx captures beforeinstallprompt before React hydrates.
const listeners = new Set<() => void>();
let wired = false;
function emit() {
  listeners.forEach((l) => l());
}
function wire() {
  if (wired || typeof window === "undefined") return;
  wired = true;
  const w = window as W;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    w.__vfBip = e as BIPEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    w.__vfBip = null;
    w.__vfInstalled = true;
    emit();
  });
  window.addEventListener("vf-bip", emit);
}

export function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function iosKind(): "safari" | "other" | null {
  const ua = navigator.userAgent;
  const iOS =
    /iPhone|iPad|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!iOS) return null;
  const inApp = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|FBAN|FBAV|FB_IAB|Instagram|Line\/|LinkedInApp|Twitter|Snapchat|Pinterest|GoogleApp|Gmail|MicroMessenger/i.test(ua);
  const safariToken = /Safari\//.test(ua) && /Version\//.test(ua);
  return !inApp && safariToken ? "safari" : "other";
}

function compute(): InstallMode {
  const w = window as W;
  if (w.__vfInstalled || isStandalone()) return "hidden";
  const ios = iosKind();
  if (ios === "safari") return "ios-safari";
  if (ios === "other") return "ios-other";
  return w.__vfBip ? "prompt" : "hidden";
}

export function useInstall() {
  const [mode, setMode] = useState<InstallMode>("hidden");
  useEffect(() => {
    wire();
    const update = () => setMode(compute());
    update();
    listeners.add(update);
    const mq = window.matchMedia("(display-mode: standalone)");
    mq.addEventListener?.("change", update);
    return () => {
      listeners.delete(update);
      mq.removeEventListener?.("change", update);
    };
  }, []);

  async function promptInstall() {
    const w = window as W;
    const e = w.__vfBip;
    if (!e) return;
    await e.prompt();
    try {
      const { outcome } = await e.userChoice;
      if (outcome === "accepted") w.__vfInstalled = true;
    } catch {
      /* ignore */
    }
    w.__vfBip = null; // a prompt event can only be used once
    emit();
  }

  return { mode, promptInstall };
}
