"use client";

import type { ReactNode } from "react";
import { usePendingCtx } from "@/components/ActionForm";

/** Submit button that asks via the in-app dialog (inside <ActionForm>) first. */
export function ConfirmSubmit({ message, className, children, confirmLabel = "Remove" }: { message: string; className?: string; children: ReactNode; confirmLabel?: string }) {
  const busy = usePendingCtx() ?? false;
  return (
    <button type="submit" className={className} disabled={busy} data-confirm={message} data-confirm-label={confirmLabel} data-danger="1">
      {children}
    </button>
  );
}
