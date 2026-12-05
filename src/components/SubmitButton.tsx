"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { usePendingCtx } from "@/components/ActionForm";

/**
 * Submit button that disables itself and shows a pending label while the form
 * action runs. `confirm` opens the in-app dialog (handled by <ActionForm>).
 */
export function SubmitButton({
  children,
  pending,
  className,
  confirm,
  confirmLabel,
  danger,
}: {
  children: ReactNode;
  pending?: string;
  className?: string;
  confirm?: string;
  confirmLabel?: string;
  danger?: boolean;
}) {
  const ctx = usePendingCtx();
  const { pending: fs } = useFormStatus();
  const busy = ctx ?? fs;
  return (
    <button
      type="submit"
      className={className}
      disabled={busy}
      aria-busy={busy}
      data-confirm={confirm}
      data-confirm-label={confirmLabel}
      data-danger={danger ? "1" : undefined}
    >
      {busy ? (pending ?? "Working…") : children}
    </button>
  );
}
