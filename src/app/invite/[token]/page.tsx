import { createClient } from "@/lib/supabase/server";
import { LegalFooter } from "@/components/LegalFooter";
import { InviteRedeem } from "@/components/InviteRedeem";
import { maskEmail } from "@/lib/signin-code";
import { InstallPrompt } from "@/components/InstallPrompt";

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: peek } = await supabase.rpc("peek_invite", { p_token: token });
  const row = Array.isArray(peek) ? peek[0] : peek;
  const valid = Boolean(row?.valid);
  const orgName = valid ? (row?.org_name as string) : null;
  const role = valid ? (row?.role as string) : null;

  return (
    <div className="app-frame no-tabs">
      <header className="appbar">
        <span className="school">{orgName ?? "VolunteerFlows"}</span>
      </header>
      <main id="main" className="content login-pad" tabIndex={-1}>
        <InviteRedeem
          token={token}
          orgName={orgName}
          role={role}
          signedIn={Boolean(user)}
          email={maskEmail(user?.email)}
        />
        <InstallPrompt variant="inline" />
        <LegalFooter />
      </main>
    </div>
  );
}
