import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { parseRange } from "@/lib/reports";
import { ReportDownload } from "./ReportDownload";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { org, user, tz } = await requireAdmin();
  const sp = await searchParams;
  const r = parseRange(sp.from, sp.to, tz);
  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="reports">
      <div className="crumbs">Admin <span>/</span> Reports</div>
      <div className="a-head"><div><h1>Reports</h1><p className="meta">Excel downloads for your school. Dates use {tz}. Archived events are included.</p></div></div>
      <section className="panel" style={{ marginTop: "var(--s-4)" }}>
        <h2>Year-end report <small>Printable summary per family</small></h2>
        <p className="meta">Goal, approved hours with dates and roles, and {org?.missing_hours_mode === "billing" ? "the amount owed" : "hours carrying over"}. Export all families as CSV.</p>
        <p><Link className="btn-a primary" href="/admin/reports/year">Open year-end report</Link></p>
      </section>
      <section className="panel">
        <h2>Detail <small>One row per sign-up and manual entry</small></h2>
        <p className="meta">Family, volunteer, email, phone, children, event, slot, date, start, end, status, hours earned. Filtered by slot date (manual hours by date added).</p>
        <ReportDownload kind="detail" label="Download detail (.xlsx)" from={r.from} to={r.to} />
      </section>
      <section className="panel">
        <h2>Families <small>One row per family</small></h2>
        <p className="meta">Family, adults, children, completed hours in the range (including hours from adults who left), school target, carryover, goal and remaining.</p>
        <ReportDownload kind="families" label="Download families (.xlsx)" from={r.from} to={r.to} />
      </section>
      <section className="panel">
        <h2>Summary <small>One row per volunteer</small></h2>
        <p className="meta">Volunteer, email, children, completed hours in the range{org?.hour_target != null ? ", hour target and remaining" : ""}.</p>
        <ReportDownload kind="summary" label="Download summary (.xlsx)" from={r.from} to={r.to} />
      </section>
    </AdminShell>
  );
}
