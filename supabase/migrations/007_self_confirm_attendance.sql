-- 007: parent self-confirmed attendance (+ same-day undo).
ALTER TABLE public.signups
  ADD COLUMN IF NOT EXISTS self_confirmed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS self_confirmed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS admin_edited_at timestamptz NULL;
COMMENT ON COLUMN public.signups.self_confirmed IS 'Parent tapped "I attended!" (kept as history after admin edits).';
COMMENT ON COLUMN public.signups.admin_edited_at IS 'Set when an admin changes a self-confirmed signup; blocks parent undo.';

-- Guard trigger: same rules as before, plus
--  * a narrow pass-through for the definer RPCs (transaction-local flag = signup id,
--    and the transition is re-validated here), and
--  * self-confirm columns are server-controlled: nobody can write them directly.
CREATE OR REPLACE FUNCTION private.signups_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
$$;
REVOKE ALL ON FUNCTION private.signups_guard() FROM PUBLIC;

-- confirm_my_attendance
CREATE OR REPLACE FUNCTION private.confirm_my_attendance(p_signup_id uuid)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me uuid := private.current_app_user_id();
  v_s public.signups%ROWTYPE;
  v_end timestamptz;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_s FROM public.signups WHERE id = p_signup_id FOR UPDATE;
  IF NOT FOUND OR v_s.user_id <> v_me THEN RAISE EXCEPTION 'Signup not found'; END IF;
  IF v_s.status = 'completed' THEN RAISE EXCEPTION 'Already confirmed'; END IF;
  IF v_s.status <> 'signed_up' THEN RAISE EXCEPTION 'This signup can''t be confirmed'; END IF;
  SELECT end_at INTO v_end FROM public.event_slots WHERE id = v_s.slot_id;
  IF v_end > now() THEN RAISE EXCEPTION 'You can confirm after the slot ends'; END IF;

  PERFORM set_config('vf.self_attend', p_signup_id::text, true);
  UPDATE public.signups
     SET status = 'completed', hours_earned = NULL,
         self_confirmed = true, self_confirmed_at = now()
   WHERE id = p_signup_id
  RETURNING * INTO v_s;
  PERFORM set_config('vf.self_attend', '', true);
  RETURN v_s.hours_earned;
END;
$$;

-- undo_my_attendance: same org-local day, self-confirmed, untouched by admin.
CREATE OR REPLACE FUNCTION private.undo_my_attendance(p_signup_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me uuid := private.current_app_user_id();
  v_s public.signups%ROWTYPE;
  v_tz text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_s FROM public.signups WHERE id = p_signup_id FOR UPDATE;
  IF NOT FOUND OR v_s.user_id <> v_me THEN RAISE EXCEPTION 'Signup not found'; END IF;
  IF v_s.status <> 'completed' OR NOT v_s.self_confirmed THEN
    RAISE EXCEPTION 'Nothing to undo';
  END IF;
  IF v_s.admin_edited_at IS NOT NULL THEN
    RAISE EXCEPTION 'An admin has reviewed this; ask them to change it';
  END IF;
  SELECT coalesce(timezone, 'America/New_York') INTO v_tz FROM public.organizations WHERE id = v_s.org_id;
  IF (v_s.self_confirmed_at AT TIME ZONE v_tz)::date <> (now() AT TIME ZONE v_tz)::date THEN
    RAISE EXCEPTION 'Undo is only available on the day you confirmed';
  END IF;

  PERFORM set_config('vf.self_attend', p_signup_id::text, true);
  UPDATE public.signups
     SET status = 'signed_up', hours_earned = NULL,
         self_confirmed = false, self_confirmed_at = NULL
   WHERE id = p_signup_id;
  PERFORM set_config('vf.self_attend', '', true);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION private.confirm_my_attendance(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.undo_my_attendance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.confirm_my_attendance(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.undo_my_attendance(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.confirm_my_attendance(p_signup_id uuid)
RETURNS numeric LANGUAGE sql SET search_path = public, pg_temp
AS $$ SELECT private.confirm_my_attendance(p_signup_id); $$;
CREATE OR REPLACE FUNCTION public.undo_my_attendance(p_signup_id uuid)
RETURNS boolean LANGUAGE sql SET search_path = public, pg_temp
AS $$ SELECT private.undo_my_attendance(p_signup_id); $$;
REVOKE ALL ON FUNCTION public.confirm_my_attendance(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.undo_my_attendance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_my_attendance(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.undo_my_attendance(uuid) TO authenticated, service_role;
