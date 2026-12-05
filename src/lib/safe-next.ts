/** Where we send people when "next" is missing or not acceptable. */
export const NEXT_FALLBACK = "/dashboard";

/** Paths that carry a secret or finish a sign-in. They are never a valid "next": a crafted login link must not be able to
 *  park a calendar link, invite or unsubscribe token in a login/OAuth URL (history, Referer, provider logs). */
const BLOCKED = ["/cal", "/invite", "/unsubscribe", "/auth"];

function blocked(pathname: string, blockStart: boolean): boolean {
  const p = pathname.toLowerCase();
  const list = blockStart ? [...BLOCKED, "/start"] : BLOCKED;
  return list.some((b) => p === b || p.startsWith(b + "/"));
}

/** The sign-in return paths our own invite pages hand to Google: exactly /invite/<code> or /invite/family/<code>. */
const OWN_INVITE = /^\/invite\/(?:family\/)?[A-Za-z0-9_-]{1,128}$/;

export function isOwnInvitePath(path: string): boolean {
  return OWN_INVITE.test(path);
}

/**
 * Only allow same-origin relative paths with a single leading "/".
 * Rejects "//host", "/\\host", schemes (javascript:, data:), control chars, encoded variants of those (including double
 * encoding) and anything under /cal/, /invite/, /unsubscribe, /auth/. Falls back to /dashboard.
 *
 * allowOwnInvite: only for the Google button and the OAuth callback. Our invite pages legitimately sign people in
 * with next=/invite/<code> so they land back on the invite; the exact shape is enforced and nothing else under /invite is allowed.
 * The login page itself (reachable with any crafted link) never sets it.
 *
 * blockStart: server callers pass !selfServeSignupEnabled() so "/start" (any letter case) is not a return path while self-serve
 * signup is off. The browser can't read that server setting, so the Google button doesn't set it; the login page and the
 * callback already did the check on the server.
 */
export function safeNextPath(raw: string | null | undefined, opts?: { allowOwnInvite?: boolean; blockStart?: boolean }): string {
  if (!raw || raw.length > 512) return NEXT_FALLBACK;
  let v = raw;
  try {
    for (let i = 0; i < 3; i++) {
      const d = decodeURIComponent(v);
      if (d === v) break;
      v = d;
    }
    if (decodeURIComponent(v) !== v) return NEXT_FALLBACK; // still encoded after 3 rounds: not something we made
  } catch {
    return NEXT_FALLBACK;
  }
  for (const s of [raw, v]) {
    if (!s.startsWith("/")) return NEXT_FALLBACK;
    if (s[1] === "/" || s[1] === "\\") return NEXT_FALLBACK;
    if (/[\\\u0000-\u001f\u007f]/.test(s)) return NEXT_FALLBACK;
  }
  try {
    const base = "https://vf.invalid";
    const u = new URL(raw, base);
    if (u.origin !== base) return NEXT_FALLBACK;
    // Judge the path after decoding and dot-segment removal (/dashboard/../cal/x, /%63al/x).
    const decoded = new URL(v, base);
    if (decoded.origin !== base) return NEXT_FALLBACK;
    const bs = opts?.blockStart === true;
    const isBlocked = blocked(u.pathname, bs) || blocked(decoded.pathname, bs);
    if (isBlocked) {
      if (opts?.allowOwnInvite && OWN_INVITE.test(raw) && OWN_INVITE.test(v) && u.pathname === raw) return raw;
      return NEXT_FALLBACK;
    }
    return u.pathname + u.search + u.hash;
  } catch {
    return NEXT_FALLBACK;
  }
}
