"use server";
import type { ActionResult } from "@/lib/action-result";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { getMembership } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/errors";
import { isYmd, parseHoursInput } from "@/lib/manual-hours";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const txt = (v: FormDataEntryValue | null) => String(v ?? "").trim();
function refresh() {
  revalidatePath("/dashboard");
  revalidatePath("/admin/hours");
  revalidatePath("/admin/families");
  revalidatePath("/admin/owed");
}

/** Parent (any member): submit hours for review. Pending never counts until approved. */
export async function submitHoursAction(fd: FormData): Promise<ActionResult> {
  const m = await getMembership();
  if (!m) redirect("/login");
  if (!m.user.registration_complete) redirect("/register");
  const date = txt(fd.get("date"));
  const hours = parseHoursInput(fd.get("hours"));
  const activity = txt(fd.get("activity"));
  const note = txt(fd.get("note"));
  if (!isYmd(date)) return { error: "Pick the date you volunteered." };
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return { error: "Hours must be more than 0 and at most 24." };
  if (activity.length < 3 || activity.length > 120) return { error: "Say what you did (3–120 characters)." };
  if (note.length > 500) return { error: "Keep the note under 500 characters." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_manual_hours", { p_date: date, p_hours: hours, p_activity: activity, p_note: note || null });
  if (error) return { error: friendlyError(error.message) };
  refresh();
  return { ok: "Sent for review. It counts once an admin approves it.", to: "/dashboard" };
}

/** Admin: approve (optionally with edits) a pending entry. */
export async function approveHoursAction(fd: FormData): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const id = txt(fd.get("id"));
  if (!UUID.test(id)) return { error: "That entry wasn't found." };
  const rawH = txt(fd.get("hours"));
  const hours = rawH ? parseHoursInput(rawH) : null;
  const date = txt(fd.get("date"));
  const activity = txt(fd.get("activity"));
  if (hours != null && (!Number.isFinite(hours) || hours <= 0 || hours > 24)) return { error: "Hours must be more than 0 and at most 24." };
  if (date && !isYmd(date)) return { error: "Pick a valid date." };
  if (activity && (activity.length < 3 || activity.length > 120)) return { error: "Say what they did (3–120 characters)." };
  const { error } = await supabase.rpc("review_manual_hours", {
    p_id: id, p_action: "approve", p_hours: hours, p_date: date || null, p_activity: activity || null, p_reason: null,
  });
  if (error) return { error: friendlyError(error.message) };
  refresh();
  return { ok: "Approved. The hours now count.", to: "/admin/hours" };
}

/** Admin: reject a pending entry with a required reason (shown to the family). */
export async function rejectHoursAction(fd: FormData): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const id = txt(fd.get("id"));
  const reason = txt(fd.get("reason"));
  if (!UUID.test(id)) return { error: "That entry wasn't found." };
  if (reason.length < 3 || reason.length > 500) return { error: "Add a reason for rejecting (3–500 characters)." };
  const { error } = await supabase.rpc("review_manual_hours", {
    p_id: id, p_action: "reject", p_hours: null, p_date: null, p_activity: null, p_reason: reason,
  });
  if (error) return { error: friendlyError(error.message) };
  refresh();
  return { ok: "Rejected. The family can see your reason.", to: "/admin/hours" };
}

/** Admin: add (+) or remove (−) a family's hours directly; note required. */
export async function adjustHoursAction(fd: FormData): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const family = txt(fd.get("family_id"));
  if (!UUID.test(family)) return { error: "That family wasn't found." };
  const change = parseHoursInput(fd.get("change"));
  const note = txt(fd.get("note"));
  if (!Number.isFinite(change) || change === 0 || change < -200 || change > 200) return { error: "Enter a change like +1.50 or −0.50 (up to 200 hours, not 0)." };
  if (note.length < 3 || note.length > 500) return { error: "Add a note (3–500 characters)." };
  const { error } = await supabase.rpc("adjust_family_hours", { p_family: family, p_hours: change, p_note: note });
  if (error) return { error: friendlyError(error.message) };
  refresh();
  return { ok: "Adjustment saved.", to: `/admin/hours/adjust?family=${family}` };
}
