import { redirect } from "next/navigation";
import { LegalFooter } from "@/components/LegalFooter";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function JoinPage() {
  // M4: a signed-in parent whose exact email (Google, or an emailed code) was imported by a school joins that family here.
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) {
    const { data } = await supabase.rpc("claim_email_invites");
    if (((data ?? {}) as { claimed?: number }).claimed) redirect("/");
  }
  return (
    <div className="app-frame no-tabs">
      <header className="appbar"><span className="school">Join a school</span></header>
      <main id="main" className="content login-pad" tabIndex={-1}>
        <h1 className="reg-h">Join by invite only</h1>
        <p className="reg-sub">Schools add families with a private invite link, so only their own families can sign up.</p>
        <div className="card join-card">
          <b>Need an invite?</b>
          <p className="join-note">Ask your school&apos;s PTO or volunteer coordinator to send you the link. Opening it adds the school to your account. You&apos;ll keep your other schools.</p>
        </div>
        {/* Mockup 01 shows this button but not what it opens; reported as an open question. */}
        <button type="button" className="btn btn-secondary join-have" disabled aria-disabled="true">I have an invite link</button>
        <LegalFooter />
      </main>
    </div>
  );
}
