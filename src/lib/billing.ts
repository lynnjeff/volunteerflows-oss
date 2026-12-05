/** Missing-hours billing (M2). The school collects; VolunteerFlows never takes payments. */
export const NO_PAYMENTS_NOTE = "The school collects; no payments in the app.";
export type MissingMode = "carryover" | "billing";
export type OwedRow = { family_id: string; family_name: string; contact_email: string | null; goal: number; done: number; missing: number; owed: number };

export const fix2 = (n: number | string | null | undefined) => (Math.round(Number(n ?? 0) * 100) / 100).toFixed(2);
export const money = (n: number | string | null | undefined) =>
  "$" + Number(fix2(n)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function orgMode(org: { missing_hours_mode?: string | null } | null | undefined): MissingMode {
  return org?.missing_hours_mode === "billing" ? "billing" : "carryover";
}

/** Same math as public.amounts_owed(): missing = max(goal − done, 0), owed = missing × rate, 2 decimals. */
export function owedFor(goal: number, done: number, rate: number) {
  const missing = Math.max(0, Math.round((goal - done) * 100) / 100);
  return { missing, owed: Math.round(missing * rate * 100) / 100 };
}

/** CSV cell: quoted, and spreadsheet formulas neutralised. */
export function csvCell(v: string | number | null | undefined): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}
