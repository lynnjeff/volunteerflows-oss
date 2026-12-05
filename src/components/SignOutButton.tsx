"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function SignOutButton() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function signOut() {
    setBusy(true); setErr(null);
    try {
      await createClient().auth.signOut({ scope: "local" }).catch(() => undefined);
      const r = await fetch("/auth/signout", { method: "POST", credentials: "same-origin", cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      // Drop cached signed-in pages so the offline fallback can't show them after sign-out.
      if ("caches" in window) {
        await caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).catch(() => undefined);
      }
      // Same-origin navigation stays inside the installed PWA window.
      window.location.replace("/login");
    } catch {
      setBusy(false);
      setErr("Couldn't sign out. Check your connection and try again.");
    }
  }
  return (
    <section className="profile-section">
      <h2>Account</h2>
      <button type="button" className="btn btn-secondary" onClick={signOut} disabled={busy} aria-busy={busy}>
        {busy ? "Signing out…" : "Sign out"}
      </button>
      {err ? <div className="profile-msg err" role="alert" style={{ marginTop: 12 }}>{err}</div> : null}
    </section>
  );
}
