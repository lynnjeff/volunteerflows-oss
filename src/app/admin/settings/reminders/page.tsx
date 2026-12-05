import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { ActionForm } from "@/components/ActionForm";
import { setEmailSettingAction } from "@/app/actions/email";

export const dynamic = "force-dynamic";

const ROWS = [
  { kind: "shift_reminder", title: "Upcoming shift reminder", note: "Email the day before each shift." },
  { kind: "behind_nudge", title: "Behind on hours nudge", note: "Monthly email to families below the expected pace." },
  { kind: "invite", title: "Invite emails", note: "Email parents when you import families, and let you resend an invite." },
] as const;

export default async function RemindersPage() {
  const { supabase, org, user } = await requireAdmin();
  const school = org?.name ?? "VolunteerFlows";
  const { data } = org ? await supabase.rpc("email_settings") : { data: null };
  const s = (data ?? {}) as Record<string, boolean | undefined>;
  return (
    <AdminShell school={school} me={user.full_name ?? user.email} active="settings">
      <div className="crumbs"><Link href="/admin/settings">Settings</Link> <span>/</span> Reminders</div>
      <section className="mh-lap" style={{ maxWidth: 440 }}>
        <div className="mh-top"><span>{school} · Reminders</span></div>
        <div className="mh-in">
          {ROWS.map((r) => {
            const on = !!s[r.kind];
            return (
              <ActionForm key={r.kind} action={setEmailSettingAction} className="rm-row">
                <input type="hidden" name="kind" value={r.kind} />
                <input type="hidden" name="on" value={on ? "0" : "1"} />
                <div style={{ flex: 1 }}><b id={`rm-${r.kind}`}>{r.title}</b><div className="mh-note" style={{ margin: 0 }}>{r.note}</div></div>
                <button type="submit" className={`tog${on ? " on" : ""}`} role="switch" aria-checked={on} aria-labelledby={`rm-${r.kind}`} />
              </ActionForm>
            );
          })}
        </div>
      </section>
      <p className="mh-audit" style={{ marginTop: 12 }}>All emails are off until you turn them on. Emails come from “{school} via VolunteerFlows”.</p>
    </AdminShell>
  );
}
