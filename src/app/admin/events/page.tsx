import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { formatShortDay } from "@/lib/dates";

type Ev = {
  id: string;
  title: string;
  status: string;
  archived_at: string | null;
  start_at: string | null;
  end_at: string | null;
  location: string | null;
  slot_series: { id: string }[];
  event_slots: { id: string; start_at: string; archived_at: string | null }[];
};

export default async function AdminEventsPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; ok?: string }>;
}) {
  const { show, ok } = await searchParams;
  const { supabase, org, user, tz } = await requireAdmin();
  let q = supabase
    .from("events")
    .select("id,title,status,archived_at,start_at,end_at,location,slot_series(id),event_slots(id,start_at,archived_at)")
    .order("start_at", { ascending: true, nullsFirst: false });
  q = show === "archived" ? q.not("archived_at", "is", null) : q.is("archived_at", null);
  const { data, error } = await q;
  const events = (data ?? []) as Ev[];
  const now = Date.now();

  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="events">
      <div className="crumbs">Admin <span>/</span> Events</div>
      <div className="a-head">
        <div>
          <h1>Events</h1>
          <p className="meta">
            {show === "archived" ? (
              <Link href="/admin/events">← Current events</Link>
            ) : (
              <Link href="/admin/events?show=archived">Archived events</Link>
            )}
          </p>
        </div>
        <Link href="/admin/events/new" className="btn-a primary">New event</Link>
      </div>
      {error ? <p className="form-error" role="alert">Couldn&apos;t load events. Please refresh.</p> : null}
      {ok ? <p className="form-ok" role="status">{ok}</p> : null}
      <section className="roster" aria-label="Events" style={{ marginTop: "var(--s-5)" }}>
        <div className="r-row head ev-row">
          <span>Event</span><span>Type</span><span>Dates</span><span title="Slots still ahead / all slots in the event">Upcoming / total slots</span><span>Status</span>
        </div>
        {events.length === 0 ? (
          <div className="r-row ev-row"><span className="ve">No events yet. Create one to get started.</span></div>
        ) : events.map((e) => {
          const live = e.event_slots.filter((s) => !s.archived_at);
          const upcoming = live.filter((s) => +new Date(s.start_at) > now).length;
          return (
            <Link key={e.id} href={`/admin/events/${e.id}`} className="r-row ev-row">
              <div className="cell"><div className="vn trunc" title={e.title}>{e.title}</div><div className="ve trunc">{e.location ?? ""}</div></div>
              <span className="kids">{e.slot_series.length ? "Repeating" : "One-time"}</span>
              <span className="kids">
                {e.start_at ? formatShortDay(new Date(e.start_at), tz) : "—"}
                {e.end_at && e.start_at && formatShortDay(new Date(e.end_at), tz) !== formatShortDay(new Date(e.start_at), tz)
                  ? ` – ${formatShortDay(new Date(e.end_at), tz)}` : ""}
              </span>
              <span className="tnum" aria-label={`${upcoming} upcoming of ${live.length} slots`}>{upcoming} / {live.length} slots</span>
              <span>
                <span className={`pill ${e.archived_at ? "canceled" : e.status === "published" ? "done" : "signed"}`}>
                  {e.archived_at ? "Archived" : e.status === "published" ? "Published" : "Draft"}
                </span>
              </span>
            </Link>
          );
        })}
      </section>
    </AdminShell>
  );
}
