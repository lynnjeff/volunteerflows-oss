"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/feedback";
import { createEventAction } from "@/app/actions/admin";
import { fmtHours } from "@/lib/format";
import { crossesClockChange, zonedToUtc } from "@/lib/dates";

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function parse(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function ymd(d: Date) {
  return d.toISOString().slice(0, 10);
}
function isoDow(d: Date) {
  const g = d.getUTCDay();
  return g === 0 ? 7 : g;
}
function nice(ymdStr: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(parse(ymdStr));
}
function durH(a: string, b: string) {
  const [ah, am] = a.split(":").map(Number);
  const [bh, bm] = b.split(":").map(Number);
  return Math.round(((bh * 60 + bm - ah * 60 - am) / 60) * 100) / 100;
}

/** Same rule as private.generate_series_slots: matching weekdays in range, minus skip dates. */
export function previewSeries(startsOn: string, endsOn: string, days: number[], skip: string[]) {
  const dates: string[] = [];
  const skipped: string[] = [];
  if (!startsOn || !endsOn || endsOn < startsOn) return { dates, skipped };
  const end = parse(endsOn);
  for (let d = parse(startsOn); d <= end && dates.length + skipped.length < 500; d = new Date(d.getTime() + 86400000)) {
    if (!days.includes(isoDow(d))) continue;
    const k = ymd(d);
    if (skip.includes(k)) skipped.push(k);
    else dates.push(k);
  }
  return { dates, skipped };
}

type SlotDraft = { title: string; date: string; start: string; end: string; capacity: number };

export function NewEventForm({ tz = "America/New_York" }: { tz?: string }) {
  const [mode, setMode] = useState<"repeating" | "one">("repeating");
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [startTime, setStartTime] = useState("11:30");
  const [endTime, setEndTime] = useState("12:15");
  const [capacity, setCapacity] = useState(4);
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [skip, setSkip] = useState<string[]>([]);
  const [skipInput, setSkipInput] = useState("");
  const [slots, setSlots] = useState<SlotDraft[]>([{ title: "", date: "", start: "09:00", end: "12:00", capacity: 8 }]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<false | "draft" | "publish">(false);
  const [done, setDone] = useState(false);
  const inFlight = useRef(false);
  const router = useRouter();
  // One id per draft of this form: a double click or retry can't create a second event.
  const [requestId] = useState(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16)),
  );

  const preview = useMemo(() => previewSeries(startsOn, endsOn, days, skip), [startsOn, endsOn, days, skip]);
  const months = useMemo(() => {
    const m: Record<string, { on: number; skip: number }> = {};
    for (const d of preview.dates) (m[d.slice(0, 7)] ||= { on: 0, skip: 0 }).on++;
    for (const d of preview.skipped) (m[d.slice(0, 7)] ||= { on: 0, skip: 0 }).skip++;
    return Object.entries(m).sort();
  }, [preview]);

  const dstDates = useMemo(() => {
    const hit = (d: string, a: string, b: string) => {
      try { return b > a && crossesClockChange(zonedToUtc(d, a, tz), zonedToUtc(d, b, tz), tz); } catch { return false; }
    };
    return mode === "repeating"
      ? preview.dates.filter((d) => hit(d, startTime, endTime))
      : slots.filter((s) => s.date && hit(s.date, s.start, s.end)).map((s) => s.date);
  }, [mode, preview, startTime, endTime, slots, tz]);

  function toggleDay(n: number) {
    setDays((d) => (d.includes(n) ? d.filter((x) => x !== n) : [...d, n].sort()));
  }
  function addSkip() {
    if (skipInput && !skip.includes(skipInput)) setSkip([...skip, skipInput].sort());
    setSkipInput("");
  }
  function patchSlot(i: number, p: Partial<SlotDraft>) {
    setSlots((s) => s.map((x, j) => (j === i ? { ...x, ...p } : x)));
  }

  function validate(): string | null {
    if (!title.trim()) return "Add a name.";
    if (title.trim().length > 200) return "Names can be at most 200 characters.";
    if (location.length > 200) return "Places can be at most 200 characters.";
    if (description.length > 4000) return "Descriptions can be at most 4,000 characters.";
    const maxDay = new Date(Date.now() + 730 * 86400000).toISOString().slice(0, 10);
    const minDay = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
    const capOk = (c: number) => Number.isInteger(c) && c >= 1 && c <= 500;
    if (mode === "repeating") {
      if (endTime <= startTime) return "End time must be after start time.";
      if (!capOk(capacity)) return "Capacity must be a whole number from 1 to 500.";
      if (durH(startTime, endTime) > 12) return "A slot can be at most 12 hours long.";
      if (days.length === 0) return "Pick at least one weekday.";
      if (!startsOn || !endsOn) return "Pick start and end dates.";
      if (endsOn < startsOn) return "End date is before start date.";
      if ((+parse(endsOn) - +parse(startsOn)) / 86400000 > 400) return "A series can run at most 400 days.";
      if (startsOn < minDay || endsOn > maxDay) return "Dates must be within the past year and the next 2 years.";
      if (preview.dates.length === 0) return "These settings create no slots.";
    } else {
      if (slots.length === 0) return "Add at least one slot.";
      if (slots.length > 200) return "Add at most 200 slots at once.";
      for (const s of slots) {
        if (!s.date) return "Every slot needs a date.";
        if (s.end <= s.start) return "Each slot must end after it starts.";
        if (!capOk(s.capacity)) return "Spots must be a whole number from 1 to 500.";
        if (durH(s.start, s.end) > 12) return "A slot can be at most 12 hours long.";
        if (s.date < minDay || s.date > maxDay) return "Dates must be within the past year and the next 2 years.";
        if (s.title.length > 200) return "Slot names can be at most 200 characters.";
      }
    }
    return null;
  }

  function submit(publish: boolean) {
    const v = validate();
    setError(v);
    if (v) return;
    if (inFlight.current || done) return;
    inFlight.current = true;
    setPending(publish ? "publish" : "draft");
    void (async () => {
      try {
        const res = await createEventAction(
          mode === "repeating"
            ? { mode, title, location, description, startTime, endTime, capacity, days, startsOn, endsOn, skipDates: skip, publish, requestId }
            : { mode, title, location, description, slots, publish, requestId },
        );
        if (res?.error) { setError(res.error); return; }
        setDone(true);
        if (res.ok) toast(res.ok);
        if (res.to) router.replace(res.to);
      } catch {
        setError("Couldn't reach the server. Check your connection and try again — it won't create a duplicate.");
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    })();
  }

  return (
    <div className="admin">
      <div className="mode-pick seg2" role="radiogroup" aria-label="Event type">
        <button type="button" role="radio" aria-checked={mode === "repeating"} className={`btn-a ${mode === "repeating" ? "primary" : "ghost"}`} onClick={() => setMode("repeating")}>Repeating slots</button>
        <button type="button" role="radio" aria-checked={mode === "one"} className={`btn-a ${mode === "one" ? "primary" : "ghost"}`} onClick={() => setMode("one")}>One-time event</button>
      </div>

      <div className="admin-grid">
        <div>
          <section className="panel">
            <h2>Basics</h2>
            <div className="field"><label htmlFor="ev-title">Name</label>
              <input id="ev-title" className="input-el" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={mode === "repeating" ? "Lunch" : "Fall Festival"} /></div>
            <div className="field"><label htmlFor="ev-loc">Place <span className="opt">Optional</span></label>
              <input id="ev-loc" className="input-el" value={location} maxLength={200} onChange={(e) => setLocation(e.target.value)} placeholder="Cafeteria" /></div>
            <div className="field" style={{ marginBottom: 0 }}><label htmlFor="ev-desc">Description <span className="opt">Optional</span></label>
              <textarea id="ev-desc" className="input-el" rows={2} value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></div>
          </section>

          {mode === "repeating" ? (
            <section className="panel" style={{ marginTop: "var(--s-4)" }}>
              <h2>Repeating slots</h2>
              <div className="f3">
                <div className="field"><label htmlFor="st">Start time</label><input id="st" type="time" className="input-el" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></div>
                <div className="field"><label htmlFor="et">End time</label><input id="et" type="time" className="input-el" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></div>
                <div className="field"><label htmlFor="cap">Capacity per day</label><input id="cap" type="number" min={1} max={500} className="input-el" value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} /></div>
              </div>
              <div className="field"><label>Weekdays</label>
                <div className="wdpick">
                  {WD.map((w, i) => (
                    <span key={w} role="checkbox" tabIndex={0} aria-checked={days.includes(i + 1)} className={days.includes(i + 1) ? "on" : ""}
                      onClick={() => toggleDay(i + 1)} onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggleDay(i + 1); } }}>{w}</span>
                  ))}
                </div>
                <div className="hint">School week (Mon–Fri) is selected by default.</div>
              </div>
              <div className="f2">
                <div className="field"><label htmlFor="so">Starts on</label><input id="so" type="date" className="input-el" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></div>
                <div className="field"><label htmlFor="eo">Ends on</label><input id="eo" type="date" className="input-el" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} /></div>
              </div>
              <div className="field" style={{ marginBottom: 0 }}><label htmlFor="sk">Skip these dates <span className="opt">Optional</span></label>
                <div className="skip-row">
                  <input id="sk" type="date" className="input-el skip-input" value={skipInput} min={startsOn || undefined} max={endsOn || undefined}
                    onChange={(e) => setSkipInput(e.target.value)} />
                  <button type="button" className="btn-a ghost" onClick={addSkip} disabled={!skipInput}>Add</button>
                  {skip.map((d) => (
                    <span key={d} className="chip-x">{nice(d)}
                      <button type="button" aria-label={`Remove ${nice(d)}`} onClick={() => setSkip(skip.filter((x) => x !== d))}>×</button>
                    </span>
                  ))}
                </div>
                <div className="hint">No slot is created on a skipped date, e.g. a school holiday.</div>
              </div>
            </section>
          ) : (
            <section className="panel" style={{ marginTop: "var(--s-4)" }}>
              <h2>Slots</h2>
              <p className="hint">Any date works, including Saturday or Sunday.</p>
              {slots.map((s, i) => (
                <div key={i} className="slot-ed-row">
                  <label className="field" style={{ margin: 0 }}><span className="hint">Slot name</span>
                    <input className="input-el" value={s.title} maxLength={200} placeholder={title || "Setup crew"} onChange={(e) => patchSlot(i, { title: e.target.value })} /></label>
                  <label className="field" style={{ margin: 0 }}><span className="hint">Date</span>
                    <input type="date" className="input-el" value={s.date} onChange={(e) => patchSlot(i, { date: e.target.value })} /></label>
                  <label className="field" style={{ margin: 0 }}><span className="hint">Start</span>
                    <input type="time" className="input-el" value={s.start} onChange={(e) => patchSlot(i, { start: e.target.value })} /></label>
                  <label className="field" style={{ margin: 0 }}><span className="hint">End</span>
                    <input type="time" className="input-el" value={s.end} onChange={(e) => patchSlot(i, { end: e.target.value })} /></label>
                  <label className="field" style={{ margin: 0 }}><span className="hint">Spots</span>
                    <input type="number" min={1} max={500} className="input-el" value={s.capacity} onChange={(e) => patchSlot(i, { capacity: Number(e.target.value) })} /></label>
                  <button type="button" className="linkish" aria-label="Remove slot" onClick={() => setSlots(slots.filter((_, j) => j !== i))}>Remove</button>
                </div>
              ))}
              <button type="button" className="btn-dashed add-slot"
                onClick={() => setSlots([...slots, { ...(slots[slots.length - 1] ?? { title: "", date: "", start: "09:00", end: "12:00", capacity: 8 }) }])}>+ Add slot</button>
            </section>
          )}
        </div>

        <aside>
          {mode === "repeating" ? (
            <section className="count-card" aria-live="polite">
              <div className="big">
                Creates <span className="num">{preview.dates.length}</span> {title.trim() ? <>“{title.trim()}” </> : ""}slot{preview.dates.length === 1 ? "" : "s"}
                {preview.skipped.length ? <>,<br /><span className="skipped">{preview.skipped.length} skipped</span></> : null}
              </div>
              <div className="calc">
                {days.map((d) => WD[d - 1]).join(", ") || "No weekdays"}
                {startsOn && endsOn ? <> · {nice(startsOn)} – {nice(endsOn)}</> : null}
                <br />
                {capacity} spot{capacity === 1 ? "" : "s"} each · {endTime > startTime ? `${fmtHours(durH(startTime, endTime))} h per shift` : "—"}
              </div>
              {months.length ? (
                <div className="minis" style={{ display: "block" }}>
                  {months.map(([k, v]) => (
                    <div key={k} className="c">{MONTHS[Number(k.slice(5, 7)) - 1]} {k.slice(0, 4)}: <b className="cnt">{v.on}</b> slots{v.skip ? `, ${v.skip} skipped` : ""}</div>
                  ))}
                </div>
              ) : null}
              {preview.skipped.length ? (
                <div className="warn">Skipped: {preview.skipped.map(nice).join(", ")}. If school closes on another date after you publish, archive that one date.</div>
              ) : null}
            </section>
          ) : (
            <section className="count-card" aria-live="polite">
              <div className="big">Creates <span className="num">{slots.length}</span> slot{slots.length === 1 ? "" : "s"}</div>
              <div className="calc">{slots.filter((s) => s.date).map((s) => nice(s.date)).join(" · ") || "Pick dates"}</div>
            </section>
          )}
        </aside>
      </div>

      {dstDates.length ? (
        <p className="banner warn" role="note">
          The clocks change during {dstDates.length === 1 ? "the slot" : `${dstDates.length} slots`} on {dstDates.slice(0, 3).map(nice).join(", ")}{dstDates.length > 3 ? "…" : ""}.
          Volunteers are credited real time elapsed (an hour more or less than the clock suggests); you&apos;ll confirm the hours when marking attendance.
        </p>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="a-footer">
        <span className="grow" />
        <button type="button" className="btn-a ghost" disabled={!!pending || done} onClick={() => submit(false)}>{pending === "draft" ? "Saving…" : "Save as draft"}</button>
        <button type="button" className="btn-a primary" disabled={!!pending || done} aria-busy={pending === "publish"} onClick={() => submit(true)}>{pending === "publish" ? "Publishing…" : done ? "Opening event…" : "Publish"}</button>
      </div>
    </div>
  );
}
