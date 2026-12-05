import type { User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { inviteFromNext, normalizeEmail } from "@/lib/signin-code";
import { isStartPath, selfServeSignupEnabled } from "@/lib/self-serve";
import { safeNextPath } from "@/lib/safe-next";

/** Shown after an uninvited first-time Google sign-in is refused. Does not say whether an account exists. */
export const SIGNIN_REFUSED_MESSAGE =
  "Couldn't complete sign-in. If you have an invite, open the invite link on this device and try again.";

const FRESH_MS = 2 * 60 * 1000;

/**
 * True when this Auth user looks like it was just created by this sign-in
 * (no older identity). An email identity from a prior invited code sign-in
 * means the user already existed, even if that was moments ago.
 */
export function isFreshlyCreatedAuthUser(user: User): boolean {
  const created = Date.parse(user.created_at);
  if (!Number.isFinite(created) || Date.now() - created > FRESH_MS) return false;
  const identities = user.identities ?? [];
  if (identities.some((i) => i.provider === "email")) return false;
  return !identities.some((i) => {
    const t = Date.parse(i.created_at ?? "");
    return Number.isFinite(t) && Date.now() - t > FRESH_MS;
  });
}

/** Same first-time rules as email-code sign-in: imported email, school invite, family code, or self-serve /start. */
export async function firstTimeSignInAllowed(opts: {
  email?: string | null;
  inviteToken?: string;
  familyCode?: string;
  nextPath?: string | null;
}): Promise<boolean> {
  const nextPath = safeNextPath(opts.nextPath, {
    allowOwnInvite: true,
    blockStart: !selfServeSignupEnabled(),
  });
  if (selfServeSignupEnabled() && isStartPath(nextPath)) return true;

  const fromNext = inviteFromNext(opts.nextPath);
  const inviteToken = (opts.inviteToken ?? fromNext.inviteToken ?? "").trim();
  const familyCode = (opts.familyCode ?? fromNext.familyCode ?? "").trim();
  const email = normalizeEmail(opts.email ?? "");

  const admin = createAdminClient();
  if (!admin) {
    console.error("firstTimeSignInAllowed: SUPABASE_SERVICE_ROLE_KEY is not set; cannot confirm an invite");
    return false;
  }
  const { data, error } = await admin.rpc("email_code_signup_allowed", {
    p_email: email,
    p_invite_token: inviteToken,
    p_family_code: familyCode,
  });
  if (error) {
    console.error("firstTimeSignInAllowed: invite check failed");
    return false;
  }
  return data === true;
}

export function wasInviteRefused(user: User): boolean {
  const meta = user.app_metadata as Record<string, unknown> | undefined;
  return meta?.vf_invite_refused === true;
}

function isBanned(user: User): boolean {
  const until = (user as User & { banned_until?: string | null }).banned_until;
  if (!until) return false;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > Date.now();
}

/** Clear a leftover ban and vf_invite_refused flag after a later invite or /start check passes. */
export async function clearInviteRefusal(userId: string): Promise<boolean> {
  const admin = createAdminClient();
  if (!admin) {
    console.error("clearInviteRefusal: SUPABASE_SERVICE_ROLE_KEY is not set");
    return false;
  }
  const { error } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { vf_invite_refused: false },
    ban_duration: "none",
  });
  if (error) {
    console.error("clearInviteRefusal: update failed");
    return false;
  }
  return true;
}

async function findAuthUserByEmail(email: string): Promise<User | null> {
  const admin = createAdminClient();
  if (!admin) return null;
  const target = normalizeEmail(email);
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) {
      console.error("findAuthUserByEmail: list failed");
      return null;
    }
    const found = data.users.find((u) => normalizeEmail(u.email ?? "") === target) ?? null;
    if (found) return found;
    if (data.users.length < 200) break;
  }
  return null;
}

/** If an invited email-code sign-in hits a banned leftover Auth user, lift the ban and flag. */
export async function clearInviteRefusalForEmail(email: string): Promise<boolean> {
  const user = await findAuthUserByEmail(email);
  if (!user) return true;
  if (!wasInviteRefused(user) && !isBanned(user)) return true;
  return clearInviteRefusal(user.id);
}

/** Remove a just-created uninvited Auth user so a later sign-in cannot treat them as existing. */
export async function deleteFreshAuthUser(userId: string): Promise<boolean> {
  const admin = createAdminClient();
  if (!admin) {
    console.error("deleteFreshAuthUser: SUPABASE_SERVICE_ROLE_KEY is not set; cannot delete an uninvited Auth user");
    return false;
  }
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) {
    console.error("deleteFreshAuthUser: delete failed");
    try {
      await admin.auth.admin.updateUserById(userId, {
        app_metadata: { vf_invite_refused: true },
        ban_duration: "876000h",
      });
    } catch {
      /* best effort */
    }
    return false;
  }
  return true;
}
