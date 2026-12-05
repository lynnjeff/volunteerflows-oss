import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { ORG_COOKIE } from "@/lib/org-cookie";

export const dynamic = "force-dynamic";

/** Clears the server-side Supabase session cookies and the current-school cookie. Same-origin POST only. */
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return new NextResponse(null, { status: 403 });
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  // The current-school choice belongs to the person who signed in, not to the browser.
  (await cookies()).delete(ORG_COOKIE);
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
