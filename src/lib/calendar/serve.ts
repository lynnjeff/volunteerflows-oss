import { NextResponse, type NextRequest } from "next/server";

/** Same answer for every failure (unknown, malformed, wrong signature, rate-limited, database error). */
export function notFound(): NextResponse {
  return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store, private", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" } });
}

export function icsResponse(body: string, filename: string): NextResponse {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `inline; filename="${filename}"`,
      "cache-control": "no-store, private, max-age=0",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    },
  });
}

/** The visitor's address as Vercel reports it. Only used to rate-limit failures; never stored with a secret. */
export function clientIp(req: NextRequest): string {
  const real = req.headers.get("x-real-ip");
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0];
  return (real ?? fwd ?? "").trim().slice(0, 64);
}
