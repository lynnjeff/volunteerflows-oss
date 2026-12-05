import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { TimeRange } from "@/components/Time";
import { crossesClockChange, formatShortDay } from "@/lib/dates";
import { SubmitButton } from "@/components/SubmitButton";
import { fmtHours, slotHours } from "@/lib/format";
import { editHoursAction, markAllCompletedAction, setSignupStatusAction } from "@/app/actions/admin";

type Signup = {
  id: string;
  user_id: string;
  status: "signed_up" | "completed" | "no_show" | "canceled";
  hours_earned: number | null;
  override_reason: string | null;
  overridden_by: string | null;
  overridden_at: string | null;
  self_confirmed: boolean;
};

const PILL: Record<Signup["status"], [string, string]> = {
  signed_up: ["signed", "Signed up"],
  completed: ["done", "Completed"],
  no_show: ["noshow", "No show"],
  canceled: ["canceled", "Canceled"],
};

export default async function AttendancePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; slotId: string }>;
  searchParams: Promise<{ f?: string; err?: string; ok?: string; edit?: string }>;
}) {
  const { id, slotId } = await params;
  const sp = await searchParams;
  const f = sp.f === "signed" || sp.f === "exceptions" ? sp.f : "all";
  const { supabase, org, user, tz } = await requireAdmin();

  const { data: slot } = await supabase
    .from("event_slots")
    .select("id,title,location,start_at,end_at,capacity,event_id,events(title)")
    .eq("id", slotId)
    .eq("event_id", id)
    .maybeSingle();
  if (!slot) notFound();

  const { data: sData } = await supabase
    .from("signups")
    .select("id,user_id,status,hours_earned,override_reason,overridden_by,overridden_at,self_confirmed")
    .eq("slot_id", slotId)
    .order("created_at");
  const signups = (sData ?? []) as Signup[];

  const ids = [...new Set(signups.flatMap((s) => [s.user_id, s.overridden_by].filter(Boolean) as string[]))];
  const people = new Map<string, { name: string; email: string }>();
  const kids = new Map<string, string[]>();
  if (ids.length) {
    const { data: users } = await supabase.from("app_users").select("id,full_name,email").in("id", ids);
    for (const u of users ?? []) people.set(u.id, { name: u.full_name ?? u.email, email: u.email });
    const { data: fm } = await supabase.from("family_members").select("user_id,family_id").in("user_id", ids);
    const fams = [...new Set((fm ?? []).map((r) => r.family_id as string))];
    const { data: ck } = fams.length ? await supabase.from("children").select("family_id,first_name").in("family_id", fams) : { data: [] };
    for (const r of (fm ?? []) as { user_id: string; family_id: string }[]) {
      kids.set(r.user_id, ((ck ?? []) as { family_id: string; first_name: string }[]).filter((c) => c.family_id === r.family_id).map((c) => c.first_name).sort());
    }
  }

  const def = slotHours(slot.start_at, slot.end_at);
  const counts = {
    signed: signups.filter((s) => s.status === "signed_up").length,
    done: signups.filter((s) => s.status === "completed").length,
    noshow: signups.filter((s) => s.status === "no_show").length,
    canceled: signups.filter((s) => s.status === "canceled").length,
  };
  const isException = (s: Signup) =>
    s.status === "no_show" || s.status === "canceled" || (s.status === "completed" && s.hours_earned !== null && Number(s.hours_earned) !== def);
  const rows = signups.filter((s) => (f === "signed" ? s.status === "signed_up" : f === "exceptions" ? isException(s) : true));
  const started = +new Date(slot.start_at) <= Date.now();
  const dst = crossesClockChange(slot.start_at, slot.end_at, tz);
  const base = `/admin/events/${id}/slots/${slotId}`;
  const ev = slot.events as unknown as { title: string } | null;
  const hidden = (s: Signup) => (
    <>
      <input type="hidden" name="event_id" value={id} />
      <input type="hidden" name="slot_id" value={slotId} />
      <input type="hidden" name="signup_id" value={s.id} />
    </>
  );

  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="events">
      <div className="crumbs">
        <Link href="/admin/events">Events</Link> <span>/</span> <Link href={`/admin/events/${id}`}>{ev?.title ?? "Event"}</Link> <span>/</span> {formatShortDay(new Date(slot.start_at), tz)}
      </div>
      <div className="a-head">
        <div>
          <h1>{slot.title} · {formatShortDay(new Date(slot.start_at), tz)}</h1>
          <p className="meta"><TimeRange start={slot.start_at} end={slot.end_at} tz={tz} />{slot.location ? ` · ${slot.location}` : ""} · {fmtHours(def)} h{dst ? <span className="pill warn" style={{ marginLeft: 8 }}>Clock change</span> : null}</p>
        </div>
      </div>

      {counts.signed > 0 ? (
        <div className="actionbar" style={{ marginTop: "var(--s-4)" }}>
          <div className="txt">
            <b>{counts.signed} signed up</b> {started ? "— mark everyone who came, then fix exceptions." : "— this slot hasn't started yet."}
          </div>
          <ActionForm action={markAllCompletedAction} className={dst ? "inline-form" : undefined}>
            <input type="hidden" name="event_id" value={id} />
            <input type="hidden" name="slot_id" value={slotId} />
            {dst ? (
              <>
                <label>Hours each<input type="number" name="dst_hours" min={0} max={24} step={0.25} defaultValue={def} style={{ width: 80 }} required /></label>
                <label className="check"><input type="checkbox" name="dst_ok" required /> I confirm these hours</label>
              </>
            ) : null}
            <SubmitButton className="btn-mark" pending="Saving…">Mark all completed</SubmitButton>
          </ActionForm>
        </div>
      ) : null}
      {dst ? (
        <p className="banner warn" role="note">
          The clocks change during this slot. Real time elapsed is {fmtHours(def)} h — confirm the hours to credit before marking attendance.
        </p>
      ) : null}
      {sp.err ? <p className="form-error" role="alert">{sp.err}</p> : null}
      {sp.ok ? <p className="form-ok" role="status">{sp.ok}</p> : null}

      <div className="att-stats">
        <div className="stat"><div className="n tnum">{counts.signed + counts.done + counts.noshow}/{slot.capacity}</div><div className="l">Signed up</div></div>
        <div className="stat"><div className="n tnum">{counts.done}</div><div className="l">Completed</div></div>
        <div className="stat"><div className="n tnum">{counts.noshow}</div><div className="l">No show</div></div>
        <div className="stat"><div className="n tnum">{counts.canceled}</div><div className="l">Canceled</div></div>
      </div>

      <div className="filter" role="tablist" aria-label="Filter">
        {([["all", "All"], ["signed", "Signed up"], ["exceptions", "Exceptions"]] as const).map(([k, l]) => (
          <Link key={k} href={k === "all" ? base : `${base}?f=${k}`} role="tab" aria-selected={f === k} className={f === k ? "on" : ""}>{l}</Link>
        ))}
      </div>

      <section className="roster" aria-label="Volunteers">
        <div className="r-row att-row head"><span>Volunteer</span><span>Children</span><span>Status</span><span>Hours</span><span>Actions</span></div>
        {rows.length === 0 ? <div className="r-row att-row"><span className="ve">Nobody here.</span></div> : null}
        {rows.map((s) => {
          const p = people.get(s.user_id);
          const [pc, pl] = PILL[s.status];
          const edited = s.status === "completed" && s.hours_earned !== null && Number(s.hours_earned) !== def;
          const editing = sp.edit === s.id;
          return (
            <div key={s.id} className="r-row att-row">
              <div><div className="vn">{p?.name ?? "Volunteer"}</div><div className="ve">{p?.email ?? ""}</div></div>
              <span className="kids">{kids.get(s.user_id)?.join(", ") ?? "—"}</span>
              <span><span className={`pill ${pc}`}>{pl}</span>{s.self_confirmed ? <span className="self-tag" title="The parent confirmed this themselves">self-confirmed</span> : null}</span>
              <div className="hrs">
                {s.status === "completed" ? (
                  <>
                    <span className={`box tnum${edited ? " edited" : ""}`}>{fmtHours(Number(s.hours_earned))}</span>
                    {s.override_reason || edited ? (
                      <div className="ve" style={{ marginTop: 4 }}>
                        {s.override_reason ? `“${s.override_reason}”` : "Edited"}
                        {s.overridden_by ? ` · ${people.get(s.overridden_by)?.name ?? "admin"}` : ""}
                        {s.overridden_at ? ` · ${formatShortDay(new Date(s.overridden_at), tz)}` : ""}
                      </div>
                    ) : null}
                  </>
                ) : <span className="dash">—</span>}
              </div>
              <div className="acts">
                {s.status === "signed_up" ? (
                  <>
                    <ActionForm action={setSignupStatusAction}>{hidden(s)}<input type="hidden" name="status" value="completed" /><button className="linkish">Completed</button></ActionForm>
                    <ActionForm action={setSignupStatusAction}>{hidden(s)}<input type="hidden" name="status" value="no_show" /><button className="linkish">No show</button></ActionForm>
                    <ActionForm action={setSignupStatusAction}>{hidden(s)}<input type="hidden" name="status" value="canceled" /><button className="linkish">Canceled</button></ActionForm>
                  </>
                ) : (
                  <>
                    {s.status === "completed" ? (
                      <>
                        <Link className="linkish" href={`${base}?${f !== "all" ? `f=${f}&` : ""}edit=${s.id}`}>Edit hours</Link>
                        <ActionForm action={setSignupStatusAction}>{hidden(s)}<input type="hidden" name="status" value="no_show" /><button className="linkish">No show</button></ActionForm>
                      </>
                    ) : null}
                    <ActionForm action={setSignupStatusAction}>{hidden(s)}<input type="hidden" name="status" value="signed_up" /><button className="linkish undo">Undo</button></ActionForm>
                  </>
                )}
                {editing && s.status === "completed" ? (
                  <ActionForm action={editHoursAction} className="inline-form">
                    {hidden(s)}
                    <input type="hidden" name="default_hours" value={def} />
                    <label>Hours<input type="number" name="hours" min={0} max={24} step={0.01} defaultValue={Number(s.hours_earned)} style={{ width: 80 }} required /></label>
                    <label>Reason<input name="reason" maxLength={500} defaultValue={s.override_reason ?? ""} placeholder="Stayed late to help" required /></label>
                    <SubmitButton className="btn-a primary" pending="Saving…">Save hours</SubmitButton>
                    <Link className="linkish" href={f === "all" ? base : `${base}?f=${f}`}>Cancel</Link>
                  </ActionForm>
                ) : null}
              </div>
            </div>
          );
        })}
      </section>
      <p className="hint">Default hours are the slot length ({fmtHours(def)} h). Any change is saved with your name, the time and a reason (required when it differs by an hour or more). Max 24 h.</p>
    </AdminShell>
  );
}
