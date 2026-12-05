/** Manual hours (M3): parsing and display helpers shared by parent + admin screens. */
export type MyEntry = {
  id: string; work_date: string | null; hours: number; activity: string | null; parent_note: string | null;
  status: "pending" | "approved" | "rejected"; reject_reason: string | null; created_at: string; reviewed_at: string | null; volunteer: string | null;
};
export type QueueRow = {
  id: string; family_id: string | null; family_name: string | null; volunteer: string; work_date: string | null;
  hours: number; activity: string | null; parent_note: string | null; created_at: string;
};
export type AuditRow = {
  id: number; entry_id: string; action: string; hours: number | null; old_hours: number | null; detail: string | null; actor_name: string | null; at: string;
};

/** "1.50 h", "1,5", "+1.50 h", "−0.5" → number (NaN when unreadable). */
export function parseHoursInput(raw: unknown): number {
  const s = String(raw ?? "").trim().replace(/\s*h(ours?|rs?)?\.?$/i, "").replace(/[\u2212\u2013]/g, "-").replace(",", ".").replace(/\s+/g, "");
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) return NaN;
  return Math.round(Number(s) * 100) / 100;
}
export const h2 = (n: number | string | null | undefined) => Number(n ?? 0).toFixed(2);
export const signed = (n: number | string) => (Number(n) < 0 ? `\u2212${h2(Math.abs(Number(n)))}` : `+${h2(n)}`);

const YMD = /^\d{4}-\d{2}-\d{2}$/;
export const isYmd = (s: string) => YMD.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));
/** "2026-10-28" → "Oct 28, 2026" */
export function fmtYmd(ymd: string | null | undefined): string {
  if (!ymd || !isYmd(ymd)) return "";
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${ymd}T12:00:00Z`));
}
function parts(iso: string, tz: string, withYear: boolean) {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) }).format(d);
  const tm = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).format(d);
  const [t, ap] = tm.split(/\s+/);
  return { day, t, ap: (ap ?? "").toUpperCase() };
}
/** "Nov 3 at 3:40" + "PM" */
export function sentParts(iso: string, tz: string) { return parts(iso, tz, false); }
/** "Nov 3, 2026 at 4:12 PM" */
export function auditWhen(iso: string, tz: string) { const p = parts(iso, tz, true); return `${p.day} at ${p.t} ${p.ap}`; }

const VERB: Record<string, string> = {
  submitted: "Submitted", added: "Added", adjusted: "Adjusted", edited: "Edited", approved: "Approved", rejected: "Rejected", deleted: "Deleted",
};
/** "Adjusted +1.50 h by Dana Whitfield, Nov 3, 2026 at 4:12 PM" */
export function auditLine(a: AuditRow, tz: string): string {
  const hrs = a.hours == null ? "" : a.action === "adjusted" ? `${signed(a.hours)} h` :
    a.action === "edited" && a.old_hours != null ? `${h2(a.old_hours)} \u2192 ${h2(a.hours)} h` : `${h2(a.hours)} h`;
  return `${VERB[a.action] ?? a.action} ${hrs} by ${a.actor_name || "System"}, ${auditWhen(a.at, tz)}`.replace(/\s+/g, " ");
}
