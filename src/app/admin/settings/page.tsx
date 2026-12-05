import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { ActionForm } from "@/components/ActionForm";
import { saveMissingHoursAction } from "@/app/actions/settings";
import { fix2, orgMode } from "@/lib/billing";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { org, user } = await requireAdmin();
  const mode = orgMode(org);
  const rate = org?.billing_rate != null ? fix2(org.billing_rate) : "";
  const school = org?.name ?? "VolunteerFlows";
  return (
    <AdminShell school={school} me={user.full_name ?? user.email} active="settings">
      <section className="mh-lap">
        <div className="mh-top"><span>{school} · Settings</span><span className="mh-sub">{user.full_name ?? user.email}</span></div>
        <ActionForm action={saveMissingHoursAction} className="mh-in">
          <fieldset className="mh-fs">
            <legend><b>Missing hours</b></legend>
            <p className="mh-note">What happens when a family ends the year short of the goal.</p>
            <label className="mh-opt">
              <input type="radio" name="mode" value="carryover" defaultChecked={mode === "carryover"} className="mh-rad" />
              <div><b>Carryover</b><div className="mh-note">Missing hours are added to next year&apos;s goal.</div></div>
            </label>
            <label className="mh-opt">
              <input type="radio" name="mode" value="billing" defaultChecked={mode === "billing"} className="mh-rad" />
              <div style={{ flex: 1 }}><b>Billing</b><div className="mh-note">Families owe a set amount per missing hour. Your school collects it; VolunteerFlows doesn&apos;t take payments.</div>
                <span className="mh-lbl" id="rate-l">Amount per missing hour</span>
                <span className="mh-inp" style={{ width: 160 }}>$ <input name="rate" aria-labelledby="rate-l" inputMode="decimal" type="number" min={0} max={1000} step="0.01" defaultValue={rate} placeholder="15.00" /></span>
              </div>
            </label>
          </fieldset>
          <button type="submit" className="mh-bt" style={{ marginTop: 8 }}>Save</button>
        </ActionForm>
      </section>
      <p className="mh-note" style={{ marginTop: 12 }}><Link href="/admin/settings/reminders">Reminders &amp; invite emails →</Link></p>
    </AdminShell>
  );
}
