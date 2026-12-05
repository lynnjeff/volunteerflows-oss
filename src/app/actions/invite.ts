"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { ORG_COOKIE, ORG_COOKIE_OPTS, validOrgId } from "@/lib/org-cookie";

export async function redeemInviteAction(token: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/invite/${encodeURIComponent(token)}`); // the invite page has the sign-in button; no token in a login URL
  }

  const { data, error } = await supabase.rpc("redeem_invite", {
    p_token: token,
  });

  if (error) {
    return { error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  // Open the school this invite belongs to (the user may belong to several).
  const orgId = validOrgId(row?.org_id);
  const jar = await cookies();
  if (orgId) jar.set(ORG_COOKIE, orgId, ORG_COOKIE_OPTS);
  else jar.delete(ORG_COOKIE);
  if (row?.registration_complete) {
    redirect("/");
  }
  redirect("/register");
}
