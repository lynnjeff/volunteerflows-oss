"use client";

import { useState, useTransition } from "react";
import { redeemInviteAction } from "@/app/actions/invite";
import { SignInPanel } from "@/components/SignInPanel";
import { maskEmail } from "@/lib/signin-code";

export function InviteRedeem({
  token,
  orgName,
  role,
  signedIn,
  email,
}: {
  token: string;
  orgName: string | null;
  role: string | null;
  signedIn: boolean;
  email?: string | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function join() {
    setError(null);
    startTransition(async () => {
      const result = await redeemInviteAction(token);
      if (result?.error) setError(result.error);
    });
  }

  return (
    <div>
      <h1 className="reg-h">You’re invited</h1>
      <p className="reg-sub">
        {orgName
          ? `Join ${orgName} as a ${role === "admin" ? "volunteer admin" : "parent volunteer"}.`
          : "This invite link is invalid or was revoked."}
      </p>

      {!orgName ? (
        <p className="form-error" role="alert">
          Ask the school for a fresh invite link.
        </p>
      ) : signedIn ? (
        <>
          <div className="google-row">
            <span>
              Signed in as <b>{maskEmail(email)}</b>
            </span>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={join}
            disabled={pending}
          >
            {pending ? "Joining…" : "Join and continue"}
          </button>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </>
      ) : (
        <SignInPanel
          nextPath={`/invite/${token}`}
          inviteToken={token}
          sendLabel="Send code to join"
          googleLabel="Continue with Google to join"
        />
      )}
    </div>
  );
}
