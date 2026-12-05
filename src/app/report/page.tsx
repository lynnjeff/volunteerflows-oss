import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { YearReportView } from "@/components/YearReportView";
import { PrintButton } from "@/components/PrintButton";
import { getMembership } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";
import { schoolYear } from "@/lib/family-ring";
import type { YearReport } from "@/lib/year-report";

export const dynamic = "force-dynamic";

/** A parent's own family report. The RPC with no argument only ever returns the caller's family. */
export default async function MyYearReport() {
  const m = await getMembership();
  if (!m) redirect("/login");
  if (!m.user.registration_complete) redirect("/register");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("family_year_report");
  const rep = error ? null : (data as YearReport | null);
  const title = `${m.org?.name ?? "School"} · ${m.org?.school_year || schoolYear()} report`;
  return (
    <AppShell schoolName={m.org?.name} isAdmin={m.user.role === "admin"}>
      <h1 className="mh-ph-h no-print"><Link href="/dashboard" aria-label="Back to Hours">‹ Year-end report</Link></h1>
      {rep ? <YearReportView r={rep} title={title} actions={<PrintButton />} /> : <p className="meta">Your report will appear once you&apos;re part of a family.</p>}
    </AppShell>
  );
}
