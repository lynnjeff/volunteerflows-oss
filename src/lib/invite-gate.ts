import type { User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { inviteFromNext, normalizeEmail } from "@/lib/signin-code";
import { isStartPath, selfServeSignupEnabled } from "@/lib/self-serve";
import { safeNextPath } from "@/lib/safe-next";

/**
 * Shown when Auth refuses a first-time Google sign-in because public sign-up is off.
 * Legal's wording. Same text for everyone; does not say whether an account exists.
 */
export const GOOGLE_FIRST_TIME_MESSAGE =
  "First time signing in? Use the code we email you first. Enter the email address your school has on file, or open your invitation, school link, or family code first. After that you can also use Google. Not sure which email to use? Ask your school's volunteer coordinator.";

/** Shown after an uninvited first-time Google sign-in is refused. Does not say whether an account exists. */
export const SIGNIN_REFUSED_MESSAGE =
  "Couldn't complete sign-in. If you have an invite, open the invite link on this device and try again.";

/**
 * True when this Google sign-in created a brand-new, empty Auth user. Decided from the
 * database, not from a clock: the Auth user has no school profile (app_users row) and
 * no email identity. Anyone who has a school profile, or who already signed in by email
 * code, is an existing user and is never treated as new. `hasProfile` comes from
 * hasSchoolProfile(); null (lookup failed) is never "new".
 */
export function isFirstTimeAuthUser(user: User, hasProfile: boolean | null): boolean {
  if (hasProfile !== false) return false;
  return !(user.identities ?? []).some((i) => i.provider === "email");
}

/** Does this Auth user have any school profile? null means the lookup failed or the service key is missing. */
export async function hasSchoolProfile(userId: string): Promise<boolean | null> {
  const admin = createAdminClient();
  if (!admin) return null;
  const { count, error } = await admin
    .from("app_users")
    .select("id", { count: "exact", head: true })
    .eq("auth_user_id", userId);
  if (error) {
    console.error("hasSchoolProfile: lookup failed", error.code ?? error.message);
    return null;
  }
  return (count ?? 0) > 0;
}

/** Same first-time rules as email-code sign-in: imported email, school invite, family code, or self-serve /start. */
export async function firstTimeSignInAllowed(opts: {
  email?: string | null;
  inviteToken?: string;
  familyCode?: string;
  nextPath?: string | null;
}): Promise<boolean | null> {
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
    return null;
  }
  const { data, error } = await admin.rpc("email_code_signup_allowed", {
    p_email: email,
    p_invite_token: inviteToken,
    p_family_code: familyCode,
  });
  if (error) {
    console.error("firstTimeSignInAllowed: invite check failed", error.code ?? error.message);
    return null;
  }
  return data === true;
}

export function wasInviteRefused(user: User): boolean {
  const meta = user.app_metadata as Record<string, unknown> | undefined;
  return meta?.vf_invite_refused === true;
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
    console.error("clearInviteRefusal: update failed", error.status ?? error.message);
    return false;
  }
  return true;
}

/**
 * If an invited email-code sign-in matches a leftover Auth user that THIS APP banned
 * (app_metadata.vf_invite_refused), lift the ban and the flag. Bans an operator set by hand
 * (no flag) are never touched. Returns false only when a flagged user exists and could not
 * be cleared, or the lookup failed.
 */
export async function clearInviteRefusalForEmail(email: string): Promise<boolean> {
  const admin = createAdminClient();
  if (!admin) {
    console.error("clearInviteRefusalForEmail: SUPABASE_SERVICE_ROLE_KEY is not set");
    return false;
  }
  const { data, error } = await admin.rpc("invite_refused_user_id", { p_email: normalizeEmail(email) });
  if (error) {
    console.error("clearInviteRefusalForEmail: lookup failed", error.code ?? error.message);
    return false;
  }
  if (!data || typeof data !== "string") return true; // nobody flagged for this address
  return clearInviteRefusal(data);
}

/**
 * Public sign-up is off, so Auth will not email a code to an UNCONFIRMED Auth user (one left over
 * from a direct Auth API call while sign-up was on). Call this only after the invite check passed:
 * it confirms that leftover with the admin API so Auth will send the code. The person still has to
 * type the code mailed to this address. Returns true when a leftover was confirmed.
 */
export async function confirmUnconfirmedLeftoverForEmail(email: string): Promise<boolean> {
  const admin = createAdminClient();
  if (!admin) return false;
  const { data, error } = await admin.rpc("unconfirmed_user_id", { p_email: normalizeEmail(email) });
  if (error) {
    console.error("confirmUnconfirmedLeftover: lookup failed", error.code ?? error.message);
    return false;
  }
  if (!data || typeof data !== "string") return false;
  const res = await admin.auth.admin.updateUserById(data, { email_confirm: true });
  if (res.error) {
    console.error("confirmUnconfirmedLeftover: update failed", res.error.status ?? res.error.message);
    return false;
  }
  return true;
}

/**
 * Remove a just-created, uninvited Google Auth user. Refuses to delete anyone who has a school
 * profile (deleting an Auth user cascades to their school data). If the delete fails the user
 * is banned and flagged so a later genuine invite can lift it; failures of the ban are logged.
 */
export async function deleteFreshAuthUser(userId: string): Promise<boolean> {
  const admin = createAdminClient();
  if (!admin) {
    console.error("deleteFreshAuthUser: SUPABASE_SERVICE_ROLE_KEY is not set; cannot delete an uninvited Auth user");
    return false;
  }
  if ((await hasSchoolProfile(userId)) !== false) {
    console.error("deleteFreshAuthUser: not deleting (school profile exists or could not be checked)");
    return false;
  }
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (!error) return true;
  console.error("deleteFreshAuthUser: delete failed", error.status ?? error.message);
  const ban = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { vf_invite_refused: true },
    ban_duration: "876000h",
  });
  if (ban.error) {
    console.error("deleteFreshAuthUser: ban also failed; delete this Auth user by hand", ban.error.status ?? ban.error.message);
  }
  return false;
}

/**
 * Gate a Google sign-in that already exchanged its code for a session. Returns "refuse" when the
 * caller must sign the person out. A brand-new, empty Auth user (no school profile, no email
 * identity) must pass the same first-time rules as an emailed code, or it is deleted (or banned
 * if the delete fails). Anyone with a school profile is never touched. If the profile lookup
 * itself fails (for example the service key is missing), nobody is deleted. A person who already
 * has an email identity can still sign in; every other Google user, including existing Google-only
 * parents, is refused until the check can run.
 */
export async function gateGoogleSignIn(user: User, nextPath: string | null | undefined): Promise<"ok" | "refuse"> {
  const profile = await hasSchoolProfile(user.id);
  // Could not check. An email-identity user is never new, so let them through; refuse (never delete) the rest.
  if (profile === null) return (user.identities ?? []).some((i) => i.provider === "email") ? "ok" : "refuse";
  if (!isFirstTimeAuthUser(user, profile)) return "ok";
  const allowed = await firstTimeSignInAllowed({ email: user.email, nextPath });
  if (allowed === null) return "refuse"; // could not check: refuse, delete nobody
  if (allowed) {
    // A later genuine invite or /start lifts a leftover flag; never auto-refuse on the flag alone.
    if (wasInviteRefused(user)) await clearInviteRefusal(user.id);
    return "ok";
  }
  await deleteFreshAuthUser(user.id); // refuses to delete anyone with a school profile
  return "refuse";
}
