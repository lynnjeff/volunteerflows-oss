"use client";

import { useRouter } from "next/navigation";

/** Back to where the reader came from; opened in a new tab (no history) it goes to the home screen. */
export function BackLink() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="legal-back"
      onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
      Back
    </button>
  );
}
