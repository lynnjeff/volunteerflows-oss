import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { schoolYear } from "@/lib/family-ring";
import { fix2, money, orgMode, NO_PAYMENTS_NOTE, type OwedRow } from "@/lib/billing";
import { loadOwed } from "./data";

export const dynamic = "force-dynamic";

export default async function OwedPage() {
  const { supabase, org, user } = await requireAdmin();
  const school = org?.name ?? "VolunteerFlows";
  const year = org?.school_year || schoolYear();
  const billing = orgMode(org) === "billing";
  let rows: OwedRow[] | null = null;
  if (billing) { try { rows = await loadOwed(supabase); } catch { rows = null; } }
  const total = (rows ?? []).reduce((a, r) => a + r.owed, 0);
  return (
    <AdminShell school={school} me={user.full_name ?? user.email} active="owed">
      <section className="mh-lap">
        <div className="mh-top"><span>{school} · Amounts owed, {year}</span>
          {billing && rows ? <a className="mh-bt sm" href="/admin/owed/export" download>Export CSV</a> : null}</div>
        <div className="mh-in">
          {!billing ? (
            <p className="mh-note" style={{ marginTop: 0 }}>Your school uses carryover, so families don&apos;t owe anything. Switch to billing in <Link href="/admin/settings">Settings</Link>.</p>
          ) : !rows ? (
            <p className="form-error" role="alert">Couldn&apos;t load amounts owed. Please refresh.</p>
          ) : (
            <>
              <p className="mh-note" style={{ marginTop: 0 }}>{rows.length} {rows.length === 1 ? "family owes" : "families owe"} {money(total)} total at {money(org?.billing_rate)} per missing hour.</p>
              <table className="mh-tbl">
                <thead><tr><th>Family</th><th>Contact</th><th className="num">Goal</th><th className="num">Done</th><th className="num">Missing</th><th className="num">Owed</th></tr></thead>
                <tbody>
                  {rows.length === 0 ? <tr><td colSpan={6}>No families owe anything.</td></tr> : rows.map((r) => (
                    <tr key={r.family_id}><td>{r.family_name}</td><td>{r.contact_email ?? "—"}</td><td className="num">{fix2(r.goal)}</td><td className="num">{fix2(r.done)}</td><td className="num">{fix2(r.missing)}</td><td className="num"><b>{money(r.owed)}</b></td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <p className="mh-note mh-nopay">{NO_PAYMENTS_NOTE}</p>
        </div>
      </section>
    </AdminShell>
  );
}
