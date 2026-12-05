/** Fallback origin when nothing else is known. Set NEXT_PUBLIC_SITE_URL to your real https address in production. */
export const FALLBACK_SITE_URL = "http://localhost:3000";

type HeaderLike = { get(name: string): string | null };

/**
 * Public origin for links we hand out (invites, family invites, emails).
 * Preview / local: NEXT_PUBLIC_SITE_URL env var → request host headers → FALLBACK_SITE_URL.
 * Production (VERCEL_ENV === "production"): never the request host. NEXT_PUBLIC_SITE_URL if it is a valid https
 * address, otherwise FALLBACK_SITE_URL, so a link can't be built from a preview alias or a forged Host header.
 * Returned without a trailing slash.
 */
export function siteOrigin(h?: HeaderLike | null): string {
  const env = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (process.env.VERCEL_ENV === "production") {
    if (env) {
      try {
        const u = new URL(env);
        if (u.protocol === "https:" && !u.username && !u.password) return env.replace(/\/+$/, "");
      } catch { /* not a URL: use the constant */ }
    }
    return FALLBACK_SITE_URL;
  }
  if (env) return env.replace(/\/+$/, "");
  const host = h?.get("x-forwarded-host") ?? h?.get("host");
  if (host) return `${h?.get("x-forwarded-proto") ?? "https"}://${host}`;
  return FALLBACK_SITE_URL;
}
