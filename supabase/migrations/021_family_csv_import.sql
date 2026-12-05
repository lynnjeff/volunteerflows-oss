-- 021: Family CSV import with exact-email invites (Milestone 4).
-- * Admins import families from a CSV (parsed server-side in the app, re-validated here).
-- * Import NEVER creates auth accounts and sends NO email. It creates families + exact-email invites.
-- * A parent who later signs in with Google on that exact (verified) email is placed in the family.
-- * "Invited" = a family with no members that has an open email invite.

CREATE TABLE IF NOT EXISTS public.family_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  file_name text CHECK (file_name IS NULL OR char_length(file_name) <= 200),
  total_rows int NOT NULL,
  families_created int NOT NULL,
  invites_created int NOT NULL,
  rows_skipped int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS family_imports_org_idx ON public.family_imports (org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.family_email_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  family_id uuid NOT NULL,
  email text NOT NULL,
  parent_name text,
  phone text,
  status text NOT NULL DEFAULT 'invited',
  review_note text,
  import_id uuid REFERENCES public.family_imports(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  claimed_at timestamptz,
  CONSTRAINT fei_family_fk FOREIGN KEY (family_id, org_id) REFERENCES public.families(id, org_id) ON DELETE CASCADE,
  CONSTRAINT fei_email_chk CHECK (email = lower(btrim(email)) AND char_length(email) BETWEEN 3 AND 254),
  CONSTRAINT fei_status_chk CHECK (status IN ('invited', 'claimed', 'needs_review', 'revoked')),
  CONSTRAINT fei_parent_len CHECK (parent_name IS NULL OR char_length(parent_name) <= 120),
  CONSTRAINT fei_phone_len CHECK (phone IS NULL OR char_length(phone) <= 40),
  CONSTRAINT fei_note_len CHECK (review_note IS NULL OR char_length(review_note) <= 300)
);
CREATE UNIQUE INDEX IF NOT EXISTS fei_org_email_open ON public.family_email_invites (org_id, email) WHERE status <> 'revoked';
CREATE INDEX IF NOT EXISTS fei_email_idx ON public.family_email_invites (email) WHERE status IN ('invited', 'needs_review');
CREATE INDEX IF NOT EXISTS fei_family_idx ON public.family_email_invites (family_id);

ALTER TABLE public.family_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_imports FORCE ROW LEVEL SECURITY;
ALTER TABLE public.family_email_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_email_invites FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.family_imports, public.family_email_invites FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.family_imports, public.family_email_invites TO authenticated;
GRANT ALL ON TABLE public.family_imports, public.family_email_invites TO service_role;
DROP POLICY IF EXISTS family_imports_admin_select ON public.family_imports;
CREATE POLICY family_imports_admin_select ON public.family_imports FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
DROP POLICY IF EXISTS fei_admin_select ON public.family_email_invites;
CREATE POLICY fei_admin_select ON public.family_email_invites FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
-- No INSERT/UPDATE/DELETE policies: writes only through the SECURITY DEFINER functions below.

-- Validate parsed CSV rows for an org. Input: jsonb array of
-- {row, family, parent, email, phone, hours, carryover} (all strings; email may hold up to 4 addresses).
CREATE OR REPLACE FUNCTION private.check_family_import(p_org uuid, p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r jsonb; v_out jsonb := '[]'::jsonb; v_i int := 0; v_row int;
  v_family text; v_parent text; v_phone text; v_hours_t text; v_carry_t text; v_emails text[]; e text;
  v_reason text; v_hours numeric; v_carry numeric; v_prev int;
  v_seen_fam jsonb := '{}'::jsonb; v_seen_email jsonb := '{}'::jsonb;
  c_email constant text := '^[a-z0-9._%+''-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$';
  c_num constant text := '^[0-9]{1,3}(\.[0-9]{1,2})?$';
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN RAISE EXCEPTION 'No rows to import'; END IF;
  IF jsonb_array_length(p_rows) = 0 THEN RAISE EXCEPTION 'No rows to import'; END IF;
  IF jsonb_array_length(p_rows) > 500 THEN RAISE EXCEPTION 'Too many rows: the limit is 500 per file'; END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    v_i := v_i + 1; v_reason := NULL; v_hours := NULL; v_carry := NULL;
    v_row := CASE WHEN coalesce(r->>'row', '') ~ '^[0-9]{1,6}$' THEN (r->>'row')::int ELSE v_i END;
    v_family := left(btrim(coalesce(r->>'family', '')), 200);
    v_parent := nullif(left(btrim(coalesce(r->>'parent', '')), 200), '');
    v_phone := nullif(left(btrim(coalesce(r->>'phone', '')), 100), '');
    v_hours_t := btrim(coalesce(r->>'hours', ''));
    v_carry_t := btrim(coalesce(r->>'carryover', ''));
    SELECT coalesce(array_agg(DISTINCT x), '{}') INTO v_emails
      FROM regexp_split_to_table(lower(left(coalesce(r->>'email', ''), 1100)), '[\s;,]+') x WHERE x <> '';

    IF v_family = '' THEN v_reason := 'Missing family name';
    ELSIF char_length(v_family) > 80 THEN v_reason := 'Family name too long';
    ELSIF cardinality(v_emails) = 0 THEN v_reason := 'Missing email';
    ELSIF cardinality(v_emails) > 4 THEN v_reason := 'Too many emails (max 4)';
    ELSIF EXISTS (SELECT 1 FROM unnest(v_emails) x WHERE char_length(x) > 254 OR x !~ c_email) THEN v_reason := 'Bad email';
    ELSIF v_parent IS NOT NULL AND char_length(v_parent) > 120 THEN v_reason := 'Parent name too long';
    ELSIF v_phone IS NOT NULL AND char_length(v_phone) > 40 THEN v_reason := 'Phone too long';
    ELSIF v_hours_t <> '' AND v_hours_t !~ c_num THEN v_reason := 'Bad hours';
    ELSIF v_carry_t <> '' AND v_carry_t !~ c_num THEN v_reason := 'Bad carryover';
    END IF;
    IF v_reason IS NULL AND v_hours_t <> '' THEN
      v_hours := v_hours_t::numeric;
      IF v_hours > 200 THEN v_reason := 'Hours over 200'; END IF;
    END IF;
    IF v_reason IS NULL AND v_carry_t <> '' THEN
      v_carry := v_carry_t::numeric;
      IF v_carry > 500 THEN v_reason := 'Carryover over 500'; END IF;
    END IF;
    -- Duplicates within the file (first occurrence wins).
    IF v_reason IS NULL AND v_family <> '' THEN
      v_prev := (v_seen_fam ->> lower(v_family))::int;
      IF v_prev IS NOT NULL THEN v_reason := 'Duplicate of row ' || v_prev; END IF;
    END IF;
    IF v_reason IS NULL THEN
      SELECT min((v_seen_email ->> x)::int) INTO v_prev FROM unnest(v_emails) x;
      IF v_prev IS NOT NULL THEN v_reason := 'Duplicate of row ' || v_prev; END IF;
    END IF;
    IF v_family <> '' AND NOT v_seen_fam ? lower(v_family) THEN
      v_seen_fam := v_seen_fam || jsonb_build_object(lower(v_family), v_row);
    END IF;
    FOREACH e IN ARRAY v_emails LOOP
      IF NOT v_seen_email ? e THEN v_seen_email := v_seen_email || jsonb_build_object(e, v_row); END IF;
    END LOOP;
    -- Against existing data in this school.
    IF v_reason IS NULL THEN
      IF EXISTS (SELECT 1 FROM public.family_email_invites i JOIN public.families f ON f.id = i.family_id
                  WHERE i.org_id = p_org AND i.status <> 'revoked' AND i.email = ANY (v_emails)
                    AND lower(btrim(f.name)) = lower(v_family)) THEN v_reason := 'Already imported';
      ELSIF EXISTS (SELECT 1 FROM public.family_email_invites i WHERE i.org_id = p_org AND i.status <> 'revoked'
                      AND i.email = ANY (v_emails)) THEN v_reason := 'Email already invited';
      ELSIF EXISTS (SELECT 1 FROM public.app_users a WHERE a.org_id = p_org AND lower(a.email) = ANY (v_emails)) THEN
        v_reason := 'Already a member';
      ELSIF EXISTS (SELECT 1 FROM public.families f WHERE f.org_id = p_org AND lower(btrim(f.name)) = lower(v_family)) THEN
        v_reason := 'Family already exists';
      END IF;
    END IF;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'row', v_row, 'family', v_family, 'parent', v_parent, 'emails', to_jsonb(v_emails), 'phone', v_phone,
      'hours', v_hours, 'carryover', v_carry, 'ok', v_reason IS NULL, 'reason', v_reason));
  END LOOP;
  RETURN v_out;
END $$;
REVOKE ALL ON FUNCTION private.check_family_import(uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.preview_family_import(p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id();
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Only admins can import families'; END IF;
  RETURN private.check_family_import(v_org, p_rows);
END $$;

CREATE OR REPLACE FUNCTION public.import_families(p_rows jsonb, p_file text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_org uuid := private.current_org_id(); v_me uuid := private.current_app_user_id();
  v_checked jsonb; r jsonb; v_fam uuid; v_imp uuid; e text;
  v_fams int := 0; v_inv int := 0; v_total int; v_first boolean;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR v_me IS NULL OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can import families';
  END IF;
  -- One import at a time per school, so a double-submit can't create duplicates.
  PERFORM pg_advisory_xact_lock(hashtext('vf_family_import'), hashtext(v_org::text));
  v_checked := private.check_family_import(v_org, p_rows);
  v_total := jsonb_array_length(v_checked);
  INSERT INTO public.family_imports (org_id, created_by, file_name, total_rows, families_created, invites_created, rows_skipped)
  VALUES (v_org, v_me, nullif(left(btrim(coalesce(p_file, '')), 200), ''), v_total, 0, 0, 0) RETURNING id INTO v_imp;
  FOR r IN SELECT value FROM jsonb_array_elements(v_checked) WHERE (value->>'ok')::boolean LOOP
    INSERT INTO public.families (org_id, name, carryover_hours, carryover_note)
    VALUES (v_org, r->>'family', coalesce((r->>'carryover')::numeric, 0),
            CASE WHEN coalesce((r->>'carryover')::numeric, 0) > 0 THEN 'Imported from CSV' END)
    RETURNING id INTO v_fam;
    v_fams := v_fams + 1; v_first := true;
    FOR e IN SELECT jsonb_array_elements_text(r->'emails') LOOP
      INSERT INTO public.family_email_invites (org_id, family_id, email, parent_name, phone, import_id, created_by)
      VALUES (v_org, v_fam, e, CASE WHEN v_first THEN left(r->>'parent', 120) END,
              CASE WHEN v_first THEN left(r->>'phone', 40) END, v_imp, v_me);
      v_inv := v_inv + 1; v_first := false;
    END LOOP;
    IF coalesce((r->>'hours')::numeric, 0) > 0 THEN
      -- Same shape as adjust_family_hours, so it lands in the M3 audit trail.
      INSERT INTO public.manual_hours (org_id, user_id, family_id, hours, note, created_by, status, entry_kind, reviewed_by, reviewed_at)
      VALUES (v_org, NULL, v_fam, (r->>'hours')::numeric, 'Hours so far (CSV import)', v_me, 'approved', 'adjustment', v_me, now());
    END IF;
  END LOOP;
  UPDATE public.family_imports SET families_created = v_fams, invites_created = v_inv, rows_skipped = v_total - v_fams WHERE id = v_imp;
  RETURN jsonb_build_object('import_id', v_imp, 'families', v_fams, 'invites', v_inv, 'skipped', v_total - v_fams);
END $$;

-- Claim open email invites for the signed-in user. The email comes ONLY from the verified
-- Google identity in auth (never from client input), and must equal the account email.
-- Safety (014 rules): someone already in another family in that school is NOT moved;
-- the invite is flagged needs_review for an admin to merge.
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
   WHERE i.user_id = auth.uid() AND i.provider = 'google'
     AND u.email_confirmed_at IS NOT NULL
     AND lower(coalesce(i.identity_data->>'email_verified', 'false')) = 'true'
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

REVOKE ALL ON FUNCTION public.preview_family_import(jsonb), public.import_families(jsonb, text), public.claim_email_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_family_import(jsonb), public.import_families(jsonb, text), public.claim_email_invites() TO authenticated, service_role;
