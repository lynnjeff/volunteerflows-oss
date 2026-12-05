"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/safe-next";
import { requestSignInCodeAction } from "@/app/actions/signin-code";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_SECONDS = 60;

function normalizeEmail(raw: string) {
  return raw.trim().toLowerCase();
}

function completeHref(nextPath: string) {
  const next = safeNextPath(nextPath, { allowOwnInvite: true });
  return `/auth/complete?next=${encodeURIComponent(next)}`;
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
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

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
          : "Couldn't send the code. Check the address and try again.",
      );
      return false;
    }
    setError(null);
    setWait(RESEND_SECONDS);
    setStep("code");
    setCode("");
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
      await sendCode(normalizeEmail(email));
    } finally {
      setPending(false);
    }
  }

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    const token = code.replace(/\D/g, "");
    if (token.length !== 6) {
      setError("Enter the 6-digit code from the email.");
      return;
    }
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
        setPending(false);
        return;
      }
    } catch {
      setError("Couldn't check the code. Check your connection and try again.");
      setPending(false);
      return;
    }
    window.location.assign(completeHref(nextPath));
  }

  if (step === "code") {
    return (
      <form onSubmit={onVerify} className="email-code">
        <p className="reg-sub">
          We sent a 6-digit code to <b>{email}</b>. Enter it below. It expires in 10 minutes.
        </p>
        <div className="field">
          <label htmlFor="otp-code">Sign-in code</label>
          <input
            id="otp-code"
            className="input-el otp-el"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            required
            autoFocus
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={pending || code.length !== 6}>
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
              setCode("");
              setError(null);
              setWait(0);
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
