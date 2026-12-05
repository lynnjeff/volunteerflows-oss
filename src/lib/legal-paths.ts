/** /privacy and /terms are public at every sign-in stage (the registration and join screens link to them). */
export function isLegalPath(pathname: string): boolean {
  const p = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  return p === "/privacy" || p === "/terms";
}

/** Shown under the footer links on entry screens and on the policy pages. */
export const COPYRIGHT_LINE = "© 2026 VolunteerFlows";

/** Site-wide footer credit. Part of the PolyForm Required Notice; keep this line. */
export const POWERED_BY_CREDIT = "Powered by VolunteerFlows · Noncommercial license";
export const POWERED_BY_REPO_URL = "https://github.com/lynnjeff/volunteerflows-oss";
export const POWERED_BY_LICENSE_URL = "https://github.com/lynnjeff/volunteerflows-oss/blob/main/LICENSE.md";
