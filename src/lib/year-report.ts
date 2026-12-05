/** M5 year-end report: shapes returned by public.family_year_report() / public.year_report_all(). */
import { csvCell, fix2, money } from "@/lib/billing";
import { fmtYmd } from "@/lib/manual-hours";

export type YearLine = { date: string; role: string; who: string; hours: number; kind: "signup" | "manual" };
export type YearReport = {
  family_id: string; family: string; school: string; school_year: string | null; timezone: string; adults: string;
  mode: "carryover" | "billing"; rate: number | null; target: number | null; carryover_in: number;
  goal: number | null; done: number; missing: number | null; owed: number | null; lines: YearLine[];
};

export { fmtYmd as reportDate };

/** "Jun 12, 2027 at 9:05 AM" in the school's time zone. */
export function generatedAt(tz: string, d = new Date()): string {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d);
  return `${day} at ${time}`;
}

/** Hard cap on what the export renders; schools are far below this. */
export const EXPORT_MAX_FAMILIES = 5000;

/** All-families CSV: one summary row per family. Every cell goes through csvCell (formula-safe). */
export function yearCsv(reps: YearReport[], mode: "carryover" | "billing"): string {
  const head = ["Family", "Adults", "Goal (h)", "Worked (h)", "Carryover in (h)"];
  const tail = mode === "billing" ? ["Missing (h)", "Rate", "Amount owed"] : ["Carries over (h)"];
  const out = [[...head, ...tail, "Entries"].map(csvCell).join(",")];
  for (const r of reps) {
    const goal = r.goal == null ? "" : fix2(r.goal);
    const miss = r.missing == null ? "" : fix2(r.missing);
    const extra = mode === "billing"
      ? [miss, r.rate == null ? "" : money(r.rate), r.owed == null ? "" : money(r.owed)]
      : [miss];
    out.push([r.family, r.adults, goal, fix2(r.done), fix2(r.carryover_in), ...extra, String(r.lines.length)].map(csvCell).join(","));
  }
  return "\uFEFF" + out.join("\r\n") + "\r\n";
}

export function fileSlug(s: string | null | undefined, fallback: string) {
  return (s || fallback).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || fallback;
}
