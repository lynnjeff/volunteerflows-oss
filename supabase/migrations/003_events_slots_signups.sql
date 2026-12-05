-- VolunteerFlows V1 — Phase 3/4: events, slot_series, event_slots, signups.
-- All rules enforced in Postgres: FKs, org consistency, status checks,
-- unique active signup, race-safe capacity, hours rules, RLS.

-- ---------------------------------------------------------------------------
-- Composite keys for org-consistency FKs
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_users
  ADD CONSTRAINT app_users_id_org_unique UNIQUE (id, org_id);

CREATE OR REPLACE FUNCTION private.current_app_user_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id FROM public.app_users WHERE auth_user_id = auth.uid() LIMIT 1;
$$;
REVOKE ALL ON FUNCTION private.current_app_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.current_app_user_id() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- events
-- ---------------------------------------------------------------------------
CREATE TABLE public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text NULL,
  location text NULL,
  start_at timestamptz NULL,
  end_at timestamptz NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  group_id uuid NULL,
  created_by uuid NULL REFERENCES public.app_users (id) ON DELETE SET NULL,
  archived_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_id_org_unique UNIQUE (id, org_id),
  CONSTRAINT events_time_order CHECK (end_at IS NULL OR start_at IS NULL OR end_at >= start_at)
);
ALTER TABLE public.groups ADD CONSTRAINT groups_id_org_unique UNIQUE (id, org_id);
ALTER TABLE public.events
  ADD CONSTRAINT events_group_same_org
  FOREIGN KEY (group_id, org_id) REFERENCES public.groups (id, org_id);
CREATE INDEX events_org_idx ON public.events (org_id, status) WHERE archived_at IS NULL;
CREATE INDEX events_group_idx ON public.events (group_id);
CREATE INDEX events_created_by_idx ON public.events (created_by);
CREATE TRIGGER events_set_updated_at BEFORE UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- slot_series (repeating weekday template; belongs to an event)
-- ---------------------------------------------------------------------------
CREATE TABLE public.slot_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text NULL,
  location text NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  capacity integer NOT NULL CHECK (capacity > 0),
  days_of_week smallint[] NOT NULL DEFAULT '{1,2,3,4,5}',
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  skip_dates date[] NOT NULL DEFAULT '{}',
  group_id uuid NULL,
  archived_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT slot_series_id_org_unique UNIQUE (id, org_id),
  CONSTRAINT slot_series_event_same_org FOREIGN KEY (event_id, org_id)
    REFERENCES public.events (id, org_id) ON DELETE CASCADE,
  CONSTRAINT slot_series_group_same_org FOREIGN KEY (group_id, org_id)
    REFERENCES public.groups (id, org_id),
  CONSTRAINT slot_series_time_order CHECK (end_time > start_time),
  CONSTRAINT slot_series_date_order CHECK (ends_on >= starts_on),
  CONSTRAINT slot_series_range_limit CHECK (ends_on <= starts_on + 400),
  CONSTRAINT slot_series_dow_valid CHECK (
    cardinality(days_of_week) BETWEEN 1 AND 7
    AND days_of_week <@ ARRAY[1,2,3,4,5,6,7]::smallint[]
  )
);
CREATE INDEX slot_series_event_idx ON public.slot_series (event_id, org_id);
CREATE INDEX slot_series_org_idx ON public.slot_series (org_id);
CREATE INDEX slot_series_group_idx ON public.slot_series (group_id, org_id);
CREATE TRIGGER slot_series_set_updated_at BEFORE UPDATE ON public.slot_series
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
ALTER TABLE public.slot_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slot_series FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- event_slots (dated; what parents sign up for)
-- ---------------------------------------------------------------------------
CREATE TABLE public.event_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  series_id uuid NULL,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text NULL,
  location text NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  capacity integer NOT NULL CHECK (capacity > 0),
  archived_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_slots_id_org_unique UNIQUE (id, org_id),
  CONSTRAINT event_slots_event_same_org FOREIGN KEY (event_id, org_id)
    REFERENCES public.events (id, org_id) ON DELETE CASCADE,
  CONSTRAINT event_slots_series_same_org FOREIGN KEY (series_id, org_id)
    REFERENCES public.slot_series (id, org_id) ON DELETE SET NULL (series_id),
  CONSTRAINT event_slots_time_order CHECK (end_at > start_at),
  CONSTRAINT event_slots_series_date_unique UNIQUE (series_id, start_at)
);
CREATE INDEX event_slots_org_start_idx ON public.event_slots (org_id, start_at) WHERE archived_at IS NULL;
CREATE INDEX event_slots_event_idx ON public.event_slots (event_id, org_id);
CREATE INDEX event_slots_series_idx ON public.event_slots (series_id, org_id);
CREATE TRIGGER event_slots_set_updated_at BEFORE UPDATE ON public.event_slots
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
ALTER TABLE public.event_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_slots FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- signups
-- ---------------------------------------------------------------------------
CREATE TABLE public.signups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  slot_id uuid NOT NULL,
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'signed_up'
    CHECK (status IN ('signed_up', 'completed', 'no_show', 'canceled')),
  hours_earned numeric(6,2) NULL,
  override_reason text NULL,
  overridden_by uuid NULL REFERENCES public.app_users (id) ON DELETE SET NULL,
  overridden_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT signups_slot_same_org FOREIGN KEY (slot_id, org_id)
    REFERENCES public.event_slots (id, org_id) ON DELETE RESTRICT,
  CONSTRAINT signups_user_same_org FOREIGN KEY (user_id, org_id)
    REFERENCES public.app_users (id, org_id) ON DELETE CASCADE,
  CONSTRAINT signups_hours_nonneg CHECK (hours_earned IS NULL OR hours_earned >= 0),
  CONSTRAINT signups_hours_only_completed CHECK (
    (status = 'completed' AND hours_earned IS NOT NULL)
    OR (status <> 'completed' AND hours_earned IS NULL)
  )
);
CREATE UNIQUE INDEX signups_one_active_per_user_slot
  ON public.signups (slot_id, user_id)
  WHERE status IN ('signed_up', 'completed', 'no_show');
CREATE INDEX signups_slot_idx ON public.signups (slot_id, org_id);
CREATE INDEX signups_user_idx ON public.signups (user_id, org_id);
CREATE INDEX signups_org_idx ON public.signups (org_id);
CREATE INDEX signups_overridden_by_idx ON public.signups (overridden_by);
CREATE TRIGGER signups_set_updated_at BEFORE UPDATE ON public.signups
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
ALTER TABLE public.signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signups FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Signup guard trigger: parent limits, capacity (row lock), hours rules
-- ---------------------------------------------------------------------------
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
BEGIN
  -- Lock the slot row: serializes concurrent signups for this slot.
  SELECT * INTO v_slot FROM public.event_slots
  WHERE id = NEW.slot_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Slot not found';
  END IF;

  -- Parent (non-admin, authenticated) restrictions.
  IF auth.uid() IS NOT NULL AND NOT v_is_admin THEN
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

  IF TG_OP = 'UPDATE' AND (NEW.slot_id IS DISTINCT FROM OLD.slot_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'slot_id and user_id cannot change';
  END IF;

  -- Capacity: counts signed_up + completed only.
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

  -- Hours: null unless completed; default = slot duration, 2 decimals.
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

CREATE TRIGGER signups_guard
  BEFORE INSERT OR UPDATE ON public.signups
  FOR EACH ROW EXECUTE FUNCTION private.signups_guard();

-- Capacity cannot drop below active signups.
CREATE OR REPLACE FUNCTION private.event_slots_capacity_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_taken integer;
BEGIN
  IF NEW.capacity < OLD.capacity THEN
    SELECT count(*) INTO v_taken FROM public.signups
    WHERE slot_id = NEW.id AND status IN ('signed_up', 'completed');
    IF NEW.capacity < v_taken THEN
      RAISE EXCEPTION 'Capacity % is below % active signups', NEW.capacity, v_taken;
    END IF;
  END IF;
  IF NEW.event_id IS DISTINCT FROM OLD.event_id OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'event_id/org_id cannot change';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.event_slots_capacity_guard() FROM PUBLIC;
CREATE TRIGGER event_slots_capacity_guard
  BEFORE UPDATE ON public.event_slots
  FOR EACH ROW EXECUTE FUNCTION private.event_slots_capacity_guard();

-- ---------------------------------------------------------------------------
-- RLS policies
-- ---------------------------------------------------------------------------
-- events
CREATE POLICY events_select ON public.events FOR SELECT TO authenticated
  USING (
    org_id = (SELECT private.current_org_id())
    AND ((SELECT private.is_admin()) OR (status = 'published' AND archived_at IS NULL))
  );
CREATE POLICY events_insert_admin ON public.events FOR INSERT TO authenticated
  WITH CHECK (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
CREATE POLICY events_update_admin ON public.events FOR UPDATE TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()))
  WITH CHECK (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
CREATE POLICY events_delete_admin ON public.events FOR DELETE TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));

-- slot_series: admins only
CREATE POLICY slot_series_select_admin ON public.slot_series FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
CREATE POLICY slot_series_insert_admin ON public.slot_series FOR INSERT TO authenticated
  WITH CHECK (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
CREATE POLICY slot_series_update_admin ON public.slot_series FOR UPDATE TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()))
  WITH CHECK (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
CREATE POLICY slot_series_delete_admin ON public.slot_series FOR DELETE TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));

-- event_slots
CREATE POLICY event_slots_select ON public.event_slots FOR SELECT TO authenticated
  USING (
    org_id = (SELECT private.current_org_id())
    AND (
      (SELECT private.is_admin())
      OR (
        archived_at IS NULL
        AND EXISTS (
          SELECT 1 FROM public.events e
          WHERE e.id = event_slots.event_id
            AND e.status = 'published'
            AND e.archived_at IS NULL
        )
      )
    )
  );
CREATE POLICY event_slots_insert_admin ON public.event_slots FOR INSERT TO authenticated
  WITH CHECK (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
CREATE POLICY event_slots_update_admin ON public.event_slots FOR UPDATE TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()))
  WITH CHECK (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
CREATE POLICY event_slots_delete_admin ON public.event_slots FOR DELETE TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));

-- signups
CREATE POLICY signups_select ON public.signups FOR SELECT TO authenticated
  USING (
    org_id = (SELECT private.current_org_id())
    AND (user_id = (SELECT private.current_app_user_id()) OR (SELECT private.is_admin()))
  );
CREATE POLICY signups_insert ON public.signups FOR INSERT TO authenticated
  WITH CHECK (
    org_id = (SELECT private.current_org_id())
    AND (user_id = (SELECT private.current_app_user_id()) OR (SELECT private.is_admin()))
  );
CREATE POLICY signups_update ON public.signups FOR UPDATE TO authenticated
  USING (
    org_id = (SELECT private.current_org_id())
    AND (user_id = (SELECT private.current_app_user_id()) OR (SELECT private.is_admin()))
  )
  WITH CHECK (
    org_id = (SELECT private.current_org_id())
    AND (user_id = (SELECT private.current_app_user_id()) OR (SELECT private.is_admin()))
  );
-- No DELETE: cancel instead.

REVOKE ALL ON TABLE public.events, public.slot_series, public.event_slots, public.signups FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.events, public.slot_series, public.event_slots TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.signups TO authenticated;
GRANT ALL ON TABLE public.events, public.slot_series, public.event_slots, public.signups TO service_role;

-- ---------------------------------------------------------------------------
-- Series generation (org timezone, skip dates)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.generate_series_slots(p_series_id uuid, p_from date DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  s public.slot_series%ROWTYPE;
  v_tz text;
  n integer;
BEGIN
  SELECT * INTO s FROM public.slot_series WHERE id = p_series_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Series not found'; END IF;
  SELECT timezone INTO v_tz FROM public.organizations WHERE id = s.org_id;

  INSERT INTO public.event_slots
    (org_id, event_id, series_id, title, description, location, start_at, end_at, capacity)
  SELECT s.org_id, s.event_id, s.id, s.title, s.description, s.location,
         (d + s.start_time) AT TIME ZONE v_tz,
         (d + s.end_time) AT TIME ZONE v_tz,
         s.capacity
  FROM (
    SELECT g::date AS d
    FROM generate_series(GREATEST(s.starts_on, COALESCE(p_from, s.starts_on))::timestamp,
                         s.ends_on::timestamp, interval '1 day') g
  ) days
  WHERE extract(isodow FROM d)::smallint = ANY (s.days_of_week)
    AND NOT (d = ANY (s.skip_dates))
  ON CONFLICT (series_id, start_at) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION private.generate_series_slots(uuid, date) FROM PUBLIC;

-- Create a repeating series (event + series + slots) atomically. Admin only.
CREATE OR REPLACE FUNCTION public.create_repeating_event(
  p_title text,
  p_description text,
  p_location text,
  p_start_time time,
  p_end_time time,
  p_capacity integer,
  p_days_of_week smallint[],
  p_starts_on date,
  p_ends_on date,
  p_skip_dates date[] DEFAULT '{}',
  p_publish boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := private.current_org_id();
  v_me uuid := private.current_app_user_id();
  v_event uuid;
  v_series uuid;
BEGIN
  IF v_org IS NULL OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'Admins only';
  END IF;

  INSERT INTO public.events (org_id, title, description, location, status, created_by)
  VALUES (v_org, p_title, p_description, p_location,
          CASE WHEN p_publish THEN 'published' ELSE 'draft' END, v_me)
  RETURNING id INTO v_event;

  INSERT INTO public.slot_series
    (org_id, event_id, title, description, location, start_time, end_time, capacity,
     days_of_week, starts_on, ends_on, skip_dates)
  VALUES (v_org, v_event, p_title, p_description, p_location, p_start_time, p_end_time,
          p_capacity, p_days_of_week, p_starts_on, p_ends_on, COALESCE(p_skip_dates, '{}'))
  RETURNING id INTO v_series;

  PERFORM private.generate_series_slots(v_series);

  UPDATE public.events e SET
    start_at = (SELECT min(start_at) FROM public.event_slots WHERE event_id = v_event),
    end_at = (SELECT max(end_at) FROM public.event_slots WHERE event_id = v_event)
  WHERE e.id = v_event;

  RETURN v_event;
END;
$$;

-- One-time event with slots: p_slots = [{title,start_at,end_at,capacity,location?}]
CREATE OR REPLACE FUNCTION public.create_one_time_event(
  p_title text,
  p_description text,
  p_location text,
  p_slots jsonb,
  p_publish boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := private.current_org_id();
  v_me uuid := private.current_app_user_id();
  v_event uuid;
BEGIN
  IF v_org IS NULL OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'Admins only';
  END IF;
  IF jsonb_typeof(p_slots) <> 'array' OR jsonb_array_length(p_slots) = 0 THEN
    RAISE EXCEPTION 'Add at least one slot';
  END IF;

  INSERT INTO public.events (org_id, title, description, location, status, created_by)
  VALUES (v_org, p_title, p_description, p_location,
          CASE WHEN p_publish THEN 'published' ELSE 'draft' END, v_me)
  RETURNING id INTO v_event;

  INSERT INTO public.event_slots (org_id, event_id, title, location, start_at, end_at, capacity)
  SELECT v_org, v_event,
         COALESCE(NULLIF(trim(x->>'title'), ''), p_title),
         COALESCE(NULLIF(trim(x->>'location'), ''), p_location),
         (x->>'start_at')::timestamptz,
         (x->>'end_at')::timestamptz,
         (x->>'capacity')::integer
  FROM jsonb_array_elements(p_slots) x;

  UPDATE public.events e SET
    start_at = (SELECT min(start_at) FROM public.event_slots WHERE event_id = v_event),
    end_at = (SELECT max(end_at) FROM public.event_slots WHERE event_id = v_event)
  WHERE e.id = v_event;

  RETURN v_event;
END;
$$;

-- Edit a slot: 'one' = this date only; 'future' = this and later dates in series.
-- Never rewrites past slots that have signups, or slots with stored hours.
CREATE OR REPLACE FUNCTION public.edit_slot(
  p_slot_id uuid,
  p_scope text,
  p_title text,
  p_location text,
  p_start_time time,
  p_end_time time,
  p_capacity integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  s public.event_slots%ROWTYPE;
  v_tz text;
  n integer;
BEGIN
  SELECT * INTO s FROM public.event_slots WHERE id = p_slot_id;
  IF NOT FOUND OR s.org_id <> private.current_org_id() OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'Admins only';
  END IF;
  IF p_end_time <= p_start_time THEN RAISE EXCEPTION 'End must be after start'; END IF;
  SELECT timezone INTO v_tz FROM public.organizations WHERE id = s.org_id;

  IF p_scope = 'one' OR s.series_id IS NULL THEN
    IF s.start_at < now() AND EXISTS (SELECT 1 FROM public.signups WHERE slot_id = s.id) THEN
      RAISE EXCEPTION 'Past slots with signups cannot be edited';
    END IF;
    IF EXISTS (SELECT 1 FROM public.signups WHERE slot_id = s.id AND hours_earned IS NOT NULL) THEN
      RAISE EXCEPTION 'Slots with stored hours cannot be edited';
    END IF;
    UPDATE public.event_slots SET
      title = p_title,
      location = p_location,
      start_at = ((start_at AT TIME ZONE v_tz)::date + p_start_time) AT TIME ZONE v_tz,
      end_at = ((start_at AT TIME ZONE v_tz)::date + p_end_time) AT TIME ZONE v_tz,
      capacity = p_capacity
    WHERE id = s.id;
    RETURN 1;
  ELSIF p_scope = 'future' THEN
    UPDATE public.slot_series SET
      title = p_title, location = p_location,
      start_time = p_start_time, end_time = p_end_time, capacity = p_capacity
    WHERE id = s.series_id;
    UPDATE public.event_slots es SET
      title = p_title,
      location = p_location,
      start_at = ((es.start_at AT TIME ZONE v_tz)::date + p_start_time) AT TIME ZONE v_tz,
      end_at = ((es.start_at AT TIME ZONE v_tz)::date + p_end_time) AT TIME ZONE v_tz,
      capacity = p_capacity
    WHERE es.series_id = s.series_id
      AND es.start_at >= s.start_at
      AND es.start_at >= now()
      AND NOT EXISTS (
        SELECT 1 FROM public.signups g WHERE g.slot_id = es.id AND g.hours_earned IS NOT NULL
      );
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  ELSE
    RAISE EXCEPTION 'scope must be one or future';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Parent calendar reads (counts others' signups without exposing rows)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.calendar_slots(p_from timestamptz, p_to timestamptz)
RETURNS TABLE (
  id uuid, event_id uuid, event_title text, title text, description text,
  location text, start_at timestamptz, end_at timestamptz, capacity integer,
  taken integer, my_signup_id uuid, my_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
    AND s.archived_at IS NULL
    AND e.archived_at IS NULL
    AND e.status = 'published'
    AND s.start_at >= p_from
    AND s.start_at < p_to
    AND p_to - p_from <= interval '45 days'
  ORDER BY s.start_at, s.title;
$$;

CREATE OR REPLACE FUNCTION public.calendar_month_summary(p_from date, p_to date)
RETURNS TABLE (day date, open_slots integer, booked boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH org AS (
    SELECT id, timezone FROM public.organizations WHERE id = private.current_org_id()
  ), sl AS (
    SELECT (s.start_at AT TIME ZONE org.timezone)::date AS day,
           s.capacity,
           s.start_at,
           (SELECT count(*) FROM public.signups g
             WHERE g.slot_id = s.id AND g.status IN ('signed_up', 'completed')) AS taken,
           EXISTS (SELECT 1 FROM public.signups g
             WHERE g.slot_id = s.id AND g.user_id = private.current_app_user_id()
               AND g.status IN ('signed_up', 'completed')) AS mine
    FROM public.event_slots s
    JOIN public.events e ON e.id = s.event_id
    JOIN org ON org.id = s.org_id
    WHERE s.archived_at IS NULL AND e.archived_at IS NULL AND e.status = 'published'
      AND s.start_at >= (p_from::timestamp AT TIME ZONE org.timezone)
      AND s.start_at < ((p_to + 1)::timestamp AT TIME ZONE org.timezone)
      AND p_to - p_from <= 45
  )
  SELECT day,
         count(*) FILTER (WHERE taken < capacity AND start_at > now())::int,
         bool_or(mine)
  FROM sl GROUP BY day ORDER BY day;
$$;

REVOKE ALL ON FUNCTION public.create_repeating_event(text,text,text,time,time,integer,smallint[],date,date,date[],boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_one_time_event(text,text,text,jsonb,boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.edit_slot(uuid,text,text,text,time,time,integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.calendar_slots(timestamptz,timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.calendar_month_summary(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_repeating_event(text,text,text,time,time,integer,smallint[],date,date,date[],boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_one_time_event(text,text,text,jsonb,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_slot(uuid,text,text,text,time,time,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_slots(timestamptz,timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_month_summary(date,date) TO authenticated;
