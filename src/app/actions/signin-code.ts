"use server";

import { createClient as createAnonJs } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  clearInviteRefusalForEmail,
  confirmUnconfirmedLeftoverForEmail,
  firstTimeSignInAllowed,
} from "@/lib/invite-gate";
import { EMAIL_RE, isAlreadyExists, isRateLimit, isSignupNotAllowed, normalizeEmail } from "@/lib/signin-code";

export type RequestSignInCodeResult = { ok: true } | { ok: false; error: "rate" | "send" };

function anonAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createAnonJs(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function sendCode(email: string) {
  const client = anonAuthClient();
  if (!client) return { error: { message: "missing auth client", status: 500 } };
  return client.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false },
  });
}

/**
 * Send a 6-digit sign-in code. Existing Auth users always qualify. A first-time
 * Auth user is created only when the address has an open imported invite, a
 * valid school invite token, a valid family-join code, or self-serve school
 * creation is on and the person is heading to /start. Uninvited addresses get
 * the same "check your email" result and no Auth user is created.
 *
 * Order matters: the invite check and any leftover-ban lift run BEFORE the first send, because
 * Auth still emails a code to a banned user (and the code would then fail to verify). Only a
 * ban this app set (app_metadata.vf_invite_refused) is lifted, never an operator's own ban.
 *
 * Real failures that we can see for every address (Auth itself is down, the invite check cannot
 * run because the service key is missing or the RPC failed, a create or unban failed) return
 * { ok: false, error: "send" }. Those do not depend on which address was typed.
 *
 * An email outage is different. Auth only tries to send mail for an address that already has an
 * account, so a known address gets "send" and an unknown address still gets the generic success
 * result. A repeat request within 60 seconds is the same kind of difference ("wait a minute" only
 * for existing accounts). We cannot close that without first creating an account or probing the
 * mailer, which we do not do.
 */
export async function requestSignInCodeAction(
  rawEmail: string,
  opts?: { inviteToken?: string; familyCode?: string; nextPath?: string },
): Promise<RequestSignInCodeResult> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL_RE.test(email)) return { ok: true };

  const invited = await firstTimeSignInAllowed({
    email,
    inviteToken: opts?.inviteToken,
    familyCode: opts?.familyCode,
    nextPath: opts?.nextPath,
  });
  if (invited === true && !(await clearInviteRefusalForEmail(email))) {
    return { ok: false, error: "send" };
  }

  const first = await sendCode(email);
  if (!first.error) return { ok: true };
  if (isRateLimit(first.error.message, first.error.status)) return { ok: false, error: "rate" };
  if (!isSignupNotAllowed(first.error.message, first.error.status, (first.error as { code?: string }).code)) {
    console.error("requestSignInCodeAction: code request failed", first.error.status ?? first.error.message);
    return { ok: false, error: "send" };
  }
  if (invited === null) return { ok: false, error: "send" }; // invite check unavailable (key missing or RPC failed); logged above
  if (!invited) return { ok: true };

  const admin = createAdminClient();
  if (!admin) {
    console.error("requestSignInCodeAction: SUPABASE_SERVICE_ROLE_KEY is not set; cannot create an invited first-time Auth user");
    return { ok: false, error: "send" };
  }

  let created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.error && !isAlreadyExists(created.error.message) && (created.error.status ?? 500) >= 500) {
    // A parallel request for the same address makes Auth answer a bare 500 "Database error creating new user"
    // (the 23505 shows only in Auth's own log). Ask once more: "already registered" means the other request won
    // and is sending the code, so do not send a second one.
    created = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (created.error && isAlreadyExists(created.error.message)) return { ok: true };
  }
  if (created.error && !isAlreadyExists(created.error.message)) {
    console.error("requestSignInCodeAction: could not create invited Auth user", created.error.status ?? created.error.message);
    return { ok: false, error: "send" };
  }

  let second = await sendCode(email);
  if (
    second.error &&
    isSignupNotAllowed(second.error.message, second.error.status, (second.error as { code?: string }).code) &&
    (await confirmUnconfirmedLeftoverForEmail(email))
  ) {
    // An unconfirmed leftover from when public sign-up was on; it is confirmed now (invite already checked).
    second = await sendCode(email);
  }
  if (!second.error) return { ok: true };
  if (isRateLimit(second.error.message, second.error.status)) return { ok: false, error: "rate" };
  console.error("requestSignInCodeAction: second code request failed", second.error.status ?? second.error.message);
  return { ok: false, error: "send" };
}
