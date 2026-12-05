import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-next";
import { selfServeSignupEnabled } from "@/lib/self-serve";
import { ORG_COOKIE, ORG_COOKIE_OPTS } from "@/lib/org-cookie";

/** After email-code verify (or any client-side session), claim imported-family invites and continue. */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const next = safeNextPath(searchParams.get("next"), {
    allowOwnInvite: true,
    blockStart: !selfServeSignupEnabled(),
  });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent("Sign in was not completed. Ask for a new code.")}`);
  }

  const res = NextResponse.redirect(`${origin}${next}`);
  try {
    const { data } = await supabase.rpc("claim_email_invites");
    const c = (data ?? {}) as { claimed?: number; org_id?: string | null };
    const jar = await cookies();
    if ((c.claimed ?? 0) > 0 && c.org_id && !jar.get(ORG_COOKIE)?.value) {
      res.cookies.set(ORG_COOKIE, c.org_id, ORG_COOKIE_OPTS);
    }
  } catch {
    /* sign-in still succeeds */
  }
  return res;
}
