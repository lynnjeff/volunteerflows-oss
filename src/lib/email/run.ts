import { decide, deliverLive, fromHeader, LIVE_CAP_PER_RUN, LIVE_CAP_PER_RUN_ALL, LIVE_SPACING_MS, sendAllEnabled, sleep, type Message } from "./send";

export type Outcome = { channel: "live" | "dry_run" | "dropped" | "skipped"; status: string; id?: string; detail?: string };
export type Counts = { due: number; sent: number; dry_run: number; dropped: number; duplicate: number; failed: number; capped: number; skipped: number; ids: string[] };
export const emptyCounts = (): Counts => ({ due: 0, sent: 0, dry_run: 0, dropped: 0, duplicate: 0, failed: 0, capped: 0, skipped: 0, ids: [] });

type Claim = (channel: "live" | "dry_run" | "dropped" | "skipped", subject: string, detail: string) => Promise<string | null>;
type Finish = (id: string, status: "sent" | "failed", provider: string | null, detail: string) => Promise<void>;

/**
 * Handle one message: decide the channel, claim it in the send log (idempotent), and only then
 * deliver if live. The log row id is the provider Idempotency-Key.
 */
export async function handleOne(msg: Message, claim: Claim, finish: Finish, counts: Counts, budget: { live: number }, optedOut = false): Promise<void> {
  counts.due++;
  if (optedOut) {
    // Family unsubscribed: never deliver, just log the skip once.
    const sid = await claim("skipped", msg.subject, "skipped: family unsubscribed");
    if (sid) counts.skipped++; else counts.duplicate++;
    return;
  }
  const d = decide(msg.to, fromHeader(msg.fromName));
  // Over the per-run cap: leave it unclaimed (nothing logged) so a re-run sends it, instead of burying it as a dry run.
  if (d.channel === "live" && budget.live <= 0) { counts.capped++; return; }
  const id = await claim(d.channel, msg.subject, d.reason);
  if (!id) { counts.duplicate++; return; }
  if (d.channel === "dropped") { counts.dropped++; return; }
  if (d.channel === "dry_run") { counts.dry_run++; return; }
  budget.live--;
  try {
    const pid = await deliverLive(msg, id);
    await finish(id, "sent", pid, "sent");
    counts.sent++; counts.ids.push(pid);
  } catch (e) {
    await finish(id, "failed", null, String((e as Error)?.message ?? e).slice(0, 300));
    counts.failed++;
  }
  await sleep(LIVE_SPACING_MS);
}

export const newBudget = () => ({ live: sendAllEnabled() ? LIVE_CAP_PER_RUN_ALL : LIVE_CAP_PER_RUN });
