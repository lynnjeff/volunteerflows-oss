"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

const LINKS: { key: string; href: string; label: string }[] = [
  { key: "overview", href: "/admin", label: "Overview" },
  { key: "events", href: "/admin/events", label: "Events" },
  { key: "volunteers", href: "/admin/volunteers", label: "Volunteers" },
  { key: "families", href: "/admin/families", label: "Families" },
  { key: "hours", href: "/admin/hours", label: "Hours to review" },
  { key: "reports", href: "/admin/reports", label: "Reports" },
  { key: "invite", href: "/admin/invite", label: "Invite" },
  { key: "owed", href: "/admin/owed", label: "Amounts owed" },
  { key: "settings", href: "/admin/settings", label: "Settings" },
];

/** Admin section links. On a phone this row scrolls sideways; the current section is brought into view. */
export function AdminNav({ active }: { active: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>("a.on");
    if (!el || !ref.current) return;
    const nav = ref.current;
    nav.scrollLeft = Math.max(0, el.offsetLeft - (nav.clientWidth - el.offsetWidth) / 2);
  }, [active]);
  return (
    <nav ref={ref} aria-label="Admin sections">
      {LINKS.map((l) => (
        <Link key={l.key} href={l.href} className={active === l.key ? "on" : ""} aria-current={active === l.key ? "page" : undefined}>{l.label}</Link>
      ))}
      <Link href="/">Parent view</Link>
    </nav>
  );
}
