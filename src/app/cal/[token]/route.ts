import type { NextRequest } from "next/server";
import { createAnonClient } from "@/lib/supabase/anon";
import { feedIcs, type Shift } from "@/lib/calendar/ics";
import { clientIp, icsResponse, notFound } from "@/lib/calendar/serve";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Feed = { ok: boolean; school?: string; tz?: string; shifts?: Shift[] };

/**
 * A family's private calendar. No session: the long secret in the address is the credential, checked in the database
 * by its SHA-256 hash (public.calendar_feed). Every failure looks identical (404). The secret is never logged.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const raw = (await ctx.params).token ?? "";
  const token = raw.toLowerCase().replace(/\.ics$/, "");
  if (!/^[0-9a-f]{64}$/.test(token)) return notFound();
  const db = createAnonClient();
  if (!db) return notFound();
  try {
    const { data, error } = await db.rpc("calendar_feed", { p_token: token, p_client: clientIp(req) });
    const f = data as Feed | null;
    if (error || !f?.ok || !f.school || !f.tz || !Array.isArray(f.shifts)) return notFound();
    return icsResponse(feedIcs(f.school, f.tz, f.shifts), "shifts.ics");
  } catch {
    return notFound();
  }
}
