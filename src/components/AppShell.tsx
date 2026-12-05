import { TabBar } from "@/components/TabBar";
import { PoweredByCredit } from "@/components/PoweredByCredit";
import { OrgSwitcher } from "@/components/OrgSwitcher";
import { createClient } from "@/lib/supabase/server";
import type { Membership } from "@/lib/types";

function initials(name: string | null | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return (first + last).toUpperCase();
}

export async function AppShell({
  schoolName,
  children,
  showTabs = true,
  isAdmin = false,
}: {
  schoolName?: string | null;
  children: React.ReactNode;
  showTabs?: boolean;
  /** Must come from the server-side app_users.role lookup. */
  isAdmin?: boolean;
}) {
  const supabase = await createClient();
  const [{ data: list }, { data: me }] = await Promise.all([
    supabase.rpc("my_memberships"),
    supabase.from("app_users").select("full_name").maybeSingle(),
  ]);
  const memberships = (Array.isArray(list) ? list : []) as Membership[];
  const label = schoolName ?? "VolunteerFlows";
  const ini = initials((me as { full_name?: string | null } | null)?.full_name);

  return (
    <div className={`app-frame${showTabs ? "" : " no-tabs"}`}>
      <header className="appbar">
        {memberships.length > 1 ? (
          <OrgSwitcher label={label} memberships={memberships} />
        ) : (
          <span className="school">{label}</span>
        )}
        {ini ? <span className="appbar-ini" aria-hidden="true">{ini}</span> : null}
      </header>
      <main id="main" className="content" tabIndex={-1}>{children}</main>
      <PoweredByCredit />
      {showTabs ? <TabBar isAdmin={isAdmin} /> : null}
    </div>
  );
}
