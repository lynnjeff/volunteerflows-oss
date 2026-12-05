-- 009: Batch 2 — safer event/series ops, input caps, perf advisor fixes.

-- ---------- Input caps (existing data verified to fit) ----------
ALTER TABLE public.events
  ADD CONSTRAINT events_title_len CHECK (length(title) <= 200),
  ADD CONSTRAINT events_location_len CHECK (location IS NULL OR length(location) <= 200),
  ADD CONSTRAINT events_description_len CHECK (description IS NULL OR length(description) <= 4000);
ALTER TABLE public.event_slots
  ADD CONSTRAINT event_slots_title_len CHECK (length(title) <= 200),
  ADD CONSTRAINT event_slots_location_len CHECK (location IS NULL OR length(location) <= 200),
  ADD CONSTRAINT event_slots_description_len CHECK (description IS NULL OR length(description) <= 4000),
  ADD CONSTRAINT event_slots_capacity_max CHECK (capacity <= 500),
  ADD CONSTRAINT event_slots_duration_max CHECK (end_at - start_at <= interval '12 hours');
ALTER TABLE public.slot_series
  ADD CONSTRAINT slot_series_title_len CHECK (length(title) <= 200),
  ADD CONSTRAINT slot_series_location_len CHECK (location IS NULL OR length(location) <= 200),
  ADD CONSTRAINT slot_series_description_len CHECK (description IS NULL OR length(description) <= 4000),
  ADD CONSTRAINT slot_series_capacity_max CHECK (capacity <= 500),
  ADD CONSTRAINT slot_series_duration_max CHECK (end_time - start_time <= interval '12 hours'),
  ADD CONSTRAINT slot_series_skip_max CHECK (cardinality(skip_dates) <= 400);
ALTER TABLE public.signups
  ADD CONSTRAINT signups_hours_max CHECK (hours_earned IS NULL OR hours_earned <= 24),
  ADD CONSTRAINT signups_reason_len CHECK (override_reason IS NULL OR length(override_reason) <= 500);

-- Slot dates: no more than 2 years ahead; new slots no more than 1 year back.
CREATE OR REPLACE FUNCTION private.event_slots_date_bounds()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.start_at > now() + interval '2 years' THEN
    RAISE EXCEPTION 'Slots can be at most 2 years ahead' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.start_at < now() - interval '1 year' THEN
    RAISE EXCEPTION 'Slots can be at most 1 year in the past' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_slots_date_bounds BEFORE INSERT OR UPDATE OF start_at ON public.event_slots
  FOR EACH ROW EXECUTE FUNCTION private.event_slots_date_bounds();

-- Children per adult: max 10.
CREATE OR REPLACE FUNCTION private.user_children_cap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (SELECT count(*) FROM public.user_children WHERE user_id = NEW.user_id) >= 10 THEN
    RAISE EXCEPTION 'You can link up to 10 children' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER user_children_cap BEFORE INSERT ON public.user_children
  FOR EACH ROW EXECUTE FUNCTION private.user_children_cap();

-- Large hour overrides (>= 1 h away from slot length) need a reason.
-- Fires after signups_guard (alphabetical), so hours_earned is final.
CREATE OR REPLACE FUNCTION private.signups_override_reason()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_default numeric;
BEGIN
  IF NEW.status <> 'completed' OR NEW.hours_earned IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.hours_earned IS NOT DISTINCT FROM OLD.hours_earned
     AND OLD.status = 'completed' THEN RETURN NEW; END IF;
  SELECT round(extract(epoch FROM (end_at - start_at)) / 3600.0, 2) INTO v_default
  FROM public.event_slots WHERE id = NEW.slot_id;
  IF abs(NEW.hours_earned - v_default) >= 1
     AND length(btrim(coalesce(NEW.override_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Add a reason when hours differ from the slot length by an hour or more'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER signups_override_reason BEFORE INSERT OR UPDATE ON public.signups
  FOR EACH ROW EXECUTE FUNCTION private.signups_override_reason();

REVOKE EXECUTE ON FUNCTION private.event_slots_date_bounds(), private.user_children_cap(),
  private.signups_override_reason() FROM PUBLIC, anon, authenticated;

-- ---------- Helpers ----------
CREATE OR REPLACE FUNCTION private.refresh_event_range(p_event uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE public.events e SET
    start_at = (SELECT min(start_at) FROM public.event_slots WHERE event_id = p_event AND archived_at IS NULL),
    end_at   = (SELECT max(end_at)   FROM public.event_slots WHERE event_id = p_event AND archived_at IS NULL)
  WHERE e.id = p_event AND e.org_id = private.current_org_id() AND private.is_admin();
$$;
REVOKE ALL ON FUNCTION private.refresh_event_range(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.refresh_event_range(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.admin_series(p_series uuid)
RETURNS public.slot_series LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE s public.slot_series;
BEGIN
  SELECT * INTO s FROM public.slot_series WHERE id = p_series;
  IF NOT FOUND OR s.org_id IS DISTINCT FROM private.current_org_id() OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'Admins only';
  END IF;
  RETURN s;
END $$;
REVOKE ALL ON FUNCTION private.admin_series(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.admin_series(uuid) TO authenticated, service_role;

-- ---------- Delete event: only without signups ----------
CREATE OR REPLACE FUNCTION public.delete_event(p_event_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND OR v_org IS DISTINCT FROM private.current_org_id() OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'Admins only';
  END IF;
  IF EXISTS (SELECT 1 FROM public.signups g JOIN public.event_slots s ON s.id = g.slot_id
             WHERE s.event_id = p_event_id) THEN
    RAISE EXCEPTION 'This event has volunteer sign-ups, so it can''t be deleted. Archive it instead — parents stop seeing it and everyone keeps their hours.'
      USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM public.events WHERE id = p_event_id;
END $$;

-- ---------- edit_slot: confirm before moving slots that have signups ----------
DROP FUNCTION IF EXISTS public.edit_slot(uuid, text, text, text, time, time, integer);
CREATE OR REPLACE FUNCTION public.edit_slot(
  p_slot_id uuid, p_scope text, p_title text, p_location text,
  p_start_time time, p_end_time time, p_capacity integer,
  p_confirm_move boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  s public.event_slots%ROWTYPE;
  v_tz text;
  n integer;
  v_moved integer;
BEGIN
  SELECT * INTO s FROM public.event_slots WHERE id = p_slot_id;
  IF NOT FOUND OR s.org_id <> private.current_org_id() OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'Admins only';
  END IF;
  IF p_end_time <= p_start_time THEN RAISE EXCEPTION 'End must be after start'; END IF;
  IF p_capacity IS NULL OR p_capacity < 1 OR p_capacity > 500 THEN
    RAISE EXCEPTION 'Spots must be between 1 and 500';
  END IF;
  SELECT timezone INTO v_tz FROM public.organizations WHERE id = s.org_id;

  IF p_scope = 'one' OR s.series_id IS NULL THEN
    IF s.start_at < now() AND EXISTS (SELECT 1 FROM public.signups WHERE slot_id = s.id) THEN
      RAISE EXCEPTION 'Past slots with signups cannot be edited';
    END IF;
    IF EXISTS (SELECT 1 FROM public.signups WHERE slot_id = s.id AND hours_earned IS NOT NULL) THEN
      RAISE EXCEPTION 'Slots with stored hours cannot be edited';
    END IF;
    IF NOT p_confirm_move
       AND (((s.start_at AT TIME ZONE v_tz)::time <> p_start_time)
         OR ((s.end_at AT TIME ZONE v_tz)::time <> p_end_time)) THEN
      SELECT count(*) INTO v_moved FROM public.signups WHERE slot_id = s.id AND status = 'signed_up';
      IF v_moved > 0 THEN
        RAISE EXCEPTION 'This moves % signed-up volunteer(s) to a new time. Tick "I''ll let them know" to confirm.', v_moved;
      END IF;
    END IF;
    UPDATE public.event_slots SET
      title = p_title, location = p_location,
      start_at = ((start_at AT TIME ZONE v_tz)::date + p_start_time) AT TIME ZONE v_tz,
      end_at = ((start_at AT TIME ZONE v_tz)::date + p_end_time) AT TIME ZONE v_tz,
      capacity = p_capacity
    WHERE id = s.id;
    RETURN 1;
  ELSIF p_scope = 'future' THEN
    IF NOT p_confirm_move THEN
      SELECT count(*) INTO v_moved FROM public.signups g JOIN public.event_slots es ON es.id = g.slot_id
      WHERE es.series_id = s.series_id AND es.start_at >= s.start_at AND es.start_at >= now()
        AND es.archived_at IS NULL AND g.status = 'signed_up'
        AND (((es.start_at AT TIME ZONE v_tz)::time <> p_start_time)
          OR ((es.end_at AT TIME ZONE v_tz)::time <> p_end_time));
      IF v_moved > 0 THEN
        RAISE EXCEPTION 'This moves % signed-up volunteer(s) to a new time. Tick "I''ll let them know" to confirm.', v_moved;
      END IF;
    END IF;
    UPDATE public.slot_series SET
      title = p_title, location = p_location,
      start_time = p_start_time, end_time = p_end_time, capacity = p_capacity
    WHERE id = s.series_id;
    UPDATE public.event_slots es SET
      title = p_title, location = p_location,
      start_at = ((es.start_at AT TIME ZONE v_tz)::date + p_start_time) AT TIME ZONE v_tz,
      end_at = ((es.start_at AT TIME ZONE v_tz)::date + p_end_time) AT TIME ZONE v_tz,
      capacity = p_capacity
    WHERE es.series_id = s.series_id
      AND es.start_at >= s.start_at AND es.start_at >= now()
      AND NOT EXISTS (SELECT 1 FROM public.signups g WHERE g.slot_id = es.id AND g.hours_earned IS NOT NULL);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  ELSE
    RAISE EXCEPTION 'scope must be one or future';
  END IF;
END $$;

-- ---------- Series: skip a date ----------
CREATE OR REPLACE FUNCTION public.series_skip_date(p_series_id uuid, p_date date, p_confirm boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  s public.slot_series := private.admin_series(p_series_id);
  v_tz text;
  v_signed integer;
  v_arch integer;
BEGIN
  IF p_date IS NULL OR p_date < s.starts_on OR p_date > s.ends_on THEN
    RAISE EXCEPTION 'Pick a date inside the series (% to %)', s.starts_on, s.ends_on;
  END IF;
  SELECT timezone INTO v_tz FROM public.organizations WHERE id = s.org_id;
  SELECT count(*) INTO v_signed FROM public.signups g JOIN public.event_slots es ON es.id = g.slot_id
  WHERE es.series_id = s.id AND es.archived_at IS NULL
    AND (es.start_at AT TIME ZONE v_tz)::date = p_date AND g.status = 'signed_up';
  IF v_signed > 0 AND NOT p_confirm THEN
    RAISE EXCEPTION '% volunteer(s) are signed up on that date. Tick "I''ll let them know" to skip it anyway.', v_signed;
  END IF;
  UPDATE public.slot_series SET skip_dates = (SELECT array_agg(DISTINCT d ORDER BY d) FROM unnest(skip_dates || p_date) d)
  WHERE id = s.id;
  UPDATE public.event_slots es SET archived_at = now()
  WHERE es.series_id = s.id AND es.archived_at IS NULL AND (es.start_at AT TIME ZONE v_tz)::date = p_date;
  GET DIAGNOSTICS v_arch = ROW_COUNT;
  PERFORM private.refresh_event_range(s.event_id);
  RETURN jsonb_build_object('archived', v_arch, 'signed_up', v_signed);
END $$;

-- ---------- Series: extend end date ----------
CREATE OR REPLACE FUNCTION public.series_extend(p_series_id uuid, p_new_ends_on date)
RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  s public.slot_series := private.admin_series(p_series_id);
  n integer;
BEGIN
  IF p_new_ends_on IS NULL OR p_new_ends_on <= s.ends_on THEN
    RAISE EXCEPTION 'New end date must be after %', s.ends_on;
  END IF;
  IF p_new_ends_on > s.starts_on + 400 THEN
    RAISE EXCEPTION 'A series can run at most 400 days (until %)', s.starts_on + 400;
  END IF;
  UPDATE public.slot_series SET ends_on = p_new_ends_on WHERE id = s.id;
  n := private.generate_series_slots(s.id, s.ends_on + 1);
  PERFORM private.refresh_event_range(s.event_id);
  RETURN n;
END $$;

-- ---------- Series: change weekdays (from today on) ----------
CREATE OR REPLACE FUNCTION public.series_set_weekdays(p_series_id uuid, p_days smallint[], p_confirm boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  s public.slot_series := private.admin_series(p_series_id);
  v_tz text;
  v_today date;
  v_signed integer;
  v_arch integer;
  v_rest integer;
  v_new integer;
  v_days smallint[];
BEGIN
  SELECT array_agg(DISTINCT d ORDER BY d) INTO v_days FROM unnest(p_days) d;
  IF v_days IS NULL OR NOT (v_days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]) THEN
    RAISE EXCEPTION 'Pick at least one weekday';
  END IF;
  SELECT timezone INTO v_tz FROM public.organizations WHERE id = s.org_id;
  v_today := (now() AT TIME ZONE v_tz)::date;

  SELECT count(*) INTO v_signed FROM public.signups g JOIN public.event_slots es ON es.id = g.slot_id
  WHERE es.series_id = s.id AND es.archived_at IS NULL AND es.start_at > now()
    AND NOT (extract(isodow FROM es.start_at AT TIME ZONE v_tz)::smallint = ANY (v_days))
    AND g.status = 'signed_up';
  IF v_signed > 0 AND NOT p_confirm THEN
    RAISE EXCEPTION '% volunteer(s) are signed up on weekdays you are removing. Tick "I''ll let them know" to continue.', v_signed;
  END IF;

  UPDATE public.slot_series SET days_of_week = v_days WHERE id = s.id;
  UPDATE public.event_slots es SET archived_at = now()
  WHERE es.series_id = s.id AND es.archived_at IS NULL AND es.start_at > now()
    AND NOT (extract(isodow FROM es.start_at AT TIME ZONE v_tz)::smallint = ANY (v_days));
  GET DIAGNOSTICS v_arch = ROW_COUNT;
  -- Bring back previously archived future dates on re-added weekdays (not skip dates).
  UPDATE public.event_slots es SET archived_at = NULL
  WHERE es.series_id = s.id AND es.archived_at IS NOT NULL AND es.start_at > now()
    AND extract(isodow FROM es.start_at AT TIME ZONE v_tz)::smallint = ANY (v_days)
    AND NOT (extract(isodow FROM es.start_at AT TIME ZONE v_tz)::smallint = ANY (s.days_of_week))
    AND NOT ((es.start_at AT TIME ZONE v_tz)::date = ANY (s.skip_dates));
  GET DIAGNOSTICS v_rest = ROW_COUNT;
  v_new := private.generate_series_slots(s.id, GREATEST(v_today + 1, s.starts_on));
  PERFORM private.refresh_event_range(s.event_id);
  RETURN jsonb_build_object('archived', v_arch, 'restored', v_rest, 'created', v_new, 'signed_up', v_signed);
END $$;

REVOKE ALL ON FUNCTION public.delete_event(uuid), public.edit_slot(uuid, text, text, text, time, time, integer, boolean),
  public.series_skip_date(uuid, date, boolean), public.series_extend(uuid, date),
  public.series_set_weekdays(uuid, smallint[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_event(uuid), public.edit_slot(uuid, text, text, text, time, time, integer, boolean),
  public.series_skip_date(uuid, date, boolean), public.series_extend(uuid, date),
  public.series_set_weekdays(uuid, smallint[], boolean) TO authenticated, service_role;

-- ---------- Perf advisors ----------
ALTER POLICY app_users_select_own_or_admin ON public.app_users
  USING (auth_user_id = (SELECT auth.uid()) OR (org_id = private.current_org_id() AND private.is_admin()));
ALTER POLICY app_users_update_own ON public.app_users
  USING (auth_user_id = (SELECT auth.uid()))
  WITH CHECK (auth_user_id = (SELECT auth.uid()) AND org_id = private.current_org_id());
ALTER POLICY user_children_select_own_or_admin ON public.user_children
  USING (
    EXISTS (SELECT 1 FROM public.app_users au WHERE au.id = user_children.user_id AND au.auth_user_id = (SELECT auth.uid()))
    OR (private.is_admin() AND EXISTS (SELECT 1 FROM public.app_users au
         WHERE au.id = user_children.user_id AND au.org_id = private.current_org_id())));
ALTER POLICY user_children_delete_own ON public.user_children
  USING (EXISTS (SELECT 1 FROM public.app_users au WHERE au.id = user_children.user_id AND au.auth_user_id = (SELECT auth.uid())));

CREATE INDEX IF NOT EXISTS invites_created_by_idx ON public.invites (created_by);
CREATE INDEX IF NOT EXISTS events_group_org_idx ON public.events (group_id, org_id);
DROP INDEX IF EXISTS public.events_group_idx;          -- superseded by events_group_org_idx
DROP INDEX IF EXISTS public.app_users_org_id_idx;      -- redundant: prefix of app_users_org_id_role_idx
