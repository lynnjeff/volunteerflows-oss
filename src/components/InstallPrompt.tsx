"use client";

import { useEffect, useRef, useState } from "react";
import { useInstall } from "@/lib/install";

const KEY = "vf-install-dismissed";

function ShareIcon() {
  return (
    <svg className="share-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12M8 7l4-4 4 4" />
      <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}

function IosGuide({ onClose }: { onClose: () => void }) {
  return (
    <>
      <div className="scrim fixed" onClick={onClose} />
      <section className="sheet fixed install-sheet" role="dialog" aria-modal="true" aria-labelledby="ios-guide-h">
        <div className="grabber" />
        <h2 id="ios-guide-h" className="ig-h">Add VolunteerFlows to your Home Screen</h2>
        <ol className="ig-steps">
          <li><span className="n">1</span>Tap <span className="pill"><ShareIcon /> Share</span> in Safari’s bottom bar</li>
          <li><span className="n">2</span>Scroll and tap <span className="pill">＋ Add to Home Screen</span></li>
          <li><span className="n">3</span>Tap <span className="pill">Add</span> in the top-right corner</li>
        </ol>
        <p className="ig-note">Then open VolunteerFlows from your Home Screen. You’ll sign in once there.</p>
        <button type="button" className="btn btn-primary" onClick={onClose}>Got it</button>
      </section>
      <div className="ig-arrow" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v15M6 13l6 6 6-6" /></svg>
      </div>
    </>
  );
}

function OpenInSafari({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const url = typeof window !== "undefined" ? window.location.origin + "/" : "";
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      ref.current?.focus();
      ref.current?.select();
      ref.current?.setSelectionRange(0, url.length);
      try {
        setCopied(document.execCommand("copy"));
      } catch {
        /* user can copy the selected text */
      }
    }
  }
  return (
    <>
      <div className="scrim fixed" onClick={onClose} />
      <section className="sheet fixed install-sheet" role="dialog" aria-modal="true" aria-labelledby="ios-safari-h">
        <div className="grabber" />
        <h2 id="ios-safari-h" className="ig-h">Open in Safari to install</h2>
        <p className="ig-note">On iPhone, only Safari can add VolunteerFlows to your Home Screen. Copy the link, open Safari, and paste it in the address bar.</p>
        <input ref={ref} className="input-el ig-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="App link" />
        <button type="button" className="btn btn-primary" onClick={copy}>{copied ? "Copied ✓" : "Copy link"}</button>
        <button type="button" className="btn btn-text" onClick={onClose}>Close</button>
      </section>
    </>
  );
}

/** variant: banner (dismissible, dashboard) | section (profile) | inline (login/invite) */
export function InstallPrompt({ variant = "banner" }: { variant?: "banner" | "section" | "inline" }) {
  const { mode, promptInstall } = useInstall();
  const [dismissed, setDismissed] = useState(true);
  const [sheet, setSheet] = useState<null | "ios" | "safari">(null);

  useEffect(() => {
    if (variant === "inline") return setDismissed(false);
    try {
      setDismissed(localStorage.getItem(KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, [variant]);

  if (mode === "hidden" || dismissed) return null;

  function dismiss() {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* ignore */
    }
    setDismissed(true);
  }
  function onInstall() {
    if (mode === "prompt") void promptInstall();
    else if (mode === "ios-safari") setSheet("ios");
    else setSheet("safari");
  }
  const label = mode === "ios-other" ? "How to install" : "Install app";
  const sheets = sheet === "ios" ? <IosGuide onClose={() => setSheet(null)} />
    : sheet === "safari" ? <OpenInSafari onClose={() => setSheet(null)} /> : null;

  if (variant === "section") {
    return (
      <section className="profile-section install-section">
        <div className="install-sec-h">
          <h2>App</h2>
          <button type="button" className="install-x" onClick={dismiss} aria-label="Dismiss install section">×</button>
        </div>
        <p className="ig-note">Install VolunteerFlows on your Home Screen. It opens like an app, with no app store.</p>
        <button type="button" className="btn btn-primary" onClick={onInstall}>{label}</button>
        {sheets}
      </section>
    );
  }
  if (variant === "inline") {
    return (
      <>
        <button type="button" className="btn btn-secondary install-inline" onClick={onInstall}>
          <span className="app-ic sm">VF</span>{label}
        </button>
        {sheets}
      </>
    );
  }
  return (
    <section className="card install compact" aria-label="Install VolunteerFlows">
      <div className="app-ic">VF</div>
      <div className="txt"><div className="t1">Install the app</div></div>
      <button type="button" className="add" onClick={onInstall}>{mode === "ios-other" ? "How" : "Install"}</button>
      <button type="button" className="install-x" onClick={dismiss} aria-label="Dismiss install banner">×</button>
      {sheets}
    </section>
  );
}
