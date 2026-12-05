"use client";

import { useState } from "react";

export function FamilyInvite({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
    if (nav.share) {
      try { await nav.share({ title: "Join our family on VolunteerFlows", url }); return; } catch { /* fall back to copy */ }
    }
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); }
  }
  return (
    <div className="fam-invite">
      <input readOnly value={url} aria-label="Family invite link" className="input-el" onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn btn-primary" onClick={share}>{copied ? "Link copied" : "Share invite link"}</button>
    </div>
  );
}
