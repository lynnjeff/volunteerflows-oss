import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { NewEventForm } from "@/components/admin/NewEventForm";

export default async function NewEventPage() {
  const { org, user, tz } = await requireAdmin();
  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="events">
      <div className="crumbs"><Link href="/admin/events">Events</Link> <span>/</span> New</div>
      <div className="a-head"><div><h1>New event</h1><p className="meta">Times in {tz.replace("_", " ")}</p></div></div>
      <NewEventForm tz={tz} />
    </AdminShell>
  );
}
