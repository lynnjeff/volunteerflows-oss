"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/safe-next";
import { CONSENT_CONTINUE } from "@/lib/consent";
import { ConsentText } from "@/components/ConsentText";

export function GoogleSignInButton({
  nextPath = "/dashboard",
  label = "Continue with Google",
  showConsent = true,
}: {
  nextPath?: string;
  label?: string;
  showConsent?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function signIn() {
    setError(null);
    setPending(true);
    const supabase = createClient();
    const origin = window.location.origin;
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(safeNextPath(nextPath, { allowOwnInvite: true }))}`,
      },
    });
    if (oauthError) {
      setError(
        oauthError.message.includes("provider")
          ? "Google sign-in is not configured yet in Supabase Auth. Add the Google OAuth client ID and secret, then try again."
          : oauthError.message,
      );
      setPending(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        className={showConsent ? "btn btn-primary" : "btn btn-secondary"}
        onClick={signIn}
        disabled={pending}
      >
        {pending ? "Opening Google…" : label}
      </button>
      {showConsent ? (
        <p className="legal-line">
          <ConsentText parts={CONSENT_CONTINUE} />
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
