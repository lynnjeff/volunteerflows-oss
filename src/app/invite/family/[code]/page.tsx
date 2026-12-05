import { createClient } from "@/lib/supabase/server";
import { LegalFooter } from "@/components/LegalFooter";
import { FamilyJoin } from "@/components/FamilyJoin";
import { maskEmail } from "@/lib/signin-code";

export const dynamic = "force-dynamic";

export default async function FamilyInvitePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  type Peek = { family_name?: string; org_name?: string; is_member?: boolean };
  let peek: Peek | null = null;
  if (user) {
    const { data } = await supabase.rpc("peek_family_invite", { p_code: code });
    peek = (data ?? null) as Peek | null;
  }
  return (
    <div className="app-frame no-tabs">
      <header className="appbar"><span className="school">{(peek as Peek | null)?.org_name ?? "VolunteerFlows"}</span></header>
      <main id="main" className="content login-pad" tabIndex={-1}>
        <FamilyJoin code={code} familyName={(peek as Peek | null)?.family_name ?? null} orgName={(peek as Peek | null)?.org_name ?? null}
          signedIn={Boolean(user)} email={maskEmail(user?.email)} isMember={Boolean((peek as Peek | null)?.is_member)} />
        <LegalFooter />
      </main>
    </div>
  );
}
