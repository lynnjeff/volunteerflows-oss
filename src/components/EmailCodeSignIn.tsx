"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/safe-next";
import { requestSignInCodeAction } from "@/app/actions/signin-code";
import { maskEmail } from "@/lib/signin-code";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_SECONDS = 60;
const EMPTY = ["", "", "", "", "", ""] as const;

function normalizeEmail(raw: string) {
  return raw.trim().toLowerCase();
}

function completeHref(nextPath: string) {
  const next = safeNextPath(nextPath, { allowOwnInvite: true });
  return `/auth/complete?next=${encodeURIComponent(next)}`;
}

function tokenOf(digits: string[]) {
  return digits.join("");
}

export function EmailCodeSignIn({
  nextPath = "/dashboard",
  sendLabel = "Send code",
  inviteToken,
  familyCode,
}: {
  nextPath?: string;
  sendLabel?: string;
  inviteToken?: string;
  familyCode?: string;
}) {
  const [email, setEmail] = useState("");
  const [digits, setDigits] = useState<string[]>([...EMPTY]);
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [wait, setWait] = useState(0);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const submitting = useRef(false);
  const [refocus, setRefocus] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  useEffect(() => {
    if (refocus > 0 && !pending) focusBox(0);
  }, [refocus, pending]);

  function focusBox(i: number) {
    const el = boxes.current[Math.max(0, Math.min(5, i))];
    el?.focus();
    el?.select();
  }

  async function sendCode(address: string) {
    let result: Awaited<ReturnType<typeof requestSignInCodeAction>>;
    try {
      result = await requestSignInCodeAction(address, { inviteToken, familyCode, nextPath });
    } catch {
      setError("Couldn't send the code. Check your connection and try again.");
      return false;
    }
    if (!result.ok) {
      setError(
        result.error === "rate"
          ? "Please wait a minute before asking for another code."
          : "Couldn't send the code. Try again in a minute.",
      );
      return false;
    }
    setError(null);
    setWait(RESEND_SECONDS);
    setStep("code");
    setDigits([...EMPTY]);
    submitting.current = false;
    return true;
  }

  async function onSend(e: FormEvent) {
    e.preventDefault();
    const address = normalizeEmail(email);
    if (!EMAIL_RE.test(address)) {
      setError("Enter a valid email address.");
      return;
    }
    setEmail(address);
    setPending(true);
    try {
      await sendCode(address);
    } finally {
      setPending(false);
    }
  }

  async function onResend() {
    if (wait > 0 || pending) return;
    setPending(true);
    try {
      const ok = await sendCode(normalizeEmail(email));
      if (ok) setDigits([...EMPTY]);
    } finally {
      setPending(false);
    }
  }

  async function verifyToken(token: string) {
    if (token.length !== 6 || submitting.current || pending) return;
    submitting.current = true;
    setPending(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: verifyError } = await supabase.auth.verifyOtp({
        email: normalizeEmail(email),
        token,
        type: "email",
      });
      if (verifyError) {
        setError(
          verifyError.status === 429
            ? "Too many tries. Wait a few minutes, then try again."
            : verifyError.status && verifyError.status >= 500
              ? "Sign-in is having trouble right now. Try again in a minute."
              : "That code didn't work. Check it and try again, or ask for a new one.",
        );
        submitting.current = false;
        setPending(false);
        setDigits([...EMPTY]);
        setRefocus((n) => n + 1);
        return;
      }
    } catch {
      setError("Couldn't check the code. Check your connection and try again.");
      submitting.current = false;
      setPending(false);
      setDigits([...EMPTY]);
      setRefocus((n) => n + 1);
      return;
    }
    window.location.assign(completeHref(nextPath));
  }

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    const token = tokenOf(digits);
    if (token.length !== 6) {
      setError("Enter the 6-digit code from the email.");
      return;
    }
    await verifyToken(token);
  }

  function applyDigits(next: string[], focusIndex: number, submitIfComplete: boolean) {
    const trimmed = next.map((d) => d.replace(/\D/g, "").slice(-1));
    setDigits(trimmed);
    focusBox(focusIndex);
    const token = tokenOf(trimmed);
    if (submitIfComplete && token.length === 6) void verifyToken(token);
  }

  function onBoxChange(i: number, raw: string) {
    const incoming = raw.replace(/\D/g, "");
    if (incoming.length > 1) {
      const next = [...digits];
      for (let k = 0; k < incoming.length && i + k < 6; k++) next[i + k] = incoming[k];
      const filled = Math.min(i + incoming.length, 6);
      applyDigits(next, filled >= 6 ? 5 : filled, true);
      return;
    }
    const next = [...digits];
    next[i] = incoming.slice(-1);
    applyDigits(next, incoming ? i + 1 : i, Boolean(incoming));
  }

  function onBoxKeyDown(i: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace") {
      e.preventDefault();
      const next = [...digits];
      if (next[i]) {
        next[i] = "";
        applyDigits(next, i, false);
      } else if (i > 0) {
        next[i - 1] = "";
        applyDigits(next, i - 1, false);
      }
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusBox(i - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      focusBox(i + 1);
    }
  }

  function onBoxPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!text) return;
    e.preventDefault();
    const next = Array.from({ length: 6 }, (_, j) => text[j] ?? "");
    applyDigits(next, text.length >= 6 ? 5 : text.length, true);
  }

  const token = tokenOf(digits);

  if (step === "code") {
    return (
      <form onSubmit={onVerify} className="email-code">
        <p className="reg-sub">
          We sent a 6-digit code to <b>{maskEmail(email)}</b>. Enter it below. It expires in 10 minutes.
        </p>
        <div className="field">
          <span className="otp-legend" id="otp-legend">
            Sign-in code
          </span>
          <div className="otp-boxes" role="group" aria-labelledby="otp-legend">
            {digits.map((d, i) => (
              <input
                key={i}
                ref={(el) => {
                  boxes.current[i] = el;
                }}
                id={i === 0 ? "otp-digit-1" : undefined}
                className="input-el otp-box"
                inputMode="numeric"
                autoComplete={i === 0 ? "one-time-code" : "off"}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                pattern="[0-9]*"
                maxLength={i === 0 ? 6 : 1}
                value={d}
                disabled={pending}
                autoFocus={i === 0}
                aria-label={`Digit ${i + 1} of 6`}
                onChange={(e) => onBoxChange(i, e.target.value)}
                onKeyDown={(e) => onBoxKeyDown(i, e)}
                onPaste={onBoxPaste}
                onFocus={(e) => e.currentTarget.select()}
              />
            ))}
          </div>
        </div>
        <button type="submit" className="btn btn-primary" disabled={pending || token.length !== 6}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
        <p className="hint">
          <button type="button" className="linkish" onClick={onResend} disabled={pending || wait > 0}>
            {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
          </button>
          {" · "}
          <button
            type="button"
            className="linkish"
            onClick={() => {
              setStep("email");
              setDigits([...EMPTY]);
              setError(null);
              setWait(0);
              submitting.current = false;
            }}
          >
            Use a different email
          </button>
        </p>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    );
  }

  return (
    <form onSubmit={onSend} className="email-code">
      <div className="field">
        <label htmlFor="otp-email">Email</label>
        <input
          id="otp-email"
          className="input-el"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
        />
      </div>
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Sending…" : sendLabel}
      </button>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
