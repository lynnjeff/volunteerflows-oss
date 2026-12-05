import type { SupabaseClient } from "@supabase/supabase-js";
import type { OwedRow } from "@/lib/billing";

/** Families of the current school with something owed. RPC is admin-only and scoped to the current school. */
export async function loadOwed(supabase: SupabaseClient): Promise<OwedRow[]> {
  const { data, error } = await supabase.rpc("amounts_owed");
  if (error) throw new Error(error.message);
  return ((data ?? []) as OwedRow[]).map((r) => ({ ...r, goal: Number(r.goal), done: Number(r.done), missing: Number(r.missing), owed: Number(r.owed) }))
    .filter((r) => r.owed > 0);
}
