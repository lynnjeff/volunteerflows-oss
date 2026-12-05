"use client";

import { useState, useTransition } from "react";
import { createOrgAction } from "@/app/actions/org";

export function CreateOrgForm() {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    start(async () => {
      const r = await createOrgAction(fd);
      if (r?.error) setError(r.error);
    });
  }
  return (
    <form onSubmit={onSubmit}>
      <h1 className="reg-h">Create your own school</h1>
      <p className="reg-sub">For PTO leaders setting up volunteering. You&apos;ll be the admin.</p>
      <div className="field">
        <label htmlFor="org_name">School or group name</label>
        <input id="org_name" name="name" className="input-el" required minLength={2} maxLength={120} placeholder="Oak Park Elementary PTO" />
      </div>
      <div className="field">
        <label htmlFor="org_year">School year</label>
        <input id="org_year" name="school_year" className="input-el" maxLength={20} placeholder="2026–27" />
      </div>
      <div className="field">
        <label htmlFor="org_goal">Family hours goal</label>
        <input id="org_goal" name="hour_target" className="input-el" inputMode="decimal" type="number" min={0} max={1000} step="0.5" required placeholder="20 h" />
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Creating…" : "Create school"}</button>
    </form>
  );
}
