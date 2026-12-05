import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { ActionForm } from "@/components/ActionForm";
import { getMembership } from "@/lib/membership";
import { ymdKey } from "@/lib/dates";
import { submitHoursAction } from "@/app/actions/hours";

export const dynamic = "force-dynamic";

export default async function AddHoursPage() {
  const m = await getMembership();
  if (!m) redirect("/login");
  if (!m.user.registration_complete) redirect("/register");
  const tz = m.org?.timezone ?? "America/New_York";
  const today = ymdKey(new Date(), tz);
  const min = ymdKey(new Date(Date.now() - 400 * 864e5), tz);
  return (
    <AppShell schoolName={m.org?.name} isAdmin={m.user.role === "admin"}>
      <h1 className="mh-ph-h"><Link href="/dashboard" aria-label="Back to Hours">‹ Add hours</Link></h1>
      <ActionForm action={submitHoursAction} className="mh-form">
        <label className="mh-lbl" htmlFor="mh-date">Date</label>
        <span className="mh-inp"><input id="mh-date" name="date" type="date" required max={today} min={min} defaultValue={today} /></span>
        <label className="mh-lbl" htmlFor="mh-hours">Hours</label>
        <span className="mh-inp big"><input id="mh-hours" name="hours" inputMode="decimal" required placeholder="1.50" pattern="\s*\d{0,2}([.,]\d{0,2})?\s*" title="Hours, e.g. 1.50" /> h</span>
        <label className="mh-lbl" htmlFor="mh-act">What you did</label>
        <span className="mh-inp"><input id="mh-act" name="activity" required minLength={3} maxLength={120} placeholder="Book fair setup" /></span>
        <label className="mh-lbl" htmlFor="mh-note">Note (optional)</label>
        <span className="mh-inp ta"><textarea id="mh-note" name="note" maxLength={500} placeholder="Helped Ms. Patel unpack and price books." /></span>
        <button type="submit" className="mh-bt full" style={{ marginTop: 20 }}>Submit for review</button>
      </ActionForm>
    </AppShell>
  );
}
