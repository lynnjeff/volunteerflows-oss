"use client";

import { useState } from "react";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function isIosStandalone() {
  const nav = navigator as Navigator & { standalone?: boolean };
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = nav.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
  return ios && standalone;
}

function fileNameFrom(res: Response, fallback: string) {
  const cd = res.headers.get("content-disposition") ?? "";
  const m = /filename="?([^";]+)"?/i.exec(cd);
  return m?.[1] ?? fallback;
}

export function ReportDownload({ kind, label, from, to }: { kind: "detail" | "summary" | "families"; label: string; from: string; to: string }) {
  const [f, setF] = useState(from);
  const [t, setT] = useState(to);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");

  async function run(e: React.FormEvent) {
    e.preventDefault(); // never navigate
    setState("loading"); setMsg("");
    try {
      const qs = new URLSearchParams({ from: f, to: t });
      const res = await fetch(`/admin/reports/${kind}?${qs}`, { credentials: "same-origin", cache: "no-store" });
      const type = res.headers.get("content-type") ?? "";
      if (res.redirected || !res.ok || !type.includes("spreadsheetml")) {
        throw new Error(res.redirected || res.status === 401 || res.status === 403
          ? "Your session ended. Please sign in again."
          : "Couldn't build the report. Please try again.");
      }
      const blob = new Blob([await res.arrayBuffer()], { type: XLSX });
      const name = fileNameFrom(res, `volunteer-${kind}.xlsx`);
      const file = new File([blob], name, { type: XLSX });

      if (isIosStandalone() && typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: name });
          setState("done"); setMsg("Shared.");
          return;
        } catch (err) {
          if ((err as DOMException)?.name === "AbortError") { setState("idle"); return; }
          // fall through to object-URL download
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setState("done"); setMsg(`Downloaded ${name}.`);
    } catch (err) {
      setState("error");
      setMsg(err instanceof Error && err.message ? err.message : "Couldn't download the report.");
    }
  }

  return (
    <form onSubmit={run} className="inline-form" data-report={kind}>
      <label>From <input type="date" name="from" value={f} onChange={(e) => setF(e.target.value)} required /></label>
      <label>To <input type="date" name="to" value={t} onChange={(e) => setT(e.target.value)} required /></label>
      <button className="btn-a primary" type="submit" disabled={state === "loading"} aria-busy={state === "loading"}>
        {state === "loading" ? "Preparing…" : label}
      </button>
      <span role={state === "error" ? "alert" : "status"} className={state === "error" ? "form-error" : "meta"}>{msg}</span>
    </form>
  );
}
