import { buildXlsx, type Cell } from "@/lib/xlsx";
import { loadOrgData, parseRange, round2 } from "@/lib/reports";
import { requireAdmin } from "@/lib/admin";

const STATUS: Record<string, string> = { signed_up: "Signed up", completed: "Completed", no_show: "No-show", canceled: "Canceled" };

function fileResponse(buf: Buffer, name: string) {
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function reportResponse(kind: "detail" | "summary" | "families", url: URL) {
  const { supabase, org, tz } = await requireAdmin(); // redirects non-admins; RLS also scopes every read to this org
  if (!org) return new Response("No organization", { status: 403 });
  const range = parseRange(url.searchParams.get("from"), url.searchParams.get("to"), tz);
  let data;
  try {
    data = await loadOrgData(supabase, org.id, range);
  } catch {
    return new Response("Couldn't build the report. Please try again.", { status: 500 });
  }
  const { vols, kids, signups, manual, totals, families, famAdults, famKids, famTotals } = data;
  const famName = new Map(families.map((f) => [f.id, f.name]));
  const byId = new Map(vols.map((v) => [v.id, v]));
  const d = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });
  const t = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const slug = (org.name || "school").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "school";

  if (kind === "families") {
    const target = org.hour_target != null ? Number(org.hour_target) : null;
    const rows: Cell[][] = families.map((f) => {
      const total = round2(famTotals.get(f.id) ?? 0);
      const carry = round2(Number(f.carryover_hours ?? 0));
      const goal = target != null ? round2(target + carry) : null;
      const adults = (famAdults.get(f.id) ?? []).map((id) => byId.get(id)).filter(Boolean);
      return [f.name, adults.map((v) => v!.full_name || v!.email).join(", "), adults.map((v) => v!.email).join(", "),
        (famKids.get(f.id) ?? []).join(", "), total, target, carry, goal, goal != null ? round2(Math.max(0, goal - total)) : null, f.carryover_note ?? ""];
    });
    const buf = buildXlsx("Families",
      ["Family", "Adults", "Emails", "Children", "Completed hours", "School target", "Carryover", "Goal", "Remaining", "Carryover note"],
      rows, [22, 32, 40, 24, 16, 13, 11, 10, 11, 30]);
    return fileResponse(buf, `${slug}-family-summary-${range.from}-to-${range.to}.xlsx`);
  }

  if (kind === "detail") {
    type R = { sort: string; cells: Cell[] };
    const rows: R[] = [];
    for (const s of signups) {
      const v = s.user_id ? byId.get(s.user_id) : undefined; const sl = s.event_slots;
      if (!sl || (!v && !s.family_id)) continue;
      rows.push({ sort: sl.start_at + (v?.full_name ?? ""), cells: [
        famName.get(s.family_id ?? "") ?? "", v ? v.full_name ?? "" : "(former member)", v?.email ?? "", v?.phone ?? "", (famKids.get(s.family_id ?? "") ?? []).join(", "),
        sl.events?.title ?? "", sl.title, d(sl.start_at), t(sl.start_at), t(sl.end_at),
        STATUS[s.status] ?? s.status, s.status === "completed" ? round2(Number(s.hours_earned ?? 0)) : null,
      ] });
    }
    for (const m of manual) {
      const v = m.user_id ? byId.get(m.user_id) : undefined;
      if (!v && !m.family_id) continue;
      rows.push({ sort: m.created_at + (v?.full_name ?? ""), cells: [
        famName.get(m.family_id ?? "") ?? "", v ? v.full_name ?? "" : (m as { entry_kind?: string }).entry_kind === "adjustment" ? "(family adjustment)" : "(former member)", v?.email ?? "", v?.phone ?? "", (famKids.get(m.family_id ?? "") ?? []).join(", "),
        "Manual hours", m.note, d(m.created_at), "", "", "Manual", round2(Number(m.hours)),
      ] });
    }
    rows.sort((a, b) => a.sort.localeCompare(b.sort));
    const buf = buildXlsx("Detail",
      ["Family", "Volunteer", "Email", "Phone", "Children", "Event", "Slot", "Date", "Start", "End", "Status", "Hours earned"],
      rows.map((r) => r.cells), [20, 24, 30, 16, 22, 28, 28, 12, 10, 10, 12, 12]);
    return fileResponse(buf, `${slug}-volunteer-detail-${range.from}-to-${range.to}.xlsx`);
  }

  const target = org.hour_target != null ? Number(org.hour_target) : null;
  const rows: Cell[][] = vols
    .slice()
    .sort((a, b) => (a.full_name ?? a.email).localeCompare(b.full_name ?? b.email))
    .map((v) => {
      const total = round2(totals.get(v.id) ?? 0);
      return [v.full_name ?? "", v.email, (kids.get(v.id) ?? []).join(", "), total,
        target, target != null ? round2(Math.max(0, target - total)) : null];
    });
  const buf = buildXlsx("Summary",
    ["Volunteer", "Email", "Children", "Completed hours", "Hour target", "Remaining"],
    rows, [24, 30, 24, 16, 12, 12]);
  return fileResponse(buf, `${slug}-volunteer-summary-${range.from}-to-${range.to}.xlsx`);
}
