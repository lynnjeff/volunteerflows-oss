-- Invite redemption: parents cannot SELECT invites (admin-only RLS),
-- so redeem must be SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.redeem_invite(p_token text)
RETURNS public.app_users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_hash text;
  v_invite public.invites%ROWTYPE;
  v_user public.app_users%ROWTYPE;
  v_email text;
  v_name text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RAISE EXCEPTION 'Invalid invite token';
  END IF;

  v_hash := encode(digest(convert_to(trim(p_token), 'UTF8'), 'sha256'), 'hex');

  SELECT * INTO v_invite
  FROM public.invites
  WHERE token_hash = v_hash
    AND revoked_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or revoked invite';
  END IF;

  SELECT * INTO v_user
  FROM public.app_users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  IF FOUND THEN
    IF v_user.org_id = v_invite.org_id THEN
      RETURN v_user;
    END IF;
    RAISE EXCEPTION 'Already a member of another organization';
  END IF;

  SELECT
    u.email,
    COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name')
  INTO v_email, v_name
  FROM auth.users u
  WHERE u.id = auth.uid();

  INSERT INTO public.app_users (
    auth_user_id,
    org_id,
    email,
    full_name,
    role,
    registration_complete
  )
  VALUES (
    auth.uid(),
    v_invite.org_id,
    COALESCE(v_email, ''),
    v_name,
    v_invite.role,
    false
  )
  RETURNING * INTO v_user;

  INSERT INTO public.invite_redemptions (invite_id, user_id)
  VALUES (v_invite.id, v_user.id);

  RETURN v_user;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_invite(text) TO service_role;

CREATE OR REPLACE FUNCTION public.peek_invite(p_token text)
RETURNS TABLE (org_name text, role text, valid boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_hash text;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
    RETURN QUERY SELECT NULL::text, NULL::text, false;
    RETURN;
  END IF;

  v_hash := encode(digest(convert_to(trim(p_token), 'UTF8'), 'sha256'), 'hex');

  RETURN QUERY
  SELECT o.name, i.role, true
  FROM public.invites i
  JOIN public.organizations o ON o.id = i.org_id
  WHERE i.token_hash = v_hash
    AND i.revoked_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::text, NULL::text, false;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.peek_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peek_invite(text) TO anon;
GRANT EXECUTE ON FUNCTION public.peek_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.peek_invite(text) TO service_role;
