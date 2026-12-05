import { requireAdmin } from "@/lib/admin";
import { ActionForm } from "@/components/ActionForm";
import { AdminShell } from "@/components/AdminShell";
import { SubmitButton } from "@/components/SubmitButton";
import { revokeInviteAction } from "@/app/actions/admin-people";
import { formatShortDay } from "@/lib/dates";
import { InviteCreator } from "./InviteCreator";

type I = { id: string; role: string; revoked_at: string | null; created_at: string; created_by: string | null; expires_at: string | null; max_uses: number | null; use_count: number };

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string; all?: string }> }) {
  const { supabase, org, user, tz } = await requireAdmin();
  const sp = await searchParams;
  const [{ data, error }, { data: staff }] = await Promise.all([
    supabase.from("invites").select("id,role,revoked_at,created_at,created_by,expires_at,max_uses,use_count")
      .eq("org_id", org?.id ?? "").order("created_at", { ascending: false }).limit(sp.all ? 500 : 50),
    supabase.from("app_users").select("id,full_name,email").eq("org_id", org?.id ?? "").eq("role", "admin"),
  ]);
  const who = new Map(((staff ?? []) as { id: string; full_name: string | null; email: string }[]).map((a) => [a.id, a.full_name || a.email]));
  const now = Date.now();
  const status = (i: I): [string, string, boolean] => {
    if (i.revoked_at) return ["Revoked", "canceled", false];
    if (i.expires_at && +new Date(i.expires_at) <= now) return ["Expired", "noshow", false];
    if (i.max_uses != null && i.use_count >= i.max_uses) return ["Used up", "noshow", false];
    return ["Active", "done", true];
  };
  const rows = (data ?? []) as I[];

  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="invite">
      <div className="crumbs">Admin <span>/</span> Invite links</div>
      <div className="a-head"><div><h1>Invite links</h1><p className="meta">Share a link so parents (or other admins) can join {org?.name ?? "your school"}.</p></div></div>
      {sp.ok ? <p className="form-ok" role="status">{sp.ok}</p> : null}
      {sp.err ? <p className="form-error" role="alert">{sp.err}</p> : null}
      <div style={{ marginTop: "var(--s-4)" }}><InviteCreator /></div>
      {error ? <p className="form-error" role="alert">Couldn&apos;t load links. Please refresh.</p> : null}
      <section className="roster" aria-label="Links" style={{ marginTop: "var(--s-5)" }}>
        <div className="r-row head inv-row"><span>Role</span><span>Created</span><span>Expires</span><span>Uses</span><span>Status</span><span></span></div>
        {rows.length === 0 ? <div className="r-row inv-row"><span className="ve">No links yet.</span></div> : rows.map((i) => {
          const [label, cls, active] = status(i);
          return (
            <div key={i.id} className="r-row inv-row">
              <span>{i.role === "admin" ? "Admin" : "Parent"}</span>
              <div className="cell"><div>{formatShortDay(new Date(i.created_at), tz)}</div><div className="ve trunc">{i.created_by ? who.get(i.created_by) ?? "" : ""}</div></div>
              <span>{i.expires_at ? formatShortDay(new Date(i.expires_at), tz) : "Never"}</span>
              <span className="tnum">{i.use_count}{i.max_uses != null ? ` / ${i.max_uses}` : ""}</span>
              <span><span className={`pill ${cls}`}>{label}</span></span>
              <span>{active ? (
                <ActionForm action={revokeInviteAction}>
                  <input type="hidden" name="id" value={i.id} />
                  <SubmitButton className="btn-a danger" pending="Revoking…" confirm="Revoke this link? It stops working immediately.">Revoke</SubmitButton>
                </ActionForm>
              ) : null}</span>
            </div>
          );
        })}
      </section>
      <p className="meta" style={{ marginTop: 8 }}>Links are stored only as a secure hash, so an existing link can&apos;t be shown again. Lost one? Create a new link and revoke the old one.</p>
    </AdminShell>
  );
}
