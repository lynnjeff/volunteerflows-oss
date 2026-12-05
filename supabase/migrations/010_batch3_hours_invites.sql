-- 010: manual hours, invite management RPCs (Batch 3). Does not modify existing invite rows.

-- ===== manual_hours =====
CREATE TABLE IF NOT EXISTS public.manual_hours (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  hours numeric(6,2) NOT NULL,
  note text NOT NULL,
  created_by uuid NULL REFERENCES public.app_users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT manual_hours_user_same_org FOREIGN KEY (user_id, org_id)
    REFERENCES public.app_users (id, org_id) ON DELETE CASCADE,
  CONSTRAINT manual_hours_hours_range CHECK (hours > 0 AND hours <= 200),
  CONSTRAINT manual_hours_note_len CHECK (char_length(btrim(note)) BETWEEN 3 AND 500)
);
CREATE INDEX IF NOT EXISTS manual_hours_org_user_idx ON public.manual_hours (org_id, user_id);
CREATE INDEX IF NOT EXISTS manual_hours_user_idx ON public.manual_hours (user_id);
CREATE INDEX IF NOT EXISTS manual_hours_created_by_idx ON public.manual_hours (created_by);
ALTER TABLE public.manual_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_hours FORCE ROW LEVEL SECURITY;

-- created_by is always the acting admin; cap entries per volunteer
CREATE OR REPLACE FUNCTION private.manual_hours_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    NEW.created_by := (private.current_app_user()).id;
    NEW.created_at := now();
  END IF;
  NEW.note := btrim(NEW.note);
  IF (SELECT count(*) FROM public.manual_hours WHERE user_id = NEW.user_id) >= 200 THEN
    RAISE EXCEPTION 'This volunteer already has 200 manual entries';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS manual_hours_guard ON public.manual_hours;
CREATE TRIGGER manual_hours_guard BEFORE INSERT ON public.manual_hours
  FOR EACH ROW EXECUTE FUNCTION private.manual_hours_guard();
REVOKE ALL ON FUNCTION private.manual_hours_guard() FROM PUBLIC, anon, authenticated;

-- Spec: admins only write. Parents may read their own (for their total).
REVOKE ALL ON TABLE public.manual_hours FROM PUBLIC, anon;
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.manual_hours FROM authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.manual_hours TO authenticated;
GRANT ALL ON TABLE public.manual_hours TO service_role;

DROP POLICY IF EXISTS manual_hours_select ON public.manual_hours;
CREATE POLICY manual_hours_select ON public.manual_hours FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id())
         AND ((SELECT private.is_admin()) OR user_id = (SELECT (private.current_app_user()).id)));
DROP POLICY IF EXISTS manual_hours_insert_admin ON public.manual_hours;
CREATE POLICY manual_hours_insert_admin ON public.manual_hours FOR INSERT TO authenticated
  WITH CHECK (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
DROP POLICY IF EXISTS manual_hours_delete_admin ON public.manual_hours;
CREATE POLICY manual_hours_delete_admin ON public.manual_hours FOR DELETE TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));

-- ===== Invites: create / revoke via RPC (token returned once, only hash stored) =====
CREATE OR REPLACE FUNCTION public.create_invite(
  p_role text, p_expires_days int DEFAULT NULL, p_max_uses int DEFAULT NULL, p_replace boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE
  v_org uuid := private.current_org_id();
  v_me uuid := (private.current_app_user()).id;
  v_token text;
  v_n int;
BEGIN
  IF v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only'; END IF;
  IF p_role NOT IN ('parent', 'admin') THEN RAISE EXCEPTION 'Role must be parent or admin'; END IF;
  IF p_expires_days IS NOT NULL AND (p_expires_days < 1 OR p_expires_days > 365) THEN
    RAISE EXCEPTION 'Expiry must be between 1 and 365 days'; END IF;
  IF p_max_uses IS NOT NULL AND (p_max_uses < 1 OR p_max_uses > 10000) THEN
    RAISE EXCEPTION 'Max uses must be between 1 and 10000'; END IF;
  SELECT count(*) INTO v_n FROM public.invites
   WHERE org_id = v_org AND revoked_at IS NULL AND created_at > now() - interval '1 day';
  IF v_n >= 50 THEN RAISE EXCEPTION 'Too many new invite links today. Try again tomorrow.'; END IF;
  IF p_replace AND p_role = 'parent' THEN
    -- "revoke it and generate a new one": old parent links die immediately
    UPDATE public.invites SET revoked_at = now()
     WHERE org_id = v_org AND role = 'parent' AND revoked_at IS NULL;
  END IF;
  v_token := translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_');
  INSERT INTO public.invites (org_id, token_hash, role, created_by, expires_at, max_uses)
  VALUES (v_org, encode(digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'), p_role, v_me,
          CASE WHEN p_expires_days IS NULL THEN NULL ELSE now() + make_interval(days => p_expires_days) END,
          p_max_uses);
  RETURN v_token;
END $$;

CREATE OR REPLACE FUNCTION public.revoke_invite(p_invite uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only'; END IF;
  UPDATE public.invites SET revoked_at = now()
   WHERE id = p_invite AND org_id = private.current_org_id() AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That link was not found or is already revoked'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.create_invite(text, int, int, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_invite(text, int, int, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_invite(uuid) TO authenticated, service_role;
