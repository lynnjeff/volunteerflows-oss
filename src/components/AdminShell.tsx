import Link from "next/link";
import type { ReactNode } from "react";
import { PoweredByCredit } from "@/components/PoweredByCredit";

export function AdminShell({
  school,
  me,
  active,
  children,
}: {
  school: string;
  me: string;
  active: "overview" | "events" | "volunteers" | "families" | "reports" | "invite" | "owed" | "settings" | "hours";
  children: ReactNode;
}) {
  return (
    <div className="admin-shell">
      <div className="a-top">
        <Link href="/" className="back-parent" aria-label="Back to parent calendar">← Calendar</Link>
        <span className="school">{school}</span>
        <nav>
          <Link href="/admin" className={active === "overview" ? "on" : ""}>Overview</Link>
          <Link href="/admin/events" className={active === "events" ? "on" : ""}>Events</Link>
          <Link href="/admin/volunteers" className={active === "volunteers" ? "on" : ""}>Volunteers</Link>
          <Link href="/admin/families" className={active === "families" ? "on" : ""}>Families</Link>
          <Link href="/admin/hours" className={active === "hours" ? "on" : ""}>Hours to review</Link>
          <Link href="/admin/reports" className={active === "reports" ? "on" : ""}>Reports</Link>
          <Link href="/admin/invite" className={active === "invite" ? "on" : ""}>Invite</Link>
          <Link href="/admin/owed" className={active === "owed" ? "on" : ""}>Amounts owed</Link>
          <Link href="/admin/settings" className={active === "settings" ? "on" : ""}>Settings</Link>
          <Link href="/">Parent view</Link>
        </nav>
        <div className="me">
          <span>{me}</span>
          <span className="av">{me.slice(0, 1).toUpperCase()}</span>
        </div>
      </div>
      <main id="main" className="a-wrap" tabIndex={-1}>{children}</main>
      <PoweredByCredit />
    </div>
  );
}
