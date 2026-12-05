import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { FamilyImport } from "@/components/FamilyImport";

export const dynamic = "force-dynamic";

export default async function FamilyImportPage() {
  const { supabase, org, user } = await requireAdmin();
  const { data: es } = org ? await supabase.rpc("email_settings") : { data: null };
  const emailInvites = !!(es as { invite?: boolean } | null)?.invite;
  const school = org?.name ?? "VolunteerFlows";
  return (
    <AdminShell school={school} me={user.full_name ?? user.email} active="families">
      <div className="crumbs"><Link href="/admin/families">Families</Link> <span>/</span> Import</div>
      <h1 className="sr-only">Family CSV import</h1>
      <FamilyImport school={school} emailInvites={emailInvites} />
    </AdminShell>
  );
}
