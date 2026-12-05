"use client";

import { useRef, useState, type DragEvent } from "react";
import { ActionForm } from "@/components/ActionForm";
import { importFamiliesAction, previewImportAction, type PreviewResult } from "@/app/actions/import";
import { IMPORT_MAX_BYTES } from "@/lib/csv-import";

type Ok = Extract<PreviewResult, { ok: true }>;

export function FamilyImport({ school, emailInvites = false }: { school: string; emailInvites?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Ok | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function send(file: File | undefined) {
    if (!file || busy) return;
    setErr(null);
    if (file.size > IMPORT_MAX_BYTES) { setRes(null); setErr(`That file is too large (max ${IMPORT_MAX_BYTES / 1024} KB).`); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const r = await previewImportAction(fd);
      if (r.ok) setRes(r); else { setRes(null); setErr(r.error); }
    } catch {
      setRes(null); setErr("Couldn't read that file. Please try again.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault(); setOver(false);
    void send(e.dataTransfer.files?.[0]);
  }

  const ready = res ? res.checked.filter((c) => c.ok).length : 0;
  const bad = res ? res.checked.length - ready : 0;
  const warned = res ? res.checked.filter((c) => c.ok && c.warning).length : 0;
  const readyRows = res ? res.rows.filter((r) => res.checked.some((c) => c.ok && c.row === r.row)) : [];

  return (
    <>
      <div className="mh-row-wrap">
        <section className="mh-lap w400" aria-labelledby="imp-1">
          <div className="mh-top"><span id="imp-1">1 · Upload</span></div>
          <div className="mh-in">
            <label className={`mh-drop${over ? " over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop} aria-busy={busy}>
              <b>{busy ? "Reading…" : "Drop a CSV here"}</b><br /><span className="mh-note">or choose a file</span>
              <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" disabled={busy} onChange={(e) => void send(e.target.files?.[0])} />
            </label>
            <p className="mh-note">Columns: family name, parent name, email, phone (optional), hours so far (optional), carryover (optional).</p>
            {err ? <p className="form-error" role="alert">{err}</p> : null}
            {res ? <div className="mh-card" style={{ margin: 0 }}><b className="trunc">{res.fileName}</b><div className="mh-note" style={{ margin: 0 }}>{res.checked.length} rows</div></div> : null}
          </div>
        </section>
        {res ? (
          <section className="mh-lap w600" aria-labelledby="imp-2">
            <div className="mh-top"><span id="imp-2">2 · Preview</span><span className="mh-sub">{ready} ready · {bad} need{bad === 1 ? "s" : ""} fixes{warned ? ` · ${warned} to check` : ""}</span></div>
            <div className="mh-in">
              <div className="mh-scroll">
                <table className="mh-tbl">
                  <thead><tr><th>Family</th><th>Parent</th><th>Email</th>{res.hasHours ? <><th className="num">Hours</th><th className="num">Carryover</th></> : null}<th>Status</th></tr></thead>
                  <tbody>
                    {res.checked.map((c) => (
                      <tr key={c.row} className={c.ok ? undefined : "bad"}>
                        <td>{c.family || "—"}</td>
                        <td>{c.parent ?? ""}</td>
                        <td>{c.emails.length ? c.emails.join(", ") : (res.rows.find((r) => r.row === c.row)?.email || "—")}</td>
                        {res.hasHours ? <><td className="num">{c.hours != null ? Number(c.hours).toFixed(2) : "—"}</td><td className="num">{c.carryover != null ? Number(c.carryover).toFixed(2) : "—"}</td></> : null}
                        <td>{c.ok ? (c.warning ? <><span className="mh-pill g">Ready</span> <span className="mh-pill a">{c.warning}</span></> : <span className="mh-pill g">Ready</span>) : <span className="mh-pill r">{c.reason}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mh-note" style={{ marginBottom: 0 }}>Rows with problems are skipped. Fix the file and upload again to include them. A repeated family name is only a warning: that row is still added as its own family.</p>
            </div>
          </section>
        ) : null}
      </div>
      {res ? (
        <div className="mh-row-wrap">
          <section className="mh-lap w400" aria-labelledby="imp-3">
            <div className="mh-top"><span id="imp-3">3 · Confirm</span></div>
            <ActionForm action={importFamiliesAction} className="mh-in">
              <input type="hidden" name="rows" value={JSON.stringify(readyRows)} />
              <input type="hidden" name="file_name" value={res.fileName} />
              <div className="mh-big">{ready}</div>
              {emailInvites ? <input type="hidden" name="send_emails" value="1" /> : null}
              <div className="mh-note">{emailInvites
                ? <>families will be invited to join {school}. Each parent gets an invite email and joins by signing in with the email listed (an emailed code, or Google).</>
                : <>families will be invited to join {school}. No emails are sent: each parent joins by signing in with the email listed (an emailed code, or Google).</>}</div>
              <p className="mh-note">{bad} {bad === 1 ? "row" : "rows"} skipped.</p>
              <button type="submit" className="mh-bt" disabled={ready === 0}>{emailInvites ? `Send ${ready} ${ready === 1 ? "invite" : "invites"}` : `Add ${ready} ${ready === 1 ? "family" : "families"}`}</button>
            </ActionForm>
          </section>
        </div>
      ) : null}
    </>
  );
}
