import { redirect } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { AppShell } from "@/components/AppShell";
import { getMembership } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";
import { UpcomingList } from "@/components/UpcomingList";
import { InstallPrompt } from "@/components/InstallPrompt";
import { TimeRange } from "@/components/Time";
import { formatShortDay } from "@/lib/dates";
import { fmtHours } from "@/lib/format";
import { FamilyRing } from "@/components/FamilyRing";
import { getFamilyProgress } from "@/lib/family-progress";
import { ymdKey } from "@/lib/dates";
import type { MyFamily } from "@/lib/types";
import { schoolYear } from "@/lib/family-ring";
import { fix2, money, orgMode, owedFor } from "@/lib/billing";
import Link from "next/link";
import { headers } from "next/headers";
import { siteOrigin } from "@/lib/site-url";
import { HoursCalendarRow } from "@/components/AddToCalendar";
import { fmtYmd, h2, sentParts, type MyEntry } from "@/lib/manual-hours";
import { confirmAttendanceAction, undoAttendanceAction } from "@/app/actions/attendance";

type Row = {
  id: string;
  user_id: string | null;
  slot_id: string;
  status: string;
  hours_earned: number | null;
  self_confirmed: boolean;
  self_confirmed_at: string | null;
  admin_edited_at: string | null;
  event_slots: { title: string; start_at: string; end_at: string; location: string | null } | null;
};

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; err?: string; calendar?: string }>;
}) {
  const sp = await searchParams;
  const membership = await getMembership();
  if (!membership) redirect("/login");
  if (!membership.user.registration_complete) redirect("/register");

  const tz = membership.org?.timezone ?? "America/New_York";
  const supabase = await createClient();
  const me = membership.user.id;
  const { data: famData } = await supabase.rpc("my_family");
  const fam = (famData ?? null) as MyFamily | null;
  const members = fam?.members ?? [];
  const nameOf = (uid: string | null) => {
    if (uid === me) return "You";
    const m = members.find((x) => x.id === uid);
    return m ? (m.full_name || m.email).split(" ")[0] : "Former member";
  };
  const SEL = "id,user_id,slot_id,status,hours_earned,self_confirmed,self_confirmed_at,admin_edited_at,event_slots(title,start_at,end_at,location)";
  const upQ = supabase.from("signups").select(SEL).eq("status", "signed_up");
  const { data } = await (fam ? upQ.eq("family_id", fam.id) : upQ.eq("user_id", me));
  const progress = await getFamilyProgress(membership);
  const famQ = supabase.from("signups").select(SEL).eq("status", "completed");
  const { data: doneData } = await (fam ? famQ.eq("family_id", fam.id) : famQ.eq("user_id", me));
  const rows = [...((data ?? []) as unknown as Row[]), ...((doneData ?? []) as unknown as Row[])].filter((r) => r.event_slots);
  const manQ = supabase.from("manual_hours").select("id,user_id,hours,note,created_at,entry_kind,activity,work_date").eq("status", "approved");
  const { data: manual } = await (fam ? manQ.eq("family_id", fam.id) : manQ.eq("user_id", me)).order("created_at", { ascending: false });
  const manualRows = (manual ?? []) as { id: string; user_id: string | null; hours: number; note: string; created_at: string; entry_kind: string; activity: string | null; work_date: string | null }[];
  // Pending/rejected entries never count; they are read through my_manual_entries() only.
  const { data: mine } = await supabase.rpc("my_manual_entries");
  const waiting = ((mine ?? []) as MyEntry[]).filter((e) => e.status !== "approved")
    .sort((a, b) => (a.status === b.status ? +new Date(b.created_at) - +new Date(a.created_at) : a.status === "pending" ? -1 : 1))
    .slice(0, 30);
  const manTitle = (m: (typeof manualRows)[number]) => (m.entry_kind === "parent" && m.activity ? m.activity : m.note);
  const manSub = (m: (typeof manualRows)[number]) => m.entry_kind === "parent"
    ? `Approved${shared ? ` for ${nameOf(m.user_id)}` : ""} · ${fmtYmd(m.work_date)}`
    : `${m.entry_kind === "adjustment" ? "Adjusted" : "Added"} by your school${shared && m.user_id ? ` for ${nameOf(m.user_id)}` : ""} · ${formatShortDay(new Date(m.created_at), tz)}`;
  const shared = members.length > 1;
  const billing = orgMode(membership.org) === "billing";
  const now = Date.now();
  const upcoming = rows
    .filter((r) => r.status === "signed_up" && +new Date(r.event_slots!.end_at) > now)
    .sort((a, b) => +new Date(a.event_slots!.start_at) - +new Date(b.event_slots!.start_at))
    .slice(0, 10);
  const toConfirm = rows
    .filter((r) => r.status === "signed_up" && r.user_id === me && +new Date(r.event_slots!.end_at) <= now)
    .sort((a, b) => +new Date(b.event_slots!.start_at) - +new Date(a.event_slots!.start_at))
    .slice(0, 10);
  const todayKey = ymdKey(new Date(), tz);
  const canUndo = (r: Row) =>
    r.self_confirmed && !r.admin_edited_at && r.self_confirmed_at != null &&
    ymdKey(new Date(r.self_confirmed_at), tz) === todayKey;
  const completed = rows
    .filter((r) => r.status === "completed")
    .sort((a, b) => +new Date(b.event_slots!.start_at) - +new Date(a.event_slots!.start_at))
    .slice(0, 10);

  return (
    <AppShell schoolName={membership.org?.name} isAdmin={membership.user.role === "admin"}>
      <h1 className={billing ? "sr-only" : "page-title"}>{shared ? "Your family\u2019s hours" : "Your hours"}</h1>
      {shared && !billing ? <p className="hint fam-sub">{fam!.name} · {members.map((m) => m.id === me ? "you" : (m.full_name || m.email).split(" ")[0]).join(", ")}</p> : null}
      {sp.ok ? <p className="profile-msg ok" role="status">{sp.ok}</p> : null}
      {sp.err ? <p className="profile-msg err" role="alert">{sp.err}</p> : null}
      {billing && progress.goal != null ? (() => {
        const rate = Number(membership.org?.billing_rate ?? 0);
        const { missing, owed } = owedFor(progress.goal, progress.done, rate);
        const school = membership.org?.name ?? "Your school";
        return (
          <section className="mh-bill" aria-label="Amount owed">
            <div className="mh-sub">{membership.org?.school_year || schoolYear()} · {fam?.name ?? (membership.user.full_name || "You")}</div>
            <div className="mh-big">{money(owed)}</div>
            <div className="mh-note">owed for {fix2(missing)} missing hours</div>
            <div className="mh-card" style={{ marginTop: 20 }}><table className="mh-tbl"><tbody>
              <tr><td>Goal</td><td className="num">{fix2(progress.goal)} h</td></tr>
              <tr><td>Hours done</td><td className="num">{fix2(progress.done)} h</td></tr>
              <tr><td>Missing</td><td className="num">{fix2(missing)} h × {money(rate)}</td></tr>
            </tbody></table></div>
            <div className="mh-card mh-sunk"><b>How to pay</b><p className="mh-note" style={{ margin: "6px 0 0" }}>{school} collects this directly. There are no payments in the app. Watch for details from your PTO.</p></div>
          </section>
        );
      })() : <FamilyRing p={progress} variant="tab" />}

      {waiting.map((e) => {
        const sent = sentParts(e.created_at, tz);
        return (
          <div key={e.id} className={`mh-card${e.status === "pending" ? " pend" : ""}`}>
            <div className="mh-ch"><b>{e.activity}</b><span className={`mh-pill ${e.status === "pending" ? "a" : "r"}`}>{e.status === "pending" ? "Pending" : "Not approved"}</span></div>
            <div className="mh-hrs">{h2(e.hours)} h</div>
            <div className="mh-n">{fmtYmd(e.work_date)} · Sent {sent.day} at {sent.t}<span className="mh-ap"> {sent.ap}</span>{shared && e.volunteer ? ` · ${e.volunteer}` : ""}</div>
            <div className="mh-audit" style={{ marginTop: 6 }}>{e.status === "pending" ? "Counts toward your goal once an admin approves it." : `Reason: ${e.reject_reason ?? ""}`}</div>
          </div>
        );
      })}
      <p style={{ margin: "4px 0 12px" }}><Link href="/hours/add" className="mh-bt sm ghost">+ Add hours</Link> <Link href="/report" className="mh-bt sm ghost">Year-end report</Link></p>

      <InstallPrompt />

      <h2 className="section-h">Upcoming</h2>
      <section className="card list">
        <UpcomingList
          tz={tz}
          orgId={membership.user.org_id}
          appUserId={membership.user.id}
          rows={upcoming.map((r) => ({ id: r.id, slot_id: r.slot_id, title: r.event_slots!.title, start_at: r.event_slots!.start_at, end_at: r.event_slots!.end_at, location: r.event_slots!.location, who: shared ? nameOf(r.user_id) : null, mine: r.user_id === me }))}
        />
        {manualRows.map((m) => (
          <div className="li" key={m.id}>
            <div>
              <div className="l1 trunc">{manTitle(m)}</div>
              <div className="l2">{manSub(m)}</div>
            </div>
            <div className="r"><div className="tnum">{Number(m.hours) < 0 ? `\u2212${fmtHours(-m.hours)}` : fmtHours(m.hours)} h</div></div>
          </div>
        ))}
        {fam ? <HoursCalendarRow orgId={membership.user.org_id} origin={siteOrigin(await headers())} familyName={fam.name} openOnLoad={sp.calendar === "1"} /> : null}
      </section>

      {toConfirm.length > 0 ? (
        <>
          <h2 className="section-h">Did you make it?</h2>
          <section className="card list">
            {toConfirm.map((r) => (
              <div className="li" key={r.id}>
                <div>
                  <div className="l1">{r.event_slots!.title}</div>
                  <div className="l2">{formatShortDay(new Date(r.event_slots!.start_at), tz)} · <TimeRange start={r.event_slots!.start_at} end={r.event_slots!.end_at} tz={tz} /></div>
                </div>
                <ActionForm action={confirmAttendanceAction} className="r">
                  <input type="hidden" name="signup_id" value={r.id} />
                  <button type="submit" className="btn-attend">I attended!</button>
                </ActionForm>
              </div>
            ))}
          </section>
        </>
      ) : null}

      <h2 className="section-h">Recently completed</h2>
      <section className="card list">
        {completed.length === 0 && manualRows.length === 0 ? (
          <div className="li"><div><div className="l1">No completed hours yet</div><div className="l2">Attendance will show here</div></div></div>
        ) : completed.map((r) => (
          <div className="li" key={r.id}>
            <div>
              <div className="l1">{r.event_slots!.title}</div>
              <div className="l2">
                {formatShortDay(new Date(r.event_slots!.start_at), tz)}
                {shared ? <span className="who-tag">{nameOf(r.user_id)}</span> : null}
                {r.self_confirmed ? <span className="self-tag">Self-confirmed</span> : null}
              </div>
            </div>
            <div className="r">
              <div className="tnum">{fmtHours(r.hours_earned)} h</div>
              {r.user_id === me && canUndo(r) ? (
                <ActionForm action={undoAttendanceAction}>
                  <input type="hidden" name="signup_id" value={r.id} />
                  <button type="submit" className="linkish">Undo</button>
                </ActionForm>
              ) : null}
            </div>
          </div>
        ))}
        {manualRows.map((m) => (
          <div className="li" key={m.id}>
            <div>
              <div className="l1 trunc">{manTitle(m)}</div>
              <div className="l2">{manSub(m)}</div>
            </div>
            <div className="r"><div className="tnum">{Number(m.hours) < 0 ? `\u2212${fmtHours(-m.hours)}` : fmtHours(m.hours)} h</div></div>
          </div>
        ))}
      </section>
    </AppShell>
  );
}
