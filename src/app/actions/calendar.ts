"use server";

import { createClient } from "@/lib/supabase/server";
import { resetBlockedMessage } from "@/lib/calendar/reset-guard";

/** Reset the signed-in family's calendar link. Refused on the test site (server-side), before the database is touched. */
export async function resetCalendarLinkAction(): Promise<{ token?: string; error?: string }> {
  const blocked = resetBlockedMessage();
  if (blocked) return { error: blocked };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("reset_my_calendar_link");
  const d = data as { token?: string } | null;
  if (error || !d?.token) return { error: "Couldn’t reset your calendar link. Try again in a moment." };
  return { token: d.token };
}
