"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { resetCalendarLinkAction } from "@/app/actions/calendar";
import { useSheetGestures } from "@/lib/use-sheet-gestures";
import { shrinkToFit } from "@/lib/shrink-fit";
import { feedHttps, feedWebcal, googleFeed, googleShift, outlookFeed, outlookShift, shiftHttps, type ShiftFacts } from "@/lib/calendar/links";

type Links = { token: string; sig?: string | null; school?: string | null };

/* ---------- one-line text that shrinks to fit (320px) ---------- */
function Fit({ as: Tag = "span", className = "", drag, children }: { as?: "span" | "div" | "p" | "h3"; className?: string; drag?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => { shrinkToFit(el, el, 8); };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    void document.fonts?.ready.then(fit);
    return () => ro?.disconnect();
  }, [children]);
  const T = Tag as "span";
  return <T ref={ref as React.RefObject<HTMLSpanElement>} className={`atc-fit ${className}`} {...(drag ? { "data-sheet-drag": "" } : {})}>{children}</T>;
}

const CHEV = (
  <svg className="atc-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
);
const BACK = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
);
function Ico({ children }: { children: ReactNode }) {
  return <span className="atc-ico" aria-hidden="true">{children}</span>;
}
const svg = (inner: ReactNode) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" />{inner}</svg>
);
const I_APPLE = <Ico>{svg(<path d="M8 14h3M8 17h8" />)}</Ico>;
const I_GOOGLE = <Ico>{svg(<circle cx="12" cy="15.5" r="2.2" />)}</Ico>;
const I_OUTLOOK = <Ico>{svg(<path d="M7 14h10v5H7z" />)}</Ico>;
const I_LINK = (
  <Ico><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.07 0l1.4-1.4a5 5 0 0 0-7.07-7.07L10 5.9" /><path d="M14 11a5 5 0 0 0-7.07 0L5.5 12.4a5 5 0 0 0 7.07 7.07L14 18.1" /></svg></Ico>
);

/** A provider row. An address makes it a link; otherwise it is a button. Disabled until the links have loaded. */
function Row({ icon, name, hint, href, newTab, onClick, sec, noChev, disabled }: {
  icon: ReactNode; name: string; hint?: string; href?: string; newTab?: boolean; onClick?: () => void; sec?: boolean; noChev?: boolean; disabled?: boolean;
}) {
  const inner = (
    <>
      {icon}
      <Fit className="atc-pname">{name}</Fit>
      {hint ? <Fit className="atc-phint">{hint}</Fit> : null}
      {noChev ? null : CHEV}
    </>
  );
  const cls = `atc-prow${sec ? " sec" : ""}`;
  if (href && !disabled) {
    return <a className={cls} href={href} {...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})} onClick={onClick}>{inner}</a>;
  }
  return <button type="button" className={cls} disabled={disabled} aria-disabled={disabled || undefined} onClick={onClick}>{inner}</button>;
}

async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

const famLabel = (f: string) => (/family$/i.test(f.trim()) ? f.trim() : `${f.trim()} family`);

/* =====================================================================
   Hours page: "Add my shifts to Calendar" row + sheets
   ===================================================================== */
export function HoursCalendarRow({ orgId, origin, familyName, openOnLoad = false }: { orgId: string; origin: string; familyName: string; openOnLoad?: boolean }) {
  const supabase = useMemo(() => createClient(orgId), [orgId]);
  const [view, setView] = useState<"closed" | "main" | "google" | "outlook">("closed");
  const [links, setLinks] = useState<Links | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const sheetRef = useRef<HTMLElement>(null);
  const open = view !== "closed";
  // Arrived from the email link (?calendar=1): open the sheet once, then drop the param so a refresh doesn't reopen it.
  useEffect(() => {
    if (!openOnLoad) return;
    setView("main");
    const u = new URL(window.location.href);
    if (u.searchParams.has("calendar")) { u.searchParams.delete("calendar"); window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash); }
  }, [openOnLoad]);
  useSheetGestures(sheetRef, { open, onClose: () => setView("closed"), canDismiss: !asking && !busy });

  useEffect(() => {
    if (!open || links || failed) return;
    let live = true;
    void supabase.rpc("my_calendar_links").then(({ data, error }) => {
      if (!live) return;
      const d = data as Links | null;
      if (error || !d?.token) setFailed(true); else setLinks(d);
    });
    return () => { live = false; };
  }, [open, links, failed, supabase]);
  useEffect(() => { if (!asking) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") setAsking(false); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [asking]);

  const name = `${famLabel(familyName)}`;
  const feed = links ? feedHttps(origin, links.token) : "";
  const doCopy = async () => { if (!feed) return; const ok = await copy(feed); setCopied(ok); if (ok) window.setTimeout(() => setCopied(false), 2000); };
  const doReset = async () => {
    setBusy(true);
    setResetMsg(null);
    const r = await resetCalendarLinkAction();
    setBusy(false);
    if (r.error || !r.token) {
      // Refused (test site) or failed: keep the dialog and the current link, show the reason.
      setResetMsg(r.error ?? "Couldn’t reset your calendar link. Try again in a moment.");
      return;
    }
    setAsking(false);
    setLinks({ token: r.token });
    setView("main");
  };
  const reset = <button type="button" className="atc-reset" onClick={() => { setResetMsg(null); setAsking(true); }}><Fit>Reset calendar link</Fit></button>;

  return (
    <>
      <button type="button" className="atc-addrow" onClick={() => { setFailed(false); setView("main"); }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /><path d="M12 13v4M10 15h4" /></svg>
        <Fit>Add my shifts to Calendar</Fit>
        {CHEV}
      </button>
      {open ? (
        <>
          <div className="scrim fixed" onClick={() => { if (!asking && !busy) setView("closed"); }} />
          <section ref={sheetRef} className="sheet fixed cal-sheet atc-sheet" role="dialog" aria-modal="true"
            aria-label={view === "google" ? "Add to Google Calendar" : view === "outlook" ? "Add to Outlook" : "Add my shifts to Calendar"}>
            <div className="grabber" data-sheet-drag />
            {view !== "main" ? (
              <button type="button" className="atc-back" data-sheet-drag onClick={() => setView("main")}>{BACK} Back</button>
            ) : null}
            {view === "main" ? (
              <>
                <Fit as="h3" className="atc-title" drag>Add my shifts to Calendar</Fit>
                <Fit as="p" className="atc-expl">Your calendar updates automatically when shifts change or are cancelled.</Fit>
                <Fit as="p" className="atc-scope">Includes upcoming shifts for the {name}.</Fit>
                {failed ? <p className="form-error" role="alert">Couldn’t load your calendar. Try again in a moment.</p> : null}
                <Row icon={I_APPLE} name="Apple Calendar" hint="iPhone, iPad, Mac" href={links ? feedWebcal(origin, links.token) : undefined} disabled={!links} />
                <Row icon={I_GOOGLE} name="Google Calendar" onClick={() => setView("google")} disabled={!links} />
                <Row icon={I_OUTLOOK} name="Outlook" onClick={() => setView("outlook")} disabled={!links} />
                <Row icon={I_LINK} name={copied ? "Link copied" : "Copy link"} sec noChev onClick={doCopy} disabled={!links} />
                {reset}
              </>
            ) : (
              <>
                <Fit as="h3" className="atc-title" drag>{view === "google" ? "Add to Google Calendar" : "Add to Outlook"}</Fit>
                <Fit as="p" className="atc-howto">Copy the link.</Fit>
                <Fit as="p" className="atc-howto">{view === "google" ? "In Google Calendar, choose Other calendars › From URL and paste it." : "In Outlook, choose Add calendar › Subscribe from web and paste it."}</Fit>
                <button type="button" className="atc-copybtn" onClick={doCopy} disabled={!links}><Fit>{copied ? "Link copied" : "Copy link"}</Fit></button>
                <Fit as="p" className="atc-hint">{view === "google" ? "Google" : "Outlook"} can take a few hours to update.</Fit>
                {reset}
              </>
            )}
          </section>
          {asking ? (
            <div className="atc-modal" onClick={() => !busy && setAsking(false)}>
              <div className="atc-dialog" role="alertdialog" aria-modal="true" aria-label="Reset your calendar link" onClick={(e) => e.stopPropagation()}>
                <Fit as="h3">Reset your calendar link?</Fit>
                <p>The old link stops working right away. You’ll need to add your shifts to your calendar again.</p>
                {resetMsg ? <p className="form-error" role="alert">{resetMsg}</p> : null}
                <div className="atc-actions">
                  <button type="button" className="atc-btn ghost" disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
                  <button type="button" className="atc-btn danger" disabled={busy} onClick={doReset}>{busy ? "Resetting…" : "Reset link"}</button>
                </div>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/* =====================================================================
   Events > "Yours" card: Add to Calendar link + This shift / All my shifts menu
   ===================================================================== */
export function YoursCalendarMenu({ orgId, origin, signupId, shift, calName }: { orgId: string; origin: string; signupId: string; shift: ShiftFacts; calName: string }) {
  const supabase = useMemo(() => createClient(orgId), [orgId]);
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<"this" | "all">("this");
  const [links, setLinks] = useState<Links | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open || links || failed) return;
    let live = true;
    void supabase.rpc("my_calendar_links", { p_signup: signupId }).then(({ data, error }) => {
      if (!live) return;
      const d = data as Links | null;
      if (error || !d?.token) setFailed(true); else setLinks(d);
    });
    return () => { live = false; };
  }, [open, links, failed, supabase, signupId]);
  useEffect(() => {
    if (!open) return;
    const down = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open]);

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const ready = !!links;
  const one = scope === "this";
  const apple = !links ? undefined : one ? (links.sig ? shiftHttps(origin, signupId, links.sig) : undefined) : feedWebcal(origin, links.token);
  const google = !links ? undefined : one ? googleShift(shift) : googleFeed(origin, links.token);
  const outlook = !links ? undefined : one ? outlookShift(shift) : outlookFeed(origin, links.token, calName);
  const close = () => setOpen(false);

  return (
    <span ref={box} className="atc-yours" onClick={stop} onKeyDown={stop}>
      <button type="button" className={`atc-mini${open ? " on" : ""}`} aria-expanded={open} onClick={() => { setFailed(false); setOpen((v) => !v); }}>
        Add to Calendar
      </button>
      {open ? (
        <div className="atc-pop" role="dialog" aria-label="Add to Calendar">
          <div className="atc-toggle" role="group" aria-label="Which shifts">
            <button type="button" aria-pressed={one} className={one ? "on" : ""} onClick={() => setScope("this")}><Fit>This shift</Fit></button>
            <button type="button" aria-pressed={!one} className={!one ? "on" : ""} onClick={() => setScope("all")}><Fit>All my shifts</Fit></button>
          </div>
          {failed ? <p className="form-error" role="alert">Couldn’t load. Try again.</p> : null}
          <Row icon={I_APPLE} name="Apple Calendar" hint="iPhone, iPad, Mac" href={apple} newTab={one} onClick={close} disabled={!ready || !apple} />
          <Row icon={I_GOOGLE} name="Google Calendar" href={google} newTab onClick={close} disabled={!ready} />
          <Row icon={I_OUTLOOK} name="Outlook" href={outlook} newTab onClick={close} disabled={!ready} />
        </div>
      ) : null}
    </span>
  );
}
