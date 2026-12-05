import Link from "next/link";
import { PoweredByCredit } from "@/components/PoweredByCredit";

export default function NotFound() {
  return (
    <main id="main" className="content status-page" tabIndex={-1}>
      <h1 className="page-title">Page not found</h1>
      <p className="hint">That link doesn&apos;t go anywhere — it may be old, or the event was removed.</p>
      <Link className="btn btn-primary" href="/">Back to the calendar</Link>
      <PoweredByCredit />
    </main>
  );
}
