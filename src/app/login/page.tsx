import Link from "next/link";
import { SignInPanel } from "@/components/SignInPanel";
import { LegalFooter } from "@/components/LegalFooter";
import { InstallPrompt } from "@/components/InstallPrompt";
import { safeNextPath } from "@/lib/safe-next";
import { selfServeSignupEnabled } from "@/lib/self-serve";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; need?: string; error?: string }>;
}) {
  const params = await searchParams;
  const nextPath = safeNextPath(params.next, { blockStart: !selfServeSignupEnabled() });
  const needInvite = params.need === "invite";

  return (
    <div className="app-frame no-tabs">
      <header className="appbar">
        <span className="school">VolunteerFlows</span>
      </header>
      <main id="main" className="content login-pad" tabIndex={-1}>
        <h1 className="reg-h">Sign in</h1>
        <p className="reg-sub">
          We&apos;ll email you a 6-digit code. No passwords. Google is optional.
        </p>
        <p className="reg-sub login-invite">
          {selfServeSignupEnabled()
            ? "To join a school, ask your volunteer coordinator for an invite link and open it on this device. If you're setting up a new school, you can create it after you sign in."
            : "VolunteerFlows is invite-only. Ask your school’s volunteer coordinator for an invite link, then open it on this device."}
        </p>
        {needInvite ? (
          <p className="notice">
            You’re signed in, but not on a school yet. Open the invite link from your school’s email or packet
            {selfServeSignupEnabled() ? (
              <>
                , or <Link href="/start">create a new school</Link>.
              </>
            ) : (
              "."
            )}
          </p>
        ) : null}
        {params.error ? (
          <p className="form-error" role="alert">
            {params.error}
          </p>
        ) : null}
        <SignInPanel nextPath={nextPath} />
        <InstallPrompt variant="inline" />
        <LegalFooter />
      </main>
    </div>
  );
}
