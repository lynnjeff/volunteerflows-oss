-- 034: let a confirmed email-code user claim an imported-family invite, not only a Google user.
--
-- 021 let claim_email_invites() look only at Google identities and required
-- identity_data.email_verified = 'true'. Since sign-in is now an emailed 6-digit code, an imported
-- parent usually has an 'email' identity. For provider 'email' the proof of ownership is
-- auth.users.email_confirmed_at plus a live session (auth.uid()): to hold that session they typed a
-- code that was emailed to this exact address. Auth users created by the invite gate through the
-- admin API keep identity_data.email_verified = false even after a code sign-in, so email_verified
-- is not required for provider 'email'. Google still requires email_verified = 'true'.
-- Everything else is the 021 function unchanged.
CREATE OR REPLACE FUNCTION public.claim_email_invites()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_emails text[]; inv public.family_email_invites%ROWTYPE; v_me public.app_users%ROWTYPE;
  v_prev public.app_users%ROWTYPE; v_meta_name text; v_old uuid;
  v_claimed int := 0; v_review int := 0; v_org uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT array_agg(DISTINCT lower(i.identity_data->>'email')),
         max(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name'))
    INTO v_emails, v_meta_name
    FROM auth.identities i JOIN auth.users u ON u.id = i.user_id
   WHERE i.user_id = auth.uid() AND i.provider IN ('google', 'email')
     AND u.email_confirmed_at IS NOT NULL
     AND (i.provider = 'email' OR lower(coalesce(i.identity_data->>'email_verified', 'false')) = 'true')
     AND lower(i.identity_data->>'email') = lower(u.email);
  IF v_emails IS NULL THEN RETURN jsonb_build_object('claimed', 0, 'needs_review', 0, 'org_id', NULL); END IF;

  FOR inv IN SELECT * FROM public.family_email_invites
              WHERE email = ANY (v_emails) AND status IN ('invited', 'needs_review')
              ORDER BY created_at, id FOR UPDATE LOOP
    SELECT * INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() AND org_id = inv.org_id;
    IF NOT FOUND THEN
      BEGIN
        PERFORM private.assert_membership_cap();
      EXCEPTION WHEN others THEN
        UPDATE public.family_email_invites SET status = 'needs_review', review_note = 'Member of too many schools' WHERE id = inv.id;
        v_review := v_review + 1; CONTINUE;
      END;
      SELECT * INTO v_prev FROM public.app_users WHERE auth_user_id = auth.uid() ORDER BY updated_at DESC LIMIT 1;
      PERFORM set_config('vf.joining_family', '1', true);
      INSERT INTO public.app_users (org_id, auth_user_id, email, full_name, phone, role, registration_complete)
      VALUES (inv.org_id, auth.uid(), inv.email,
              left(coalesce(v_prev.full_name, nullif(btrim(v_meta_name), ''), inv.parent_name), 120),
              coalesce(v_prev.phone, inv.phone), 'parent', false)
      RETURNING * INTO v_me;
      PERFORM set_config('vf.joining_family', '', true);
      INSERT INTO public.family_members (family_id, user_id, org_id) VALUES (inv.family_id, v_me.id, inv.org_id);
    ELSE
      v_old := private.family_of(v_me.id);
      IF v_old IS NULL THEN
        INSERT INTO public.family_members (family_id, user_id, org_id) VALUES (inv.family_id, v_me.id, inv.org_id);
      ELSIF v_old <> inv.family_id THEN
        UPDATE public.family_email_invites SET status = 'needs_review', review_note = 'Already in another family'
         WHERE id = inv.id AND status <> 'needs_review';
        v_review := v_review + 1; CONTINUE;
      END IF;
    END IF;
    UPDATE public.family_email_invites SET status = 'claimed', claimed_by = v_me.id, claimed_at = now(), review_note = NULL
     WHERE id = inv.id;
    v_claimed := v_claimed + 1;
    v_org := coalesce(v_org, inv.org_id);
  END LOOP;
  IF v_org IS NOT NULL THEN PERFORM private.remember_org(v_org); END IF;
  RETURN jsonb_build_object('claimed', v_claimed, 'needs_review', v_review, 'org_id', v_org);
END $$;
REVOKE ALL ON FUNCTION public.claim_email_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_email_invites() TO authenticated, service_role;
