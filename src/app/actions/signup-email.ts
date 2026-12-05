"use server";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { siteOrigin } from "@/lib/site-url";
import { signupConfirmation, type SignupConfirmDue } from "@/lib/email/templates";
import { emptyCounts, handleOne, newBudget } from "@/lib/email/run";

/**
 * Called by the browser right after a shift signup has been saved. It never returns anything and never throws:
 * a missing, refused or failed email must not affect the signup. Everything is decided in the database for the
 * caller's OWN, fresh signup (public.signup_confirm_*), and the email goes through the one send layer
 * (sender, allowlist, dry-run default and live-send switch are enforced there). Nothing here logs a link or secret.
 */
export async function sendSignupConfirmationAction(signupId: string): Promise<void> {
  try {
    const id = String(signupId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return;
    const supabase = await createClient();
    const { data } = await supabase.rpc("signup_confirm_prepare", { p_signup: id });
    const prep = data as (SignupConfirmDue & { ok?: boolean; opted_out?: boolean }) | null;
    if (!prep || prep.ok !== true || typeof prep.recipient !== "string") return;
    const origin = siteOrigin(await headers());
    // Same path as reminders: the send layer decides. Live only to the owner allowlist when EMAIL_LIVE_SEND=1;
    // anyone else is dropped unless EMAIL_SEND_ALL=1 (production only). Unsubscribed families are skipped.
    await handleOne(
      signupConfirmation(prep, origin),
      async (channel, subject, detail) => {
        const r = await supabase.rpc("signup_confirm_claim", { p_signup: id, p_channel: channel, p_subject: subject, p_detail: detail });
        if (r.error) throw new Error("claim refused");
        return (r.data as string | null) ?? null;
      },
      async (logId, status, provider, detail) => { await supabase.rpc("signup_confirm_finish", { p_id: logId, p_status: status, p_provider: provider, p_detail: detail }); },
      emptyCounts(), newBudget(), prep.opted_out === true,
    );
  } catch {
    /* swallowed on purpose: no message, no secret, nothing to the caller */
  }
}
