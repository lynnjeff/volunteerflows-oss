import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { CalendarHome } from "@/components/CalendarHome";
import { getMembership } from "@/lib/membership";
import { FamilyRing } from "@/components/FamilyRing";
import { getFamilyProgress } from "@/lib/family-progress";
import { headers } from "next/headers";
import { siteOrigin } from "@/lib/site-url";

export default async function HomePage() {
  const membership = await getMembership();
  if (!membership) redirect("/login");
  if (!membership.user.registration_complete) redirect("/register");

  const progress = await getFamilyProgress(membership);

  return (
    <AppShell schoolName={membership.org?.name} isAdmin={membership.user.role === "admin"}>
      <FamilyRing p={progress} />
      <CalendarHome
        timeZone={membership.org?.timezone ?? "America/New_York"}
        orgId={membership.user.org_id}
        appUserId={membership.user.id}
        origin={siteOrigin(await headers())}
        schoolName={membership.org?.name ?? "VolunteerFlows"}
      />
    </AppShell>
  );
}
