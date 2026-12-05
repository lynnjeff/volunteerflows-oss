"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shrinkToFit } from "@/lib/shrink-fit";
import Link from "next/link";
import { headline, heroNum, linkAria, miniAria, ringAria, ringDash, ringNumbers, schoolYear, RING_R, type FamilyProgress } from "@/lib/family-ring";

/** Family hours ring card + sticky mini bar. Spec: design/family-ring.md. */
export function FamilyRing({ p, variant = "home" }: { p: FamilyProgress; variant?: "home" | "tab" }) {
  const home = variant === "home";
  const n = ringNumbers(p);
  const big = ringDash(RING_R, n.doneFrac, n.planFrac, 2.5);
  const mini = ringDash(8.5, n.met ? 1 : n.doneFrac, n.planFrac, 1);
  const ref = useRef<HTMLElement>(null);
  const [away, setAway] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!home) return;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([e]) => setAway(!e.isIntersecting && e.boundingClientRect.bottom <= 0),
      { threshold: 0 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [home]);

  // Home card: shrink the family name to fit beside "View hours ›" (min ~12px);
  // if it still doesn't fit, stack the hint on its own line instead of truncating.
  const topRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const top = topRef.current;
    if (!home || !top) return;
    const name = top.querySelector<HTMLElement>(".fr-name");
    if (!name) return;
    const fit = () => {
      top.classList.remove("stack");
      if (shrinkToFit(name)) return;
      top.classList.add("stack");
      shrinkToFit(name); // full row now; ellipsis only as a last resort
    };
    fit();
    const box = top.parentElement ?? top;
    let w = box.clientWidth;
    // Re-fit on width changes only (stacking changes height, which must not loop).
    const ro = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => { if (box.clientWidth !== w) { w = box.clientWidth; fit(); } })
      : null;
    ro?.observe(box);
    return () => ro?.disconnect();
  }, [home, p.familyName]);

  function backToCard() {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const top = (ref.current?.getBoundingClientRect().top ?? 0) + window.scrollY - 8;
    window.scrollTo({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
  }

  const done = heroNum(n.done);
  const goal = heroNum(n.goal);
  const showCarry = n.hasGoal && p.carry > 0 && p.target != null;

  const body = (
        <div className="fr-row">
          {n.hasGoal ? (
            <div className="fr-ring">
              <svg width="104" height="104" viewBox="0 0 104 104" role="img" aria-label={home ? undefined : ringAria(p.familyName, n)} aria-hidden={home ? true : undefined}
                style={{ ["--fr-c" as string]: big.C }}>
                <defs>
                  <pattern id="fr-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="5" height="5" fill="var(--fr-plan)" />
                    <rect x="3" width="2" height="5" fill="var(--fr-plan-hatch)" />
                  </pattern>
                </defs>
                <circle cx="52" cy="52" r="44" fill="none" stroke="var(--fr-track)" strokeWidth="12" />
                {big.done ? (
                  <circle className="fr-arc-done" cx="52" cy="52" r="44" fill="none" stroke="var(--fr-done)" strokeWidth="12"
                    strokeDasharray={big.done} transform="rotate(-90 52 52)" />
                ) : null}
                {big.plan ? (
                  <circle className={`fr-arc-plan${big.done ? " after" : ""}`} cx="52" cy="52" r="44" fill="none" stroke="url(#fr-hatch)" strokeWidth="12"
                    strokeDasharray={big.plan} transform="rotate(-90 52 52)" />
                ) : null}
              </svg>
              <div className="fr-c" aria-hidden="true">
                <span className={`fr-n${done.length > 3 ? " sm" : ""}`}>{done}</span>
                <span className="fr-o">of {goal} h</span>
              </div>
            </div>
          ) : null}
          <div className="fr-txt">
            <div className="fr-top" ref={topRef}>
              <span className="trunc fr-name">{p.familyName ?? "Your family"}</span>
              {home
                ? <span className="fr-view" aria-hidden="true">View hours<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg></span>
                : <span className="fr-yr">{schoolYear()}</span>}
            </div>
            <div className="fr-big">{headline(n)}</div>
            <div className="fr-key">
              <span><i className="fr-sw done" /><b>{done}</b> done</span>
              <span><i className="fr-sw plan" /><b>{heroNum(n.planned)}</b> signed up{n.met ? " extra" : ""}</span>
            </div>
            {showCarry ? <div className="fr-carry">{heroNum(p.target!)} required + {heroNum(p.carry)} carried over</div> : null}
            {n.met ? <div className="fr-carry fr-extra">Extra hours still count</div> : null}
          </div>
        </div>
  );

  return (
    <>
      <section ref={ref} className={`fr-hero${home ? " lc" : ""}${n.met ? " met" : ""}`} aria-label={home ? undefined : "Your family’s hours"}>
        {home ? <Link className="fr-link" href="/dashboard" aria-label={linkAria(n)}>{body}</Link> : body}
      </section>

      {home ? <div className="fr-mini-wrap">
        <button type="button" className={`fr-mini${away ? " on" : ""}`} onClick={backToCard}
          aria-hidden={!away} tabIndex={away ? 0 : -1} aria-label={miniAria(n)}>
          {n.hasGoal ? (
            <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
              <circle cx="11" cy="11" r="8.5" fill="none" stroke="var(--fr-track)" strokeWidth="3.5" />
              {mini.done ? <circle cx="11" cy="11" r="8.5" fill="none" stroke="var(--fr-done)" strokeWidth="3.5" strokeDasharray={mini.done} transform="rotate(-90 11 11)" /> : null}
              {mini.plan ? <circle cx="11" cy="11" r="8.5" fill="none" stroke="var(--fr-plan)" strokeWidth="3.5" strokeDasharray={mini.plan} transform="rotate(-90 11 11)" /> : null}
            </svg>
          ) : null}
          <span className="fr-mt">
            {!n.hasGoal ? <>{done} <span className="u">h done</span></>
              : n.met ? <>✓ Goal met <span className="u">· {done} h</span></>
              : <>{done} <span className="u">of {goal} h ·</span> {heroNum(n.toGo)} <span className="u">to go</span></>}
          </span>
          <svg className="fr-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
        </button>
      </div> : null}
    </>
  );
}
