"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ORG_COOKIE, ORG_COOKIE_OPTS, validOrgId } from "@/lib/org-cookie";
import { SELF_SERVE_OFF_MESSAGE, selfServeSignupEnabled } from "@/lib/self-serve";

export async function switchOrgAction(orgId: string) {
  const id = validOrgId(orgId);
  if (!id) return { error: "Unknown school" };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { error } = await supabase.rpc("set_current_org", { p_org: id });
  if (error) return { error: error.message };
  (await cookies()).set(ORG_COOKIE, id, ORG_COOKIE_OPTS);
  revalidatePath("/", "layout");
  redirect("/");
}

export async function createOrgAction(fd: FormData) {
  // Server-side gate: with self-serve signup off, a direct call to this action is refused before anything else runs.
  if (!selfServeSignupEnabled()) return { error: SELF_SERVE_OFF_MESSAGE };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/start");
  const name = String(fd.get("name") ?? "").trim();
  const year = String(fd.get("school_year") ?? "").trim();
  const goalRaw = String(fd.get("hour_target") ?? "").replace(/h$/i, "").trim();
  const goal = Number(goalRaw);
  if (!goalRaw || !Number.isFinite(goal)) return { error: "Enter a family hours goal (0–1000)" };
  const { data, error } = await supabase.rpc("create_org", {
    p_name: name, p_school_year: year || null, p_hour_target: goal,
  });
  if (error) return { error: error.message };
  const orgId = validOrgId((data as { org_id?: string } | null)?.org_id);
  const jar = await cookies();
  if (orgId) jar.set(ORG_COOKIE, orgId, ORG_COOKIE_OPTS);
  else jar.delete(ORG_COOKIE);
  revalidatePath("/", "layout");
  redirect("/register");
}

/** After an invite/family join the database remembers the new school; drop any
 *  per-device selection so the next request lands there. */
export async function clearOrgSelection() {
  (await cookies()).delete(ORG_COOKIE);
}
