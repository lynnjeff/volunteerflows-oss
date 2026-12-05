"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/admin";
import { clearOrgSelection } from "@/app/actions/org";
import { consentAccepted, consentRefusal } from "@/lib/consent";
import { recordConsent } from "@/lib/consent-record";

import type { ActionResult } from "@/lib/action-result";

const ok = (m: string): ActionResult => ({ ok: m });
const err = (m: string): ActionResult => ({ error: m });

export async function joinFamilyAction(code: string, consent?: string) {
  // The invited parent's acknowledgment is required on the server too, before any client or database work.
  if (!consentAccepted(consent)) return { error: consentRefusal(consent) };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/invite/family/${encodeURIComponent(code)}`); // the family page has the sign-in button; no code in a login URL
  // Record first: once joined, the page shows "already in this family" and there would be nothing left to retry.
  const rec = await recordConsent(supabase, "family_join", code);
  if (!rec.ok) return { error: rec.error };
  const { data, error } = await supabase.rpc("join_family", { p_code: code });
  if (error) return { error: error.message };
  await clearOrgSelection(); // join_family remembered the family's school
  revalidatePath("/", "layout");
  const row = (data ?? {}) as { registration_complete?: boolean };
  redirect(row.registration_complete ? "/?ok=" + encodeURIComponent("You joined the family") : "/register");
}

export async function renameFamilyAction(fd: FormData): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("rename_my_family", { p_name: String(fd.get("name") ?? "") });
  if (error) return err(error.message);
  revalidatePath("/", "layout");
  return ok("Family name saved");
}

export async function resetFamilyCodeAction(): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("reset_family_invite_code");
  if (error) return err(error.message);
  revalidatePath("/profile");
  return ok("New family link created. The old link no longer works.");
}

export async function leaveFamilyAction(): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("leave_family");
  if (error) return err(error.message);
  revalidatePath("/", "layout");
  return ok("You left the family. Its hours stay with it.");
}

const num = (v: FormDataEntryValue | null) => Number(String(v ?? "").trim() || "0");

export async function saveFamilyAdminAction(fd: FormData): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const id = String(fd.get("family_id") ?? "");
  const hours = num(fd.get("carryover_hours"));
  if (!Number.isFinite(hours) || hours < 0 || hours > 500) return err("Carryover must be 0–500 hours.");
  const note = String(fd.get("carryover_note") ?? "").trim().slice(0, 300) || null;
  const name = String(fd.get("name") ?? "").trim().slice(0, 80);
  if (!name) return err("Family name is required.");
  const { error } = await supabase.from("families")
    .update({ name, carryover_hours: Math.round(hours * 100) / 100, carryover_note: note }).eq("id", id);
  if (error) return err(error.message);
  revalidatePath("/admin/families");
  return ok(`Saved ${name}`);
}

export async function mergeFamiliesAction(fd: FormData): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const from = String(fd.get("from") ?? ""), into = String(fd.get("into") ?? "");
  if (!from || !into) return err("Pick both families.");
  const { error } = await supabase.rpc("admin_merge_families", { p_from: from, p_into: into });
  if (error) return err(error.message);
  revalidatePath("/admin", "layout");
  return ok("Families merged. Adults, children, hours and carryover moved over.");
}
