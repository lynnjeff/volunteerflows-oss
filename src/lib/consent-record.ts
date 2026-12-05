import { CONSENT_VERSION } from "@/lib/consent";

export type ConsentKind = "registration" | "family_join";

type RpcError = { code?: string | null; message?: string | null } | null;
/** The part of the Supabase client this needs (so tests can pass a stub). */
export type RpcClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: RpcError }>;
};

/**
 * Fallback choice: SKIP (fail open) only when the consent table or function does not exist on this database yet
 * (migration 031 not applied). PostgREST says PGRST202 (function) or PGRST205 (table); Postgres says 42883 / 42P01.
 * For the two Postgres codes the message must also name record_consent / consent_records, so an unrelated
 * "function does not exist" bug inside the RPC is NOT swallowed. Every other error fails closed.
 */
export function isConsentStoreMissing(err: RpcError): boolean {
  if (!err) return false;
  const code = String(err.code ?? "");
  const msg = String(err.message ?? "");
  if (code === "PGRST202" || code === "PGRST205") return true;
  if (code === "42883" || code === "42P01") return /record_consent|consent_records/i.test(msg);
  return false;
}

export type RecordResult = { ok: true; skipped: boolean } | { ok: false; error: string };

export const CONSENT_SAVE_FAILED = "We couldn't save your agreement. Please try again in a moment.";

/** Records the acceptance. The database works out the user, school and family itself; the client sends only kind, version and (for join) the family code. */
export async function recordConsent(
  db: RpcClient,
  kind: ConsentKind,
  familyCode?: string,
  note: (msg: string) => void = (m) => console.warn(m),
): Promise<RecordResult> {
  const { error } = await db.rpc("record_consent", {
    p_kind: kind,
    p_version: CONSENT_VERSION,
    p_code: kind === "family_join" ? (familyCode ?? null) : null,
  });
  if (!error) return { ok: true, skipped: false };
  if (isConsentStoreMissing(error)) {
    note(`[consent] ${kind} agreement was accepted but not recorded: the consent store is not on this database yet (${error.code}). Apply migration 031_consent_records to start recording.`);
    return { ok: true, skipped: true };
  }
  note(`[consent] ${kind} record failed (${error.code ?? "no code"}); refusing the action.`);
  // Errors the database raises on purpose (bad family link, no membership) are safe to show; anything else gets the generic text.
  const m = String(error.message ?? "");
  const safe = /family link is not valid|No school membership/i.test(m);
  return { ok: false, error: safe ? m : CONSENT_SAVE_FAILED };
}
