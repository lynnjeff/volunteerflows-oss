import type { ReactNode } from "react";
import { fix2, money } from "@/lib/billing";
import { generatedAt, reportDate, type YearReport } from "@/lib/year-report";

/** Screen 5 of mockups/next-build-mockups.html. `actions` fills the title bar (Print / Export). */
export function YearReportView({ r, title, actions }: { r: YearReport; title: string; actions?: ReactNode }) {
  const billing = r.mode === "billing";
  const total = r.lines.reduce((a, l) => a + Number(l.hours), 0);
  return (
    <section className="mh-lap yr" aria-labelledby="yr-t">
      <div className="mh-top"><span id="yr-t">{title}</span>{actions ? <span className="no-print">{actions}</span> : null}</div>
      <div className="mh-in">
        <div className="yr-head">
          <div><div className="mh-sub">Family summary</div><h1 className="yr-fam">{r.family}</h1></div>
          <div className="mh-sub">{r.adults}</div>
        </div>
        <div className="yr-cards">
          <div className="mh-card"><div className="mh-sub">Goal</div><div className="yr-n">{r.goal == null ? "—" : `${fix2(r.goal)} h`}</div>{r.goal == null ? <div className="mh-audit">No hours goal set</div> : null}</div>
          <div className="mh-card"><div className="mh-sub">Worked</div><div className="yr-n g">{fix2(r.done)} h</div></div>
          {billing ? (
            <div className="mh-card"><div className="mh-sub">Amount owed</div><div className="yr-n">{r.owed == null ? "—" : money(r.owed)}</div>
              {r.owed != null ? <div className="mh-audit">{fix2(r.missing)} h × {money(r.rate)}</div> : null}</div>
          ) : (
            <div className="mh-card"><div className="mh-sub">Carries over</div><div className="yr-n">{r.missing == null ? "—" : `${fix2(r.missing)} h`}</div>
              {r.missing != null ? <div className="mh-audit">Added to next year&apos;s goal</div> : null}</div>
          )}
        </div>
        <table className="mh-tbl">
          <thead><tr><th>Date</th><th>Role</th><th>Who</th><th className="num">Hours</th></tr></thead>
          <tbody>
            {r.lines.length === 0 ? <tr><td colSpan={4} className="mh-audit">No approved hours yet.</td></tr> : null}
            {r.lines.map((l, i) => (
              <tr key={i}><td>{reportDate(l.date)}</td><td>{l.role}</td><td>{l.who}</td><td className="num">{fix2(l.hours)}</td></tr>
            ))}
            <tr><td colSpan={3}><b>Total</b></td><td className="num"><b>{fix2(total)}</b></td></tr>
          </tbody>
        </table>
        <p className="mh-audit yr-foot">
          Generated {generatedAt(r.timezone)}.{" "}
          {billing ? "The school collects amounts owed; no payments in VolunteerFlows." : "Hours short of the goal carry over to next year."}
        </p>
      </div>
    </section>
  );
}
