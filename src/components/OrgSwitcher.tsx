"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { switchOrgAction } from "@/app/actions/org";
import type { Membership } from "@/lib/types";

export function OrgSwitcher({ label, memberships }: { label: string; memberships: Membership[] }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  function pick(m: Membership) {
    if (m.current) { setOpen(false); return; }
    setError(null);
    start(async () => {
      const r = await switchOrgAction(m.org_id);
      if (r?.error) setError(r.error);
    });
  }

  return (
    <div className="org-sw" ref={ref}>
      <button type="button" className="school org-sw-btn" aria-haspopup="true" aria-expanded={open}
        onClick={() => setOpen((o) => !o)} disabled={pending}>
        {label} ▾
      </button>
      {open ? (
        <div className="card org-sw-menu">
          <div className="org-sw-h">Your schools</div>
          <ul>
            {memberships.map((m) => (
              <li key={m.org_id}>
                <button type="button" className="org-sw-row" onClick={() => pick(m)} disabled={pending}
                  aria-current={m.current ? "true" : undefined}>
                  <span><b>{m.name}</b><br />
                    <span className={`pill org-role${m.role === "admin" ? " g" : ""}`}>{m.role === "admin" ? "Admin" : "Parent"}</span>
                  </span>
                  {m.current ? <span className="org-sw-chk" aria-label="Current school">✓</span> : null}
                </button>
              </li>
            ))}
          </ul>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="org-sw-note">Joining another school? Open the invite link it sent you.</div>
        </div>
      ) : null}
    </div>
  );
}
