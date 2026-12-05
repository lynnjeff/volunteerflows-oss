-- Security advisor fixes: no SECURITY DEFINER functions in the exposed
-- public schema. Definer bodies move to `private`; public keeps thin
-- SECURITY INVOKER wrappers. Admin RPCs become plain invoker (RLS applies).

-- 1) Admin RPCs: run as the caller so RLS + admin policies apply.
ALTER FUNCTION public.create_repeating_event(text,text,text,time,time,integer,smallint[],date,date,date[],boolean) SECURITY INVOKER;
ALTER FUNCTION public.create_one_time_event(text,text,text,jsonb,boolean) SECURITY INVOKER;
ALTER FUNCTION public.edit_slot(uuid,text,text,text,time,time,integer) SECURITY INVOKER;

-- generate_series_slots is still definer (called from invoker RPC): add admin check.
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
  IF auth.uid() IS NOT NULL
     AND (NOT private.is_admin() OR s.org_id IS DISTINCT FROM private.current_org_id()) THEN
    RAISE EXCEPTION 'Admins only';
  END IF;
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
REVOKE ALL ON FUNCTION private.generate_series_slots(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.generate_series_slots(uuid, date) TO authenticated, service_role;

-- 2) Definer reads/invite RPCs: move body to private, wrap in public.
ALTER FUNCTION public.calendar_slots(timestamptz, timestamptz) SET SCHEMA private;
ALTER FUNCTION public.calendar_month_summary(date, date) SET SCHEMA private;
ALTER FUNCTION public.peek_invite(text) SET SCHEMA private;
ALTER FUNCTION public.redeem_invite(text) SET SCHEMA private;

REVOKE ALL ON FUNCTION private.calendar_slots(timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.calendar_month_summary(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.redeem_invite(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.peek_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.calendar_slots(timestamptz, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.calendar_month_summary(date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.redeem_invite(text) TO authenticated, service_role;
-- peek_invite is intentionally callable before sign-in (shows school name only).
GRANT USAGE ON SCHEMA private TO anon;
GRANT EXECUTE ON FUNCTION private.peek_invite(text) TO anon, authenticated, service_role;

CREATE FUNCTION public.calendar_slots(p_from timestamptz, p_to timestamptz)
RETURNS TABLE (
  id uuid, event_id uuid, event_title text, title text, description text,
  location text, start_at timestamptz, end_at timestamptz, capacity integer,
  taken integer, my_signup_id uuid, my_status text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$ SELECT * FROM private.calendar_slots(p_from, p_to); $$;

CREATE FUNCTION public.calendar_month_summary(p_from date, p_to date)
RETURNS TABLE (day date, open_slots integer, booked boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$ SELECT * FROM private.calendar_month_summary(p_from, p_to); $$;

CREATE FUNCTION public.peek_invite(p_token text)
RETURNS TABLE (org_name text, role text, valid boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$ SELECT * FROM private.peek_invite(p_token); $$;

CREATE FUNCTION public.redeem_invite(p_token text)
RETURNS public.app_users
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = public, pg_temp
AS $$ SELECT private.redeem_invite(p_token); $$;

REVOKE ALL ON FUNCTION public.calendar_slots(timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.calendar_month_summary(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.redeem_invite(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.peek_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.calendar_slots(timestamptz, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.calendar_month_summary(date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.redeem_invite(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.peek_invite(text) TO anon, authenticated, service_role;
