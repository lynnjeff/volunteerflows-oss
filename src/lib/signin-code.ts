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
  return m.includes("already") || m.includes("registered") || m.includes("exists");
}
