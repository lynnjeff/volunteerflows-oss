import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-next";
import { selfServeSignupEnabled } from "@/lib/self-serve";
import { ORG_COOKIE, ORG_COOKIE_OPTS } from "@/lib/org-cookie";
import { cookies } from "next/headers";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"), { allowOwnInvite: true, blockStart: !selfServeSignupEnabled() });
  const errorDescription = searchParams.get("error_description");

  if (errorDescription) {
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(errorDescription)}`,
    );
  }

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const res = NextResponse.redirect(`${origin}${next}`);
      // M4: join any family a school imported for this exact, Google-verified email. Never fatal.
      try {
        const { data } = await supabase.rpc("claim_email_invites");
        const c = (data ?? {}) as { claimed?: number; org_id?: string | null };
        const jar = await cookies();
        if ((c.claimed ?? 0) > 0 && c.org_id && !jar.get(ORG_COOKIE)?.value) res.cookies.set(ORG_COOKIE, c.org_id, ORG_COOKIE_OPTS);
      } catch { /* sign-in still succeeds */ }
      return res;
    }
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(error.message)}`,
    );
  }

  return NextResponse.redirect(`${origin}/login?error=Missing+OAuth+code`);
}
