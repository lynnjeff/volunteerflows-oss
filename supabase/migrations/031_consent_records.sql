-- 031: consent records. Additive only: one new table, two new functions. No existing table, function or grant is changed.
--
-- When a parent ticks the agreement box (registration) or an invited parent ticks it (family join), the app calls
-- public.record_consent(kind, wording_version[, family_code]) once. The database works out who the user is, which school
-- and which family; the browser never sends a user, school or family id. Re-sending the same acceptance changes nothing.
--
--  * Reading: a signed-in user sees only their own rows. A school admin sees their current school's rows (follows the school
--    switcher). Nobody else, and anon sees nothing.
--  * Writing: ONLY through record_consent (SECURITY DEFINER). Signed-in users have no INSERT, UPDATE, DELETE, TRUNCATE
--    privilege and no write policy, so a record can't be forged, edited or removed from the browser.
--  * Retention (Legal's answer): consent records OUTLIVE the account. user_id is ON DELETE SET NULL, so deleting an account
--    keeps the row (kind, wording_version, created_at, school and family) with user_id NULL. Each row also carries
--    email_hash = HMAC-SHA256(lower(btrim(email)), secret salt), computed INSIDE record_consent at insert time from auth.users
--    (never passed in by the browser), so Legal can later show "this email accepted version X" without storing the email.
--    The salt lives in private.consent_salt (private schema, RLS forced, no grants to anyone but the owner role, generated in
--    the database, never returned by any function). orphaned_at is stamped by a trigger the moment user_id becomes NULL.
--  * PURGE POLICY (documented, NOT automated yet; nothing can be that old): orphaned rows (user_id IS NULL) are to be deleted
--    4 YEARS after orphaned_at:  DELETE FROM public.consent_records WHERE user_id IS NULL AND orphaned_at < now() - interval '4 years';
--    Run it as the database owner by hand or from a future scheduled job. See runbooks/consent-retention.md.
--  * Orphaned rows are unreadable to ordinary users (user_id NULL never equals auth.uid()); school admins of the row's school
--    can still read them through the existing admin policy. email_hash is NOT readable by signed-in users (column grant below).
--  * RLS is enabled and FORCED (same as 028). The owner role keeps BYPASSRLS, which is what the definer function runs as.
--
-- The app works without this migration: if the table/function is missing it skips the record and logs one server note
-- (see src/lib/consent-record.ts). Any other error stops the action.
--
-- ROLLBACK (nothing else depends on these objects):
--   DROP FUNCTION IF EXISTS public.record_consent(text, text, text);
--   DROP FUNCTION IF EXISTS private.record_consent(text, text, text);
--   DROP TABLE IF EXISTS public.consent_records;
--   DROP FUNCTION IF EXISTS private.consent_records_guard();
--   DROP TABLE IF EXISTS private.consent_salt;   -- only if the records are gone too: hashes can't be re-derived without it

-- ===== salt for email_hash (private, closed to every API role; same pattern as private.calendar_key in 029) =======
CREATE TABLE IF NOT EXISTS private.consent_salt (
  id int PRIMARY KEY CHECK (id = 1),
  k bytea NOT NULL CHECK (octet_length(k) >= 32),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO private.consent_salt (id, k) VALUES (1, extensions.gen_random_bytes(32)) ON CONFLICT (id) DO NOTHING;
ALTER TABLE private.consent_salt ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.consent_salt FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private.consent_salt FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.consent_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NULL REFERENCES auth.users (id) ON DELETE SET NULL,
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  family_id uuid NULL REFERENCES public.families (id) ON DELETE SET NULL,
  kind text NOT NULL,
  wording_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  email_hash text NOT NULL,
  orphaned_at timestamptz NULL,
  CONSTRAINT consent_records_hash_chk CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT consent_records_orphan_chk CHECK ((user_id IS NULL) = (orphaned_at IS NOT NULL)),
  CONSTRAINT consent_records_kind_chk CHECK (kind IN ('registration', 'family_join')),
  CONSTRAINT consent_records_version_chk CHECK (char_length(wording_version) BETWEEN 1 AND 40)
);
-- One record per person, school, kind, wording version and family (family_id may be null).
CREATE UNIQUE INDEX IF NOT EXISTS consent_records_once
  ON public.consent_records (user_id, org_id, kind, wording_version, (COALESCE(family_id, '00000000-0000-0000-0000-000000000000'::uuid)));
CREATE INDEX IF NOT EXISTS consent_records_org_created ON public.consent_records (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS consent_records_email_hash ON public.consent_records (email_hash);

ALTER TABLE public.consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_records FORCE ROW LEVEL SECURITY;

-- Revoke everything (including the Supabase default INSERT/UPDATE/DELETE/TRUNCATE grants), then give back read access only.
REVOKE ALL ON public.consent_records FROM PUBLIC, anon, authenticated;
-- Column-level read: everything except email_hash (the hash is for Legal/owner use, not for the app's users).
GRANT SELECT (id, user_id, org_id, family_id, kind, wording_version, created_at) ON public.consent_records TO authenticated;

-- A row can never be edited. The ONLY change ever allowed is the account-deletion action (user_id -> NULL), which also stamps orphaned_at.
CREATE OR REPLACE FUNCTION private.consent_records_guard() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $f$
BEGIN
  IF OLD.user_id IS NOT NULL AND NEW.user_id IS NULL
     AND NEW.id = OLD.id AND NEW.org_id IS NOT DISTINCT FROM OLD.org_id AND NEW.family_id IS NOT DISTINCT FROM OLD.family_id
     AND NEW.kind = OLD.kind AND NEW.wording_version = OLD.wording_version AND NEW.created_at = OLD.created_at
     AND NEW.email_hash = OLD.email_hash THEN
    NEW.orphaned_at := now();
    RETURN NEW;
  END IF;
  -- family_id may become NULL when a family is deleted (FK ON DELETE SET NULL); nothing else may change.
  IF NEW.id = OLD.id AND NEW.org_id = OLD.org_id AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id AND NEW.family_id IS NULL AND OLD.family_id IS NOT NULL
     AND NEW.kind = OLD.kind AND NEW.wording_version = OLD.wording_version AND NEW.created_at = OLD.created_at
     AND NEW.email_hash = OLD.email_hash AND NEW.orphaned_at IS NOT DISTINCT FROM OLD.orphaned_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'consent records cannot be changed';
END $f$;
REVOKE ALL ON FUNCTION private.consent_records_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS consent_records_guard ON public.consent_records;
CREATE TRIGGER consent_records_guard BEFORE UPDATE ON public.consent_records FOR EACH ROW EXECUTE FUNCTION private.consent_records_guard();

DROP POLICY IF EXISTS consent_select_own ON public.consent_records;
CREATE POLICY consent_select_own ON public.consent_records FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS consent_select_org_admin ON public.consent_records;
CREATE POLICY consent_select_org_admin ON public.consent_records FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
-- No INSERT / UPDATE / DELETE policies: those commands match no row for signed-in users, and they hold no such privilege either.

CREATE OR REPLACE FUNCTION private.record_consent(p_kind text, p_version text, p_code text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ver text := btrim(coalesce(p_version, ''));
  v_org uuid;
  v_fam uuid;
  v_id uuid;
  v_email text;
  v_hash text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('registration', 'family_join') THEN RAISE EXCEPTION 'Unknown consent kind'; END IF;
  IF v_ver = '' OR char_length(v_ver) > 40 THEN RAISE EXCEPTION 'Invalid wording version'; END IF;

  IF p_kind = 'registration' THEN
    -- the school the person is registering at (follows the school they are currently in) and their family there
    SELECT org_id INTO v_org FROM public.app_users WHERE id = private.current_app_user_id();
    IF v_org IS NULL THEN RAISE EXCEPTION 'No school membership'; END IF;
    v_fam := private.my_family_id();
  ELSE
    -- family join happens before the person is in the family: the family and school come from the invite code
    SELECT f.id, f.org_id INTO v_fam, v_org FROM public.families f WHERE f.invite_code = btrim(coalesce(p_code, ''));
    IF v_fam IS NULL THEN RAISE EXCEPTION 'This family link is not valid'; END IF;
  END IF;

  -- who accepted, as a salted hash: the email comes from the account (never from the caller); the salt never leaves the database
  SELECT lower(btrim(u.email)) INTO v_email FROM auth.users u WHERE u.id = v_uid;
  v_email := nullif(coalesce(v_email, lower(btrim(auth.jwt() ->> 'email'))), '');
  IF v_email IS NULL THEN RAISE EXCEPTION 'No email on this account'; END IF;
  SELECT encode(extensions.hmac(convert_to(v_email, 'UTF8'), k.k, 'sha256'), 'hex') INTO v_hash FROM private.consent_salt k WHERE k.id = 1;
  IF v_hash IS NULL THEN RAISE EXCEPTION 'Consent salt missing'; END IF;

  INSERT INTO public.consent_records (user_id, org_id, family_id, kind, wording_version, email_hash)
  VALUES (v_uid, v_org, v_fam, p_kind, v_ver, v_hash)
  ON CONFLICT (user_id, org_id, kind, wording_version, (COALESCE(family_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  DO NOTHING
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('recorded', v_id IS NOT NULL);
END $function$;

CREATE OR REPLACE FUNCTION public.record_consent(p_kind text, p_version text, p_code text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT private.record_consent(p_kind, p_version, p_code); $function$;

REVOKE ALL ON FUNCTION private.record_consent(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_consent(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_consent(text, text, text) TO authenticated, service_role;
