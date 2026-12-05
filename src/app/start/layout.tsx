import { notFound } from "next/navigation";
import { selfServeSignupEnabled } from "@/lib/self-serve";

export const dynamic = "force-dynamic";

/** Covers /start and every sub-route: when self-serve signup is off the route does not exist. */
export default function StartLayout({ children }: { children: React.ReactNode }) {
  if (!selfServeSignupEnabled()) notFound();
  return children;
}
