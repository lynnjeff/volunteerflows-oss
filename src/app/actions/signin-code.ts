"use server";

import { createClient as createAnonJs } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { isStartPath, selfServeSignupEnabled } from "@/lib/self-serve";
import { safeNextPath } from "@/lib/safe-next";
import { EMAIL_RE, inviteFromNext, isAlreadyExists, isRateLimit, normalizeEmail } from "@/lib/signin-code";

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
 * the same "check your email" result and no Auth user is created.
 */
export async function requestSignInCodeAction(
  rawEmail: string,
  opts?: { inviteToken?: string; familyCode?: string; nextPath?: string },
): Promise<RequestSignInCodeResult> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL_RE.test(email)) return { ok: true };

  const fromNext = inviteFromNext(opts?.nextPath);
  const inviteToken = (opts?.inviteToken ?? fromNext.inviteToken ?? "").trim();
  const familyCode = (opts?.familyCode ?? fromNext.familyCode ?? "").trim();
  const nextPath = safeNextPath(opts?.nextPath, { allowOwnInvite: true, blockStart: !selfServeSignupEnabled() });

  const first = await sendCode(email);
  if (!first.error) return { ok: true };
  if (isRateLimit(first.error.message, first.error.status)) return { ok: false, error: "rate" };

  const allowSelfServe = selfServeSignupEnabled() && isStartPath(nextPath);
  const admin = createAdminClient();
  if (!admin) {
    if (allowSelfServe || inviteToken || familyCode) {
      console.error("requestSignInCodeAction: SUPABASE_SERVICE_ROLE_KEY is not set; cannot create an invited first-time Auth user");
    }
    return { ok: true };
  }

  let invited = allowSelfServe;
  if (!invited) {
    const { data, error } = await admin.rpc("email_code_signup_allowed", {
      p_email: email,
      p_invite_token: inviteToken,
      p_family_code: familyCode,
    });
    if (error) {
      console.error("requestSignInCodeAction: invite check failed");
      return { ok: true };
    }
    invited = data === true;
  }
  if (!invited) return { ok: true };

  const created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.error && !isAlreadyExists(created.error.message)) {
    console.error("requestSignInCodeAction: could not create invited Auth user");
    return { ok: true };
  }

  const second = await sendCode(email);
  if (second.error && isRateLimit(second.error.message, second.error.status)) return { ok: false, error: "rate" };
  return { ok: true };
}
