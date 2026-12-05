/** School-week helpers using America/New_York calendar dates by default. */

export function toZonedParts(date: Date, timeZone = "America/New_York") {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: parts.weekday as string,
  };
}

export function startOfWeekMonday(date: Date, timeZone = "America/New_York") {
  const p = toZonedParts(date, timeZone);
  // Reconstruct a noon UTC proxy for that calendar day, then walk back to Monday
  const noon = new Date(Date.UTC(p.year, p.month - 1, p.day, 16, 0, 0));
  const dow = noon.getUTCDay(); // 0 Sun .. 6 Sat
  const offset = dow === 0 ? 6 : dow - 1;
  noon.setUTCDate(noon.getUTCDate() - offset);
  return noon;
}

export function addDays(date: Date, days: number) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function formatWeekRange(monday: Date, timeZone = "America/New_York") {
  const fri = addDays(monday, 4);
  const a = toZonedParts(monday, timeZone);
  const b = toZonedParts(fri, timeZone);
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  if (a.month === b.month) {
    return `${months[a.month - 1]} ${a.day} – ${b.day}`;
  }
  return `${months[a.month - 1]} ${a.day} – ${months[b.month - 1]} ${b.day}`;
}

export function formatMonthTitle(date: Date, timeZone = "America/New_York") {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "long",
    year: "numeric",
  }).format(date);
}

export function formatLongDay(date: Date, timeZone = "America/New_York") {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(date);
}

export function sameCalendarDay(
  a: Date,
  b: Date,
  timeZone = "America/New_York",
) {
  const pa = toZonedParts(a, timeZone);
  const pb = toZonedParts(b, timeZone);
  return pa.year === pb.year && pa.month === pb.month && pa.day === pb.day;
}

export function ymdKey(date: Date, timeZone = "America/New_York") {
  const p = toZonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Offset (ms) of `timeZone` from UTC at instant `utcMs`. */
function tzOffsetMs(utcMs: number, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  const p = Object.fromEntries(
    fmt.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour) % 24,
    Number(p.minute),
    Number(p.second),
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Wall-clock date "YYYY-MM-DD" + "HH:MM" in timeZone → UTC Date. */
export function zonedToUtc(ymd: string, hm: string, timeZone: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  const [hh, mm] = hm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let ts = guess - tzOffsetMs(guess, timeZone);
  ts = guess - tzOffsetMs(ts, timeZone);
  return new Date(ts);
}

/** Calendar-day proxy (16:00 UTC) → UTC instant of local midnight. */
export function dayStartUtc(day: Date, timeZone: string) {
  return zonedToUtc(ymdKey(day, timeZone), "00:00", timeZone);
}

/** Proxy date (16:00 UTC) for a "YYYY-MM-DD" key. */
export function dateFromYmd(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 16));
}

/** 0=Mon … 6=Sun for a proxy date. */
export function mondayIndex(day: Date) {
  const dow = day.getUTCDay();
  return dow === 0 ? 6 : dow - 1;
}

export function formatShortDay(date: Date, timeZone = "America/New_York") {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}

/** UTC offset (minutes) of a zone at an instant, e.g. -240 for EDT. */
export function tzOffsetMinutes(date: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(date)
    .find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!m) return 0;
  const v = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === "-" ? -v : v;
}

/** True when the clocks change between start and end (DST). */
export function crossesClockChange(start: string | Date, end: string | Date, timeZone: string): boolean {
  return tzOffsetMinutes(new Date(start), timeZone) !== tzOffsetMinutes(new Date(end), timeZone);
}
