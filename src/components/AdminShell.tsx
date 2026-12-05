import Link from "next/link";
import type { ReactNode } from "react";
import { PoweredByCredit } from "@/components/PoweredByCredit";
import { AdminNav } from "@/components/AdminNav";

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
        <AdminNav active={active} />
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
