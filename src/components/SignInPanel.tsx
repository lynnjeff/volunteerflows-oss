"use client";

import { EmailCodeSignIn } from "@/components/EmailCodeSignIn";
import { GoogleSignInButton } from "@/components/GoogleSignInButton";
import { CONSENT_CONTINUE } from "@/lib/consent";
import { ConsentText } from "@/components/ConsentText";

export function SignInPanel({
  nextPath = "/dashboard",
  sendLabel = "Send code",
  googleLabel = "Continue with Google",
  inviteToken,
  familyCode,
}: {
  nextPath?: string;
  sendLabel?: string;
  googleLabel?: string;
  inviteToken?: string;
  familyCode?: string;
}) {
  return (
    <div className="signin-panel">
      <EmailCodeSignIn nextPath={nextPath} sendLabel={sendLabel} inviteToken={inviteToken} familyCode={familyCode} />
      <p className="signin-or" role="separator">
        or
      </p>
      <GoogleSignInButton nextPath={nextPath} label={googleLabel} showConsent={false} />
      {inviteToken || familyCode ? (
        <p className="hint">First time here? Sign in with the emailed code first. After that, Google works too.</p>
      ) : null}
      <p className="legal-line">
        <ConsentText parts={CONSENT_CONTINUE} />
      </p>
    </div>
  );
}
