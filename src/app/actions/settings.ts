"use server";
import type { ActionResult } from "@/lib/action-result";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { friendlyError } from "@/lib/errors";

export async function saveMissingHoursAction(fd: FormData): Promise<ActionResult> {
  const { supabase, org } = await requireAdmin();
  if (!org) return { error: "No school selected." };
  const mode = String(fd.get("mode") ?? "");
  if (mode !== "carryover" && mode !== "billing") return { error: "Pick carryover or billing." };
  const raw = String(fd.get("rate") ?? "").replace(/[$,\s]/g, "");
  let rate: number | null = null;
  if (raw !== "") {
    rate = Number(raw);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1000) return { error: "Enter an amount between $0.00 and $1,000.00." };
  }
  if (mode === "billing" && rate == null) return { error: "Enter an amount per missing hour." };
  // Server-side: admin-only RPC scoped to the current school (RLS/role checked in the database).
  const { error } = await supabase.rpc("set_missing_hours_policy", { p_mode: mode, p_rate: rate });
  if (error) return { error: friendlyError(error.message) };
  revalidatePath("/admin/settings");
  revalidatePath("/admin/owed");
  revalidatePath("/dashboard");
  return { ok: "Saved.", to: "/admin/settings" };
}
