import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { ORG_COOKIE, orgHeaders } from "@/lib/org-cookie";
import { isStartPath, selfServeSignupEnabled } from "@/lib/self-serve";
import { isLegalPath } from "@/lib/legal-paths";

export async function updateSession(request: NextRequest) {
  // Calendar links (/cal/...) carry their own credential and have no session: never look up or redirect a signed-in visitor.
  if (request.nextUrl.pathname.startsWith("/cal/")) return NextResponse.next({ request });

  // Privacy and Terms are public at every stage (signed out, no school yet, mid-registration): static pages, no session needed.
  if (isLegalPath(request.nextUrl.pathname)) return NextResponse.next({ request });

  // Self-serve school signup is hidden unless SELF_SERVE_SIGNUP_ENABLED=true: send /start (and sub-routes) home before any login step.
  if (isStartPath(request.nextUrl.pathname) && !selfServeSignupEnabled()) {
    const home = request.nextUrl.clone();
    home.pathname = "/";
    home.search = "";
    return NextResponse.redirect(home);
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: orgHeaders(request.cookies.get(ORG_COOKIE)?.value) },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Redirects must carry any refreshed auth cookies; otherwise the rotated
  // refresh token is lost and the session dies on a later request.
  const redirectTo = (url: URL) => {
    const res = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((c) => res.cookies.set(c));
    return res;
  };

  const path = request.nextUrl.pathname;
  const isPublic =
    path.startsWith("/login") ||
    path.startsWith("/auth/") ||
    path.startsWith("/invite/") ||
    path.startsWith("/api/cron/") ||
    path === "/unsubscribe" ||
    path === "/manifest.webmanifest" ||
    path === "/sw.js" ||
    path.startsWith("/icon") ||
    path.startsWith("/apple-touch");

  // Unauthenticated → login (except invite + auth callback)
  if (!user && !isPublic && path !== "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    // Keep the query (e.g. /dashboard?calendar=1) so login returns to the same place; safeNextPath validates it later.
    url.search = "";
    url.searchParams.set("next", path + request.nextUrl.search);
    return redirectTo(url);
  }

  if (!user) {
    return supabaseResponse;
  }

  // Load membership (may be null)
  const { data: appUser } = await supabase
    .from("app_users")
    .select("id, role, registration_complete, org_id")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  const isInvite = path.startsWith("/invite/");
  const isRegister = path.startsWith("/register");
  const isAuth = path.startsWith("/auth/") || path.startsWith("/login");
  // /join is open to any signed-in user. /start is only reachable when SELF_SERVE_SIGNUP_ENABLED=true (otherwise it is redirected home above);
  // it stays listed here so the page works for signed-in users if self-serve signup is turned back on.
  const isJoinOrStart = path === "/join" || path === "/start";

  // Signed in, no membership → invite links, /join, /start when enabled (or login)
  if (!appUser) {
    if (!isInvite && !isAuth && !isJoinOrStart) {
      const url = request.nextUrl.clone();
      url.pathname = "/join";
      url.search = "";
      return redirectTo(url);
    }
    return supabaseResponse;
  }

  // Incomplete registration → /register only
  if (!appUser.registration_complete) {
    if (!isRegister && !isAuth) {
      const url = request.nextUrl.clone();
      url.pathname = "/register";
      return redirectTo(url);
    }
    return supabaseResponse;
  }

  if (isJoinOrStart) return supabaseResponse;

  // Complete registration: bounce away from login/register
  if (path.startsWith("/login") || isRegister) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return redirectTo(url);
  }

  // Admin gate
  if (path.startsWith("/admin") && appUser.role !== "admin") {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return redirectTo(url);
  }

  return supabaseResponse;
}
