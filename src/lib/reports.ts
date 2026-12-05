import type { SupabaseClient } from "@supabase/supabase-js";
import { zonedToUtc } from "@/lib/dates";

export type Vol = { id: string; full_name: string | null; email: string; phone: string | null; role: string; created_at: string };
export type SignupRow = {
  id: string; user_id: string | null; family_id: string | null; status: string; hours_earned: number | null;
  event_slots: { title: string; start_at: string; end_at: string; events: { title: string } | null } | null;
};
export type Family = { id: string; name: string; carryover_hours: number; carryover_note: string | null; created_at: string };
export type ManualRow = { id: string; user_id: string | null; family_id: string | null; hours: number; note: string; created_at: string; created_by: string | null };

const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** Inclusive local-date range -> [fromIso, toIsoExclusive). Defaults to the last 365 days. */
export function parseRange(from: string | null | undefined, to: string | null | undefined, tz: string) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  // Default: the current school year, Aug 1 – Jul 31, so upcoming slots are included.
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const startY = m >= 8 ? y : y - 1;
  let f = from && YMD.test(from) ? from : `${startY}-08-01`;
  let t = to && YMD.test(to) ? to : `${startY + 1}-07-31`;
  if (f > t) [f, t] = [t, f];
  const dayAfter = new Date(Date.parse(t + "T12:00:00Z") + 864e5).toISOString().slice(0, 10);
  return { from: f, to: t, fromIso: zonedToUtc(f, "00:00", tz).toISOString(), toIso: zonedToUtc(dayAfter, "00:00", tz).toISOString() };
}

async function all<T>(q: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < 50; i++) {
    const { data, error } = await q(i * 1000, i * 1000 + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

/** Everything the directory and both workbooks need. All reads go through RLS as the signed-in admin, so rows are limited to their org. */
export async function loadOrgData(supabase: SupabaseClient, orgId: string, range?: { fromIso: string; toIso: string }) {
  const vols = await all<Vol>((a, b) => supabase.from("app_users").select("id,full_name,email,phone,role,created_at").eq("org_id", orgId).order("full_name").range(a, b));
  const families = await all<Family>((a, b) =>
    supabase.from("families").select("id,name,carryover_hours,carryover_note,created_at").eq("org_id", orgId).order("name").range(a, b));
  const members = await all<{ family_id: string; user_id: string }>((a, b) =>
    supabase.from("family_members").select("family_id,user_id").eq("org_id", orgId).range(a, b));
  const kidRows = await all<{ family_id: string; first_name: string }>((a, b) =>
    supabase.from("children").select("family_id,first_name").eq("org_id", orgId).range(a, b));
  const signups = await all<SignupRow>((a, b) => {
    let q = supabase.from("signups")
      .select("id,user_id,family_id,status,hours_earned,event_slots!inner(title,start_at,end_at,events(title))")
      .eq("org_id", orgId);
    if (range) q = q.gte("event_slots.start_at", range.fromIso).lt("event_slots.start_at", range.toIso);
    return q.order("created_at").range(a, b);
  });
  const manual = await all<ManualRow>((a, b) => {
    let q = supabase.from("manual_hours").select("id,user_id,family_id,hours,note,created_at,created_by,entry_kind").eq("org_id", orgId).eq("status", "approved");
    if (range) q = q.gte("created_at", range.fromIso).lt("created_at", range.toIso);
    return q.order("created_at").range(a, b);
  });
  // Children belong to a family; each adult "has" their family's children.
  const famKids = new Map<string, string[]>();
  for (const k of kidRows) famKids.set(k.family_id, [...(famKids.get(k.family_id) ?? []), k.first_name]);
  for (const v of famKids.values()) v.sort((x, y) => x.localeCompare(y));
  const famOf = new Map<string, string>(members.map((m) => [m.user_id, m.family_id]));
  const famAdults = new Map<string, string[]>();
  for (const m of members) famAdults.set(m.family_id, [...(famAdults.get(m.family_id) ?? []), m.user_id]);
  const kids = new Map<string, string[]>();
  for (const v of vols) { const f = famOf.get(v.id); if (f) kids.set(v.id, famKids.get(f) ?? []); }
  const totals = new Map<string, number>();     // per adult: hours they logged
  const famTotals = new Map<string, number>();  // per family: all hours, incl. former members
  const add = (m: Map<string, number>, k: string | null, n: number) => { if (k) m.set(k, (m.get(k) ?? 0) + n); };
  for (const s of signups) if (s.status === "completed") { add(totals, s.user_id, Number(s.hours_earned ?? 0)); add(famTotals, s.family_id, Number(s.hours_earned ?? 0)); }
  for (const m of manual) { add(totals, m.user_id, Number(m.hours)); add(famTotals, m.family_id, Number(m.hours)); }
  return { vols, kids, signups, manual, totals, families, famOf, famAdults, famKids, famTotals };
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
