import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Server-only service-role client (the `server-only` import makes a client-side import a build error).
 * Used solely to (1) ask whether an email may create a first-time Auth user because it is invited,
 * (2) create that user with email already confirmed so Supabase can email a 6-digit code,
 * (3) delete an uninvited first-time Google user, and (4) lift a ban this app set. Never import
 * this file from a client component. Never put the key in NEXT_PUBLIC_*.
 */
export function createAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
