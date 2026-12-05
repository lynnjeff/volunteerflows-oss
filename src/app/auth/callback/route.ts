import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-next";
import { selfServeSignupEnabled } from "@/lib/self-serve";
import { ORG_COOKIE, ORG_COOKIE_OPTS } from "@/lib/org-cookie";
import {
  SIGNIN_REFUSED_MESSAGE,
  clearInviteRefusal,
  deleteFreshAuthUser,
  firstTimeSignInAllowed,
  isFreshlyCreatedAuthUser,
  wasInviteRefused,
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

    const refused = wasInviteRefused(user);
    const fresh = isFreshlyCreatedAuthUser(user);
    if (refused || fresh) {
      const allowed = await firstTimeSignInAllowed({ email: user.email, nextPath: next });
      if (allowed) {
        // A later genuine invite or /start must lift a leftover ban; do not auto-refuse on the flag alone.
        if (refused) await clearInviteRefusal(user.id);
      } else {
        if (fresh) await deleteFreshAuthUser(user.id);
        await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        const res = refusedRedirect(origin);
        clearAuthCookies(res, await cookies());
        return res;
      }
    }

    const res = NextResponse.redirect(`${origin}${next}`);
    // M4: join any family a school imported for this exact, Google-verified email. Never fatal.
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
