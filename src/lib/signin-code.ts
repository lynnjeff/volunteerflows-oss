import { safeNextPath } from "@/lib/safe-next";

/** Pull a school invite token or family code from a safe in-app next path. */
export function inviteFromNext(nextPath: string | null | undefined): { inviteToken?: string; familyCode?: string } {
  const p = safeNextPath(nextPath, { allowOwnInvite: true });
  const family = p.match(/^\/invite\/family\/([^/]+)$/);
  if (family) {
    try {
      return { familyCode: decodeURIComponent(family[1]) };
    } catch {
      return { familyCode: family[1] };
    }
  }
  const org = p.match(/^\/invite\/([^/]+)$/);
  if (org && org[1] !== "family") {
    try {
      return { inviteToken: decodeURIComponent(org[1]) };
    } catch {
      return { inviteToken: org[1] };
    }
  }
  return {};
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: string) {
  return raw.trim().toLowerCase();
}

export function isRateLimit(message: string, status?: number) {
  const m = message.toLowerCase();
  return status === 429 || m.includes("rate") || m.includes("security purposes");
}

export function isAlreadyExists(message: string) {
  const m = message.toLowerCase();
  return (
    m.includes("already") ||
    m.includes("registered") ||
    m.includes("exists") ||
    // A parallel request created the same user first (Postgres unique violation surfaced by Auth).
    m.includes("23505") ||
    m.includes("duplicate key")
  );
}

/**
 * Auth's answer when the address has no account and the request may not create one
 * (shouldCreateUser: false). That is the normal "unknown address" result, not an outage.
 */
export function isSignupNotAllowed(message: string, status?: number, code?: string) {
  const m = message.toLowerCase();
  return (
    code === "otp_disabled" ||
    code === "signup_disabled" ||
    m.includes("signups not allowed") ||
    m.includes("signup is disabled") ||
    m.includes("user not found") ||
    (status === 422 && m.includes("not allowed"))
  );
}

/** First letter, then ****, then @domain. Example: j****@example.com.
 *  Local parts of one or two characters are fully hidden (****@domain). */
export function maskEmail(raw: string | null | undefined): string {
  const email = (raw ?? "").trim();
  const at = email.indexOf("@");
  if (at <= 0 || at === email.length - 1) return email;
  return at <= 2 ? `****${email.slice(at)}` : `${email[0]}****${email.slice(at)}`;
}
