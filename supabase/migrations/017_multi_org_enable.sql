-- 017: enable multi-org membership. Requires 016.
-- * Drops UNIQUE(auth_user_id); (auth_user_id, org_id) stays unique (016).
-- * redeem_invite / join_family add a membership in the invite's school for signed-in members of
--   other schools (same school = unchanged). Cap: 10 memberships per account.
-- * create_org(): any signed-in user creates a school and becomes its admin (cap: 3 created per account).
-- The current live app keeps working: it sends no org header, so it sees the user's last-used school.

ALTER TABLE public.app_users DROP CONSTRAINT IF EXISTS app_users_auth_user_id_unique;

CREATE OR REPLACE FUNCTION private.remember_org(p_org uuid)
 RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
  INSERT INTO private.user_org_pref (auth_user_id, last_org_id, updated_at) VALUES (auth.uid(), p_org, now())
  ON CONFLICT (auth_user_id) DO UPDATE SET last_org_id = EXCLUDED.last_org_id, updated_at = now();
$$;

CREATE OR REPLACE FUNCTION private.assert_membership_cap()
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF (SELECT count(*) FROM public.app_users WHERE auth_user_id = auth.uid()) >= 10 THEN
    RAISE EXCEPTION 'You can belong to at most 10 schools';
  END IF;
END $$;

REVOKE ALL ON FUNCTION private.remember_org(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.assert_membership_cap() FROM PUBLIC, anon, authenticated;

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
  v_prev public.app_users%ROWTYPE;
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

  -- Already in this school: unchanged behaviour (no use counted).
  SELECT * INTO v_user FROM public.app_users WHERE auth_user_id = auth.uid() AND org_id = v_invite.org_id;
  IF FOUND THEN
    PERFORM private.remember_org(v_invite.org_id);
    RETURN v_user;
  END IF;

  IF v_invite.expires_at IS NOT NULL AND v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'This invite has expired';
  END IF;
  IF v_invite.max_uses IS NOT NULL AND v_invite.use_count >= v_invite.max_uses THEN
    RAISE EXCEPTION 'This invite has already been used';
  END IF;
  PERFORM private.assert_membership_cap();

  SELECT u.email, COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name')
  INTO v_email, v_name FROM auth.users u WHERE u.id = auth.uid();
  -- Member of another school: carry over name/phone; school-specific registration still required.
  SELECT * INTO v_prev FROM public.app_users WHERE auth_user_id = auth.uid() ORDER BY updated_at DESC LIMIT 1;

  INSERT INTO public.app_users (auth_user_id, org_id, email, full_name, phone, role, registration_complete)
  VALUES (auth.uid(), v_invite.org_id, COALESCE(v_email, ''), left(coalesce(v_prev.full_name, v_name), 120),
          v_prev.phone, v_invite.role, false)
  RETURNING * INTO v_user;

  INSERT INTO public.invite_redemptions (invite_id, user_id) VALUES (v_invite.id, v_user.id);
  UPDATE public.invites SET use_count = use_count + 1 WHERE id = v_invite.id;
  PERFORM private.remember_org(v_invite.org_id);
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
  -- 017: membership in the family's own school (a user may belong to several schools).
  SELECT * INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() AND org_id = v_f.org_id;
  IF NOT FOUND THEN
    PERFORM private.assert_membership_cap();
    SELECT left(btrim(coalesce(full_name, '')), 120) INTO v_name FROM public.app_users
      WHERE auth_user_id = auth.uid() AND full_name IS NOT NULL ORDER BY updated_at DESC LIMIT 1;
    v_name := coalesce(v_name, left(btrim(coalesce(auth.jwt() -> 'user_metadata' ->> 'full_name', auth.jwt() -> 'user_metadata' ->> 'name', '')), 120));
    IF v_email = '' THEN RAISE EXCEPTION 'Your account has no email'; END IF;
    PERFORM set_config('vf.joining_family', '1', true);
    INSERT INTO public.app_users (org_id, auth_user_id, email, full_name, role, registration_complete)
    VALUES (v_f.org_id, auth.uid(), v_email, nullif(v_name, ''), 'parent', false)
    RETURNING * INTO v_me;
    PERFORM set_config('vf.joining_family', '', true);
    INSERT INTO public.family_members (family_id, user_id, org_id) VALUES (v_f.id, v_me.id, v_f.org_id);
    PERFORM private.remember_org(v_f.org_id);
  ELSE
    PERFORM private.remember_org(v_f.org_id);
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

CREATE OR REPLACE FUNCTION public.create_org(p_name text, p_school_year text DEFAULT NULL, p_hour_target numeric DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
DECLARE
  v_name text := btrim(coalesce(p_name, ''));
  v_year text := nullif(btrim(coalesce(p_school_year, '')), '');
  v_org uuid; v_slug text; v_email text; v_meta text;
  v_prev public.app_users%ROWTYPE; v_user public.app_users%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN RAISE EXCEPTION 'School name must be 2–120 characters'; END IF;
  IF v_year IS NOT NULL AND char_length(v_year) > 20 THEN RAISE EXCEPTION 'School year must be 20 characters or fewer'; END IF;
  IF p_hour_target IS NULL OR p_hour_target < 0 OR p_hour_target > 1000 THEN RAISE EXCEPTION 'Family hours goal must be 0–1000'; END IF;
  IF (SELECT count(*) FROM public.organizations WHERE created_by = auth.uid()) >= 3 THEN
    RAISE EXCEPTION 'You can create at most 3 schools';
  END IF;
  PERFORM private.assert_membership_cap();

  SELECT u.email, COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name')
  INTO v_email, v_meta FROM auth.users u WHERE u.id = auth.uid();
  IF coalesce(v_email, '') = '' THEN RAISE EXCEPTION 'Your account has no email'; END IF;

  v_slug := left(trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g')), 40) || '-' || encode(gen_random_bytes(3), 'hex');
  INSERT INTO public.organizations (name, slug, school_year, hour_target, created_by)
  VALUES (v_name, v_slug, v_year, round(p_hour_target, 2), auth.uid()) RETURNING id INTO v_org;

  SELECT * INTO v_prev FROM public.app_users WHERE auth_user_id = auth.uid() ORDER BY updated_at DESC LIMIT 1;
  INSERT INTO public.app_users (auth_user_id, org_id, email, full_name, phone, role, registration_complete)
  VALUES (auth.uid(), v_org, v_email, left(coalesce(v_prev.full_name, v_meta), 120), v_prev.phone, 'admin', false)
  RETURNING * INTO v_user;
  PERFORM private.remember_org(v_org);
  RETURN jsonb_build_object('org_id', v_org, 'registration_complete', v_user.registration_complete);
END $$;
REVOKE ALL ON FUNCTION public.create_org(text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_org(text, text, numeric) TO authenticated;
