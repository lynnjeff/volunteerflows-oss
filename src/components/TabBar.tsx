"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function TabBar({ isAdmin = false }: { isAdmin?: boolean }) {
  const pathname = usePathname();
  const eventsOn = pathname === "/" || pathname.startsWith("/events");
  const hoursOn = pathname.startsWith("/dashboard");
  const profileOn = pathname.startsWith("/register") === false && pathname.startsWith("/profile");

  return (
    <nav className={`tabbar${isAdmin ? " tabs-4" : ""}`} aria-label="Main">
      <Link
        href="/"
        className={`tab${eventsOn ? " active" : ""}`}
        aria-current={eventsOn ? "page" : undefined}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
          <path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
        <span>Events</span>
      </Link>
      <Link
        href="/dashboard"
        className={`tab${hoursOn ? " active" : ""}`}
        aria-current={hoursOn ? "page" : undefined}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12.5" r="8.5" />
          <path d="M12 8v5l3 2" />
        </svg>
        <span>Hours</span>
      </Link>
      <Link
        href="/profile"
        className={`tab${profileOn ? " active" : ""}`}
        aria-current={profileOn ? "page" : undefined}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="8.5" r="4" />
          <path d="M4.5 20.5c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" />
        </svg>
        <span>Profile</span>
      </Link>
      {isAdmin ? (
        <Link href="/admin" className="tab" prefetch={false}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6L12 3z" />
            <path d="M9 12l2 2 4-4" />
          </svg>
          <span>Admin</span>
        </Link>
      ) : null}
    </nav>
  );
}
