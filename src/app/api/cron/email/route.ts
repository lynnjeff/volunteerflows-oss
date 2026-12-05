import { createCronClient } from "@/lib/supabase/service";
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { siteOrigin } from "@/lib/site-url";
import { behindNudge, inviteEmail, shiftReminder, type InviteDue, type NudgeDue, type ShiftDue } from "@/lib/email/templates";
import { emptyCounts, handleOne, newBudget, type Counts } from "@/lib/email/run";
import type { Message } from "@/lib/email/send";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const KINDS = ["shift_reminder", "behind_nudge", "invite"] as const;
type Kind = (typeof KINDS)[number];

function authorized(req: NextRequest, secret: string): boolean {
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Daily trigger (Vercel Cron, production only). Refuses without CRON_SECRET. Emails only go out per the send-layer rules. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  // Must be 32–200 characters, matching private.email_cron_ok (migrations 025 and 028). Shorter secrets fail closed.
  if (!secret || secret.length < 32) return NextResponse.json({ error: "Not configured" }, { status: 503 });
  if (!authorized(req, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const only = req.nextUrl.searchParams.get("only");
  const kinds: Kind[] = only ? KINDS.filter((k) => k === only) : [...KINDS];
  if (only && kinds.length === 0) return NextResponse.json({ error: "Unknown kind" }, { status: 400 });
  // Nudges go out once a month (the log key is per month); the daily run only builds them on the 1st unless asked for directly.
  const today = new Date();
  const runKinds = only ? kinds : kinds.filter((k) => k !== "behind_nudge" || today.getUTCDate() === 1);

  // email_cron_* take the CRON_SECRET as a parameter and check its hash in the database (migration 027): anon key is enough.
  const db = createCronClient();
  if (!db) return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  const origin = siteOrigin(req.headers);
  const budget = newBudget();
  const out: Record<string, Counts | { error: string }> = {};

  for (const kind of runKinds) {
    const { data, error } = await db.rpc("email_cron_due", { p_token: secret, p_kind: kind });
    if (error) { out[kind] = { error: "Could not load" }; continue; }
    // A refused secret (or the failed-attempt limit) comes back as {error}, not a list (migration 028).
    if (!Array.isArray(data)) { out[kind] = { error: "Refused by the database" }; continue; }
    const counts = emptyCounts();
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      const msg: Message = kind === "shift_reminder" ? shiftReminder(row as unknown as ShiftDue, origin)
        : kind === "behind_nudge" ? behindNudge(row as unknown as NudgeDue, origin) : inviteEmail(row as unknown as InviteDue, origin);
      try {
        await handleOne(msg,
          async (channel, subject, detail) => {
            const r = await db.rpc("email_cron_claim", { p_token: secret, p_org: row.org_id, p_kind: kind, p_recipient: row.recipient, p_target: row.target_key, p_channel: channel, p_subject: subject, p_detail: detail });
            if (r.error) throw new Error(r.error.message);
            return (r.data as string | null) ?? null;
          },
          async (id, status, provider, detail) => { await db.rpc("email_cron_finish", { p_token: secret, p_id: id, p_status: status, p_provider: provider, p_detail: detail }); },
          counts, budget, kind !== "invite" && row.opted_out === true);
      } catch { counts.failed++; }
    }
    out[kind] = counts;
  }
  return NextResponse.json({ ok: true, env: process.env.VERCEL_ENV ?? "unknown", ran: runKinds, results: out });
}
