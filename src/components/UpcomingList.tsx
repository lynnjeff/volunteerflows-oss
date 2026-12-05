"use client";

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { TimeRange } from "@/components/Time";
import { formatShortDay } from "@/lib/dates";
import { cancelSpotWithUndo } from "@/lib/cancel-signup";
import { shrinkToFit } from "@/lib/shrink-fit";

export type UpcomingRow = {
  id: string;
  slot_id: string;
  title: string;
  start_at: string;
  end_at: string;
  location: string | null;
  /** Member tag ("You", "Sam"); omitted for single-member families. */
  who?: string | null;
  /** False for another family member's signup: no cancel here. */
  mine?: boolean;
};

/** One-line row: shrinks the font from its CSS size to ~12px, then ellipsis (CSS). */
function FitLine({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => { shrinkToFit(el, (el.querySelector(".fit-t") as HTMLElement | null) ?? el); };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [children]);
  return <span ref={ref} className="l2 fit">{children}</span>;
}

/** Hours > Upcoming: tap a row to see details and cancel the spot. */
export function UpcomingList({ rows, tz, orgId, appUserId }: { rows: UpcomingRow[]; tz: string; orgId: string; appUserId: string }) {
  const supabase = useMemo(() => createClient(orgId), [orgId]);
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (rows.length === 0) {
    return <div className="li"><div><div className="l1">Nothing upcoming</div><div className="l2">Book a slot from Events</div></div></div>;
  }
  return (
    <>
      {rows.map((r) => {
        const isOpen = open === r.id;
        const started = +new Date(r.start_at) <= Date.now();
        const day = formatShortDay(new Date(r.start_at), tz);
        return (
          <div key={r.id} className={`li up-row${isOpen ? " open" : ""}`}>
            <button
              type="button"
              className="up-tap"
              aria-expanded={isOpen}
              onClick={() => { setErr(null); setOpen(isOpen ? null : r.id); }}
            >
              <span className="l1">{r.title}</span>
              <FitLine>
                <span className="fit-t">{day} · <TimeRange start={r.start_at} end={r.end_at} tz={tz} />{r.location ? ` · ${r.location}` : ""}</span>
                {r.who ? <span className="who-tag">{r.who}</span> : null}
              </FitLine>
              <span className="up-chev" aria-hidden>›</span>
            </button>
            {isOpen ? (
              <div className="up-actions">
                {r.mine === false ? (
                  <p className="hint">This is {r.who ?? "another family member"}’s spot. They can cancel it from their own Hours tab.</p>
                ) : started ? (
                  <p className="hint">This slot has started, so it can’t be canceled here. Contact your volunteer coordinator.</p>
                ) : (
                  <button
                    type="button"
                    className="btn-danger-text"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setErr(null);
                      const res = await cancelSpotWithUndo({
                        supabase, signupId: r.id, slotId: r.slot_id, orgId, appUserId, title: r.title,
                        when: day,
                        onChange: () => { setOpen(null); router.refresh(); },
                      });
                      setBusy(false);
                      if (res) setErr(res);
                    }}
                  >
                    {busy ? "Canceling…" : "Cancel my spot"}
                  </button>
                )}
                {err ? <p className="field-err" role="alert">{err}</p> : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
