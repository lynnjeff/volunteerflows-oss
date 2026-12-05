-- 016: multi-org foundation (additive; behaves identically while every user has one membership).
-- * Current membership = app_users row for auth.uid() in the org named by request header x-vf-org
--   (only honoured if the user really belongs to that org), else user_org_pref.last_org_id, else oldest.
-- * app_users own-row SELECT/UPDATE policies limited to the current org, so callers that read
--   "my app_users row" (incl. the current live app) always see exactly one row.
-- * New: organizations.school_year/created_by, private.user_org_pref, my_memberships(), set_current_org().

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS school_year text,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.organizations ADD CONSTRAINT organizations_school_year_len CHECK (school_year IS NULL OR char_length(school_year) <= 20);
CREATE INDEX IF NOT EXISTS organizations_created_by_idx ON public.organizations(created_by);

CREATE UNIQUE INDEX IF NOT EXISTS app_users_auth_org_unique ON public.app_users(auth_user_id, org_id);

CREATE TABLE IF NOT EXISTS private.user_org_pref (
  auth_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  last_org_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.user_org_pref FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.org_hint()
 RETURNS uuid LANGUAGE plpgsql STABLE SET search_path TO 'pg_temp'
AS $$
DECLARE v text;
BEGIN
  v := btrim(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-vf-org', ''));
  IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NULL; END IF;
  RETURN v::uuid;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION private.current_app_user_id()
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT au.id FROM public.app_users au
  LEFT JOIN private.user_org_pref p ON p.auth_user_id = au.auth_user_id
  WHERE au.auth_user_id = auth.uid()
  ORDER BY (au.org_id = private.org_hint()) IS TRUE DESC,
           (au.org_id = p.last_org_id) IS TRUE DESC,
           au.created_at, au.id
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_app_user()
 RETURNS app_users LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT * FROM public.app_users WHERE id = private.current_app_user_id(); $$;

CREATE OR REPLACE FUNCTION private.current_org_id()
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT org_id FROM public.app_users WHERE id = private.current_app_user_id(); $$;

CREATE OR REPLACE FUNCTION private."current_role"()
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT role FROM public.app_users WHERE id = private.current_app_user_id(); $$;

CREATE OR REPLACE FUNCTION private.is_admin()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT EXISTS (SELECT 1 FROM public.app_users WHERE id = private.current_app_user_id() AND role = 'admin'); $$;

CREATE OR REPLACE FUNCTION private.my_family_id()
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT fm.family_id FROM public.family_members fm WHERE fm.user_id = private.current_app_user_id(); $$;

REVOKE ALL ON FUNCTION private.org_hint() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.org_hint() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.child_linked_to_me(p_child_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.children c
                 WHERE c.id = p_child_id AND c.family_id IS NOT NULL AND c.family_id = private.my_family_id())
      OR EXISTS (SELECT 1 FROM public.user_children uc JOIN public.app_users au ON au.id = uc.user_id
                 WHERE uc.child_id = p_child_id AND au.id = private.current_app_user_id());
$function$;

CREATE OR REPLACE FUNCTION private.add_my_child(p_first_name text, p_grade text DEFAULT NULL::text, p_classroom text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_me public.app_users%ROWTYPE;
  v_name text := left(btrim(coalesce(p_first_name, '')), 80);
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_me FROM public.app_users WHERE id = private.current_app_user_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'No membership'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'First name is required'; END IF;
  INSERT INTO public.children (org_id, first_name, grade, classroom, family_id)
  VALUES (v_me.org_id, v_name,
          nullif(left(btrim(coalesce(p_grade, '')), 40), ''),
          nullif(left(btrim(coalesce(p_classroom, '')), 80), ''),
          private.family_of(v_me.id))
  RETURNING id INTO v_id;
  INSERT INTO public.user_children (user_id, child_id) VALUES (v_me.id, v_id);
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION private.remove_my_child(p_child_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_me public.app_users%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_me FROM public.app_users WHERE id = private.current_app_user_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'No membership'; END IF;
  DELETE FROM public.children
  WHERE id = p_child_id AND org_id = v_me.org_id AND family_id = private.family_of(v_me.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Child not in your family'; END IF;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.leave_family()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_me public.app_users%ROWTYPE; v_old uuid; v_f uuid;
BEGIN
  SELECT * INTO v_me FROM public.app_users WHERE id = private.current_app_user_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'No membership'; END IF;
  v_old := private.family_of(v_me.id);
  IF NOT EXISTS (SELECT 1 FROM public.family_members WHERE family_id = v_old AND user_id <> v_me.id) THEN
    RAISE EXCEPTION 'You are the only adult in this family';
  END IF;
  DELETE FROM public.family_members WHERE user_id = v_me.id;
  INSERT INTO public.families (org_id, name) VALUES (v_me.org_id, private.default_family_name(v_me.full_name, v_me.email)) RETURNING id INTO v_f;
  INSERT INTO public.family_members (family_id, user_id, org_id) VALUES (v_f, v_me.id, v_me.org_id);
  RETURN v_f;
END $function$;

CREATE OR REPLACE FUNCTION private.redeem_invite(p_token text)
 RETURNS app_users
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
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

  SELECT * INTO v_user FROM public.app_users WHERE id = private.current_app_user_id();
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
END $function$;

CREATE OR REPLACE FUNCTION public.join_family(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_f public.families%ROWTYPE;
  v_me public.app_users%ROWTYPE;
  v_old uuid;
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_name text := left(btrim(coalesce(auth.jwt() -> 'user_metadata' ->> 'full_name', auth.jwt() -> 'user_metadata' ->> 'name', '')), 120);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_f FROM public.families WHERE invite_code = btrim(coalesce(p_code, '')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This family link is not valid'; END IF;
  SELECT * INTO v_me FROM public.app_users WHERE id = private.current_app_user_id();
  IF NOT FOUND THEN
    IF v_email = '' THEN RAISE EXCEPTION 'Your account has no email'; END IF;
    PERFORM set_config('vf.joining_family', '1', true);
    INSERT INTO public.app_users (org_id, auth_user_id, email, full_name, role, registration_complete)
    VALUES (v_f.org_id, auth.uid(), v_email, nullif(v_name, ''), 'parent', false)
    RETURNING * INTO v_me;
    PERFORM set_config('vf.joining_family', '', true);
    INSERT INTO public.family_members (family_id, user_id, org_id) VALUES (v_f.id, v_me.id, v_f.org_id);
  ELSE
    IF v_me.org_id <> v_f.org_id THEN RAISE EXCEPTION 'This family belongs to a different school'; END IF;
    v_old := private.family_of(v_me.id);
    IF v_old = v_f.id THEN
      RETURN jsonb_build_object('family_id', v_f.id, 'registration_complete', v_me.registration_complete, 'already', true);
    END IF;
    IF v_old IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.family_members WHERE family_id = v_old AND user_id <> v_me.id) THEN
      -- 014: marker read by private.signups_guard; transaction-local, cleared right after.
      PERFORM set_config('vf.family_join', v_me.id::text || ':' || v_f.id::text, true);
      PERFORM private.fold_family(v_old, v_f.id);   -- solo family: bring kids + hours along
      PERFORM set_config('vf.family_join', '', true);
    ELSE
      DELETE FROM public.family_members WHERE user_id = v_me.id;  -- hours stay with old family
      INSERT INTO public.family_members (family_id, user_id, org_id) VALUES (v_f.id, v_me.id, v_f.org_id);
    END IF;
  END IF;
  RETURN jsonb_build_object('family_id', v_f.id, 'registration_complete', v_me.registration_complete, 'already', false);
END $function$;


-- Own-row access limited to the current org (identical while one membership per user).
ALTER POLICY app_users_select_own_or_admin ON public.app_users
  USING (((auth_user_id = (SELECT auth.uid())) AND (org_id = (SELECT private.current_org_id())))
         OR ((org_id = (SELECT private.current_org_id())) AND (SELECT private.is_admin())));
ALTER POLICY app_users_update_own ON public.app_users
  USING ((auth_user_id = (SELECT auth.uid())) AND (org_id = (SELECT private.current_org_id())));
ALTER POLICY user_children_select_own_or_admin ON public.user_children
  USING ((user_id = (SELECT private.current_app_user_id()))
         OR (private.is_admin() AND EXISTS (SELECT 1 FROM public.app_users au WHERE au.id = user_children.user_id AND au.org_id = private.current_org_id())));
ALTER POLICY user_children_delete_own ON public.user_children
  USING (user_id = (SELECT private.current_app_user_id()));

-- Membership list for the switcher (names/roles of the caller's own orgs only).
CREATE OR REPLACE FUNCTION public.my_memberships()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('org_id', o.id, 'name', o.name, 'role', au.role,
           'current', au.id = private.current_app_user_id()) ORDER BY lower(o.name), o.id), '[]'::jsonb)
  FROM public.app_users au JOIN public.organizations o ON o.id = au.org_id
  WHERE auth.uid() IS NOT NULL AND au.auth_user_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.set_current_org(p_org uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE v public.app_users%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v FROM public.app_users WHERE auth_user_id = auth.uid() AND org_id = p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'You are not a member of that school'; END IF;
  INSERT INTO private.user_org_pref (auth_user_id, last_org_id, updated_at) VALUES (auth.uid(), p_org, now())
  ON CONFLICT (auth_user_id) DO UPDATE SET last_org_id = EXCLUDED.last_org_id, updated_at = now();
  RETURN jsonb_build_object('org_id', p_org, 'role', v.role, 'registration_complete', v.registration_complete);
END $$;

REVOKE ALL ON FUNCTION public.my_memberships() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_current_org(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_memberships() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_current_org(uuid) TO authenticated;
