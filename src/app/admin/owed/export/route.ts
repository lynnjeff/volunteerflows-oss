import { requireAdmin } from "@/lib/admin";
import { schoolYear } from "@/lib/family-ring";
import { csvCell, fix2, orgMode } from "@/lib/billing";
import { loadOwed } from "../data";

export const dynamic = "force-dynamic";

export async function GET() {
  const { supabase, org } = await requireAdmin(); // non-admins are redirected; the RPC re-checks admin + school
  if (!org || orgMode(org) !== "billing") return new Response("Billing is off for this school", { status: 404 });
  let rows;
  try { rows = await loadOwed(supabase); } catch { return new Response("Couldn't build the export. Please try again.", { status: 500 }); }
  const rate = fix2(org.billing_rate);
  const lines = [["Family", "Contact", "Goal", "Done", "Missing", "Rate", "Owed"].map(csvCell).join(",")];
  for (const r of rows) lines.push([r.family_name, r.contact_email ?? "", fix2(r.goal), fix2(r.done), fix2(r.missing), rate, fix2(r.owed)].map(csvCell).join(","));
  const slug = (org.name || "school").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "school";
  const year = (org.school_year || schoolYear()).replace(/[^0-9a-z]+/gi, "-");
  return new Response("\uFEFF" + lines.join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${slug}-amounts-owed-${year}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
