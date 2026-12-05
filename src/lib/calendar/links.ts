/** Where the Add to Calendar buttons point. Pure string building; the secrets come in as arguments. */
const enc = encodeURIComponent;

export type ShiftFacts = { role: string; school: string; start_at: string; end_at: string; location?: string | null };

const compact = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d+/, "");
const titleOf = (f: ShiftFacts) => `${f.role} · ${f.school}`;
const noteOf = (f: ShiftFacts) => `Volunteer shift at ${f.school}.`;

export const feedHttps = (origin: string, token: string) => `${origin}/cal/${token}.ics`;
export const feedWebcal = (origin: string, token: string) => feedHttps(origin, token).replace(/^https?:/i, "webcal:");
export const shiftHttps = (origin: string, id: string, sig: string) => `${origin}/cal/shift/${id}/${sig}.ics`;

export function googleShift(f: ShiftFacts): string {
  const q = `action=TEMPLATE&text=${enc(titleOf(f))}&dates=${compact(f.start_at)}/${compact(f.end_at)}&details=${enc(noteOf(f))}${f.location ? `&location=${enc(f.location)}` : ""}`;
  return `https://calendar.google.com/calendar/render?${q}`;
}
export function outlookShift(f: ShiftFacts): string {
  const q = `path=${enc("/calendar/action/compose")}&rru=addevent&subject=${enc(titleOf(f))}&startdt=${enc(f.start_at)}&enddt=${enc(f.end_at)}&body=${enc(noteOf(f))}${f.location ? `&location=${enc(f.location)}` : ""}`;
  return `https://outlook.live.com/calendar/0/deeplink/compose?${q}`;
}
export const googleFeed = (origin: string, token: string) => `https://calendar.google.com/calendar/r?cid=${enc(feedWebcal(origin, token))}`;
export const outlookFeed = (origin: string, token: string, name: string) =>
  `https://outlook.live.com/calendar/0/addfromweb?url=${enc(feedHttps(origin, token))}&name=${enc(name)}`;
