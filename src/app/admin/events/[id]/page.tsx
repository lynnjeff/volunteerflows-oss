import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { TimeRange } from "@/components/Time";
import { crossesClockChange, formatShortDay } from "@/lib/dates";
import { SubmitButton } from "@/components/SubmitButton";
import { hm24 } from "@/lib/format";
import {
  addSlotAction,
  archiveSlotAction,
  deleteEventAction,
  editSlotAction,
  seriesExtendAction,
  seriesSkipDateAction,
  seriesWeekdaysAction,
  setEventStateAction,
  updateEventAction,
} from "@/app/actions/admin";

type Slot = {
  id: string;
  title: string;
  location: string | null;
  start_at: string;
  end_at: string;
  capacity: number;
  archived_at: string | null;
  series_id: string | null;
  signups: { status: string }[];
};

export default async function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ err?: string; ok?: string; past?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase, org, user, tz } = await requireAdmin();
  const { data: ev } = await supabase
    .from("events")
    .select("id,title,description,location,status,archived_at,slot_series(id,days_of_week,starts_on,ends_on,skip_dates)")
    .eq("id", id)
    .maybeSingle();
  if (!ev) notFound();
  const { data: slotData } = await supabase
    .from("event_slots")
    .select("id,title,location,start_at,end_at,capacity,archived_at,series_id,signups(status)")
    .eq("event_id", id)
    .order("start_at");
  const slots = (slotData ?? []) as Slot[];
  const now = Date.now();
  const shown = sp.past ? slots : slots.filter((s) => +new Date(s.end_at) > now - 7 * 86400000);
  const hidden = slots.length - shown.length;
  const seriesList = ev.slot_series as unknown as { id: string; days_of_week: number[]; starts_on: string; ends_on: string; skip_dates: string[] }[];
  const isSeries = seriesList.length > 0;
  const series = seriesList[0];
  const totalSignups = slots.reduce((n, s) => n + s.signups.length, 0);
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="events">
      <div className="crumbs"><Link href="/admin/events">Events</Link> <span>/</span> {ev.title}</div>
      <div className="a-head">
        <div>
          <h1>{ev.title}</h1>
          <p className="meta">
            {isSeries ? "Repeating" : "One-time"} ·{" "}
            {ev.archived_at ? "Archived" : ev.status === "published" ? "Published — parents can see it" : "Draft — parents can't see it yet"}
          </p>
        </div>
        <div className="acts">
          {!ev.archived_at ? (
            <ActionForm action={setEventStateAction}>
              <input type="hidden" name="id" value={ev.id} />
              <input type="hidden" name="op" value={ev.status === "published" ? "unpublish" : "publish"} />
              <SubmitButton className={`btn-a ${ev.status === "published" ? "ghost" : "primary"}`} pending="Saving…">{ev.status === "published" ? "Unpublish" : "Publish"}</SubmitButton>
            </ActionForm>
          ) : null}{" "}
          <ActionForm action={setEventStateAction}>
            <input type="hidden" name="id" value={ev.id} />
            <input type="hidden" name="op" value={ev.archived_at ? "unarchive" : "archive"} />
            <SubmitButton className="btn-a ghost" pending="Saving…">{ev.archived_at ? "Restore event" : "Archive event"}</SubmitButton>
          </ActionForm>{" "}
          {totalSignups === 0 ? (
            <ActionForm action={deleteEventAction}>
              <input type="hidden" name="id" value={ev.id} />
              <SubmitButton className="btn-a danger" pending="Deleting…" confirm={`Delete “${ev.title}” and all its slots? This can't be undone.`} confirmLabel="Delete event" danger>Delete</SubmitButton>
            </ActionForm>
          ) : null}
        </div>
      </div>
      {sp.err ? <p className="form-error" role="alert">{sp.err}</p> : null}
      {sp.ok ? <p className="form-ok" role="status">{sp.ok}</p> : null}
      {totalSignups > 0 ? (
        <p className="hint">This event has volunteer sign-ups, so it can&apos;t be deleted. Archive it instead — parents stop seeing it and everyone keeps their hours.</p>
      ) : null}

      <section className="panel" style={{ marginTop: "var(--s-4)" }}>
        <h2>Details</h2>
        <ActionForm action={updateEventAction} className="inline-form">
          <input type="hidden" name="id" value={ev.id} />
          <label>Name<input name="title" defaultValue={ev.title} maxLength={200} required /></label>
          <label>Place<input name="location" defaultValue={ev.location ?? ""} maxLength={200} /></label>
          <label style={{ flex: 1, minWidth: 220 }}>Description<input name="description" defaultValue={ev.description ?? ""} maxLength={4000} /></label>
          <SubmitButton className="btn-a ghost" pending="Saving…">Save details</SubmitButton>
        </ActionForm>
        <p className="hint">Slot names, places and times are edited per slot below.</p>
      </section>

      <section className="roster" aria-label="Slots" style={{ marginTop: "var(--s-5)" }}>
        <div className="r-row head sl-row"><span>Date</span><span>Time</span><span title="Signups / spots in this slot">Signups / spots</span><span>Status</span><span>Actions</span></div>
        {shown.length === 0 ? <div className="r-row sl-row"><span className="ve">No slots.</span></div> : null}
        {shown.map((s) => {
          const active = s.signups.filter((x) => x.status === "signed_up" || x.status === "completed").length;
          const start = new Date(s.start_at);
          const future = +start > now;
          const signedUp = s.signups.filter((x) => x.status === "signed_up").length;
          const dst = crossesClockChange(s.start_at, s.end_at, tz);
          return (
            <div key={s.id} className="r-row sl-row">
              <div className="cell"><div className="vn">{formatShortDay(start, tz)}</div><div className="ve trunc" title={s.title}>{s.title}{(s.location ?? ev.location) ? ` · ${s.location ?? ev.location}` : ""}</div></div>
              <span className="tnum"><TimeRange start={s.start_at} end={s.end_at} tz={tz} />{dst ? <span className="pill warn" title="The clocks change during this slot — confirm hours on the attendance page">Clock change</span> : null}</span>
              <span className="tnum" aria-label={`${active} signed up of ${s.capacity} spots`}>{active} / {s.capacity}</span>
              <span>
                <span className={`pill ${s.archived_at ? "canceled" : future ? "signed" : "done"}`}>
                  {s.archived_at ? "Archived" : future ? "Upcoming" : "Past"}
                </span>
              </span>
              <div>
                <Link className="linkish" href={`/admin/events/${ev.id}/slots/${s.id}`}>Attendance</Link>{" "}
                <ActionForm action={archiveSlotAction} style={{ display: "inline" }}>
                  <input type="hidden" name="event_id" value={ev.id} />
                  <input type="hidden" name="slot_id" value={s.id} />
                  <input type="hidden" name="restore" value={s.archived_at ? "1" : "0"} />
                  <SubmitButton className="linkish" pending="…" confirm={!s.archived_at && signedUp > 0 ? `${signedUp} volunteer(s) are signed up for this date. Archive it anyway? Let them know.` : undefined}>{s.archived_at ? "Restore date" : "Archive this date"}</SubmitButton>
                </ActionForm>
                {!s.archived_at ? (
                  <details style={{ marginTop: 6 }}>
                    <summary className="linkish">Edit</summary>
                    <ActionForm action={editSlotAction} className="inline-form">
                      <input type="hidden" name="event_id" value={ev.id} />
                      <input type="hidden" name="slot_id" value={s.id} />
                      <label>Name<input name="title" defaultValue={s.title} maxLength={200} required /></label>
                      <label>Place<input name="location" defaultValue={s.location ?? ev.location ?? ""} maxLength={200} /></label>
                      <label>Start<input type="time" name="start" defaultValue={hm24(s.start_at, tz)} required /></label>
                      <label>End<input type="time" name="end" defaultValue={hm24(s.end_at, tz)} required /></label>
                      <label>Spots<input type="number" min={1} max={500} name="capacity" defaultValue={s.capacity} style={{ width: 70 }} required /></label>
                      {s.series_id ? (
                        <label>Apply to
                          <select name="scope" defaultValue="one">
                            <option value="one">This date only</option>
                            <option value="future">This and future dates</option>
                          </select>
                        </label>
                      ) : <input type="hidden" name="scope" value="one" />}
                      {signedUp > 0 ? (
                        <p className="banner warn" style={{ width: "100%" }}>
                          {signedUp} volunteer{signedUp === 1 ? " is" : "s are"} signed up for this date{s.series_id ? " (later dates may have more)" : ""}. Changing the time moves them.
                          <label className="check"><input type="checkbox" name="confirm_move" /> I&apos;ll let them know</label>
                        </p>
                      ) : <input type="hidden" name="confirm_move" value="" />}
                      <SubmitButton className="btn-a ghost" pending="Saving…">Save</SubmitButton>
                    </ActionForm>
                  </details>
                ) : null}
              </div>
            </div>
          );
        })}
      </section>
      {hidden > 0 ? <p className="hint"><Link href={`/admin/events/${ev.id}?past=1`}>Show {hidden} older slot{hidden === 1 ? "" : "s"}</Link></p> : null}

      {isSeries && series && !ev.archived_at ? (
        <section className="panel" style={{ marginTop: "var(--s-5)" }}>
          <h2>Repeating schedule</h2>
          <p className="hint">
            {series.days_of_week.map((d) => DAYS[d - 1]).join(", ")} · {series.starts_on} to {series.ends_on}
            {series.skip_dates.length ? ` · skipping ${series.skip_dates.length} date${series.skip_dates.length === 1 ? "" : "s"}` : ""}
          </p>
          <ActionForm action={seriesSkipDateAction} className="inline-form">
            <input type="hidden" name="event_id" value={ev.id} />
            <input type="hidden" name="series_id" value={series.id} />
            <label>Skip a date<input type="date" name="date" min={series.starts_on} max={series.ends_on} required /></label>
            <label className="check"><input type="checkbox" name="confirm" /> If people signed up, I&apos;ll let them know</label>
            <SubmitButton className="btn-a ghost" pending="Saving…">Skip date</SubmitButton>
          </ActionForm>
          <ActionForm action={seriesExtendAction} className="inline-form">
            <input type="hidden" name="event_id" value={ev.id} />
            <input type="hidden" name="series_id" value={series.id} />
            <label>New end date<input type="date" name="ends_on" min={series.ends_on} required /></label>
            <SubmitButton className="btn-a ghost" pending="Saving…">Extend series</SubmitButton>
          </ActionForm>
          <ActionForm action={seriesWeekdaysAction} className="inline-form">
            <input type="hidden" name="event_id" value={ev.id} />
            <input type="hidden" name="series_id" value={series.id} />
            <fieldset className="wd-field">
              <legend>Weekdays (from tomorrow on)</legend>
              {DAYS.map((d, i) => (
                <label key={d} className="check"><input type="checkbox" name="days" value={i + 1} defaultChecked={series.days_of_week.includes(i + 1)} /> {d}</label>
              ))}
            </fieldset>
            <label className="check"><input type="checkbox" name="confirm" /> If people signed up on removed days, I&apos;ll let them know</label>
            <SubmitButton className="btn-a ghost" pending="Saving…">Change weekdays</SubmitButton>
          </ActionForm>
          <p className="hint">Skipping archives that date&apos;s slot. Removing a weekday archives its future dates; adding one back restores them. Max 400 days per series.</p>
        </section>
      ) : null}

      {!isSeries ? (
        <section className="panel" style={{ marginTop: "var(--s-5)" }}>
          <h2>Add a slot</h2>
          <ActionForm action={addSlotAction} className="inline-form">
            <input type="hidden" name="event_id" value={ev.id} />
            <label>Name<input name="title" defaultValue={ev.title} maxLength={200} required /></label>
            <label>Place<input name="location" defaultValue={ev.location ?? ""} maxLength={200} /></label>
            <label>Date<input type="date" name="date" required /></label>
            <label>Start<input type="time" name="start" defaultValue="09:00" required /></label>
            <label>End<input type="time" name="end" defaultValue="12:00" required /></label>
            <label>Spots<input type="number" min={1} max={500} name="capacity" defaultValue={8} style={{ width: 70 }} required /></label>
            <SubmitButton className="btn-a primary" pending="Adding…">Add slot</SubmitButton>
          </ActionForm>
          <p className="hint">Weekend dates are fine for one-time events.</p>
        </section>
      ) : null}
    </AdminShell>
  );
}
