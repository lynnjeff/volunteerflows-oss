import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * One-click unsubscribe for shift reminders + behind-on-hours nudges (never invites).
 * GET  → minimal confirmation page (no change; link scanners can't unsubscribe anyone).
 * POST → unsubscribes (RFC 8058 one-click from the mail client, or the page's button). Repeats are fine.
 * The token is checked in the database (HMAC per family + school); a bad token changes nothing.
 */
const anon = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const tokenOf = (v: unknown) => { const t = String(v ?? "").trim().toLowerCase(); return /^[0-9a-f]{128}$/.test(t) ? t : null; };
type R = { ok: boolean; school?: string; already?: boolean };

function page(title: string, body: string, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>
<body style="margin:0;background:#f4f5f2;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d2420">
<main style="max-width:420px;margin:48px auto;padding:0 16px"><div style="background:#fff;border:1px solid #e1e4de;border-radius:14px;padding:22px">
<h1 style="font-size:20px;margin:0 0 10px">${esc(title)}</h1>${body}</div>
<p style="font-size:12px;color:#7a847e;margin-top:12px">VolunteerFlows</p></main></body></html>`;
  return new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
const invalid = () => page("Link not valid", `<p style="margin:0">This unsubscribe link isn't valid. Nothing was changed.</p>`, 400);

export async function GET(req: NextRequest) {
  const t = tokenOf(req.nextUrl.searchParams.get("t"));
  if (!t) return invalid();
  const { data, error } = await anon().rpc("email_unsubscribe_peek", { p_token: t });
  const r = (data ?? { ok: false }) as R;
  if (error || !r.ok) return invalid();
  if (r.already) return page("You're unsubscribed", `<p style="margin:0">Your family no longer gets shift reminders or hours reminders from ${esc(r.school)}. This also covers signup confirmations.</p>`);
  return page("Unsubscribe?", `<p style="margin:0 0 14px">Stop shift reminders and hours reminders from ${esc(r.school)} for your family? This also covers signup confirmations. School invites aren't affected.</p>
<form method="post" action="/unsubscribe?t=${esc(t)}"><button type="submit" style="background:#2f7d4f;color:#fff;border:0;font-weight:600;padding:10px 18px;border-radius:10px;font-size:15px;cursor:pointer">Unsubscribe</button></form>`);
}

export async function POST(req: NextRequest) {
  let raw: unknown = req.nextUrl.searchParams.get("t");
  let oneClick = false;
  try {
    const form = await req.formData();
    if (!raw) raw = form.get("t");
    oneClick = form.get("List-Unsubscribe") === "One-Click";
  } catch { /* no body */ }
  const t = tokenOf(raw);
  const wantsHtml = (req.headers.get("accept") ?? "").includes("text/html");
  if (!t) return wantsHtml ? invalid() : NextResponse.json({ ok: false }, { status: 400 });
  const { data, error } = await anon().rpc("email_unsubscribe", { p_token: t, p_one_click: oneClick });
  const r = (data ?? { ok: false }) as R;
  if (error || !r.ok) return wantsHtml ? invalid() : NextResponse.json({ ok: false }, { status: 400 });
  if (!wantsHtml) return NextResponse.json({ ok: true, already: !!r.already });
  return page("You're unsubscribed", `<p style="margin:0">Your family won't get shift reminders or hours reminders from ${esc(r.school)} anymore. This also covers signup confirmations.</p>`);
}
