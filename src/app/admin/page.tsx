import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { TimeRange } from "@/components/Time";
import { formatShortDay } from "@/lib/dates";

type Row = { id: string; title: string; start_at: string; end_at: string; event_id: string; signups: { status: string }[] };

export default async function AdminPage() {
  const { supabase, org, user, tz } = await requireAdmin();
  const nowIso = new Date().toISOString();
  const [{ data: past }, { data: next }] = await Promise.all([
    supabase.from("event_slots")
      .select("id,title,start_at,end_at,event_id,signups!inner(status)")
      .is("archived_at", null).lt("start_at", nowIso).eq("signups.status", "signed_up")
      .order("start_at", { ascending: false }).limit(20),
    supabase.from("event_slots")
      .select("id,title,start_at,end_at,event_id,signups(status)")
      .is("archived_at", null).gte("start_at", nowIso)
      .order("start_at").limit(10),
  ]);
  const todo = (past ?? []) as Row[];
  const upcoming = (next ?? []) as Row[];
  const list = (rows: Row[], empty: string, open: boolean) =>
    rows.length === 0 ? <li><span className="k">{empty}</span></li> : rows.map((s) => (
      <li key={s.id}>
        <Link className="k" href={`/admin/events/${s.event_id}/slots/${s.id}`}>
          {s.title} · {formatShortDay(new Date(s.start_at), tz)} · <TimeRange start={s.start_at} end={s.end_at} tz={tz} />
        </Link>
        <span className="v">
          {open ? `${s.signups.length} to mark` : `${s.signups.filter((x) => x.status === "signed_up" || x.status === "completed").length} signed up`}
        </span>
      </li>
    ));

  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="overview">
      <div className="crumbs">Admin <span>/</span> Overview</div>
      <div className="a-head">
        <div><h1>Overview</h1><p className="meta">Attendance to mark and what&apos;s coming up.</p></div>
        <Link href="/admin/events/new" className="btn-a primary">New event</Link>
      </div>
      <div className="admin-grid">
        <div className="panel"><h2>Needs attendance</h2><ul className="sum-list">{list(todo, "All caught up.", true)}</ul></div>
        <div className="panel"><h2>Coming up</h2><ul className="sum-list">{list(upcoming, "No upcoming slots.", false)}</ul></div>
      </div>
    </AdminShell>
  );
}
