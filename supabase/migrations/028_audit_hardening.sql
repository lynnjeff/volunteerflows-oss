-- 028: security-audit hardening (audit-2026-11-12 items 2, 6, 9, 14). Hardening only; no data is changed.

-- ===== Item 2: admin invites always get a use limit and an expiry =====================================
-- invites_guard already filled the defaults on INSERT. Now the function applies them too (belt and braces),
-- and a later UPDATE can no longer turn an admin link back into an unlimited / never-expiring one.
CREATE OR REPLACE FUNCTION private.invites_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'admin' THEN
      NEW.max_uses := COALESCE(NEW.max_uses, 1);
      NEW.expires_at := COALESCE(NEW.expires_at, now() + interval '7 days');
    END IF;
    IF current_user IN ('authenticated', 'anon') THEN NEW.use_count := 0; END IF;
  ELSE
    IF current_user IN ('authenticated', 'anon') AND NEW.use_count IS DISTINCT FROM OLD.use_count THEN
      RAISE EXCEPTION 'use_count is managed by the system';
    END IF;
    -- Only when the limit, expiry or role is being changed (revoking an old link is not affected).
    IF NEW.role = 'admin' AND (NEW.max_uses IS DISTINCT FROM OLD.max_uses
        OR NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.role IS DISTINCT FROM OLD.role) THEN
      NEW.max_uses := COALESCE(NEW.max_uses, 1);
      NEW.expires_at := COALESCE(NEW.expires_at, now() + interval '7 days');
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.create_invite(p_role text, p_expires_days integer DEFAULT NULL::integer, p_max_uses integer DEFAULT NULL::integer, p_replace boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_org uuid := private.current_org_id();
  v_me uuid := (private.current_app_user()).id;
  v_token text;
  v_n int;
  v_days int;
  v_max int;
BEGIN
  IF v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only'; END IF;
  IF p_role NOT IN ('parent', 'admin') THEN RAISE EXCEPTION 'Role must be parent or admin'; END IF;
  IF p_expires_days IS NOT NULL AND (p_expires_days < 1 OR p_expires_days > 365) THEN
    RAISE EXCEPTION 'Expiry must be between 1 and 365 days'; END IF;
  IF p_max_uses IS NOT NULL AND (p_max_uses < 1 OR p_max_uses > 10000) THEN
    RAISE EXCEPTION 'Max uses must be between 1 and 10000'; END IF;
  -- Admin links: blank means 1 use and 7 days, never unlimited.
  v_days := CASE WHEN p_role = 'admin' THEN COALESCE(p_expires_days, 7) ELSE p_expires_days END;
  v_max  := CASE WHEN p_role = 'admin' THEN COALESCE(p_max_uses, 1) ELSE p_max_uses END;
  SELECT count(*) INTO v_n FROM public.invites
   WHERE org_id = v_org AND revoked_at IS NULL AND created_at > now() - interval '1 day';
  IF v_n >= 50 THEN RAISE EXCEPTION 'Too many new invite links today. Try again tomorrow.'; END IF;
  IF p_replace AND p_role = 'parent' THEN
    UPDATE public.invites SET revoked_at = now()
     WHERE org_id = v_org AND role = 'parent' AND revoked_at IS NULL;
  END IF;
  v_token := translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_');
  INSERT INTO public.invites (org_id, token_hash, role, created_by, expires_at, max_uses)
  VALUES (v_org, encode(digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'), p_role, v_me,
          CASE WHEN v_days IS NULL THEN NULL ELSE now() + make_interval(days => v_days) END,
          v_max);
  RETURN v_token;
END $function$;

-- ===== Item 6: table grants =================================================================================
-- Signed-in and anonymous callers never need TRUNCATE, REFERENCES or TRIGGER. DELETE is kept only where a
-- DELETE (or ALL) policy applies to the role; without a policy RLS already hid every row, so nothing breaks.
REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON ALL TABLES IN SCHEMA public FROM anon, authenticated;  -- MAINTAIN: vacuum/analyze/lock-table rights (Postgres 17), also never needed
DO $$
DECLARE t record; r text;
BEGIN
  FOR t IN SELECT c.oid, c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') LOOP
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF has_table_privilege(r, t.oid, 'DELETE') AND NOT EXISTS (
           SELECT 1 FROM pg_policies p
            WHERE p.schemaname = 'public' AND p.tablename = t.relname AND p.cmd IN ('DELETE', 'ALL')
              AND (p.roles @> ARRAY[r]::name[] OR p.roles @> ARRAY['public']::name[])) THEN
        EXECUTE format('REVOKE DELETE ON public.%I FROM %I', t.relname, r);
      END IF;
    END LOOP;
  END LOOP;
  -- Tables created later should not get these grants either.
  BEGIN
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLES FROM anon, authenticated;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- ===== Item 6 (schema usage): anon no longer needs the private schema =======================================
-- The only anonymous entry point that ran as the caller was peek_invite (a thin wrapper over private.peek_invite).
-- It becomes SECURITY DEFINER (the private function it calls already is), then anon loses USAGE on private.
-- authenticated keeps USAGE: 16 of its wrappers and 46 RLS policies call private helpers as the caller.
CREATE OR REPLACE FUNCTION public.peek_invite(p_token text)
 RETURNS TABLE(org_name text, role text, valid boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT * FROM private.peek_invite(p_token); $function$;
REVOKE USAGE ON SCHEMA private FROM anon;

-- ===== Item 14: FORCE RLS on the email tables (fail closed) ==================================================
-- The table owner (postgres) bypasses RLS, so the SECURITY DEFINER functions keep working.
ALTER TABLE public.email_send_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_send_log FORCE ROW LEVEL SECURITY;
ALTER TABLE public.family_email_optouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_email_optouts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.org_email_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_email_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE private.email_cron_auth ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.email_cron_auth FORCE ROW LEVEL SECURITY;
ALTER TABLE private.email_unsub_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.email_unsub_key FORCE ROW LEVEL SECURITY;
ALTER TABLE private.user_org_pref ENABLE ROW LEVEL SECURITY;   -- no policies: closed to everyone but the owner

-- ===== Item 9: failed cron-secret checks are logged and rate-limited ========================================
-- A failed check must be written down even though the caller is refused, so the cron functions now return a
-- "refused" value instead of raising (a raise would roll the log row back). After 10 failures from one source
-- in 15 minutes, that source is refused for the rest of the window, even with the right secret. The window is
-- rolling, so the limit lifts by itself. Other sources, including the real cron, are not affected.
CREATE TABLE IF NOT EXISTS private.email_cron_failures (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  src text NOT NULL
);
CREATE INDEX IF NOT EXISTS email_cron_failures_src_at ON private.email_cron_failures (src, at);
ALTER TABLE private.email_cron_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.email_cron_failures FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private.email_cron_failures FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE private.email_cron_failures_id_seq FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.email_cron_src()
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE h jsonb; x text; parts text[];
BEGIN
  BEGIN h := nullif(current_setting('request.headers', true), '')::jsonb; EXCEPTION WHEN others THEN h := NULL; END;
  IF h IS NULL THEN RETURN 'internal'; END IF;
  x := nullif(btrim(coalesce(h->>'cf-connecting-ip', '')), '');
  IF x IS NULL THEN x := nullif(btrim(coalesce(h->>'x-real-ip', '')), ''); END IF;
  IF x IS NULL THEN
    parts := regexp_split_to_array(coalesce(h->>'x-forwarded-for', ''), '\s*,\s*');
    x := nullif(btrim(parts[array_length(parts, 1)]), '');
  END IF;
  RETURN left(coalesce(x, 'unknown'), 64);
END $function$;
REVOKE ALL ON FUNCTION private.email_cron_src() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.email_cron_gate(p_token text)
 RETURNS text
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE s text := private.email_cron_src(); n int; good boolean;
BEGIN
  SELECT count(*) INTO n FROM private.email_cron_failures WHERE src = s AND at > now() - interval '15 minutes';
  IF n >= 10 THEN RETURN 'limited'; END IF;
  good := p_token IS NOT NULL AND char_length(p_token) BETWEEN 32 AND 200
          AND EXISTS (SELECT 1 FROM private.email_cron_auth a
                      WHERE a.token_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex'));
  IF good THEN RETURN 'ok'; END IF;
  INSERT INTO private.email_cron_failures (src) VALUES (s);
  DELETE FROM private.email_cron_failures WHERE at < now() - interval '1 day';
  RETURN 'denied';
END $function$;
REVOKE ALL ON FUNCTION private.email_cron_gate(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.email_cron_ok(p_token text)
 RETURNS boolean
 LANGUAGE sql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT private.email_cron_gate(p_token) = 'ok'; $function$;

CREATE OR REPLACE FUNCTION public.email_cron_due(p_token text, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE g text := private.email_cron_gate(p_token);
BEGIN
  IF g <> 'ok' THEN
    RETURN jsonb_build_object('error', CASE WHEN g = 'limited' THEN 'rate_limited' ELSE 'not_allowed' END);
  END IF;
  IF p_kind = 'invite' THEN
    RETURN coalesce((SELECT jsonb_agg(x) FROM private.email_due(p_kind) x), '[]'::jsonb);
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(x || jsonb_build_object('family_id', y.fid,
             'opted_out', coalesce(private.family_opted_out((x->>'org_id')::uuid, y.fid), false),
             'unsub_token', private.unsub_token((x->>'org_id')::uuid, y.fid)))
    FROM private.email_due(p_kind) x
    CROSS JOIN LATERAL (SELECT private.email_target_family((x->>'org_id')::uuid, p_kind, x->>'target_key') AS fid) y), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.email_cron_claim(p_token text, p_org uuid, p_kind text, p_recipient text, p_target text, p_channel text, p_subject text, p_detail text)
 RETURNS uuid
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF private.email_cron_gate(p_token) <> 'ok' THEN RETURN NULL; END IF;
  RETURN private.email_claim(p_org, p_kind, p_recipient, p_target, p_channel, p_subject, p_detail);
END $function$;

CREATE OR REPLACE FUNCTION public.email_cron_finish(p_token text, p_id uuid, p_status text, p_provider text, p_detail text)
 RETURNS boolean
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF private.email_cron_gate(p_token) <> 'ok' THEN RETURN false; END IF;
  RETURN private.email_finish(p_id, NULL, p_status, p_provider, p_detail);
END $function$;
