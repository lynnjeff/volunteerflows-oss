"use server";

import { requireAdmin } from "@/lib/admin";
import { friendlyError } from "@/lib/errors";
import type { ActionResult } from "@/lib/action-result";
import { sendInviteEmailsAction } from "@/app/actions/email";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, rowsFromCsv, type CheckedRow, type ImportRow } from "@/lib/csv-import";

export type PreviewResult =
  | { ok: true; fileName: string; rows: ImportRow[]; checked: CheckedRow[]; hasHours: boolean }
  | { ok: false; error: string };

/** Step 1 → 2: read the uploaded file on the server, parse it, and validate against this school. Writes nothing. */
export async function previewImportAction(fd: FormData): Promise<PreviewResult> {
  const { supabase } = await requireAdmin();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a CSV file." };
  if (file.size > IMPORT_MAX_BYTES) return { ok: false, error: `That file is too large (max ${IMPORT_MAX_BYTES / 1024} KB).` };
  const fileName = (file.name || "families.csv").slice(0, 200);
  if (!/\.(csv|txt)$/i.test(fileName)) return { ok: false, error: "Upload a .csv file." };
  const text = new TextDecoder("utf-8", { fatal: false }).decode(await file.arrayBuffer());
  const parsed = rowsFromCsv(text);
  if (!parsed.ok) return parsed;
  const { data, error } = await supabase.rpc("preview_family_import", { p_rows: parsed.rows });
  if (error) return { ok: false, error: friendlyError(error.message) };
  return { ok: true, fileName, rows: parsed.rows, checked: (data ?? []) as CheckedRow[], hasHours: parsed.hasHours };
}

/** Step 3: create families + exact-email invites. The database re-validates every row. Invite emails go out only when the school turned them on. */
export async function importFamiliesAction(fd: FormData): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const raw = String(fd.get("rows") ?? "");
  if (raw.length > IMPORT_MAX_BYTES * 2) return { error: "That import is too large." };
  let rows: unknown;
  try { rows = JSON.parse(raw); } catch { return { error: "Upload the file again." }; }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > IMPORT_MAX_ROWS) return { error: "Upload the file again." };
  const clean = rows.map((r, i) => {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string).slice(0, 1000) : "");
    return { row: Number.isInteger(o.row) ? o.row : i + 1, family: s("family"), parent: s("parent"), email: s("email"), phone: s("phone"), hours: s("hours"), carryover: s("carryover") };
  });
  const fileName = String(fd.get("file_name") ?? "").slice(0, 200);
  const { data, error } = await supabase.rpc("import_families", { p_rows: clean, p_file: fileName });
  if (error) return { error: friendlyError(error.message) };
  const d = (data ?? {}) as { families?: number; skipped?: number };
  const n = d.families ?? 0;
  const msg = n === 0
    ? "Nothing new to add. Those families are already imported."
    : `Added ${n} ${n === 1 ? "family" : "families"} as Invited.${d.skipped ? ` ${d.skipped} skipped.` : ""}`;
  if (String(fd.get("send_emails") ?? "") === "1" && n > 0) {
    const sent = await sendInviteEmailsAction();
    return { ok: `${msg} ${sent.ok ?? sent.error ?? ""}`.trim(), to: "/admin/families" };
  }
  return { ok: msg, to: "/admin/families" };
}
