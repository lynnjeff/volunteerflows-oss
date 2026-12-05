import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { SubmitButton } from "@/components/SubmitButton";
import { addManualHoursAction, deleteManualHoursAction } from "@/app/actions/admin-people";
import { fmtHours } from "@/lib/format";
import { formatShortDay } from "@/lib/dates";
import { TimeRange } from "@/components/Time";

const STATUS: Record<string, [string, string]> = {
  signed_up: ["Signed up", "signed"], completed: ["Completed", "done"], no_show: ["No-show", "noshow"], canceled: ["Canceled", "canceled"],
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type S = { id: string; status: string; hours_earned: number | null; event_slots: { id: string; event_id: string; title: string; start_at: string; end_at: string } | null };
type M = { id: string; hours: number; note: string; created_at: string; created_by: string | null };

export default async function VolunteerPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }>;
}) {
  const { supabase, org, user, tz } = await requireAdmin();
  const { id } = await params;
  const sp = await searchParams;
  if (!UUID.test(id) || !org) notFound();
  const { data: v } = await supabase.from("app_users").select("id,full_name,email,phone,role,created_at").eq("id", id).eq("org_id", org.id).maybeSingle();
  if (!v) notFound();
  const [{ data: kidRows }, { data: sRows }, { data: mRows }, { data: staff }] = await Promise.all([
    supabase.from("family_members").select("families(name,children(first_name,grade,classroom))").eq("user_id", id),
    supabase.from("signups").select("id,status,hours_earned,event_slots(id,event_id,title,start_at,end_at)").eq("user_id", id).eq("org_id", org.id).limit(1000),
    supabase.from("manual_hours").select("id,hours,note,created_at,created_by").eq("user_id", id).eq("org_id", org.id).eq("status", "approved").order("created_at", { ascending: false }),
    supabase.from("app_users").select("id,full_name,email").eq("org_id", org.id).eq("role", "admin"),
  ]);
  type K = { first_name: string; grade: string | null; classroom: string | null };
  const famRow = ((kidRows ?? []) as unknown as { families: { name: string; children: K[] } | null }[])[0]?.families ?? null;
  const kids = (famRow?.children ?? []).slice().sort((a, b) => a.first_name.localeCompare(b.first_name));
  const history = ((sRows ?? []) as unknown as S[]).filter((s) => s.event_slots)
    .sort((a, b) => +new Date(b.event_slots!.start_at) - +new Date(a.event_slots!.start_at));
  const manual = (mRows ?? []) as M[];
  const who = new Map(((staff ?? []) as { id: string; full_name: string | null; email: string }[]).map((a) => [a.id, a.full_name || a.email]));
  const slotHours = history.filter((s) => s.status === "completed").reduce((a, s) => a + Number(s.hours_earned ?? 0), 0);
  const manualHours = manual.reduce((a, m) => a + Number(m.hours), 0);
  const total = slotHours + manualHours;
  const target = org.hour_target != null ? Number(org.hour_target) : null;
  const name = v.full_name || v.email;

  return (
    <AdminShell school={org.name} me={user.full_name ?? user.email} active="volunteers">
      <div className="crumbs"><Link href="/admin/volunteers">Volunteers</Link> <span>/</span> <span className="trunc">{name}</span></div>
      <div className="a-head">
        <div className="cell">
          <h1 className="trunc" title={name}>{name}</h1>
          <p className="meta">{v.email}{v.phone ? ` · ${v.phone}` : ""} · {v.role === "admin" ? "Admin" : "Parent"}{famRow ? <> · <Link href="/admin/families">{famRow.name}</Link></> : null} · joined {formatShortDay(new Date(v.created_at), tz)}</p>
        </div>
      </div>
      {sp.ok ? <p className="form-ok" role="status">{sp.ok}</p> : null}
      {sp.err ? <p className="form-error" role="alert">{sp.err}</p> : null}

      <div className="admin-grid" style={{ marginTop: "var(--s-4)" }}>
        <section className="panel">
          <h2>Hours <small>{target != null ? `target ${fmtHours(target)} h` : ""}</small></h2>
          <p className="big-num tnum">{fmtHours(total)} h</p>
          <p className="meta">{fmtHours(slotHours)} h from slots · {fmtHours(manualHours)} h added manually{target != null ? ` · ${fmtHours(Math.max(0, target - total))} h remaining` : ""}</p>
        </section>
        <section className="panel">
          <h2>Children</h2>
          {kids.length === 0 ? <p className="meta">None linked.</p> : (
            <ul className="plain-list">{kids.map((k, i) => (
              <li key={i} className="trunc">{k.first_name}{k.grade ? ` · Grade ${k.grade}` : ""}{k.classroom ? ` · ${k.classroom}` : ""}</li>
            ))}</ul>
          )}
        </section>
      </div>

      <section className="panel" style={{ marginTop: "var(--s-5)" }}>
        <h2>Manual hours <small>For time before launch or service with no event</small></h2>
        <ActionForm action={addManualHoursAction} className="inline-form">
          <input type="hidden" name="user_id" value={v.id} />
          <label>Hours <input name="hours" type="number" min="0.25" max="200" step="0.25" required style={{ width: 90 }} /></label>
          <label style={{ flex: 1, minWidth: 220 }}>Note <input name="note" required minLength={3} maxLength={500} placeholder="e.g. Book fair setup, Sept" style={{ width: "100%" }} /></label>
          <SubmitButton className="btn-a primary" pending="Adding…">Add hours</SubmitButton>
        </ActionForm>
        {manual.length === 0 ? <p className="meta" style={{ marginTop: 12 }}>No manual hours.</p> : (
          <div className="roster" style={{ marginTop: 12 }}>
            {manual.map((m) => (
              <div key={m.id} className="r-row mh-row">
                <span className="tnum">{fmtHours(m.hours)} h</span>
                <div className="cell"><div className="trunc" title={m.note}>{m.note}</div><div className="ve">{formatShortDay(new Date(m.created_at), tz)} · by {m.created_by ? who.get(m.created_by) ?? "an admin" : "an admin"}</div></div>
                <ActionForm action={deleteManualHoursAction}>
                  <input type="hidden" name="user_id" value={v.id} />
                  <input type="hidden" name="id" value={m.id} />
                  <SubmitButton className="btn-a danger" pending="Removing…" confirm={`Remove ${fmtHours(m.hours)} h ("${m.note.slice(0, 60)}")?`}>Remove</SubmitButton>
                </ActionForm>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="roster" aria-label="History" style={{ marginTop: "var(--s-5)" }}>
        <div className="r-row head hist-row"><span>Date</span><span>Slot</span><span>Time</span><span>Status</span><span>Hours</span></div>
        {history.length === 0 ? <div className="r-row hist-row"><span className="ve">No sign-ups yet.</span></div> : history.map((s) => {
          const sl = s.event_slots!; const [label, cls] = STATUS[s.status] ?? [s.status, ""];
          return (
            <div key={s.id} className="r-row hist-row">
              <span>{formatShortDay(new Date(sl.start_at), tz)}</span>
              <Link className="trunc" href={`/admin/events/${sl.event_id}/slots/${sl.id}`} title={sl.title}>{sl.title}</Link>
              <span><TimeRange start={sl.start_at} end={sl.end_at} tz={tz} /></span>
              <span><span className={`pill ${cls}`}>{label}</span></span>
              <span className="tnum">{s.status === "completed" ? `${fmtHours(s.hours_earned)} h` : "—"}</span>
            </div>
          );
        })}
      </section>
    </AdminShell>
  );
}
