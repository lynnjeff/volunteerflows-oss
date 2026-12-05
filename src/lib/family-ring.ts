/** Pure math/copy for the family ring + mini bar (design/family-ring.md). Unit-testable. */
export type FamilyProgress = {
  familyName: string | null;
  target: number | null; // org hour_target (null = no ring)
  carry: number;         // family carryover_hours
  goal: number | null;   // target + carry
  done: number;          // completed + manual hours (family)
  planned: number;       // signed_up, not yet completed (family)
};

export const RING_R = 44;
export const RING_C = 2 * Math.PI * RING_R; // 276.46

/** Up to 2 decimals, trailing zeros and dot dropped: 12, 6, 52.75, 0.5. */
export function heroNum(n: number): string {
  return String(Math.round(n * 100) / 100);
}

export function ringNumbers(p: { goal: number | null; done: number; planned: number }) {
  const done = Math.max(0, p.done);
  const planned = Math.max(0, p.planned);
  if (p.goal == null || p.goal <= 0) {
    return { hasGoal: false as const, goal: 0, done, planned, met: false, covered: false, doneFrac: 0, planFrac: 0, toGo: 0 };
  }
  const goal = p.goal;
  const met = done >= goal;
  const doneFrac = Math.min(done, goal) / goal;
  const planFrac = met ? 0 : Math.min(planned, goal - done) / goal; // capped at goal; overflow only in text
  const toGo = Math.max(0, goal - done - planned);
  const covered = !met && done + planned >= goal;
  return { hasGoal: true as const, goal, done, planned, met, covered, doneFrac, planFrac, toGo };
}

/** stroke-dasharray strings for a ring of radius r (spec §2): gap taken from the start of the blue. */
export function ringDash(r: number, doneFrac: number, planFrac: number, gap = 2.5) {
  const C = 2 * Math.PI * r;
  const d = doneFrac * C;
  const g = doneFrac > 0 && planFrac > 0 ? gap : 0;
  const pLen = Math.max(0, planFrac * C - g);
  const f = (x: number) => x.toFixed(2);
  return {
    C: f(C),
    done: d > 0 ? `${f(d)} ${f(C)}` : null,
    plan: pLen > 0 ? `0 ${f(d + g)} ${f(pLen)} ${f(C)}` : null,
  };
}

export function headline(n: ReturnType<typeof ringNumbers>): string {
  if (!n.hasGoal) return `${heroNum(n.done)} hours done`;
  if (n.met) return "Goal met";
  if (n.covered) return "Covered if you go";
  return `${heroNum(n.toGo)} to go of ${heroNum(n.goal)}`;
}

/** Ring SVG aria-label (spec §8). */
export function ringAria(name: string | null, n: ReturnType<typeof ringNumbers>): string {
  const who = name ?? "Your family";
  if (n.met) return `${who}: goal met, ${heroNum(n.done)} of ${heroNum(n.goal)} hours done, ${heroNum(n.planned)} more signed up.`;
  return `${who}: ${heroNum(n.done)} of ${heroNum(n.goal)} hours done, ${heroNum(n.planned)} more signed up, ${heroNum(n.toGo)} to go.`;
}

/** Mini bar aria-label (spec §9). */
export function miniAria(n: ReturnType<typeof ringNumbers>): string {
  if (!n.hasGoal) return `Family hours: ${heroNum(n.done)} done, ${heroNum(n.planned)} signed up. Show details`;
  if (n.met) return `Family hours: goal met, ${heroNum(n.done)} of ${heroNum(n.goal)} done, ${heroNum(n.planned)} signed up. Show details`;
  return `Family hours: ${heroNum(n.done)} of ${heroNum(n.goal)} done, ${heroNum(n.planned)} signed up. Show details`;
}

/** aria-label for the home ring card link (spec 17 §2). */
export function linkAria(n: ReturnType<typeof ringNumbers>): string {
  if (!n.hasGoal) return `Your family’s hours: ${heroNum(n.done)} done, ${heroNum(n.planned)} signed up. View hours`;
  if (n.met) return `Your family’s hours: goal met, ${heroNum(n.done)} of ${heroNum(n.goal)} done, ${heroNum(n.planned)} signed up. View hours`;
  return `Your family’s hours: ${heroNum(n.done)} of ${heroNum(n.goal)} done, ${heroNum(n.planned)} signed up. View hours`;
}

/** School year label (Aug–Jul), e.g. "2026–27". */
export function schoolYear(d = new Date()): string {
  const y = d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}–${String((y + 1) % 100).padStart(2, "0")}`;
}
