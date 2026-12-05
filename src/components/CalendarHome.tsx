"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useSheetGestures } from "@/lib/use-sheet-gestures";
import {
  addDays,
  dateFromYmd,
  dayStartUtc,
  formatLongDay,
  formatMonthTitle,
  mondayIndex,
  startOfWeekMonday,
  toZonedParts,
  ymdKey,
} from "@/lib/dates";
import { timeText } from "@/lib/format";
import { Time, TimeRange } from "@/components/Time";
import { cancelSpotWithUndo } from "@/lib/cancel-signup";
import { edgeOf, stepWithinWeek, visibleDays } from "@/lib/week-step";
import { YoursCalendarMenu } from "@/components/AddToCalendar";
import { sendSignupConfirmationAction } from "@/app/actions/signup-email";

type View = "week" | "month";
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

export type CalSlot = {
  id: string;
  event_id: string;
  event_title: string;
  title: string;
  description: string | null;
  location: string | null;
  start_at: string;
  end_at: string;
  capacity: number;
  taken: number;
  my_signup_id: string | null;
  my_status: string | null;
};
type DaySummary = { day: string; open_slots: number; booked: boolean | null };

function isMine(s: CalSlot) {
  return s.my_status === "signed_up" || s.my_status === "completed";
}

export function CalendarHome({
  timeZone = "America/New_York",
  orgId,
  appUserId,
  origin,
  schoolName,
}: {
  timeZone?: string;
  orgId: string;
  appUserId: string;
  /** Public address of the app, for calendar links. */
  origin: string;
  schoolName: string;
}) {
  const supabase = useMemo(() => createClient(orgId), [orgId]);
  const today = useMemo(() => dateFromYmd(ymdKey(new Date(), timeZone)), [timeZone]);
  // First day shown: today, or the coming Monday on a weekend. Computed the
  // same way on the server and in the browser, so there's no jump after load.
  const firstDay = useMemo(() => {
    const i = mondayIndex(today);
    return i >= 5 ? addDays(today, 7 - i) : today;
  }, [today]);
  const [view, setView] = useState<View>("week");
  const [selected, setSelected] = useState<Date>(firstDay);
  const [monthAnchor, setMonthAnchor] = useState<Date>(firstDay);
  // Week slot data cached by Monday ymd, so stepping across weeks can await it.
  const [weeks, setWeeks] = useState<Record<string, CalSlot[]>>({});
  const weekReq = useRef(new Map<string, Promise<CalSlot[]>>());
  const [stepping, setStepping] = useState(false);
  const [summaries, setSummaries] = useState<Record<string, Record<string, DaySummary> | "error">>({});
  const inflight = useRef(new Set<string>());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<CalSlot | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<CalSlot | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const sheetRef = useRef<HTMLElement>(null);
  useSheetGestures(sheetRef, { open: !!sheet, onClose: () => setSheet(null), canDismiss: !busy });

  const monday = useMemo(() => startOfWeekMonday(selected, timeZone), [selected, timeZone]);
  const weekKey = ymdKey(monday, timeZone);

  // Week: Mon 00:00 → next Mon 00:00 (org time). Cached; force=true refetches.
  const fetchWeek = useCallback(async (mon: Date, force = false): Promise<CalSlot[]> => {
    const key = ymdKey(mon, timeZone);
    if (!force) {
      const p = weekReq.current.get(key);
      if (p) return p;
    }
    const p = (async () => {
      const from = dayStartUtc(mon, timeZone).toISOString();
      const to = dayStartUtc(addDays(mon, 7), timeZone).toISOString();
      const { data, error } = await supabase.rpc("calendar_slots", { p_from: from, p_to: to });
      if (error) {
        weekReq.current.delete(key);
        throw error;
      }
      const rows = (data ?? []) as CalSlot[];
      setWeeks((w) => ({ ...w, [key]: rows }));
      return rows;
    })();
    weekReq.current.set(key, p);
    return p;
  }, [supabase, timeZone]);

  const loadWeek = useCallback(async (): Promise<CalSlot[] | null> => {
    setLoadError(null);
    try { return await fetchWeek(monday, true); }
    catch {
      setLoadError("Couldn’t load this week. Pull to refresh or try again.");
      setWeeks((w) => ({ ...w, [weekKey]: w[weekKey] ?? [] }));
      return null;
    }
  }, [fetchWeek, monday, weekKey]);

  useEffect(() => {
    if (view !== "week") return;
    setLoadError(null);
    fetchWeek(monday)
      .then(() => {
        // Prefetch neighbours so the arrows can cross weeks without waiting.
        void fetchWeek(addDays(monday, 7)).catch(() => {});
        void fetchWeek(addDays(monday, -7)).catch(() => {});
      })
      .catch(() => {
        setLoadError("Couldn’t load this week. Pull to refresh or try again.");
        setWeeks((w) => ({ ...w, [weekKey]: w[weekKey] ?? [] }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekKey, view]);
  const slots: CalSlot[] | null = weeks[weekKey] ?? null;

  // Month: per-day summary for the visible month only.
  const monthParts = toZonedParts(monthAnchor, "UTC");
  const monthKey = `${monthParts.year}-${monthParts.month}`;
  // Month summaries are cached per month and prefetched (current month on
  // first load, neighbours when the month view is open) so dots don't lag.
  const loadMonth = useCallback(async (y: number, m: number) => {
    const key = `${y}-${m}`;
    if (inflight.current.has(key)) return;
    inflight.current.add(key);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const pad = (n: number) => String(n).padStart(2, "0");
    const { data, error } = await supabase.rpc("calendar_month_summary", {
      p_from: `${y}-${pad(m)}-01`,
      p_to: `${y}-${pad(m)}-${pad(last)}`,
    });
    if (error) {
      inflight.current.delete(key);
      setSummaries((x) => ({ ...x, [key]: "error" }));
      return;
    }
    const map: Record<string, DaySummary> = {};
    for (const r of (data ?? []) as DaySummary[]) map[r.day] = r;
    setSummaries((x) => ({ ...x, [key]: map }));
  }, [supabase]);
  useEffect(() => {
    const y = monthParts.year, m = monthParts.month;
    void loadMonth(y, m);
    if (view === "month") {
      void loadMonth(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
      void loadMonth(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey, view]);
  const monthData = summaries[monthKey];
  const summary: Record<string, DaySummary> = monthData && monthData !== "error" ? monthData : {};
  const monthLoading = monthData === undefined;

  const slotsByDay = useMemo(() => {
    const m: Record<string, CalSlot[]> = {};
    for (const s of slots ?? []) {
      const k = ymdKey(new Date(s.start_at), timeZone);
      (m[k] ||= []).push(s);
    }
    return m;
  }, [slots, timeZone]);

  const daysWithSlots = useCallback((rows: CalSlot[]) => new Set(rows.map((x) => ymdKey(new Date(x.start_at), timeZone))), [timeZone]);
  // Mon–Fri always; Sat/Sun only if that day has slots. The selection never adds a day.
  const weekDays = useMemo(
    () => visibleDays(weekKey, new Set(Object.keys(slotsByDay))).map(dateFromYmd),
    [weekKey, slotsByDay],
  );

  const selKey = ymdKey(selected, timeZone);
  const daySlots = slotsByDay[selKey] ?? [];

  function goToday() {
    setConfirm(null);
    setSelected(firstDay);
    setMonthAnchor(firstDay);
  }

  function shiftWeek(dir: -1 | 1) {
    setConfirm(null);
    setSelected(addDays(monday, dir * 7));
  }

  // Week view arrows: move only between visible days. At a week edge, load
  // (or await) the neighbour week first, then land on its last/first visible day.
  async function stepDay(dir: -1 | 1) {
    if (stepping) return;
    setConfirm(null);
    const cur = slots ?? [];
    const res = stepWithinWeek(selKey, dir, visibleDays(weekKey, daysWithSlots(cur)));
    if ("day" in res) { setSelected(dateFromYmd(res.day)); return; }
    const mon = dateFromYmd(res.crossTo);
    let rows = weeks[res.crossTo];
    if (!rows) {
      setStepping(true);
      try { rows = await fetchWeek(mon); }
      catch { rows = []; }
      finally { setStepping(false); }
    }
    setSelected(dateFromYmd(edgeOf(visibleDays(res.crossTo, daysWithSlots(rows)), dir)));
  }
  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    touch.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
  }
  function onTouchEnd(e: React.TouchEvent) {
    const start = touch.current;
    touch.current = null;
    const t = e.changedTouches[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
    const dir = dx < 0 ? 1 : -1;
    if (view === "week") shiftWeek(dir);
    else shift(dir);
  }

  function shift(dir: -1 | 1) {
    setConfirm(null);
    if (view === "week") {
      stepDay(dir);
    } else {
      const p = toZonedParts(monthAnchor, "UTC");
      setMonthAnchor(new Date(Date.UTC(p.year, p.month - 1 + dir, 1, 16)));
    }
  }

  function openFromMonth(k: string) {
    const d = dateFromYmd(k);
    setSelected(d);
    setConfirm(null);
    setView("week");
  }

  async function signUp(s: CalSlot) {
    setBusy(true);
    setSheetError(null);
    const { error } = await supabase
      .from("signups")
      .insert({ org_id: orgId, slot_id: s.id, user_id: appUserId, status: "signed_up" });
    setBusy(false);
    if (error) {
      const msg = error.message || "";
      setSheetError(
        msg.includes("full")
          ? "This slot just filled up."
          : error.code === "23505"
            ? "You’re already signed up for this slot."
            : msg.includes("started")
              ? "This slot has already started."
              : "Couldn’t sign up. Try again.",
      );
      await loadWeek();
      return;
    }
    setSheet(null);
    setConfirm(s);
    const rows = await loadWeek();
    // Confirmation email: after the signup is saved, fire and forget. Nothing here can affect the signup.
    const mine = rows?.find((x) => x.id === s.id)?.my_signup_id;
    if (mine) void sendSignupConfirmationAction(mine).catch(() => {});
  }

  async function confirmAttended(s: CalSlot) {
    if (!s.my_signup_id) return;
    setBusy(true);
    setSheetError(null);
    const { error } = await supabase.rpc("confirm_my_attendance", { p_signup_id: s.my_signup_id });
    setBusy(false);
    if (error) {
      setSheetError(error.message || "Couldn’t confirm. Try again.");
      return;
    }
    setSheet(null);
    await loadWeek();
  }

  async function cancelSignup(s: CalSlot) {
    if (!s.my_signup_id) return;
    setSheetError(null);
    setBusy(true);
    const res = await cancelSpotWithUndo({
      supabase, signupId: s.my_signup_id, slotId: s.id, orgId, appUserId, title: s.title,
      when: `${formatLongDay(new Date(s.start_at), timeZone)}, ${timeText(s.start_at, timeZone)}–${timeText(s.end_at, timeZone)}`,
      onChange: async () => { setSheet(null); setConfirm(null); await loadWeek(); },
    });
    setBusy(false);
    if (res) setSheetError(res);
  }

  const periodLabel = (() => {
    if (view === "month") return formatMonthTitle(monthAnchor, "UTC");
    // Always the full Mon–Sun week: depends only on the selected week, never on
    // loaded slot data, so server and first client render match (no flicker).
    const first = monday;
    const last = addDays(monday, 6);
    const a = toZonedParts(first, "UTC");
    const b = toZonedParts(last, "UTC");
    return a.month === b.month
      ? `${MONTHS[a.month - 1]} ${a.day} – ${b.day}`
      : `${MONTHS[a.month - 1]} ${a.day} – ${MONTHS[b.month - 1]} ${b.day}`;
  })();

  const monthCells = useMemo(() => {
    const p = toZonedParts(monthAnchor, "UTC");
    const first = new Date(Date.UTC(p.year, p.month - 1, 1, 16));
    const lead = mondayIndex(first);
    const days = new Date(Date.UTC(p.year, p.month, 0)).getUTCDate();
    const out: Array<Date | null> = [];
    for (let i = 0; i < lead; i++) out.push(null);
    for (let d = 1; d <= days; d++) out.push(new Date(Date.UTC(p.year, p.month - 1, d, 16)));
    while (out.length % 7) out.push(null);
    return out;
  }, [monthAnchor]);

  const todayKey = ymdKey(today, timeZone);

  return (
    <>
      <div className="seg" role="tablist" aria-label="Calendar view">
        <button type="button" role="tab" aria-selected={view === "week"}
          className={view === "week" ? "on" : ""}
          onClick={() => setView("week")}>Week</button>
        <button type="button" role="tab" aria-selected={view === "month"}
          className={view === "month" ? "on" : ""}
          onClick={() => { setMonthAnchor(selected); setConfirm(null); setView("month"); }}>Month</button>
      </div>

      <div className="period">
        <h1>{periodLabel}</h1>
        <div className="nav">
          <button type="button" className="today-btn" onClick={goToday}>Today</button>
          <button type="button" className="icon-btn"
            aria-label={view === "week" ? "Previous day" : "Previous month"} onClick={() => shift(-1)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6l-6 6 6 6" /></svg>
          </button>
          <button type="button" className="icon-btn"
            aria-label={view === "week" ? "Next day" : "Next month"} onClick={() => shift(1)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        </div>
      </div>

      {loadError ? <p className="notice">{loadError}</p> : null}
      {view === "month" && monthData === "error" ? <p className="notice">Couldn’t load this month.</p> : null}

      {view === "week" ? (
        <div className="week-swipe" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
          onTouchCancel={() => { touch.current = null; }}>
          <div className="strip" role="tablist"
            style={{ gridTemplateColumns: `repeat(${weekDays.length}, 1fr)` }}>
            {weekDays.map((d) => {
              const k = ymdKey(d, timeZone);
              const p = toZonedParts(d, "UTC");
              const ds = slotsByDay[k] ?? [];
              const booked = ds.some(isMine);
              const open = ds.some((s) => s.taken < s.capacity && new Date(s.start_at) > new Date());
              const isSel = k === selKey;
              const isToday = k === todayKey;
              const dow = DOW[mondayIndex(d)];
              return (
                <button key={k} type="button" role="tab" aria-selected={isSel}
                  className={`day${isSel ? " selected" : ""}${isToday && !isSel ? " today-outline" : ""}`}
                  aria-label={`${dow} ${p.month}/${p.day}${booked ? ", you’re booked" : open ? ", open spots" : ""}`}
                  onClick={() => { setSelected(d); setConfirm(null); }}>
                  <span className="dow">{isToday ? "Today" : dow}</span>
                  <span className="num">{p.day}</span>
                  <span className={`mark ${booked ? "booked" : open ? "open" : "none"}`} />
                </button>
              );
            })}
          </div>

          <div className="day-title">
            <h2>{formatLongDay(selected, "UTC")}</h2>
            <span className="sub">
              {slots === null ? "Loading…" : `${daySlots.length} slot${daySlots.length === 1 ? "" : "s"}`}
            </span>
          </div>

          {confirm && ymdKey(new Date(confirm.start_at), timeZone) === selKey ? (
            <section className="confirm" role="status" aria-live="polite">
              <div className="c-head"><span className="tick" />You’re signed up</div>
              <div className="c-name">{confirm.title}</div>
              <div className="c-time"><TimeRange start={confirm.start_at} end={confirm.end_at} tz={timeZone} /></div>
              <div className="c-meta">
                {formatLongDay(new Date(confirm.start_at), timeZone)}
                {confirm.location ? ` · ${confirm.location}` : ""}
              </div>
              <div className="c-foot">
                <span className="note">It’s in Hours → Upcoming.</span>
                <button type="button" onClick={() => setConfirm(null)}>Done</button>
              </div>
            </section>
          ) : null}

          {slots !== null && daySlots.length === 0 ? (
            <div className="empty-state card">
              <p className="empty-title">Nothing scheduled</p>
              <p className="empty-body">No volunteer slots on this day.</p>
            </div>
          ) : (
            <div className="slots">
              {daySlots.map((s) => {
                const mine = isMine(s);
                const left = s.capacity - s.taken;
                const past = new Date(s.start_at) <= new Date();
                const full = !mine && (left <= 0 || past);
                const range = `${timeText(s.start_at, timeZone)}–${timeText(s.end_at, timeZone)}`;
                return (
                  <div key={s.id}
                    className={`slot${mine ? " yours" : ""}${full ? " full" : ""}`}
                    role="button" tabIndex={full ? -1 : 0} aria-disabled={full || undefined}
                    aria-label={`${s.event_title && s.event_title !== s.title ? `${s.event_title}, ` : ""}${s.title}, ${range}, ${mine ? "booked by you" : past ? "past" : left <= 0 ? "full" : `${left} left`}`}
                    onClick={() => { if (!full) { setSheetError(null); setSheet(s); } }}
                    onKeyDown={(e) => { if (!full && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setSheetError(null); setSheet(s); } }}>
                    <div className="main">
                      {s.event_title && s.event_title !== s.title ? <div className="ev-title">{s.event_title}</div> : null}
                      <div className="top">
                        <span className="name">{s.title}</span>
                        {mine ? <span className="chip yours">Yours</span>
                          : past ? <span className="chip full">Past</span>
                          : left <= 0 ? <span className="chip full">Full</span>
                          : <span className={`chip${left <= 2 && s.capacity > 2 ? " few" : ""}`}>{left} left</span>}
                      </div>
                      <div className="time"><Time iso={s.start_at} tz={timeZone} />–<Time iso={s.end_at} tz={timeZone} /></div>
                      {mine && s.my_status === "signed_up" && s.my_signup_id && new Date(s.end_at) > new Date() ? (
                        <YoursCalendarMenu orgId={orgId} origin={origin} signupId={s.my_signup_id} calName={`${schoolName} volunteer shifts`}
                          shift={{ role: s.title && s.title !== s.event_title ? `${s.event_title} · ${s.title}` : s.event_title, school: schoolName,
                            start_at: new Date(s.start_at).toISOString().replace(/\.\d{3}Z$/, "Z"), end_at: new Date(s.end_at).toISOString().replace(/\.\d{3}Z$/, "Z"), location: s.location }} />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="week-swipe" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
          onTouchCancel={() => { touch.current = null; }}>
          <div className={`mgrid${monthLoading ? " is-loading" : ""}`} aria-busy={monthLoading}>
            {["M", "T", "W", "T", "F", "S", "S"].map((wd, i) => (
              <span key={`${wd}-${i}`} className="wd">{wd}</span>
            ))}
            {monthCells.map((d, i) => {
              if (!d) return <div key={`b-${i}`} className="mcell blank" />;
              const k = ymdKey(d, "UTC");
              const sm = summary[k];
              const hasSlots = !!sm;
              const weekend = mondayIndex(d) >= 5;
              const mark = sm?.booked ? "booked" : sm && sm.open_slots > 0 ? "open" : "none";
              const p = toZonedParts(d, "UTC");
              const cls = `mcell${!hasSlots ? " noslots" : ""}${k === todayKey ? " today" : ""}${k < todayKey ? " past" : ""}`;
              if (weekend && !hasSlots) {
                return (
                  <div key={k} className={cls} aria-label={`${p.month}/${p.day}, nothing scheduled`}>
                    <span className="n">{p.day}</span><span className="mk none" />
                  </div>
                );
              }
              return (
                <button key={k} type="button" className={cls}
                  aria-label={`${p.month}/${p.day}${mark === "booked" ? ", you’re booked" : mark === "open" ? ", open spots" : ""}`}
                  onClick={() => openFromMonth(k)}>
                  <span className="n">{p.day}</span>
                  <span className={`mk ${mark}`} />
                </button>
              );
            })}
          </div>
          <div className="legend">
            <span><i className="mk open" />Open spots</span>
            <span><i className="mk booked" />You’re booked</span>
            <span style={{ color: "var(--ink-3)" }}>No mark: full or nothing open</span>
          </div>
        </div>
      )}

      {sheet ? (
        <>
          <div className="scrim fixed" onClick={() => !busy && setSheet(null)} />
          <section ref={sheetRef} className="sheet fixed cal-sheet" role="dialog" aria-modal="true"
            aria-label={`${sheet.title}, ${timeText(sheet.start_at, timeZone)} to ${timeText(sheet.end_at, timeZone)}`}>
            <div className="grabber" data-sheet-drag />
            <div className="s-name" data-sheet-drag>{sheet.title}</div>
            <div className="s-time" data-sheet-drag><TimeRange start={sheet.start_at} end={sheet.end_at} tz={timeZone} /></div>
            <div className="s-date" data-sheet-drag>{formatLongDay(new Date(sheet.start_at), timeZone)}</div>
            <div className="facts">
              {sheet.location ? (
                <div className="fact"><span className="k">Place</span><span className="v">{sheet.location}</span></div>
              ) : null}
              <div className="fact">
                <span className="k">Spots</span>
                <span className="v">
                  <span className="seats">
                    {Array.from({ length: Math.min(sheet.capacity, 12) }).map((_, i) => (
                      <i key={i} className={i < sheet.taken ? "" : "open"} />
                    ))}
                  </span>
                  {Math.max(sheet.capacity - sheet.taken, 0)} of {sheet.capacity} left
                </span>
              </div>
              {sheet.description ? (
                <div className="fact"><span className="k">Notes</span><span className="v">{sheet.description}</span></div>
              ) : null}
            </div>
            {!isMine(sheet) ? (() => {
              const a = +new Date(sheet.start_at), b = +new Date(sheet.end_at);
              const clash = (slots ?? []).find((x) => x.id !== sheet.id && isMine(x) && +new Date(x.start_at) < b && +new Date(x.end_at) > a);
              return clash ? (
                <p className="banner warn" role="note">
                  Heads up: this overlaps your <b>{clash.title}</b> slot (<TimeRange start={clash.start_at} end={clash.end_at} tz={timeZone} />). You can still sign up.
                </p>
              ) : null;
            })() : null}
            {sheetError ? <p className="form-error" role="alert">{sheetError}</p> : null}
            {isMine(sheet) ? (
              <>
                {sheet.my_status === "signed_up" && new Date(sheet.end_at) <= new Date() ? (
                  <button type="button" className="btn btn-attend-lg" disabled={busy}
                    onClick={() => confirmAttended(sheet)}>{busy ? "Saving…" : "I attended!"}</button>
                ) : (
                  <button type="button" className="btn btn-secondary" disabled>
                    {sheet.my_status === "completed" ? "You attended ✓" : "You’re signed up"}
                  </button>
                )}
                {sheet.my_status === "signed_up" && new Date(sheet.start_at) > new Date() ? (
                  <button type="button" className="btn btn-text" disabled={busy}
                    onClick={() => cancelSignup(sheet)}>{busy ? "Canceling…" : "Cancel my spot"}</button>
                ) : null}
                <button type="button" className="btn btn-text" onClick={() => setSheet(null)}>Close</button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-primary" disabled={busy}
                  onClick={() => signUp(sheet)}>{busy ? "Signing up…" : "Sign up"}</button>
                <button type="button" className="btn btn-text" disabled={busy}
                  onClick={() => setSheet(null)}>Cancel</button>
              </>
            )}
          </section>
        </>
      ) : null}
    </>
  );
}
