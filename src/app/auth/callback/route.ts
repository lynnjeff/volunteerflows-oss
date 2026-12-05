import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { isOwnInvitePath, safeNextPath } from "@/lib/safe-next";
import { selfServeSignupEnabled } from "@/lib/self-serve";
import { ORG_COOKIE, ORG_COOKIE_OPTS } from "@/lib/org-cookie";
import {
  GOOGLE_FIRST_TIME_MESSAGE,
  SIGNIN_REFUSED_MESSAGE,
  gateGoogleSignIn,
} from "@/lib/invite-gate";

function refusedRedirect(origin: string) {
  return NextResponse.redirect(
    `${origin}/login?error=${encodeURIComponent(SIGNIN_REFUSED_MESSAGE)}`,
  );
}

/** Drop session cookies on the redirect so a refused sign-in does not stay signed in. */
function clearAuthCookies(res: NextResponse, jar: Awaited<ReturnType<typeof cookies>>) {
  res.cookies.delete(ORG_COOKIE);
  for (const c of jar.getAll()) {
    if (c.name.includes("-auth-token") || /^sb-.*auth/i.test(c.name)) {
      res.cookies.set(c.name, "", { path: "/", maxAge: 0 });
    }
  }
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"), {
    allowOwnInvite: true,
    blockStart: !selfServeSignupEnabled(),
  });
  const errorDescription = searchParams.get("error_description");

  if (searchParams.get("error_code") === "signup_disabled") {
    // Public sign-up is off: Auth refused a first-time Google account. Same text for everyone.
    // Someone who came from an invite page goes back to that page, where the code box already carries their invite.
    // `next` was already limited to our own invite paths (/invite/<code> or /invite/family/<code>).
    if (isOwnInvitePath(next)) return NextResponse.redirect(`${origin}${next}`);
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(GOOGLE_FIRST_TIME_MESSAGE)}`,
    );
  }
  if (errorDescription) {
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(errorDescription)}`,
    );
  }

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(
        `${origin}/login?error=${encodeURIComponent(error.message)}`,
      );
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.redirect(
        `${origin}/login?error=${encodeURIComponent(SIGNIN_REFUSED_MESSAGE)}`,
      );
    }

    // Brand-new Google users are gated like an emailed code; anyone with a school profile is untouched.
    if ((await gateGoogleSignIn(user, next)) === "refuse") {
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      const res = refusedRedirect(origin);
      clearAuthCookies(res, await cookies());
      return res;
    }

    const res = NextResponse.redirect(`${origin}${next}`);
    // M4: join any family a school imported for this exact, verified email (Google, or an emailed code). Never fatal.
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

  return NextResponse.redirect(`${origin}/login?error=Missing+OAuth+code`);
}
