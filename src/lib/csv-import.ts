/** Server-side CSV parsing for the family import (mockup s4). Pure functions; no I/O. */

export const IMPORT_MAX_BYTES = 256 * 1024;
export const IMPORT_MAX_ROWS = 500;
const MAX_COLS = 30;
const MAX_CELL = 1000;

export type ImportRow = { row: number; family: string; parent: string; email: string; phone: string; hours: string; carryover: string };
export type CheckedRow = {
  row: number; family: string; parent: string | null; emails: string[]; phone: string | null;
  hours: number | null; carryover: number | null; ok: boolean; reason: string | null; warning?: string | null;
};

/** RFC 4180 parser: quoted fields, "" escapes, CRLF/LF/CR line ends, BOM. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
      continue;
    }
    if (c === '"' && cell === "") q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); out.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); out.push(row); }
  return out;
}

const HEAD: Record<keyof Omit<ImportRow, "row">, RegExp> = {
  family: /^(family|family ?name|last ?name|surname|household)$/,
  parent: /^(parent|parent ?name|name|adult|adult ?name|guardian|guardian ?name|contact ?name|full ?name)$/,
  email: /^(e-?mails?|parent ?e-?mails?|e-?mail ?address(es)?|contact ?e-?mail)$/,
  phone: /^(phone|phone ?number|mobile|cell)$/,
  hours: /^(hours|hours ?so ?far|hours ?done|hours ?completed)$/,
  carryover: /^(carryover|carry ?over|carryover ?hours|carry ?over ?hours)$/,
};
const norm = (h: string) => h.trim().toLowerCase().replace(/[_()]+/g, " ").replace(/\s*optional\s*/g, " ").replace(/\s+/g, " ").trim();

export type ParseResult = { ok: true; rows: ImportRow[]; hasHours: boolean } | { ok: false; error: string };

export function rowsFromCsv(text: string): ParseResult {
  if (text.includes("\u0000")) return { ok: false, error: "That doesn't look like a CSV file." };
  const grid = parseCsv(text).filter((r) => r.some((c) => c.trim() !== ""));
  if (grid.length < 2) return { ok: false, error: "The file has no rows. Add a header row and one row per family." };
  const header = grid[0].map(norm);
  if (header.length > MAX_COLS) return { ok: false, error: `Too many columns (max ${MAX_COLS}).` };
  const idx = {} as Record<keyof typeof HEAD, number>;
  for (const k of Object.keys(HEAD) as (keyof typeof HEAD)[]) idx[k] = header.findIndex((h) => HEAD[k].test(h));
  if (idx.family < 0 || idx.email < 0) {
    return { ok: false, error: "Add a header row with at least these columns: family name, email." };
  }
  const data = grid.slice(1);
  if (data.length > IMPORT_MAX_ROWS) return { ok: false, error: `Too many rows: the limit is ${IMPORT_MAX_ROWS} per file. Split it into smaller files.` };
  const get = (r: string[], i: number) => (i < 0 ? "" : (r[i] ?? "").trim().slice(0, MAX_CELL));
  const rows = data.map((r, i) => ({
    row: i + 1,
    family: get(r, idx.family), parent: get(r, idx.parent), email: get(r, idx.email),
    phone: get(r, idx.phone), hours: get(r, idx.hours), carryover: get(r, idx.carryover),
  }));
  return { ok: true, rows, hasHours: idx.hours >= 0 || idx.carryover >= 0 };
}
