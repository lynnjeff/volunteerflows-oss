"use client";

import { useState } from "react";

const CSV = "text/csv";

function isIosStandalone() {
  const nav = navigator as Navigator & { standalone?: boolean };
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return ios && (nav.standalone === true || window.matchMedia("(display-mode: standalone)").matches);
}

/** fetch + blob download (same pattern as ReportDownload); share sheet on iOS home-screen app. */
export function YearExportButton() {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [msg, setMsg] = useState("");
  async function run() {
    setState("loading"); setMsg("");
    try {
      const res = await fetch("/admin/reports/year/export", { credentials: "same-origin", cache: "no-store" });
      const type = res.headers.get("content-type") ?? "";
      if (res.redirected || !res.ok || !type.includes("text/csv")) {
        throw new Error(res.redirected || res.status === 401 || res.status === 403 ? "Your session ended. Please sign in again." : "Couldn't build the export. Please try again.");
      }
      const blob = new Blob([await res.arrayBuffer()], { type: CSV });
      const m = /filename="?([^";]+)"?/i.exec(res.headers.get("content-disposition") ?? "");
      const name = m?.[1] ?? "year-end-report.csv";
      const file = new File([blob], name, { type: CSV });
      if (isIosStandalone() && typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); setState("idle"); setMsg("Shared."); return; }
        catch (err) { if ((err as DOMException)?.name === "AbortError") { setState("idle"); return; } }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setState("idle"); setMsg(`Downloaded ${name}.`);
    } catch (err) {
      setState("error"); setMsg(err instanceof Error && err.message ? err.message : "Couldn't download the export.");
    }
  }
  return (
    <>
      <button type="button" className="mh-bt sm" onClick={run} disabled={state === "loading"} aria-busy={state === "loading"}>
        {state === "loading" ? "Preparing…" : "Export all families"}
      </button>
      <span role={state === "error" ? "alert" : "status"} className={state === "error" ? "form-error yr-msg" : "mh-audit yr-msg"}>{msg}</span>
    </>
  );
}
