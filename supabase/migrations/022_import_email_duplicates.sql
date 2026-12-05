-- M4 follow-up (lead decision, Nov 4): duplicates are keyed by parent EMAIL.
-- * Hard duplicate (row skipped): an email repeated in the file, or already in this school
--   as a member or a non-revoked email invite. This is what keeps re-imports idempotent.
-- * A repeated family name (in the file or already in the school) is a WARNING only;
--   the row is imported as a separate family.
CREATE OR REPLACE FUNCTION private.check_family_import(p_org uuid, p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r jsonb; v_out jsonb := '[]'::jsonb; v_i int := 0; v_row int;
  v_family text; v_parent text; v_phone text; v_hours_t text; v_carry_t text; v_emails text[]; e text;
  v_reason text; v_warn text; v_hours numeric; v_carry numeric; v_prev int;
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
    -- Hard duplicates are keyed by EMAIL: within the file (first occurrence wins) ...
    IF v_reason IS NULL THEN
      SELECT min((v_seen_email ->> x)::int) INTO v_prev FROM unnest(v_emails) x;
      IF v_prev IS NOT NULL THEN v_reason := 'Duplicate of row ' || v_prev; END IF;
    END IF;
    FOREACH e IN ARRAY v_emails LOOP
      IF NOT v_seen_email ? e THEN v_seen_email := v_seen_email || jsonb_build_object(e, v_row); END IF;
    END LOOP;
    -- ... and against this school: any non-revoked email invite (pending or claimed) or a member.
    IF v_reason IS NULL THEN
      IF EXISTS (SELECT 1 FROM public.family_email_invites i WHERE i.org_id = p_org AND i.status <> 'revoked'
                  AND i.email = ANY (v_emails)) THEN v_reason := 'Already imported';
      ELSIF EXISTS (SELECT 1 FROM public.app_users a WHERE a.org_id = p_org AND lower(a.email) = ANY (v_emails)) THEN
        v_reason := 'Already a member';
      END IF;
    END IF;
    -- A repeated family NAME is only a warning; the row still imports as its own family.
    v_warn := NULL;
    IF v_family <> '' THEN
      v_prev := (v_seen_fam ->> lower(v_family))::int;
      IF v_prev IS NOT NULL THEN v_warn := 'Same family name as row ' || v_prev;
      ELSIF EXISTS (SELECT 1 FROM public.families f WHERE f.org_id = p_org AND lower(btrim(f.name)) = lower(v_family)) THEN
        v_warn := 'A family with this name already exists';
      END IF;
      IF v_reason IS NULL AND NOT v_seen_fam ? lower(v_family) THEN
        v_seen_fam := v_seen_fam || jsonb_build_object(lower(v_family), v_row);
      END IF;
    END IF;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'row', v_row, 'family', v_family, 'parent', v_parent, 'emails', to_jsonb(v_emails), 'phone', v_phone,
      'hours', v_hours, 'carryover', v_carry, 'ok', v_reason IS NULL, 'reason', v_reason,
      'warning', CASE WHEN v_reason IS NULL THEN v_warn END));
  END LOOP;
  RETURN v_out;
END $$;
REVOKE ALL ON FUNCTION private.check_family_import(uuid, jsonb) FROM PUBLIC, anon, authenticated;
