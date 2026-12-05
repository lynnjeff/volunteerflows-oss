"use server";

import { createClient as createAnonJs } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { clearInviteRefusalForEmail, firstTimeSignInAllowed } from "@/lib/invite-gate";
import { EMAIL_RE, isAlreadyExists, isRateLimit, normalizeEmail } from "@/lib/signin-code";

export type RequestSignInCodeResult = { ok: true } | { ok: false; error: "rate" };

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
 * the same "check your email" result and no Auth user is created. If a leftover
 * banned Auth user from a refused Google sign-in later becomes invited, the ban
 * is cleared so the code can be sent.
 */
export async function requestSignInCodeAction(
  rawEmail: string,
  opts?: { inviteToken?: string; familyCode?: string; nextPath?: string },
): Promise<RequestSignInCodeResult> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL_RE.test(email)) return { ok: true };

  const first = await sendCode(email);
  if (!first.error) return { ok: true };
  if (isRateLimit(first.error.message, first.error.status)) return { ok: false, error: "rate" };

  const invited = await firstTimeSignInAllowed({
    email,
    inviteToken: opts?.inviteToken,
    familyCode: opts?.familyCode,
    nextPath: opts?.nextPath,
  });
  if (!invited) return { ok: true };

  const admin = createAdminClient();
  if (!admin) {
    console.error("requestSignInCodeAction: SUPABASE_SERVICE_ROLE_KEY is not set; cannot create an invited first-time Auth user");
    return { ok: true };
  }

  // Lift a leftover ban from an earlier uninvited Google sign-in now that they are invited.
  await clearInviteRefusalForEmail(email);

  const created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.error && !isAlreadyExists(created.error.message)) {
    console.error("requestSignInCodeAction: could not create invited Auth user");
    return { ok: true };
  }

  const second = await sendCode(email);
  if (second.error && isRateLimit(second.error.message, second.error.status)) return { ok: false, error: "rate" };
  return { ok: true };
}
