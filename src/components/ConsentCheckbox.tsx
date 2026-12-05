"use client";

import { CONSENT_VERSION } from "@/lib/consent";

/** Required, unchecked-by-default agreement box. Its value is the wording version, which the server checks. */
export function ConsentCheckbox({
  checked,
  onChange,
  children,
  name = "consent",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  children: React.ReactNode;
  name?: string;
}) {
  return (
    <label className={`legal-check${checked ? " on" : ""}`}>
      <input
        type="checkbox"
        className="legal-input"
        name={name}
        value={CONSENT_VERSION}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        required
      />
      <span className="legal-box" aria-hidden="true">
        {checked ? (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        ) : null}
      </span>
      <span className="legal-check-label">{children}</span>
    </label>
  );
}
