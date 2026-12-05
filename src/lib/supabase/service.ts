import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Client for the cron email route. It uses only the public anon key: the email_cron_* database functions
 * are SECURITY DEFINER and refuse any call that doesn't carry the CRON_SECRET (checked against a stored
 * SHA-256 hash, migration 027). No service-role key is needed or used.
 */
export function createCronClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
