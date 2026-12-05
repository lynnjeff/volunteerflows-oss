import { redirect } from "next/navigation";
import { getMembership } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";

export async function requireAdmin() {
  const m = await getMembership();
  if (!m) redirect("/login");
  if (!m.user.registration_complete) redirect("/register");
  if (m.user.role !== "admin") redirect("/");
  const supabase = await createClient();
  return { ...m, supabase, tz: m.org?.timezone ?? "America/New_York" };
}
