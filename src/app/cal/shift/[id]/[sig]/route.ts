import type { NextRequest } from "next/server";
import { createAnonClient } from "@/lib/supabase/anon";
import { shiftIcs, type Shift } from "@/lib/calendar/ics";
import { clientIp, icsResponse, notFound } from "@/lib/calendar/serve";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type One = { ok: boolean; school?: string; tz?: string; shift?: Shift };

/**
 * One shift as a calendar file. The link carries an HMAC signature made by the database for the owner's own signup
 * (public.my_calendar_links); the database re-checks it (public.calendar_shift_signed). Resetting the family's calendar
 * link, or cancelling the signup, makes the link stop working. Every failure is the same 404.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string; sig: string }> }) {
  const p = await ctx.params;
  const id = (p.id ?? "").toLowerCase();
  const sig = (p.sig ?? "").toLowerCase().replace(/\.ics$/, "");
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f]{64}$/.test(sig)) return notFound();
  const db = createAnonClient();
  if (!db) return notFound();
  try {
    const { data, error } = await db.rpc("calendar_shift_signed", { p_signup: id, p_sig: sig, p_client: clientIp(req) });
    const r = data as One | null;
    if (error || !r?.ok || !r.school || !r.tz || !r.shift) return notFound();
    return icsResponse(shiftIcs(r.school, r.tz, r.shift), "shift.ics");
  } catch {
    return notFound();
  }
}
