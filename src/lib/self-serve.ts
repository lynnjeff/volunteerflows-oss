/**
 * Self-serve school signup (/start and createOrgAction) is hidden unless the server env var
 * SELF_SERVE_SIGNUP_ENABLED is exactly the string "true". Unset, empty, "TRUE", "1", "yes" and everything else mean OFF.
 * To bring it back, set that variable to true on the project and redeploy; no code or database change is needed.
 */
export function selfServeSignupEnabled(value: string | undefined = process.env.SELF_SERVE_SIGNUP_ENABLED): boolean {
  return value === "true";
}

/** /start and anything under it, however it is written: any letter case, percent-encoded letters, repeated slashes. */
export function isStartPath(pathname: string): boolean {
  let p = pathname;
  try {
    for (let i = 0; i < 3; i++) { const d = decodeURIComponent(p); if (d === p) break; p = d; }
  } catch { /* undecodable: judge the raw text */ }
  p = p.toLowerCase().replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  return p === "/start" || p.startsWith("/start/");
}

export const SELF_SERVE_OFF_MESSAGE = "Creating a school isn\u2019t available right now. Schools join by invite.";
