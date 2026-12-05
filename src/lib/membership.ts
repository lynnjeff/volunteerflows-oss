import { createClient } from "@/lib/supabase/server";
import type { AppUser, MembershipContext, Organization } from "@/lib/types";

export async function getSessionUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function getMembership(): Promise<MembershipContext | null> {
  const { supabase, user } = await getSessionUser();
  if (!user) return null;

  const { data: appUser } = await supabase
    .from("app_users")
    .select("*")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (!appUser) return null;

  const { data: org } = await supabase
    .from("organizations")
    .select("*")
    .eq("id", appUser.org_id)
    .maybeSingle();

  return {
    user: appUser as AppUser,
    org: (org as Organization) ?? null,
  };
}
