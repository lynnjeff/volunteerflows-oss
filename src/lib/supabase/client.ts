import { createBrowserClient } from "@supabase/ssr";
import { orgHeaders } from "@/lib/org-cookie";

/** Pass the page's orgId so reads/writes resolve against that school. */
export function createClient(orgId?: string | null) {
  const headers = orgHeaders(orgId);
  const scoped = Object.keys(headers).length > 0;
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    scoped ? { global: { headers }, isSingleton: false } : undefined,
  );
}
