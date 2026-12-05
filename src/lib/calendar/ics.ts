/**
 * iCalendar (RFC 5545) output for the family calendar and the single-shift download.
 * Pure functions: no I/O, no secrets. Lines are CRLF-terminated and folded at 75 octets on UTF-8 boundaries.
 */
export type Shift = { uid: string; role: string; start_at: string; end_at: string; location?: string | null; seq: number };

/** Domain part of every event UID: the host of NEXT_PUBLIC_SITE_URL, or a placeholder when it is not set. */
const UID_DOMAIN = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "").hostname || "volunteerflows.invalid"; } catch { return "volunteerflows.invalid"; }
})();
const PRODID = "-//VolunteerFlows//Volunteer shifts//EN";

/** UID local part: only [A-Za-z0-9._-]; anything else becomes "-". Database ids (UUIDs) pass through unchanged. */
export function safeUid(s: string): string {
  return String(s ?? "").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 100) || "shift";
}

/** Escape a TEXT value (RFC 5545 3.3.11). */
export function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}

/** Fold one content line at 75 octets without splitting a UTF-8 character; continuation lines start with one space. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let curBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (curBytes + b > limit) {
      out.push(cur);
      cur = "";
      curBytes = 0;
      limit = 74; // the leading space counts toward the 75
    }
    cur += ch;
    curBytes += b;
  }
  if (cur) out.push(cur);
  return out.join("\r\n ");
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
/** 2026-11-19T16:30:00Z -> 20261119T163000Z */
export function utcStamp(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

/** Wall-clock time of an instant in an IANA zone: 20261119T113000 */
export function localStamp(iso: string, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${g("year")}${g("month")}${g("day")}T${g("hour") === "24" ? "00" : g("hour")}${g("minute")}${g("second")}`;
}

type Rule = { name: string; from: string; to: string; start: string; rrule: string };
const US = (std: string, dst: string, so: string, do_: string): Rule[] => [
  { name: dst, from: so, to: do_, start: "19700308T020000", rrule: "FREQ=YEARLY;BYMONTH=3;BYDAY=2SU" },
  { name: std, from: do_, to: so, start: "19701101T020000", rrule: "FREQ=YEARLY;BYMONTH=11;BYDAY=1SU" },
];
/** Zones we can describe exactly; anything else is written in UTC (still valid). */
const ZONES: Record<string, Rule[]> = {
  "America/New_York": US("EST", "EDT", "-0500", "-0400"),
  "America/Chicago": US("CST", "CDT", "-0600", "-0500"),
  "America/Denver": US("MST", "MDT", "-0700", "-0600"),
  "America/Los_Angeles": US("PST", "PDT", "-0800", "-0700"),
};

export function vtimezone(tz: string): string[] {
  const rules = ZONES[tz];
  if (!rules) return [];
  const [dst, std] = rules;
  return [
    "BEGIN:VTIMEZONE", `TZID:${tz}`,
    "BEGIN:DAYLIGHT", `TZOFFSETFROM:${dst.from}`, `TZOFFSETTO:${dst.to}`, `TZNAME:${dst.name}`, `DTSTART:${dst.start}`, `RRULE:${dst.rrule}`, "END:DAYLIGHT",
    "BEGIN:STANDARD", `TZOFFSETFROM:${std.from}`, `TZOFFSETTO:${std.to}`, `TZNAME:${std.name}`, `DTSTART:${std.start}`, `RRULE:${std.rrule}`, "END:STANDARD",
    "END:VTIMEZONE",
  ];
}

function event(sh: Shift, school: string, tz: string, stamp: string): string[] {
  const zoned = !!ZONES[tz];
  const dt = (iso: string) => (zoned ? `;TZID=${tz}:${localStamp(iso, tz)}` : `:${utcStamp(iso)}`);
  const lines = [
    "BEGIN:VEVENT",
    `UID:${safeUid(sh.uid)}@${UID_DOMAIN}`,
    `DTSTAMP:${stamp}`,
    `SEQUENCE:${Math.max(0, Math.floor(sh.seq))}`,
    `DTSTART${dt(sh.start_at)}`,
    `DTEND${dt(sh.end_at)}`,
    `SUMMARY:${escapeText(`${sh.role} · ${school}`)}`,
    `DESCRIPTION:${escapeText(`Volunteer shift at ${school}.`)}`,
  ];
  if (sh.location && sh.location.trim()) lines.push(`LOCATION:${escapeText(sh.location.trim())}`);
  lines.push("STATUS:CONFIRMED", "TRANSP:OPAQUE", "END:VEVENT");
  return lines;
}

function calendar(shifts: Shift[], school: string, tz: string, name: string | null, now: Date): string {
  const stamp = utcStamp(now.toISOString());
  const head = ["BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:${PRODID}`, "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  if (name) {
    head.push(`X-WR-CALNAME:${escapeText(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H");
    if (ZONES[tz]) head.push(`X-WR-TIMEZONE:${tz}`);
  }
  const body = [...head, ...vtimezone(tz), ...shifts.flatMap((s) => event(s, school, tz, stamp)), "END:VCALENDAR"];
  return body.map(foldLine).join("\r\n") + "\r\n";
}

/** The family's upcoming shifts. An empty list is still a valid calendar. */
export function feedIcs(school: string, tz: string, shifts: Shift[], now = new Date()): string {
  return calendar(shifts, school, tz, `${school} volunteer shifts`, now);
}
/** One shift, for "This shift". */
export function shiftIcs(school: string, tz: string, shift: Shift, now = new Date()): string {
  return calendar([shift], school, tz, null, now);
}
