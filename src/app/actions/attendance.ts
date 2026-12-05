"use server";

import type { ActionResult } from "@/lib/action-result";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getMembership } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";

function back(kind: "ok" | "err", msg: string): ActionResult {
  return kind === "ok" ? { ok: msg } : { error: msg };
}

async function ctx() {
  const m = await getMembership();
  if (!m) redirect("/login");
  return createClient();
}

export async function confirmAttendanceAction(fd: FormData) {
  const supabase = await ctx();
  const id = String(fd.get("signup_id") ?? "").slice(0, 64);
  const { error } = await supabase.rpc("confirm_my_attendance", { p_signup_id: id });
  revalidatePath("/dashboard");
  revalidatePath("/");
  if (error) return back("err", error.message || "Couldn’t confirm. Try again.");
  return back("ok", "Thanks! Your hours were added.");
}

export async function undoAttendanceAction(fd: FormData) {
  const supabase = await ctx();
  const id = String(fd.get("signup_id") ?? "").slice(0, 64);
  const { error } = await supabase.rpc("undo_my_attendance", { p_signup_id: id });
  revalidatePath("/dashboard");
  revalidatePath("/");
  if (error) return back("err", error.message || "Couldn’t undo.");
  return back("ok", "Undone. That shift is back to signed up.");
}
