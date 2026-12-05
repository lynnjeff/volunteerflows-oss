"use client";

import { useEffect, useState } from "react";

type Pref = "light" | "dark" | "system";
const OPTS: [Pref, string][] = [["light", "Light"], ["dark", "Dark"], ["system", "System"]];

/** Light / Dark / System, saved on this device only (localStorage "vf-theme"). */
export function ThemeToggle() {
  const [pref, setPref] = useState<Pref>("system");
  useEffect(() => {
    try {
      const v = localStorage.getItem("vf-theme");
      if (v === "light" || v === "dark" || v === "system") setPref(v);
    } catch {}
  }, []);
  function choose(p: Pref) {
    setPref(p);
    try { localStorage.setItem("vf-theme", p); } catch {}
    (window as unknown as { __vfApplyTheme?: () => void }).__vfApplyTheme?.();
  }
  return (
    <div className="seg3" role="radiogroup" aria-label="Appearance">
      {OPTS.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={pref === v}
          className={pref === v ? "on" : ""} onClick={() => choose(v)}>{l}</button>
      ))}
    </div>
  );
}
