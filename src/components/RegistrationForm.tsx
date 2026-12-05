"use client";

import { useState, useTransition } from "react";
import { completeRegistration } from "@/app/actions/register";
import { CONSENT_ACCOUNT, consentRegistration } from "@/lib/consent";
import { ConsentCheckbox } from "@/components/ConsentCheckbox";
import { ConsentText } from "@/components/ConsentText";
import { maskEmail } from "@/lib/signin-code";

type ChildDraft = { first_name: string; grade: string; classroom: string };

export function RegistrationForm({
  email,
  defaultName,
  familyKids = [],
  orgName = "",
}: {
  email: string;
  defaultName: string;
  familyKids?: string[];
  orgName?: string;
}) {
  const [children, setChildren] = useState<ChildDraft[]>(
    familyKids.length ? [] : [{ first_name: "", grade: "", classroom: "" }],
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [agreed, setAgreed] = useState(false);
  // Names in the agreement: children already in the family plus the ones typed above (live).
  const typed = children.map((c) => c.first_name.trim()).filter(Boolean);
  const names = [...familyKids, ...typed];

  function addChild() {
    setChildren((c) => [...c, { first_name: "", grade: "", classroom: "" }]);
  }

  function updateChild(i: number, patch: Partial<ChildDraft>) {
    setChildren((list) =>
      list.map((row, idx) => (idx === i ? { ...row, ...patch } : row)),
    );
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!agreed) { setError("Please tick the box to agree before continuing."); return; }
    const fd = new FormData(e.currentTarget);
    setError(null);
    startTransition(async () => {
      const result = await completeRegistration(fd);
      if (result?.error) setError(result.error);
    });
  }

  return (
    <form onSubmit={onSubmit}>
      <h1 className="reg-h">A few details, once</h1>
      <p className="reg-sub">
        So the school knows who’s coming. You won’t see this again.
      </p>

      <div className="google-row">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ color: "var(--ink-2)" }} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="14" rx="2.5" />
          <path d="M3.5 6.5l8.5 6 8.5-6" />
        </svg>
        <span>
          Signed in as <b>{maskEmail(email)}</b>
        </span>
      </div>

      <div className="field">
        <label htmlFor="full_name">Your full name</label>
        <input
          id="full_name"
          name="full_name"
          className="input-el"
          defaultValue={defaultName}
          required
          autoComplete="name"
        />
      </div>

      <div className="field">
        <label htmlFor="phone">
          Phone <span className="opt">Optional</span>
        </label>
        <input
          id="phone"
          name="phone"
          className="input-el"
          type="tel"
          placeholder="(555) 010-0000"
          autoComplete="tel"
        />
        <div className="hint">Only the school’s volunteer admins see this.</div>
      </div>

      <h2 className="section-h" style={{ marginTop: "var(--s-8)" }}>
        Your children
      </h2>
      <p className="hint" style={{ margin: "-4px 0 var(--s-3)" }}>
        {familyKids.length
          ? `Already in your family: ${familyKids.join(", ")}. Add more only if they're missing.`
          : "At least one. First names only."}
      </p>

      {children.map((child, i) => (
        <div className="card child-form" key={i}>
          <div className="field">
            <label htmlFor={`child_first_name_${i}`}>First name</label>
            <input
              id={`child_first_name_${i}`}
              name="child_first_name"
              className="input-el"
              value={child.first_name}
              onChange={(e) => updateChild(i, { first_name: e.target.value })}
              required={i === 0}
            />
          </div>
          <div className="row2">
            <div className="field">
              <label htmlFor={`child_grade_${i}`}>
                Grade <span className="opt">Optional</span>
              </label>
              <input
                id={`child_grade_${i}`}
                name="child_grade"
                className="input-el"
                value={child.grade}
                onChange={(e) => updateChild(i, { grade: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`child_classroom_${i}`}>
                Room <span className="opt">Optional</span>
              </label>
              <input
                id={`child_classroom_${i}`}
                name="child_classroom"
                className="input-el"
                value={child.classroom}
                onChange={(e) => updateChild(i, { classroom: e.target.value })}
              />
            </div>
          </div>
        </div>
      ))}

      <button type="button" className="btn btn-dashed" onClick={addChild}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Add another child
      </button>

      {typed.length ? (
        <div className="legal-kids" aria-label="What will be shared">
          {children.map((c, i) =>
            c.first_name.trim() ? (
              <div className="child" key={i}>
                <span className="av" aria-hidden="true">{c.first_name.trim()[0]?.toUpperCase()}</span>
                <div className="child-text">
                  <div className="cn">{c.first_name.trim()}</div>
                  <div className="cm">{[c.grade.trim() && `Grade ${c.grade.trim()}`, c.classroom.trim() && `Room ${c.classroom.trim()}`].filter(Boolean).join(" · ") || "No grade or room entered"}</div>
                </div>
                <button type="button" className="edit" onClick={() => document.getElementById(`child_first_name_${i}`)?.focus()}>Edit</button>
              </div>
            ) : null,
          )}
        </div>
      ) : null}

      <ConsentCheckbox checked={agreed} onChange={setAgreed}>
        <ConsentText parts={consentRegistration({ childNames: names, school: orgName })} />
      </ConsentCheckbox>
      <p className="legal-line">
        <ConsentText parts={CONSENT_ACCOUNT} />
      </p>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="footer-cta" style={{ paddingLeft: 0, paddingRight: 0 }}>
        <button type="submit" className={`btn btn-primary${agreed ? "" : " legal-off"}`} disabled={pending || !agreed}>
          {pending ? "Saving…" : "Continue"}
        </button>
      </div>
    </form>
  );
}
