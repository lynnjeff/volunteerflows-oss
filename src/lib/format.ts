/** Hours: round to 2 decimals, drop a trailing zero in the 2nd place, keep ≥1 decimal. */
export function fmtHours(n: number | string | null | undefined): string {
  const v = Math.round(Number(n ?? 0) * 100) / 100;
  const s = v.toFixed(2);
  return s.endsWith("0") ? s.slice(0, -1) : s;
}

export function timeParts(iso: string | Date, timeZone: string) {
  const s = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
  const [t, ap] = s.split(/\s+/);
  return { t, ap: (ap ?? "").toUpperCase() };
}

export function timeText(iso: string | Date, timeZone: string) {
  const { t, ap } = timeParts(iso, timeZone);
  return `${t} ${ap}`;
}

export function rangeText(a: string, b: string, timeZone: string) {
  return `${timeText(a, timeZone)}–${timeText(b, timeZone)}`;
}

export function slotHours(a: string, b: string) {
  return Math.round(((+new Date(b) - +new Date(a)) / 3600000) * 100) / 100;
}

/** Local "HH:MM" (24h) in timeZone. */
export function hm24(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}
