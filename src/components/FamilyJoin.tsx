"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { joinFamilyAction } from "@/app/actions/family";
import { SignInPanel } from "@/components/SignInPanel";
import { CONSENT_JOIN, CONSENT_VERSION, consentJoin } from "@/lib/consent";
import { ConsentCheckbox } from "@/components/ConsentCheckbox";
import { ConsentText } from "@/components/ConsentText";
import { maskEmail } from "@/lib/signin-code";

export function FamilyJoin({ code, familyName, orgName, signedIn, email, isMember }: {
  code: string; familyName: string | null; orgName: string | null; signedIn: boolean; email?: string | null; isMember: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [agreed, setAgreed] = useState(false);
  const join = () => {
    if (!agreed) return;
    setError(null);
    start(async () => { const r = await joinFamilyAction(code, CONSENT_VERSION); if (r?.error) setError(r.error); });
  };
  return (
    <div>
      <h1 className="reg-h">Join your family</h1>
      <p className="reg-sub">
        {!signedIn
          ? "Sign in with your email (we'll send a 6-digit code) to join your family's volunteer account. Your hours will count toward one shared goal."
          : familyName
            ? `Join the ${familyName}${orgName ? ` at ${orgName}` : ""}. You'll share children and one hours goal.`
            : "This family link is invalid or was replaced."}
      </p>
      {!signedIn ? (
        <SignInPanel nextPath={`/invite/family/${code}`} familyCode={code} sendLabel="Send code to join" googleLabel="Continue with Google to join" />
      ) : !familyName ? (
        <p className="form-error" role="alert">Ask a family member for a fresh link (Profile → Family).</p>
      ) : isMember ? (
        <Link className="btn btn-primary" href="/">You&apos;re already in this family. Go to your hours</Link>
      ) : (
        <>
          <div className="google-row"><span>Signed in as <b>{maskEmail(email)}</b></span></div>
          <ConsentCheckbox checked={agreed} onChange={setAgreed}>
            <ConsentText parts={consentJoin({ family: familyName ?? "", school: orgName ?? "" })} />
          </ConsentCheckbox>
          <p className="legal-line"><ConsentText parts={CONSENT_JOIN} /></p>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <button type="button" className={`btn btn-primary${agreed ? "" : " legal-off"}`} onClick={join} disabled={pending || !agreed}>{pending ? "Joining…" : "Join family"}</button>
          <p className="hint">If you already logged hours on your own, they move with you only if you were the only adult on your account.</p>
        </>
      )}
    </div>
  );
}
