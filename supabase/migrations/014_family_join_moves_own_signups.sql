-- 014: Let an existing parent with signups join another family (QA F4).
-- join_family -> fold_family moves the joiner's signups to the new family; signups_guard
-- rejected that as a parent edit. Narrow exception: only inside join_family, only the
-- caller's own rows, only family_id. Additive: CREATE OR REPLACE of two functions; grants,
-- triggers and every other path unchanged.

CREATE OR REPLACE FUNCTION private.signups_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_slot public.event_slots%ROWTYPE;
  v_event_status text;
  v_event_archived timestamptz;
  v_taken integer;
  v_default numeric(6,2);
  v_is_admin boolean := private.is_admin();
  v_me uuid := private.current_app_user_id();
  v_needs_seat boolean;
  v_self boolean := false;
BEGIN
  -- 012/013: FK ON DELETE SET NULL after an account is deleted (user_id / overridden_by): keep the row.
  IF TG_OP = 'UPDATE'
     AND ((NEW.user_id IS NULL AND OLD.user_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = OLD.user_id))
       OR (NEW.overridden_by IS NULL AND OLD.overridden_by IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = OLD.overridden_by)))
     AND (to_jsonb(NEW) - 'user_id' - 'overridden_by' - 'updated_at')
       = (to_jsonb(OLD) - 'user_id' - 'overridden_by' - 'updated_at') THEN
    RETURN NEW;
  END IF;

  -- 014: join_family (definer RPC) folds the joiner's solo family into the new one. Allow ONLY
  -- that move: the caller's own rows, family_id changing to the caller's current family, the
  -- marker set by join_family for this caller+family, and no other column changing.
  IF TG_OP = 'UPDATE' AND v_me IS NOT NULL
     AND OLD.user_id = v_me AND NEW.user_id = v_me
     AND NEW.family_id IS NOT NULL AND NEW.family_id IS DISTINCT FROM OLD.family_id
     AND coalesce(current_setting('vf.family_join', true), '') = v_me::text || ':' || NEW.family_id::text
     AND NEW.family_id = private.family_of(v_me)
     AND (to_jsonb(NEW) - 'family_id' - 'updated_at') = (to_jsonb(OLD) - 'family_id' - 'updated_at') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_slot FROM public.event_slots
  WHERE id = NEW.slot_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Slot not found';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_self := coalesce(current_setting('vf.self_attend', true), '') = NEW.id::text;
  END IF;

  IF v_self THEN
    -- Only the two RPC transitions, only for the owner.
    IF OLD.user_id IS DISTINCT FROM v_me
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.slot_id IS DISTINCT FROM OLD.slot_id
       OR NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.override_reason IS DISTINCT FROM OLD.override_reason
       OR NEW.overridden_by IS DISTINCT FROM OLD.overridden_by
       OR NEW.overridden_at IS DISTINCT FROM OLD.overridden_at
       OR NEW.admin_edited_at IS DISTINCT FROM OLD.admin_edited_at
       OR NOT (
         (OLD.status = 'signed_up' AND NEW.status = 'completed'
          AND NEW.self_confirmed AND NEW.self_confirmed_at IS NOT NULL
          AND v_slot.end_at <= now())
         OR
         (OLD.status = 'completed' AND OLD.self_confirmed AND OLD.admin_edited_at IS NULL
          AND NEW.status = 'signed_up' AND NOT NEW.self_confirmed
          AND NEW.self_confirmed_at IS NULL)
       ) THEN
      RAISE EXCEPTION 'Invalid self-attendance change';
    END IF;
    NEW.hours_earned := NULL;  -- default filled below
  ELSIF auth.uid() IS NOT NULL AND NOT v_is_admin THEN
    IF TG_OP = 'INSERT' THEN
      SELECT e.status, e.archived_at INTO v_event_status, v_event_archived
      FROM public.events e WHERE e.id = v_slot.event_id;
      IF NEW.user_id IS DISTINCT FROM v_me
         OR NEW.status <> 'signed_up'
         OR NEW.hours_earned IS NOT NULL
         OR NEW.override_reason IS NOT NULL
         OR NEW.overridden_by IS NOT NULL
         OR NEW.overridden_at IS NOT NULL THEN
        RAISE EXCEPTION 'Parents may only create their own signed_up rows';
      END IF;
      IF v_event_status <> 'published' OR v_event_archived IS NOT NULL
         OR v_slot.archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'This slot is not open for signup';
      END IF;
      IF v_slot.start_at <= now() THEN
        RAISE EXCEPTION 'This slot has already started';
      END IF;
    ELSE
      IF OLD.user_id IS DISTINCT FROM v_me
         OR OLD.status <> 'signed_up'
         OR NEW.status <> 'canceled'
         OR NEW.user_id IS DISTINCT FROM OLD.user_id
         OR NEW.slot_id IS DISTINCT FROM OLD.slot_id
         OR NEW.org_id IS DISTINCT FROM OLD.org_id
         OR NEW.hours_earned IS DISTINCT FROM OLD.hours_earned
         OR NEW.override_reason IS DISTINCT FROM OLD.override_reason
         OR NEW.overridden_by IS DISTINCT FROM OLD.overridden_by
         OR NEW.overridden_at IS DISTINCT FROM OLD.overridden_at THEN
        RAISE EXCEPTION 'Parents may only cancel their own signed_up rows';
      END IF;
    END IF;
  END IF;

  -- Self-confirm columns are only writable through the RPC path.
  IF NOT v_self THEN
    IF TG_OP = 'INSERT' THEN
      NEW.self_confirmed := false;
      NEW.self_confirmed_at := NULL;
      NEW.admin_edited_at := NULL;
    ELSE
      NEW.self_confirmed := OLD.self_confirmed;
      NEW.self_confirmed_at := OLD.self_confirmed_at;
      NEW.admin_edited_at := OLD.admin_edited_at;
      IF v_is_admin AND OLD.self_confirmed
         AND (NEW.status IS DISTINCT FROM OLD.status
              OR NEW.hours_earned IS DISTINCT FROM OLD.hours_earned
              OR NEW.override_reason IS DISTINCT FROM OLD.override_reason) THEN
        NEW.admin_edited_at := now();
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND (NEW.slot_id IS DISTINCT FROM OLD.slot_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'slot_id and user_id cannot change';
  END IF;

  v_needs_seat := NEW.status IN ('signed_up', 'completed')
    AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('signed_up', 'completed'));
  IF v_needs_seat THEN
    SELECT count(*) INTO v_taken FROM public.signups
    WHERE slot_id = NEW.slot_id
      AND status IN ('signed_up', 'completed')
      AND id <> NEW.id;
    IF v_taken >= v_slot.capacity THEN
      RAISE EXCEPTION 'This slot is full' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NEW.status = 'completed' THEN
    v_default := round(extract(epoch FROM (v_slot.end_at - v_slot.start_at)) / 3600.0, 2);
    IF NEW.hours_earned IS NULL THEN
      NEW.hours_earned := v_default;
    ELSIF (TG_OP = 'INSERT' OR NEW.hours_earned IS DISTINCT FROM OLD.hours_earned
           OR OLD.status <> 'completed')
          AND NEW.hours_earned <> v_default THEN
      NEW.overridden_by := v_me;
      NEW.overridden_at := now();
    END IF;
  ELSE
    NEW.hours_earned := NULL;
  END IF;

  RETURN NEW;
END;
$function$;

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
  SELECT * INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() LIMIT 1;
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
