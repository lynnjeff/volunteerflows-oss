import type { MembershipContext } from "@/lib/types";
import type { FamilyProgress } from "@/lib/family-ring";
import { createClient } from "@/lib/supabase/server";

/**
 * Family hours for the signed-in parent, for the CURRENT school year — the same window and rules as the
 * year-end report and amounts owed (my_year_progress RPC, migration 026).
 */
export async function getFamilyProgress(m: MembershipContext): Promise<FamilyProgress> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_year_progress");
  const p = (data ?? null) as { family: string | null; target: number | null; carry: number | null; goal: number | null; done: number | null; planned: number | null } | null;
  const target = p ? (p.target == null ? null : Number(p.target)) : (m.org?.hour_target == null ? null : Number(m.org.hour_target));
  const carry = Number(p?.carry ?? 0);
  return {
    familyName: p?.family ?? null, target, carry,
    goal: target == null ? null : target + carry,
    done: Number(p?.done ?? 0), planned: Number(p?.planned ?? 0),
  };
}
