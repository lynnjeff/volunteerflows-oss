/** Per-device "current school" selection. Sent to Supabase as the x-vf-org header;
 *  the database only honours it when the signed-in user is a member of that org. */
export const ORG_COOKIE = "vf_org";
export const ORG_HEADER = "x-vf-org";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validOrgId = (v: string | null | undefined): string | null =>
  v && UUID.test(v) ? v.toLowerCase() : null;
export function orgHeaders(orgId: string | null | undefined): Record<string, string> {
  const id = validOrgId(orgId);
  return id ? { [ORG_HEADER]: id } : {};
}
export const ORG_COOKIE_OPTS = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 365 };
