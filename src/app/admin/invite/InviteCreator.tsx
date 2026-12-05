"use client";

import { useActionState, useState } from "react";
import { createInviteAction, type InviteResult } from "@/app/actions/admin-people";

export function InviteCreator() {
  const [state, action, pending] = useActionState<InviteResult, FormData>(createInviteAction, {});
  const [role, setRole] = useState("parent");
  const [copied, setCopied] = useState(false);
  return (
    <section className="panel">
      <h2>Create a link</h2>
      <form action={action} className="inline-form" onSubmit={() => setCopied(false)}>
        <label>Role
          <select name="role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="parent">Parent</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        <label>Expires after (days) <input name="expires_days" type="number" min={1} max={365} placeholder={role === "admin" ? "7" : "never"} style={{ width: 90 }} /></label>
        <label>Max uses <input name="max_uses" type="number" min={1} max={10000} placeholder={role === "admin" ? "1" : "unlimited"} style={{ width: 100 }} /></label>
        {role === "parent" ? <label className="check"><input type="checkbox" name="replace" /> Revoke current parent links</label> : null}
        <button className="btn-a primary" type="submit" disabled={pending}>{pending ? "Creating…" : "Create link"}</button>
      </form>
      <p className="meta" style={{ marginTop: 8 }}>
        {role === "admin" ? "Admin links default to 1 use and 7 days. Anyone who opens one becomes an admin." : "Parent links default to unlimited uses and no expiry."}
      </p>
      {state.error ? <p className="form-error" role="alert">{state.error}</p> : null}
      {state.url ? (
        <div className="invite-out" role="status">
          <p><strong>New {state.role} link.</strong> Copy it now — for security it won&apos;t be shown again.</p>
          <div className="inline-form">
            <input readOnly value={state.url} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} style={{ flex: 1, minWidth: 260 }} />
            <button type="button" className="btn-a" onClick={async () => {
              try { await navigator.clipboard.writeText(state.url!); setCopied(true); } catch { setCopied(false); }
            }}>{copied ? "Copied" : "Copy"}</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
