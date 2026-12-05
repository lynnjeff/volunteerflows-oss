import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { ActionForm } from "@/components/ActionForm";
import { loadOrgData, round2 } from "@/lib/reports";
import { fmtHours } from "@/lib/format";
import { mergeFamiliesAction, saveFamilyAdminAction } from "@/app/actions/family";
import { resendInviteAction } from "@/app/actions/email";

export const dynamic = "force-dynamic";

export default async function FamiliesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { supabase, org, user } = await requireAdmin();
  const { q } = await searchParams;
  let data: Awaited<ReturnType<typeof loadOrgData>> | null = null;
  try { data = org ? await loadOrgData(supabase, org.id) : null; } catch { data = null; }
  const { data: inv } = org
    ? await supabase.from("family_email_invites").select("id,family_id,email,status").eq("org_id", org.id).neq("status", "revoked").limit(5000)
    : { data: null };
  const { data: es } = org ? await supabase.rpc("email_settings") : { data: null };
  const inviteEmails = !!(es as { invite?: boolean } | null)?.invite;
  const invBy = new Map<string, { id: string; email: string; status: string }[]>();
  for (const i of (inv ?? []) as { id: string; family_id: string; email: string; status: string }[]) {
    invBy.set(i.family_id, [...(invBy.get(i.family_id) ?? []), i]);
  }
  const target = org?.hour_target != null ? Number(org.hour_target) : null;
  const byId = new Map((data?.vols ?? []).map((v) => [v.id, v]));
  const needle = (q ?? "").trim().toLowerCase().slice(0, 100);
  const fams = (data?.families ?? []).map((f) => {
    const adults = (data!.famAdults.get(f.id) ?? []).map((id) => byId.get(id)).filter((v): v is NonNullable<typeof v> => !!v);
    const kids = data!.famKids.get(f.id) ?? [];
    const total = round2(data!.famTotals.get(f.id) ?? 0);
    const carry = Number(f.carryover_hours ?? 0);
    const goal = target != null ? target + carry : null;
    const invites = invBy.get(f.id) ?? [];
    const open = invites.filter((i) => i.status !== "claimed");
    const status = adults.length ? "active" : open.some((i) => i.status === "needs_review") ? "review" : open.length ? "invited" : "active";
    return { f, adults, kids, total, carry, goal, open, status };
  }).filter((x) => !needle || [x.f.name, ...x.kids, ...x.open.map((i) => i.email), ...x.adults.flatMap((a) => [a.full_name ?? "", a.email])].some((s) => s.toLowerCase().includes(needle)));

  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="families">
      <div className="crumbs">Admin <span>/</span> Families</div>
      <div className="a-head">
        <div><h1>Families</h1><p className="meta">{data ? `${data.families.length} families` : ""}{target != null ? ` · goal = ${fmtHours(target)} h + carryover` : ""}</p></div>
        <form className="inline-form" role="search" action="/admin/families">
          <label className="sr-only" htmlFor="q">Search families</label>
          <input id="q" name="q" defaultValue={q ?? ""} placeholder="Family, adult or child" maxLength={100} />
          <button className="btn-a" type="submit">Search</button>
          <Link href="/admin/families/import" className="btn-a">Import CSV</Link>
        </form>
      </div>
      {!data ? <p className="form-error" role="alert">Couldn&apos;t load families. Please refresh.</p> : null}
      <section className="roster" aria-label="Families" style={{ marginTop: "var(--s-5)" }}>
        <div className="r-row head fam-row"><span>Family</span><span>Adults</span><span>Children</span><span>Hours</span><span>Goal</span><span>Remaining</span><span>Status</span></div>
        {fams.length === 0 ? <div className="r-row fam-row"><span className="ve">{needle ? "No matches." : "No families yet."}</span></div> : fams.map(({ f, adults, kids, total, carry, goal, open, status }) => (
          <details key={f.id} className="r-row" style={{ display: "block" }}>
            <summary className="fam-row" style={{ cursor: "pointer", listStyle: "none" }}>
              <div className="vn trunc" title={f.name}>{f.name}</div>
              <div className="cell">{adults.length ? adults.map((a) => (
                <div key={a.id} className="ve trunc"><Link href={`/admin/volunteers/${a.id}`}>{a.full_name || a.email}</Link></div>
              )) : null}
              {!adults.length && open.length ? open.map((i) => <div key={i.email} className="ve trunc" title={i.email}>{i.email}</div>) : null}
              {!adults.length && !open.length ? <span className="ve">No adults</span> : null}</div>
              <span className="kids trunc">{kids.join(", ") || "—"}</span>
              <span className="tnum">{fmtHours(total)} h</span>
              <span className="tnum">{goal != null ? `${fmtHours(goal)} h` : "—"}{carry > 0 ? <span className="ve"> (+{fmtHours(carry)})</span> : null}</span>
              <span className="tnum">{goal != null ? `${fmtHours(Math.max(0, goal - total))} h` : ""}</span>
              <span>{status === "invited" ? <span className="mh-pill b">Invited</span> : status === "review" ? <span className="mh-pill a" title="This parent is already in another family here, or in too many schools. Merge or move them by hand.">Needs review</span> : <span className="mh-pill g">Active</span>}</span>
            </summary>
            <ActionForm action={saveFamilyAdminAction} className="fam-edit">
              <input type="hidden" name="family_id" value={f.id} />
              <label>Name<input name="name" defaultValue={f.name} required maxLength={80} /></label>
              <label>Carryover hours<input name="carryover_hours" type="number" min={0} max={500} step="0.25" defaultValue={carry} style={{ width: 110 }} /></label>
              <label style={{ flex: 1, minWidth: 180 }}>Carryover note<input name="carryover_note" defaultValue={f.carryover_note ?? ""} maxLength={300} placeholder="e.g. Owed from 2025–26" /></label>
              <button type="submit" className="btn-a">Save</button>
              <Link href={`/admin/hours/adjust?family=${f.id}`} className="btn-a">Adjust hours</Link>
            </ActionForm>
            {inviteEmails && status === "invited" ? open.filter((i) => i.status === "invited").map((i) => (
              <ActionForm key={i.id} action={resendInviteAction} className="fam-edit">
                <input type="hidden" name="invite_id" value={i.id} />
                <span className="mh-note trunc" style={{ flex: 1, margin: 0 }}>Invite to {i.email}</span>
                <button type="submit" className="btn-a">Resend invite</button>
              </ActionForm>
            )) : null}
            {(data?.families.length ?? 0) > 1 ? (
              <ActionForm action={mergeFamiliesAction} className="fam-edit">
                <input type="hidden" name="from" value={f.id} />
                <label style={{ flex: 1, minWidth: 220 }}>Merge this family into
                  <select name="into" required defaultValue="">
                    <option value="" disabled>Pick a family…</option>
                    {data!.families.filter((o) => o.id !== f.id).map((o) => {
                      const who = (data!.famAdults.get(o.id) ?? []).map((id) => byId.get(id)?.full_name || byId.get(id)?.email).filter(Boolean).join(", ");
                      return <option key={o.id} value={o.id}>{o.name}{who ? ` — ${who}` : ""}</option>;
                    })}
                  </select>
                </label>
                <button type="submit" className="btn-a" data-danger="1" data-confirm-label="Merge" data-confirm={`Merge ${f.name} into the selected family? Adults, children, hours and carryover move over. This can't be undone.`}>Merge</button>
              </ActionForm>
            ) : null}
          </details>
        ))}
      </section>
      {fams.some((x) => x.status !== "active") ? <p className="mh-audit" style={{ marginTop: 12 }}>Invited = imported, hasn&apos;t signed in yet.</p> : null}
    </AdminShell>
  );
}
