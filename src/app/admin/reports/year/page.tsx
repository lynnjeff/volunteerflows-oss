import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { YearReportView } from "@/components/YearReportView";
import { PrintButton } from "@/components/PrintButton";
import { YearExportButton } from "@/components/YearExportButton";
import { schoolYear } from "@/lib/family-ring";
import type { YearReport } from "@/lib/year-report";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function YearReportPage({ searchParams }: { searchParams: Promise<{ family?: string }> }) {
  const { supabase, org, user } = await requireAdmin();
  const sp = await searchParams;
  const { data: fams } = await supabase.from("families").select("id,name").eq("org_id", org?.id ?? "").order("name");
  const list = (fams ?? []) as { id: string; name: string }[];
  const pick = sp.family && UUID.test(sp.family) && list.some((f) => f.id === sp.family) ? sp.family : list[0]?.id;
  let rep: YearReport | null = null;
  if (pick) {
    const { data } = await supabase.rpc("family_year_report", { p_family: pick });
    rep = (data as YearReport | null) ?? null;
  }
  const title = `${org?.name ?? "School"} · ${org?.school_year || schoolYear()} report`;
  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="reports">
      <div className="crumbs no-print">Admin <span>/</span> Reports <span>/</span> Year-end</div>
      {list.length ? (
        <form method="get" className="inline-form no-print yr-pick">
          <label>Family <select name="family" defaultValue={pick}>{list.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <button type="submit" className="mh-bt sm ghost">Show</button>
        </form>
      ) : null}
      {rep ? (
        <YearReportView r={rep} title={title} actions={<><PrintButton /> <YearExportButton /></>} />
      ) : (
        <p className="meta">No families yet.</p>
      )}
    </AdminShell>
  );
}
