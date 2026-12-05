"use server";
import { siteOrigin } from "@/lib/site-url";

import type { ActionResult } from "@/lib/action-result";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { friendlyError } from "@/lib/errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function back(path: string, kind: "err" | "ok", msg: string): ActionResult {
  revalidatePath(path);
  return kind === "ok" ? { ok: msg, to: path } : { error: msg };
}

export async function addManualHoursAction(fd: FormData) {
  const { supabase, org } = await requireAdmin();
  const uid = String(fd.get("user_id") ?? "");
  if (!UUID.test(uid) || !org) redirect("/admin/volunteers");
  const path = `/admin/volunteers/${uid}`;
  const hours = Number(fd.get("hours"));
  const note = String(fd.get("note") ?? "").trim();
  if (!Number.isFinite(hours) || hours <= 0 || hours > 200) return back(path, "err", "Hours must be more than 0 and at most 200.");
  if (note.length < 3 || note.length > 500) return back(path, "err", "Add a short note (3–500 characters) saying what the hours were for.");
  const { error } = await supabase.from("manual_hours")
    .insert({ org_id: org.id, user_id: uid, hours: Math.round(hours * 100) / 100, note });
  if (error) return back(path, "err", friendlyError(error.message));
  return back(path, "ok", "Hours added.");
}

export async function deleteManualHoursAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const uid = String(fd.get("user_id") ?? "");
  const id = String(fd.get("id") ?? "");
  if (!UUID.test(uid) || !UUID.test(id)) redirect("/admin/volunteers");
  const path = `/admin/volunteers/${uid}`;
  const { error, count } = await supabase.from("manual_hours").delete({ count: "exact" }).eq("id", id).eq("user_id", uid);
  if (error) return back(path, "err", friendlyError(error.message));
  if (!count) return back(path, "err", "That entry was already removed.");
  return back(path, "ok", "Entry removed.");
}

export type InviteResult = { url?: string; role?: string; error?: string };

export async function createInviteAction(_prev: InviteResult, fd: FormData): Promise<InviteResult> {
  const { supabase } = await requireAdmin();
  const role = fd.get("role") === "admin" ? "admin" : "parent";
  const exp = String(fd.get("expires_days") ?? "").trim();
  const max = String(fd.get("max_uses") ?? "").trim();
  const replace = fd.get("replace") === "on";
  // Admin links never go out unlimited: blank means 1 use and 7 days (the database enforces this too).
  const expDays = exp === "" ? (role === "admin" ? 7 : null) : Number(exp);
  const maxUses = max === "" ? (role === "admin" ? 1 : null) : Number(max);
  if (expDays != null && (!Number.isInteger(expDays) || expDays < 1 || expDays > 365)) return { error: "Expiry must be 1–365 days, or blank." };
  if (maxUses != null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10000)) return { error: "Max uses must be 1–10,000, or blank." };
  const { data, error } = await supabase.rpc("create_invite", {
    p_role: role, p_expires_days: expDays, p_max_uses: maxUses, p_replace: role === "parent" && replace,
  });
  if (error || typeof data !== "string") return { error: friendlyError(error?.message ?? "") };
  const h = await headers();
  revalidatePath("/admin/invite");
  return { url: `${siteOrigin(h)}/invite/${data}`, role };
}

export async function revokeInviteAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const id = String(fd.get("id") ?? "");
  if (!UUID.test(id)) return back("/admin/invite", "err", "That link wasn't found.");
  const { error } = await supabase.rpc("revoke_invite", { p_invite: id });
  if (error) return back("/admin/invite", "err", friendlyError(error.message));
  return back("/admin/invite", "ok", "Link revoked. It stops working immediately; people who already joined keep their accounts.");
}
