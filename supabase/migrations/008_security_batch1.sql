-- 008: QA audit Batch 1 (security)

-- ===== 2) Last-admin guard + role change audit =====
CREATE TABLE IF NOT EXISTS public.role_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  target_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  old_role text,
  new_role text,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS role_changes_org_idx ON public.role_changes(org_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS role_changes_actor_idx ON public.role_changes(actor_user_id);
CREATE INDEX IF NOT EXISTS role_changes_target_idx ON public.role_changes(target_user_id);
ALTER TABLE public.role_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_changes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.role_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.role_changes TO authenticated;
GRANT ALL ON TABLE public.role_changes TO service_role;
DROP POLICY IF EXISTS role_changes_select_admin ON public.role_changes;
CREATE POLICY role_changes_select_admin ON public.role_changes FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));

CREATE OR REPLACE FUNCTION private.app_users_last_admin_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.role <> 'admin' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND NEW.role = 'admin' THEN RETURN NEW; END IF;
  -- Org itself being deleted (cascade): allow.
  PERFORM 1 FROM public.organizations WHERE id = OLD.org_id FOR UPDATE;
  IF NOT FOUND THEN RETURN COALESCE(NEW, OLD); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_users
                 WHERE org_id = OLD.org_id AND role = 'admin' AND id <> OLD.id) THEN
    RAISE EXCEPTION 'Cannot remove or demote the last admin of an organization';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS app_users_last_admin_guard ON public.app_users;
CREATE TRIGGER app_users_last_admin_guard BEFORE UPDATE OF role OR DELETE ON public.app_users
  FOR EACH ROW EXECUTE FUNCTION private.app_users_last_admin_guard();

CREATE OR REPLACE FUNCTION private.app_users_log_role_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    INSERT INTO public.role_changes(org_id, actor_user_id, target_user_id, old_role, new_role)
    VALUES (NEW.org_id, private.current_app_user_id(), NEW.id, OLD.role, NEW.role);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS app_users_log_role_change ON public.app_users;
CREATE TRIGGER app_users_log_role_change AFTER UPDATE OF role ON public.app_users
  FOR EACH ROW EXECUTE FUNCTION private.app_users_log_role_change();

-- ===== 3) Invite expiry / max uses =====
ALTER TABLE public.invites
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS max_uses integer,
  ADD COLUMN IF NOT EXISTS use_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.invites DROP CONSTRAINT IF EXISTS invites_max_uses_check;
ALTER TABLE public.invites ADD CONSTRAINT invites_max_uses_check CHECK (max_uses IS NULL OR max_uses BETWEEN 1 AND 10000);
ALTER TABLE public.invites DROP CONSTRAINT IF EXISTS invites_use_count_check;
ALTER TABLE public.invites ADD CONSTRAINT invites_use_count_check CHECK (use_count >= 0);
-- derive counter from existing redemption log
UPDATE public.invites i SET use_count = r.n
FROM (SELECT invite_id, count(*)::int n FROM public.invite_redemptions GROUP BY 1) r
WHERE r.invite_id = i.id AND i.use_count <> r.n;

CREATE OR REPLACE FUNCTION private.invites_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'admin' THEN
      NEW.max_uses := COALESCE(NEW.max_uses, 1);
      NEW.expires_at := COALESCE(NEW.expires_at, now() + interval '7 days');
    END IF;
    IF current_user IN ('authenticated', 'anon') THEN NEW.use_count := 0; END IF;
  ELSIF current_user IN ('authenticated', 'anon') AND NEW.use_count IS DISTINCT FROM OLD.use_count THEN
    RAISE EXCEPTION 'use_count is managed by the system';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS invites_guard ON public.invites;
CREATE TRIGGER invites_guard BEFORE INSERT OR UPDATE ON public.invites
  FOR EACH ROW EXECUTE FUNCTION private.invites_guard();

CREATE OR REPLACE FUNCTION private.peek_invite(p_token text)
RETURNS TABLE(org_name text, role text, valid boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE v_hash text;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 OR length(p_token) > 256 THEN
    RETURN QUERY SELECT NULL::text, NULL::text, false; RETURN;
  END IF;
  v_hash := encode(digest(convert_to(trim(p_token), 'UTF8'), 'sha256'), 'hex');
  RETURN QUERY
  SELECT o.name, i.role, true
  FROM public.invites i JOIN public.organizations o ON o.id = i.org_id
  WHERE i.token_hash = v_hash
    AND i.revoked_at IS NULL
    AND (i.expires_at IS NULL OR i.expires_at > now())
    AND (i.max_uses IS NULL OR i.use_count < i.max_uses)
  LIMIT 1;
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::text, NULL::text, false; END IF;
END $$;

CREATE OR REPLACE FUNCTION private.redeem_invite(p_token text)
RETURNS public.app_users
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE
  v_hash text;
  v_invite public.invites%ROWTYPE;
  v_user public.app_users%ROWTYPE;
  v_email text;
  v_name text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF p_token IS NULL OR length(trim(p_token)) < 16 OR length(p_token) > 256 THEN
    RAISE EXCEPTION 'Invalid invite token';
  END IF;
  v_hash := encode(digest(convert_to(trim(p_token), 'UTF8'), 'sha256'), 'hex');

  SELECT * INTO v_invite FROM public.invites
  WHERE token_hash = v_hash AND revoked_at IS NULL
  LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or revoked invite'; END IF;

  SELECT * INTO v_user FROM public.app_users WHERE auth_user_id = auth.uid() LIMIT 1;
  IF FOUND THEN
    IF v_user.org_id = v_invite.org_id THEN RETURN v_user; END IF;
    RAISE EXCEPTION 'Already a member of another organization';
  END IF;

  IF v_invite.expires_at IS NOT NULL AND v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'This invite has expired';
  END IF;
  IF v_invite.max_uses IS NOT NULL AND v_invite.use_count >= v_invite.max_uses THEN
    RAISE EXCEPTION 'This invite has already been used';
  END IF;

  SELECT u.email, COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name')
  INTO v_email, v_name FROM auth.users u WHERE u.id = auth.uid();

  INSERT INTO public.app_users (auth_user_id, org_id, email, full_name, role, registration_complete)
  VALUES (auth.uid(), v_invite.org_id, COALESCE(v_email, ''), left(v_name, 120), v_invite.role, false)
  RETURNING * INTO v_user;

  INSERT INTO public.invite_redemptions (invite_id, user_id) VALUES (v_invite.id, v_user.id);
  UPDATE public.invites SET use_count = use_count + 1 WHERE id = v_invite.id;
  RETURN v_user;
END $$;

-- ===== 4) Email lock + length limits =====
CREATE OR REPLACE FUNCTION private.app_users_email_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_auth_email text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
  SELECT email INTO v_auth_email FROM auth.users WHERE id = NEW.auth_user_id;
  IF v_auth_email IS NULL THEN
    IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Email is managed by your sign-in account'; END IF;
    RETURN NEW;
  END IF;
  IF lower(NEW.email) IS DISTINCT FROM lower(v_auth_email) THEN
    RAISE EXCEPTION 'Email is managed by your sign-in account';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS app_users_email_lock ON public.app_users;
CREATE TRIGGER app_users_email_lock BEFORE INSERT OR UPDATE OF email ON public.app_users
  FOR EACH ROW EXECUTE FUNCTION private.app_users_email_lock();

ALTER TABLE public.app_users
  ADD CONSTRAINT app_users_full_name_len CHECK (full_name IS NULL OR length(full_name) <= 120),
  ADD CONSTRAINT app_users_phone_len CHECK (phone IS NULL OR length(phone) <= 40),
  ADD CONSTRAINT app_users_email_len CHECK (length(email) <= 320);
ALTER TABLE public.children
  ADD CONSTRAINT children_first_name_len CHECK (length(first_name) BETWEEN 1 AND 80),
  ADD CONSTRAINT children_grade_len CHECK (grade IS NULL OR length(grade) <= 40),
  ADD CONSTRAINT children_classroom_len CHECK (classroom IS NULL OR length(classroom) <= 80);

-- ===== 5) invite_redemptions: only redeem_invite writes =====
DROP POLICY IF EXISTS invite_redemptions_insert_self ON public.invite_redemptions;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.invite_redemptions FROM authenticated, anon;

-- ===== Cancel after slot start blocked (parents) =====
CREATE OR REPLACE FUNCTION private.signups_no_late_cancel()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT private.is_admin()
     AND NEW.status = 'canceled' AND OLD.status IS DISTINCT FROM 'canceled'
     AND EXISTS (SELECT 1 FROM public.event_slots s WHERE s.id = NEW.slot_id AND s.start_at <= now()) THEN
    RAISE EXCEPTION 'This slot has already started and can no longer be canceled';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS signups_no_late_cancel ON public.signups;
CREATE TRIGGER signups_no_late_cancel BEFORE UPDATE OF status ON public.signups
  FOR EACH ROW EXECUTE FUNCTION private.signups_no_late_cancel();

-- ===== calendar_slots: error on > 45 day range =====
CREATE OR REPLACE FUNCTION private.calendar_slots(p_from timestamptz, p_to timestamptz)
RETURNS TABLE(id uuid, event_id uuid, event_title text, title text, description text, location text,
  start_at timestamptz, end_at timestamptz, capacity integer, taken integer, my_signup_id uuid, my_status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'Invalid date range' USING ERRCODE = '22023';
  END IF;
  IF p_to - p_from > interval '45 days' THEN
    RAISE EXCEPTION 'Date range too large (max 45 days)' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT s.id, s.event_id, e.title, s.title, COALESCE(s.description, e.description),
         COALESCE(s.location, e.location), s.start_at, s.end_at, s.capacity,
         (SELECT count(*)::int FROM public.signups g
           WHERE g.slot_id = s.id AND g.status IN ('signed_up', 'completed')),
         m.id, m.status
  FROM public.event_slots s
  JOIN public.events e ON e.id = s.event_id
  LEFT JOIN LATERAL (
    SELECT g.id, g.status FROM public.signups g
    WHERE g.slot_id = s.id AND g.user_id = private.current_app_user_id()
      AND g.status IN ('signed_up', 'completed', 'no_show')
    LIMIT 1
  ) m ON true
  WHERE s.org_id = private.current_org_id()
    AND s.archived_at IS NULL AND e.archived_at IS NULL AND e.status = 'published'
    AND s.start_at >= p_from AND s.start_at < p_to
  ORDER BY s.start_at, s.title;
END $$;

REVOKE ALL ON FUNCTION private.app_users_last_admin_guard(), private.app_users_log_role_change(),
  private.invites_guard(), private.app_users_email_lock(), private.signups_no_late_cancel() FROM PUBLIC, anon, authenticated;
