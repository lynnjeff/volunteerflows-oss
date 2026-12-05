"use client";

import { createContext, useContext, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { ActionResult } from "@/lib/action-result";
import { confirmDialog, toast, type ConfirmOpts } from "@/components/ui/feedback";

export const PendingCtx = createContext<boolean | null>(null);
export const usePendingCtx = () => useContext(PendingCtx);

/**
 * Form that calls a server action and handles the result on the client:
 * pending state ends as soon as the action returns (not when navigation
 * finishes), feedback shows as a toast, and we navigate/refresh ourselves.
 */
export function ActionForm({
  action,
  children,
  className,
  style,
  confirm,
  resetOnOk,
  onDone,
}: {
  action: (fd: FormData) => Promise<ActionResult | void>;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  confirm?: ConfirmOpts;
  resetOnOk?: boolean;
  onDone?: (r: ActionResult) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy.current) return;
    const form = e.currentTarget;
    const fd = new FormData(form, (e.nativeEvent as SubmitEvent).submitter ?? undefined);
    const btn = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const ask = confirm ?? (btn?.dataset.confirm ? { title: btn.dataset.confirm, confirmLabel: btn.dataset.confirmLabel, danger: btn.dataset.danger === "1" } : undefined);
    if (ask && !(await confirmDialog(ask))) return;
    busy.current = true;
    setPending(true);
    let r: ActionResult = {};
    try {
      r = (await action(fd)) ?? {};
    } catch (err) {
      // redirect() thrown from the action (e.g. session expired) is handled by Next.
      if ((err as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT")) throw err;
      r = { error: "Something went wrong. Please try again." };
    } finally {
      busy.current = false;
      setPending(false);
    }
    if (r.error) toast(r.error, { kind: "error" });
    else if (r.ok) toast(r.ok);
    if (!r.error && resetOnOk) form.reset();
    onDone?.(r);
    const sp = new URLSearchParams(window.location.search);
    const stale = ["ok", "err", "edit"].filter((k) => sp.has(k));
    if (!r.error && r.to && r.to.split("?")[0] !== pathname) router.push(r.to);
    else if (!r.error && stale.length) {
      stale.forEach((k) => sp.delete(k));
      const q = sp.toString();
      router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    } else router.refresh();
  }

  return (
    <PendingCtx.Provider value={pending}>
      <form onSubmit={onSubmit} className={className} style={style} aria-busy={pending}>
        {children}
      </form>
    </PendingCtx.Provider>
  );
}
