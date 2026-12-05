import { requireAdmin } from "@/lib/admin";
import { schoolYear } from "@/lib/family-ring";
import { orgMode } from "@/lib/billing";
import { EXPORT_MAX_FAMILIES, fileSlug, yearCsv, type YearReport } from "@/lib/year-report";

export const dynamic = "force-dynamic";

export async function GET() {
  const { supabase, org } = await requireAdmin(); // non-admins are redirected; the RPC re-checks admin + own school
  if (!org) return new Response("Not found", { status: 404 });
  const { data, error } = await supabase.rpc("year_report_all");
  if (error || !Array.isArray(data)) return new Response("Couldn't build the export. Please try again.", { status: 500 });
  const reps = (data as YearReport[]).slice(0, EXPORT_MAX_FAMILIES);
  const year = (org.school_year || schoolYear()).replace(/[^0-9a-z]+/gi, "-");
  return new Response(yearCsv(reps, orgMode(org)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileSlug(org.name, "school")}-year-end-${year}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
