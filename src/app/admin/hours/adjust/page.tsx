import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { ActionForm } from "@/components/ActionForm";
import { adjustHoursAction } from "@/app/actions/hours";
import { auditLine, type AuditRow } from "@/lib/manual-hours";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdjustHoursPage({ searchParams }: { searchParams: Promise<{ family?: string }> }) {
  const { supabase, org, user, tz } = await requireAdmin();
  const { family } = await searchParams;
  const school = org?.name ?? "VolunteerFlows";
  const fid = family && UUID.test(family) ? family : null;
  const { data: fam } = fid && org
    ? await supabase.from("families").select("id,name").eq("id", fid).eq("org_id", org.id).maybeSingle()
    : { data: null };
  const { data: audit } = fam
    ? await supabase.from("manual_hours_audit").select("id,entry_id,action,hours,old_hours,detail,actor_name,at")
        .eq("family_id", fam.id).eq("action", "adjusted").order("at", { ascending: false }).limit(20)
    : { data: null };
  const lines = (audit ?? []) as AuditRow[];
  return (
    <AdminShell school={school} me={user.full_name ?? user.email} active="families">
      <div className="crumbs"><Link href="/admin/families">Families</Link> <span>/</span> Adjust hours</div>
      {!fam ? <p className="form-error" role="alert">That family wasn&apos;t found. <Link href="/admin/families">Back to families</Link></p> : (
        <section className="mh-lap w360">
          <div className="mh-top"><h1 style={{ font: "inherit", margin: 0 }} className="trunc">Adjust hours · {fam.name}</h1></div>
          <ActionForm action={adjustHoursAction} className="mh-in" resetOnOk>
            <input type="hidden" name="family_id" value={fam.id} />
            <label className="mh-lbl" htmlFor="adj-ch" style={{ marginTop: 0 }}>Change</label>
            <span className="mh-inp big"><input id="adj-ch" name="change" inputMode="decimal" required placeholder="+1.50" pattern="\s*[+\-\u2212]?\d{0,3}([.,]\d{0,2})?\s*" title="e.g. +1.50 to add or -0.50 to remove" /> h</span>
            <label className="mh-lbl" htmlFor="adj-note">Note (required)</label>
            <span className="mh-inp" style={{ fontSize: 15 }}><input id="adj-note" name="note" required minLength={3} maxLength={500} placeholder="Missed check-in at Oct 9 bake sale." /></span>
            <button type="submit" className="mh-bt" style={{ marginTop: 14 }}>Save adjustment</button>
            {lines.length ? (
              <div className="mh-audit top">
                {lines.map((a) => <div key={a.id}>{auditLine(a, tz)}</div>)}
              </div>
            ) : null}
          </ActionForm>
        </section>
      )}
    </AdminShell>
  );
}
