/** Pure week-view stepping logic (ymd strings, no time zones). */

function shift(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days, 12));
  return t.toISOString().slice(0, 10);
}

/** Monday (ymd) of the week containing `ymd`. */
export function mondayOf(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
  return shift(ymd, -(dow === 0 ? 6 : dow - 1));
}

export function addWeeks(mondayYmd: string, n: number): string {
  return shift(mondayYmd, 7 * n);
}

/** Visible days of a week: Mon–Fri always, plus Sat/Sun only when they have slots. Never depends on the selection. */
export function visibleDays(mondayYmd: string, daysWithSlots: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < 7; i++) {
    const k = shift(mondayYmd, i);
    if (i < 5 || daysWithSlots.has(k)) out.push(k);
  }
  return out;
}

/**
 * Next/previous visible day. Returns { day } when it stays in this week, or
 * { crossTo } (the neighbour week's Monday) when the caller must load that
 * week and then pick edgeOf(visible, dir).
 */
export function stepWithinWeek(selected: string, dir: -1 | 1, visible: string[]): { day: string } | { crossTo: string } {
  const cand = dir === 1 ? visible.filter((k) => k > selected) : visible.filter((k) => k < selected).reverse();
  if (cand.length) return { day: cand[0] };
  return { crossTo: addWeeks(mondayOf(selected), dir) };
}

/** Landing day after crossing: the last visible day going back, the first going forward. */
export function edgeOf(visible: string[], dir: -1 | 1): string {
  return dir === 1 ? visible[0] : visible[visible.length - 1];
}
