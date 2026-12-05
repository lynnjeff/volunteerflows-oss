import { redirect } from "next/navigation";
import { getMembership, getSessionUser } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";
import { RegistrationForm } from "@/components/RegistrationForm";
import { PoweredByCredit } from "@/components/PoweredByCredit";
import { maskEmail } from "@/lib/signin-code";

export default async function RegisterPage() {
  const { user } = await getSessionUser();
  if (!user) redirect("/login?next=/register");

  const membership = await getMembership();
  if (!membership) redirect("/login?need=invite");
  if (membership.user.registration_complete) redirect("/");

  const defaultName =
    membership.user.full_name ||
    (user.user_metadata?.full_name as string | undefined) ||
    (user.user_metadata?.name as string | undefined) ||
    "";

  const supabase = await createClient();
  const { data: famRow } = await supabase.rpc("my_family");
  const famId = (famRow as { id?: string } | null)?.id ?? "00000000-0000-0000-0000-000000000000";
  const { data: kidRows } = await supabase.from("children").select("first_name").eq("family_id", famId).order("first_name");
  const familyKids = ((kidRows ?? []) as { first_name: string }[]).map((k) => k.first_name);

  return (
    <div className="app-frame no-tabs">
      <header className="appbar">
        <span className="school">{membership.org?.name ?? "VolunteerFlows"}</span>
      </header>
      <main id="main" className="content" tabIndex={-1}>
        <RegistrationForm
          email={maskEmail(membership.user.email || user.email || "")}
          defaultName={defaultName}
          familyKids={familyKids}
          orgName={membership.org?.name ?? ""}
        />
      </main>
      <PoweredByCredit />
    </div>
  );
}
