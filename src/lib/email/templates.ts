import type { Message } from "./send";
import { OPERATOR_ADDRESS, OPERATOR_NAME } from "@/lib/config";
import { googleShift, outlookShift, shiftHttps } from "@/lib/calendar/links";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const h2 = (n: unknown) => Number(n ?? 0).toFixed(2);
const famLabel = (f: string) => (/family$/i.test(String(f ?? "").trim()) ? String(f).trim() : `${String(f ?? "").trim()} family`);
/** Postal address shown at the bottom of every email (footer, own line, HTML and text). */
export const COMPANY_ADDRESS = `${OPERATOR_NAME}, ${OPERATOR_ADDRESS}`;
const plain = (s: unknown) => String(s ?? "").replace(/[\r\n]+/g, " ").slice(0, 200);

/** One-click unsubscribe (reminders + nudges only). Token is per family + school, made by the database. */
export function unsubUrl(origin: string, token?: string | null): string | null {
  return token && /^[0-9a-f]{128}$/i.test(token) ? `${origin}/unsubscribe?t=${token.toLowerCase()}` : null;
}
function unsubHeaders(url: string | null): Record<string, string> | undefined {
  return url ? { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : undefined;
}
function shell(school: string, inner: string, button: { label: string; href: string }, footer: string, unsub: string | null = null) {
  return `<!doctype html><html><body style="margin:0;background:#f4f5f2;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d2420">
<div style="max-width:480px;margin:0 auto;padding:24px 16px">
<div style="font-size:13px;color:#5b6660;margin-bottom:10px">${esc(school)} via VolunteerFlows</div>
<div style="background:#fff;border:1px solid #e1e4de;border-radius:14px;padding:20px">${inner}
<p style="margin:18px 0 4px"><a href="${esc(button.href)}" style="display:inline-block;background:#2f7d4f;color:#fff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:10px">${esc(button.label)}</a></p>
</div>
<p style="font-size:12px;color:#7a847e;margin-top:14px">${esc(footer)}${unsub ? ` <a href="${esc(unsub)}" style="color:#7a847e">Unsubscribe</a>` : ""}</p>
<p style="font-size:12px;color:#7a847e;margin:4px 0 0">${esc(COMPANY_ADDRESS)}</p></div></body></html>`;
}

export type ShiftDue = { recipient: string; school: string; first_name: string; role: string; start: string; end: string; day: string; location?: string | null; event_id: string; unsub_token?: string | null };
export function shiftReminder(d: ShiftDue, origin: string): Message {
  const subject = `Tomorrow: ${plain(d.role)} at ${d.start}`;
  const where = `${d.day}${d.location ? ` · ${d.location}` : ""}`;
  const href = `${origin}/dashboard`;
  const u = unsubUrl(origin, d.unsub_token);
  const inner = `<p style="margin:0 0 12px">Hi ${esc(d.first_name)},</p><p style="margin:0 0 14px">You're signed up to volunteer tomorrow.</p>
<div style="border:1px solid #e1e4de;border-radius:10px;padding:12px 14px"><div style="font-weight:600">${esc(d.role)}</div><div style="font-size:28px;font-weight:700;margin:6px 0">${esc(d.start)} – ${esc(d.end)}</div><div style="color:#5b6660">${esc(where)}</div></div>`;
  return {
    to: d.recipient, fromName: `${d.school} via VolunteerFlows`, subject,
    html: shell(d.school, inner, { label: "View shift", href }, `You get this because you signed up for a shift at ${d.school}.`, u), headers: unsubHeaders(u),
    text: `Hi ${plain(d.first_name)},\n\nYou're signed up to volunteer tomorrow.\n\n${plain(d.role)}\n${d.start} – ${d.end}\n${plain(where)}\n\nView shift: ${href}\n\n${plain(d.school)} via VolunteerFlows${u ? `\nUnsubscribe: ${u}` : ""}\n${COMPANY_ADDRESS}`,
  };
}

export type NudgeDue = { recipient: string; school: string; first_name: string; family: string; done: number; goal: number; expected: number; open_shifts: number; unsub_token?: string | null };
export function behindNudge(d: NudgeDue, origin: string): Message {
  const subject = "You're a little behind on volunteer hours";
  const href = `${origin}/dashboard`;
  const fam = famLabel(d.family);
  const u = unsubUrl(origin, d.unsub_token);
  const open = Number(d.open_shifts ?? 0);
  const line = `The ${fam} has ${h2(d.done)} h of ${h2(d.goal)} h so far. Families are usually near ${h2(d.expected)} h by now.${open > 0 ? ` There ${open === 1 ? "is 1 open shift" : `are ${open} open shifts`} this month.` : ""}`;
  const inner = `<p style="margin:0 0 12px">Hi ${esc(d.first_name)},</p><p style="margin:0">${esc(line).replace(`has ${h2(d.done)} h`, `has <b>${h2(d.done)} h</b>`)}</p>`;
  return {
    to: d.recipient, fromName: `${d.school} via VolunteerFlows`, subject,
    html: shell(d.school, inner, { label: "Find a shift", href }, `${d.school} sends this monthly to families below the expected pace.`, u), headers: unsubHeaders(u),
    text: `Hi ${plain(d.first_name)},\n\n${line}\n\nFind a shift: ${href}\n\n${plain(d.school)} via VolunteerFlows${u ? `\nUnsubscribe: ${u}` : ""}\n${COMPANY_ADDRESS}`,
  };
}

export type InviteDue = { recipient: string; school: string; first_name: string; family: string };
export function inviteEmail(d: InviteDue, origin: string): Message {
  const subject = `You're invited to join ${plain(d.school)} on VolunteerFlows`;
  const href = `${origin}/login`;
  const inner = `<p style="margin:0 0 12px">Hi ${esc(d.first_name)},</p><p style="margin:0 0 10px">${esc(d.school)} added the ${esc(famLabel(d.family))} to VolunteerFlows, where you sign up for volunteer shifts and track your family's hours.</p>
<p style="margin:0">To join, sign in with this email address (${esc(d.recipient)}). We will email you a 6-digit code. You can also continue with Google, using the same address.</p>`;
  return {
    to: d.recipient, fromName: `${d.school} via VolunteerFlows`, subject,
    html: shell(d.school, inner, { label: `Join ${d.school}`, href }, `You get this because ${d.school} invited this email address.`),
    text: `Hi ${plain(d.first_name)},\n\n${plain(d.school)} added the ${plain(famLabel(d.family))} to VolunteerFlows.\nTo join, sign in with this email address (${d.recipient}). We will email you a 6-digit code. You can also continue with Google, using the same address.\n\nJoin: ${href}\n\n${plain(d.school)} via VolunteerFlows\n${COMPANY_ADDRESS}`,
  };
}

export type SignupConfirmDue = {
  recipient: string; school: string; first_name: string; role: string; start: string; end: string; day: string; location?: string | null;
  start_at: string; end_at: string; signup_id: string; unsub_token?: string | null; feed_token?: string | null; shift_sig?: string | null;
};
const timeHtml = (t: string) => {
  const m = /^(.*?)\s*(AM|PM)$/i.exec(String(t ?? "").trim());
  return m ? `${esc(m[1])}<span style="font-size:.5em;font-weight:500;opacity:.6;margin:0 .14em 0 .14em">${esc(m[2])}</span>` : esc(t);
};
/** Sent right after a shift signup: the shift, Add to Calendar buttons for this shift, and a link for all shifts. */
export function signupConfirmation(d: SignupConfirmDue, origin: string): Message {
  const subject = `You\u2019re signed up: ${plain(d.role)}, ${plain(d.day).replace(",", "")}`;
  const where = `${d.day}${d.location ? ` \u00b7 ${d.location}` : ""}`;
  const u = unsubUrl(origin, d.unsub_token);
  const facts = { role: d.role, school: d.school, start_at: d.start_at, end_at: d.end_at, location: d.location };
  const btns: { label: string; href: string }[] = [];
  if (d.shift_sig) btns.push({ label: "Apple Calendar", href: shiftHttps(origin, d.signup_id, d.shift_sig) });
  btns.push({ label: "Google Calendar", href: googleShift(facts) }, { label: "Outlook", href: outlookShift(facts) });
  // "All my shifts" goes to the Hours page with the Add to Calendar sheet open (signed-in; login returns here).
  const all = `${origin}/dashboard?calendar=1`;
  const btnStyle = "display:block;text-align:center;background:#2f7d4f;color:#fff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:10px;margin:0 0 8px";
  const inner = `<p style="margin:0 0 12px">Hi ${esc(d.first_name)},</p><p style="margin:0 0 14px">You\u2019re signed up to volunteer.</p>
<div style="border:1px solid #e1e4de;border-radius:10px;padding:12px 14px"><div style="font-weight:600">${esc(d.role)}</div><div style="font-size:28px;font-weight:700;margin:6px 0;letter-spacing:-.02em;white-space:nowrap">${timeHtml(d.start)}\u2013${timeHtml(d.end)}</div><div style="color:#5b6660">${esc(where)}</div></div>
<div style="font-weight:650;margin:18px 0 10px">Add to Calendar</div>
${btns.map((b) => `<a href="${esc(b.href)}" style="${btnStyle}">${esc(b.label)}</a>`).join("\n")}
<div style="margin-top:14px"><a href="${esc(all)}" style="color:#2f7d4f;font-weight:600;text-decoration:underline">Add all my shifts to Calendar</a></div>`;
  const footer = `You get this because you signed up for a shift at ${d.school}.`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f2;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d2420;font-size:15px;line-height:22px">
<div style="max-width:600px;margin:0 auto;padding:24px 16px">
<div style="font-size:13px;color:#5b6660;margin-bottom:10px">${esc(d.school)} via VolunteerFlows</div>
<div style="background:#fff;border:1px solid #e1e4de;border-radius:14px;padding:20px">${inner}</div>
<p style="font-size:12px;color:#7a847e;margin-top:14px">${esc(footer)}${u ? ` <a href="${esc(u)}" style="color:#7a847e">Unsubscribe</a>` : ""}</p>
<p style="font-size:12px;color:#7a847e;margin:4px 0 0">${esc(COMPANY_ADDRESS)}</p></div></body></html>`;
  const text = `Hi ${plain(d.first_name)},\n\nYou\u2019re signed up to volunteer.\n\n${plain(d.role)}\n${d.start} \u2013 ${d.end}\n${plain(where)}\n\nAdd to Calendar\n${btns.map((b) => `${b.label}: ${b.href}`).join("\n")}\n\nAdd all my shifts to Calendar: ${all}\n\n${plain(d.school)} via VolunteerFlows${u ? `\nUnsubscribe: ${u}` : ""}\n${COMPANY_ADDRESS}`;
  return { to: d.recipient, fromName: `${d.school} via VolunteerFlows`, subject, html, text, headers: unsubHeaders(u) };
}
