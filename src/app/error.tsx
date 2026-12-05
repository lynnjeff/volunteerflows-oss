"use client";

import Link from "next/link";
import { PoweredByCredit } from "@/components/PoweredByCredit";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="content status-page" tabIndex={-1}>
      <h1 className="page-title">Something went wrong</h1>
      <p className="hint">We couldn&apos;t load this page. Check your connection and try again.</p>
      <button type="button" className="btn btn-primary" onClick={() => reset()}>Try again</button>
      <Link className="btn btn-text" href="/">Back to the calendar</Link>
      <PoweredByCredit />
    </main>
  );
}
