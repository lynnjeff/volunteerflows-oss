-- 027: let the cron email route run without the service-role key.
-- The three email_cron_* functions are SECURITY DEFINER and check the caller's token (CRON_SECRET, 256-bit random)
-- against the SHA-256 hash in private.email_cron_auth before doing anything (private.email_cron_ok). Without the
-- secret they raise 42501. This reverses the execute lockdown from 026 on purpose: the secret is the gate, so the
-- server needs only the public anon key. The hash itself is set out of band (never committed).
REVOKE ALL ON FUNCTION public.email_cron_due(text, text), public.email_cron_claim(text, uuid, text, text, text, text, text, text),
  public.email_cron_finish(text, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.email_cron_due(text, text), public.email_cron_claim(text, uuid, text, text, text, text, text, text),
  public.email_cron_finish(text, uuid, text, text, text) TO anon, authenticated, service_role;
