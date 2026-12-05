import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { AdminShell } from "@/components/AdminShell";
import { loadOrgData, round2 } from "@/lib/reports";
import { fmtHours } from "@/lib/format";

export default async function VolunteersPage({ searchParams }: { searchParams: Promise<{ q?: string; sort?: string; dir?: string }> }) {
  const { supabase, org, user } = await requireAdmin();
  const { q, sort: sortRaw, dir: dirRaw } = await searchParams;
  const sort = (["name", "children", "role", "hours", "remaining"] as const).find((k) => k === sortRaw) ?? "name";
  const dir = dirRaw === "desc" ? -1 : 1;
  let data: Awaited<ReturnType<typeof loadOrgData>> | null = null;
  try { data = org ? await loadOrgData(supabase, org.id) : null; } catch { data = null; }
  const target = org?.hour_target != null ? Number(org.hour_target) : null;
  const needle = (q ?? "").trim().toLowerCase().slice(0, 100);
  const vols = (data?.vols ?? [])
    .filter((v) => !needle || [v.full_name ?? "", v.email, ...(data?.kids.get(v.id) ?? [])].some((s) => s.toLowerCase().includes(needle)))
    .sort((a, b) => {
      const name = (a.full_name || a.email).localeCompare(b.full_name || b.email);
      const hrs = (v: typeof a) => Number(data?.totals.get(v.id) ?? 0);
      let c = 0;
      if (sort === "children") c = (data?.kids.get(a.id) ?? []).join(", ").localeCompare((data?.kids.get(b.id) ?? []).join(", "));
      else if (sort === "role") c = a.role.localeCompare(b.role);
      else if (sort === "hours") c = hrs(a) - hrs(b);
      else if (sort === "remaining") c = hrs(b) - hrs(a);
      return (c || name) * dir;
    });
  const head = (key: typeof sort, label: string) => {
    const on = sort === key;
    const next = on && dir === 1 ? "desc" : "asc";
    const qs = new URLSearchParams({ ...(q ? { q } : {}), sort: key, dir: next });
    return (
      <Link href={`/admin/volunteers?${qs}`} className={`sort-h${on ? " on" : ""}`} aria-sort={on ? (dir === 1 ? "ascending" : "descending") : undefined} scroll={false}>
        {label}<span aria-hidden>{on ? (dir === 1 ? " ▲" : " ▼") : ""}</span>
      </Link>
    );
  };

  return (
    <AdminShell school={org?.name ?? "VolunteerFlows"} me={user.full_name ?? user.email} active="volunteers">
      <div className="crumbs">Admin <span>/</span> Volunteers</div>
      <div className="a-head">
        <div><h1>Volunteers</h1><p className="meta">{data ? `${data.vols.length} people` : ""}{target != null ? ` · target ${fmtHours(target)} h` : ""}</p></div>
        <form className="inline-form" role="search" action="/admin/volunteers">
          <label className="sr-only" htmlFor="q">Search volunteers</label>
          <input type="hidden" name="sort" value={sort} /><input type="hidden" name="dir" value={dir === -1 ? "desc" : "asc"} />
          <input id="q" name="q" defaultValue={q ?? ""} placeholder="Name, email or child" maxLength={100} />
          <button className="btn-a" type="submit">Search</button>
        </form>
      </div>
      {!data ? <p className="form-error" role="alert">Couldn&apos;t load volunteers. Please refresh.</p> : null}
      <section className="roster" aria-label="Volunteers" style={{ marginTop: "var(--s-5)" }}>
        <div className="r-row head vol-row"><span>{head("name", "Name")}</span><span>{head("children", "Children")}</span><span>{head("role", "Role")}</span><span>{head("hours", "Hours")}</span><span>{target != null ? head("remaining", "Remaining") : ""}</span></div>
        {vols.length === 0 ? <div className="r-row vol-row"><span className="ve">{needle ? "No matches." : "No volunteers yet."}</span></div> : vols.map((v) => {
          const total = round2(data!.totals.get(v.id) ?? 0);
          return (
            <Link key={v.id} href={`/admin/volunteers/${v.id}`} className="r-row vol-row">
              <div className="cell"><div className="vn trunc" title={v.full_name ?? ""}>{v.full_name || "(no name yet)"}</div><div className="ve trunc">{v.email}</div></div>
              <span className="kids trunc">{(data!.kids.get(v.id) ?? []).join(", ") || "—"}</span>
              <span><span className={`pill ${v.role === "admin" ? "signed" : "done"}`}>{v.role === "admin" ? "Admin" : "Parent"}</span></span>
              <span className="tnum">{fmtHours(total)} h</span>
              <span className="tnum">{target != null ? `${fmtHours(Math.max(0, target - total))} h` : ""}</span>
            </Link>
          );
        })}
      </section>
    </AdminShell>
  );
}
