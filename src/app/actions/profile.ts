"use server";

import type { ActionResult } from "@/lib/action-result";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getMembership } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";

const clip = (v: FormDataEntryValue | null, max: number) =>
  String(v ?? "").trim().slice(0, max);

function back(kind: "ok" | "err", msg: string): ActionResult {
  return kind === "ok" ? { ok: msg } : { error: msg };
}

async function ctx() {
  const m = await getMembership();
  if (!m) redirect("/login");
  if (!m.user.registration_complete) redirect("/register");
  return { m, supabase: await createClient() };
}

export async function updateProfileAction(fd: FormData) {
  const { m, supabase } = await ctx();
  const full_name = clip(fd.get("full_name"), 120);
  const phone = clip(fd.get("phone"), 40) || null;
  if (!full_name) return back("err", "Full name is required.");
  // RLS (app_users_update_own) limits this to the caller's row; role/org are not sent.
  const { error } = await supabase
    .from("app_users")
    .update({ full_name, phone })
    .eq("id", m.user.id);
  if (error) return back("err", "Could not save your details.");
  revalidatePath("/profile");
  return back("ok", "Saved.");
}

export async function updateChildAction(fd: FormData) {
  const { supabase } = await ctx();
  const id = clip(fd.get("child_id"), 64);
  const first_name = clip(fd.get("first_name"), 80);
  if (!id || !first_name) return back("err", "Child's first name is required.");
  // RLS (children_update_linked_or_admin) only allows children linked to the caller.
  const { data, error } = await supabase
    .from("children")
    .update({
      first_name,
      grade: clip(fd.get("grade"), 40) || null,
      classroom: clip(fd.get("classroom"), 80) || null,
    })
    .eq("id", id)
    .select("id");
  if (error || !data?.length) return back("err", "Could not update that child.");
  revalidatePath("/profile");
  return back("ok", `Updated ${first_name}.`);
}

export async function addChildAction(fd: FormData) {
  const { supabase } = await ctx();
  const first_name = clip(fd.get("first_name"), 80);
  if (!first_name) return back("err", "Child's first name is required.");
  // Atomic: child row + link to the caller in one DB transaction (no orphans).
  const { error } = await supabase.rpc("add_my_child", {
    p_first_name: first_name,
    p_grade: clip(fd.get("grade"), 40) || null,
    p_classroom: clip(fd.get("classroom"), 80) || null,
  });
  if (error) return back("err", /up to 10 children/i.test(error.message) ? "You can link up to 10 children." : "Could not add that child. Please try again.");
  revalidatePath("/profile");
  revalidatePath("/");
  return back("ok", `Added ${first_name}.`);
}

export async function removeChildAction(fd: FormData) {
  const { supabase } = await ctx();
  const id = clip(fd.get("child_id"), 64);
  const name = clip(fd.get("first_name"), 80) || "child";
  if (!id) return back("err", "Missing child.");
  // Owner-only: unlinks the caller; deletes the child only if no other adult is linked.
  // Signups/hours belong to the adult, so they are not affected.
  const { error } = await supabase.rpc("remove_my_child", { p_child_id: id });
  if (error) return back("err", "Could not remove that child.");
  revalidatePath("/profile");
  revalidatePath("/");
  return back("ok", `Removed ${name}.`);
}
