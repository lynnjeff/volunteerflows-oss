/**
 * The ONLY place VolunteerFlows talks to an email provider.
 *
 * Rules (do not loosen without the project owner's say-so):
 *  - From is always the single address in EMAIL_FROM_ADDRESS (an address on a domain you have verified with your
 *    email provider). If it is unset, or the message's from-address differs, the message is refused and logged.
 *  - Dry-run is the default. A real send needs ALL of: EMAIL_LIVE_SEND=1, a provider key (RESEND_API_KEY), the
 *    configured from-address and an allowed recipient.
 *  - Allowed recipients: the addresses listed in EMAIL_ALLOWLIST (comma or space separated; empty by default, so
 *    nobody is emailed). Real users are only emailed when EMAIL_SEND_ALL=1 is also set on the production deployment.
 *    Anyone else is dropped + logged (not sent).
 */
/** Real sends allowed in one run while only the allowlist is active. */
export const LIVE_CAP_PER_RUN = 3;
/** Real sends in one run once EMAIL_SEND_ALL=1 (Resend free plan: 100/day, ~2 requests/second, 60 s function limit). */
export const LIVE_CAP_PER_RUN_ALL = 80;

export type Channel = "live" | "dry_run" | "dropped";
export type Decision = { channel: Channel; reason: string };

type Env = Record<string, string | undefined>;

/** True when real users may be emailed: only on the production deployment, only with EMAIL_SEND_ALL=1. */
export function sendAllEnabled(env: Env = process.env): boolean {
  return env.EMAIL_SEND_ALL === "1" && env.VERCEL_ENV === "production";
}

/** The one address mail may be sent from (lower-case), or "" when not configured. */
export function configuredFromAddress(env: Env = process.env): string {
  const a = (env.EMAIL_FROM_ADDRESS ?? "").trim().toLowerCase();
  return /^[^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+$/.test(a) ? a : "";
}

/** Recipients allowed while EMAIL_SEND_ALL is off: exactly the addresses in EMAIL_ALLOWLIST (empty by default). */
export function effectiveAllowlist(env: Env = process.env): string[] {
  return (env.EMAIL_ALLOWLIST ?? "").split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function fromIsAllowed(from: string, env: Env = process.env): boolean {
  const addr = (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
  const want = configuredFromAddress(env);
  return want !== "" && addr === want;
}

/** Decide how one email is handled. Never touches the provider key. */
export function decide(recipient: string, from: string, env: Env = process.env): Decision {
  const to = recipient.trim().toLowerCase();
  if (!fromIsAllowed(from, env)) return { channel: "dropped", reason: "refused: from-address not allowed" };
  if (!sendAllEnabled(env) && !effectiveAllowlist(env).includes(to)) return { channel: "dropped", reason: "dropped: recipient not on allowlist" };
  if (env.EMAIL_LIVE_SEND !== "1") return { channel: "dry_run", reason: "dry run: EMAIL_LIVE_SEND is not 1" };
  if (!env.RESEND_API_KEY) return { channel: "dry_run", reason: "dry run: no provider key" };
  return { channel: "live", reason: "live" };
}

export type Message = { to: string; fromName: string; subject: string; html: string; text: string; headers?: Record<string, string> };
/** Only these extra headers may be passed to the provider. */
const ALLOWED_HEADERS = new Set(["List-Unsubscribe", "List-Unsubscribe-Post"]);
export function safeHeaders(h?: Record<string, string>): Record<string, string> | undefined {
  if (!h) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) if (ALLOWED_HEADERS.has(k) && typeof v === "string" && !/[\r\n]/.test(v)) out[k] = v.slice(0, 500);
  return Object.keys(out).length ? out : undefined;
}

export function fromHeader(fromName: string, env: Env = process.env): string {
  const name = fromName.replace(/[\r\n"<>\\]/g, "").slice(0, 100).trim() || "VolunteerFlows";
  return `"${name}" <${configuredFromAddress(env)}>`;
}

/**
 * Deliver one message for real. Re-checks every rule right before the network call.
 * Returns the provider message id, or throws.
 */
export async function deliverLive(msg: Message, idempotencyKey: string, env: Env = process.env): Promise<string> {
  const from = fromHeader(msg.fromName, env);
  const d = decide(msg.to, from, env);
  if (d.channel !== "live") throw new Error(`refused: ${d.reason}`);
  if (!fromIsAllowed(from, env)) throw new Error("refused: from-address not allowed");
  const key = env.RESEND_API_KEY; // read only here
  if (!key) throw new Error("refused: no provider key");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ from, to: [msg.to.trim().toLowerCase()], subject: msg.subject, html: msg.html, text: msg.text, ...(safeHeaders(msg.headers) ? { headers: safeHeaders(msg.headers) } : {}) }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
  if (!res.ok || !body.id) throw new Error(`provider ${res.status}: ${(body.message ?? body.name ?? "error").slice(0, 200)}`);
  return body.id;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Free plan allows ~2 requests/second; keep well under. */
export const LIVE_SPACING_MS = 600;
