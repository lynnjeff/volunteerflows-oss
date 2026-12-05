import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { ActionForm } from "@/components/ActionForm";
import { approveHoursAction, rejectHoursAction } from "@/app/actions/hours";
import { fmtYmd, h2, type QueueRow } from "@/lib/manual-hours";

export const dynamic = "force-dynamic";

export default async function HoursReviewPage({ searchParams }: { searchParams: Promise<{ edit?: string; reject?: string }> }) {
  const { supabase, org, user } = await requireAdmin();
  const sp = await searchParams;
  const { data, error } = await supabase.rpc("manual_hours_queue");
  const rows = (data ?? []) as QueueRow[];
  const school = org?.name ?? "VolunteerFlows";
  return (
    <AdminShell school={school} me={user.full_name ?? user.email} active="hours">
      <section className="mh-lap w640">
        <div className="mh-top"><h1 style={{ font: "inherit", margin: 0 }}>Hours to review · {rows.length}</h1></div>
        <div className="mh-in">
          {error ? <p className="form-error" role="alert">Couldn&apos;t load hours to review. Please refresh.</p> : null}
          {!error && rows.length === 0 ? <p className="mh-note" style={{ margin: 0 }}>Nothing to review. Hours families send will show here.</p> : null}
          {rows.map((r) => {
            const head = <><b>{r.volunteer}</b> · {r.activity}</>;
            const meta = `${fmtYmd(r.work_date)} · ${h2(r.hours)} h${r.parent_note ? ` · \u201c${r.parent_note}\u201d` : ""}`;
            if (sp.reject === r.id) return (
              <ActionForm key={r.id} action={rejectHoursAction} className="mh-card">
                <input type="hidden" name="id" value={r.id} />
                {head}<div className="mh-n">{fmtYmd(r.work_date)} · {h2(r.hours)} h</div>
                <label className="mh-lbl" htmlFor={`rr-${r.id}`}>Reason for rejecting (sent to family)</label>
                <span className="mh-inp" style={{ fontSize: 15 }}><input id={`rr-${r.id}`} name="reason" required minLength={3} maxLength={500} autoFocus /></span>
                <div className="mh-acts" style={{ marginTop: 10 }}>
                  <button type="submit" className="mh-bt sm danger">Reject</button>
                  <Link href="/admin/hours" className="mh-bt sm ghost">Cancel</Link>
                </div>
              </ActionForm>
            );
            if (sp.edit === r.id) return (
              <ActionForm key={r.id} action={approveHoursAction} className="mh-card">
                <input type="hidden" name="id" value={r.id} />
                <b>{r.volunteer}</b>{r.family_name ? <span className="mh-sub"> · {r.family_name}</span> : null}
                {r.parent_note ? <div className="mh-n">{`\u201c${r.parent_note}\u201d`}</div> : null}
                <div className="mh-row2">
                  <div><label className="mh-lbl" htmlFor={`ed-${r.id}`}>Date</label>
                    <span className="mh-inp"><input id={`ed-${r.id}`} name="date" type="date" required defaultValue={r.work_date ?? ""} /></span></div>
                  <div><label className="mh-lbl" htmlFor={`eh-${r.id}`}>Hours</label>
                    <span className="mh-inp"><input id={`eh-${r.id}`} name="hours" inputMode="decimal" required defaultValue={h2(r.hours)} /> h</span></div>
                </div>
                <label className="mh-lbl" htmlFor={`ea-${r.id}`}>What they did</label>
                <span className="mh-inp"><input id={`ea-${r.id}`} name="activity" required minLength={3} maxLength={120} defaultValue={r.activity ?? ""} /></span>
                <div className="mh-acts">
                  <button type="submit" className="mh-bt sm">Save and approve</button>
                  <Link href="/admin/hours" className="mh-bt sm ghost">Cancel</Link>
                </div>
              </ActionForm>
            );
            return (
              <div key={r.id} className="mh-card">
                <div className="mh-ch"><div>{head}<div className="mh-n">{meta}</div></div></div>
                <div className="mh-acts">
                  <ActionForm action={approveHoursAction}><input type="hidden" name="id" value={r.id} /><button type="submit" className="mh-bt sm">Approve</button></ActionForm>
                  <Link href={`/admin/hours?edit=${r.id}`} className="mh-bt sm ghost">Edit</Link>
                  <Link href={`/admin/hours?reject=${r.id}`} className="mh-bt sm ghost">Reject</Link>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </AdminShell>
  );
}
