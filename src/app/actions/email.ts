"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { requireAdmin } from "@/lib/admin";
import { friendlyError } from "@/lib/errors";
import { siteOrigin } from "@/lib/site-url";
import { inviteEmail, type InviteDue } from "@/lib/email/templates";
import { emptyCounts, handleOne, newBudget, type Counts } from "@/lib/email/run";

type Kind = "shift_reminder" | "behind_nudge" | "invite";
const KINDS: Kind[] = ["shift_reminder", "behind_nudge", "invite"];

export async function setEmailSettingAction(fd: FormData): Promise<ActionResult> {
  const { supabase, org } = await requireAdmin();
  if (!org) return { error: "No school selected." };
  const kind = String(fd.get("kind") ?? "") as Kind;
  if (!KINDS.includes(kind)) return { error: "Unknown setting." };
  const on = String(fd.get("on") ?? "") === "1";
  const { error } = await supabase.rpc("set_email_setting", { p_kind: kind, p_on: on });
  if (error) return { error: friendlyError(error.message) };
  revalidatePath("/admin/settings/reminders");
  revalidatePath("/admin/families/import");
  return { ok: on ? "Turned on." : "Turned off.", to: "/admin/settings/reminders" };
}

function summary(c: Counts): string {
  const parts: string[] = [];
  if (c.sent) parts.push(`${c.sent} sent`);
  if (c.dry_run) parts.push(`${c.dry_run} logged (test mode, not sent)`);
  if (c.dropped) parts.push(`${c.dropped} held back`);
  if (c.duplicate) parts.push(`${c.duplicate} already emailed`);
  if (c.failed) parts.push(`${c.failed} failed`);
  return parts.length ? `Invite emails: ${parts.join(", ")}.` : "No invite emails to send.";
}

async function runInvites(invite: string | null, resend: boolean): Promise<{ counts?: Counts; error?: string }> {
  const { supabase } = await requireAdmin();
  const { data, error } = await supabase.rpc("invite_email_targets", { p_invite: invite, p_resend: resend });
  if (error) return { error: friendlyError(error.message) };
  const origin = siteOrigin(await headers());
  const counts = emptyCounts();
  const budget = newBudget();
  for (const row of ((data ?? []) as (InviteDue & { invite_id: string; target_key: string })[]).slice(0, 500)) {
    try {
      await handleOne(inviteEmail(row, origin),
        async (channel, subject, detail) => {
          const r = await supabase.rpc("invite_email_claim", { p_invite: row.invite_id, p_target: row.target_key, p_channel: channel, p_subject: subject, p_detail: detail });
          if (r.error) throw new Error(r.error.message);
          return (r.data as string | null) ?? null;
        },
        async (id, status, provider, detail) => { await supabase.rpc("invite_email_finish", { p_id: id, p_status: status, p_provider: provider, p_detail: detail }); },
        counts, budget);
    } catch { counts.failed++; }
  }
  return { counts };
}

/** After an import (invite emails on): email every not-yet-emailed invite in this school. */
export async function sendInviteEmailsAction(): Promise<ActionResult> {
  const r = await runInvites(null, false);
  if (r.error) return { error: r.error };
  revalidatePath("/admin/families");
  return { ok: summary(r.counts!), to: "/admin/families" };
}

/** "Resend invite" on one Invited family row (at most once per invite per day). */
export async function resendInviteAction(fd: FormData): Promise<ActionResult> {
  const id = String(fd.get("invite_id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "Pick an invite." };
  const r = await runInvites(id, true);
  if (r.error) return { error: r.error };
  const c = r.counts!;
  revalidatePath("/admin/families");
  if (c.due === 0) return { error: "This invite can't be resent (already joined or removed)." };
  if (c.duplicate && !c.sent && !c.dry_run && !c.dropped) return { error: "Already resent today. Try again tomorrow." };
  return { ok: summary(c).replace("Invite emails", "Resend"), to: "/admin/families" };
}
