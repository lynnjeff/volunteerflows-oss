"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { confirmDialog, toast } from "@/components/ui/feedback";

/**
 * Parent cancels their own spot: in-app confirm first, then an Undo toast that
 * re-books the same slot (a new signed_up row; the guard still enforces
 * capacity and "not started yet").
 * Returns null if they kept the spot, otherwise an error message or "" on success.
 */
export async function cancelSpotWithUndo(opts: {
  supabase: SupabaseClient;
  signupId: string;
  slotId: string;
  orgId: string;
  appUserId: string;
  title: string;
  when: string;
  onChange: () => void | Promise<void>;
}): Promise<string | null> {
  const ok = await confirmDialog({
    title: `Cancel your spot for ${opts.title}?`,
    body: `${opts.when}. Your spot opens up for another parent.`,
    confirmLabel: "Cancel my spot",
    cancelLabel: "Keep it",
    danger: true,
  });
  if (!ok) return null;
  const { error } = await opts.supabase.from("signups").update({ status: "canceled" }).eq("id", opts.signupId);
  if (error) {
    return /already started/i.test(error.message ?? "")
      ? "This slot has already started, so it can’t be canceled. Contact your volunteer coordinator."
      : "Couldn’t cancel. Try again.";
  }
  await opts.onChange();
  toast(`Canceled ${opts.title}.`, {
    action: {
      label: "Undo",
      run: async () => {
        const { error: e2 } = await opts.supabase
          .from("signups")
          .insert({ org_id: opts.orgId, slot_id: opts.slotId, user_id: opts.appUserId, status: "signed_up" });
        if (e2) {
          toast(/full/i.test(e2.message ?? "") ? "Someone took that spot — it’s full now." : /started/i.test(e2.message ?? "") ? "That slot has started, so it can’t be re-booked." : "Couldn’t undo. Try booking it again from the calendar.", { kind: "error" });
        } else toast(`You’re back on ${opts.title}.`);
        await opts.onChange();
      },
    },
  });
  return "";
}
