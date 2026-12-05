-- M5 follow-up (lead decision 2): year-end report totals AND amounts_owed() count only the school's
-- CURRENT school year. Additive: new helper + CREATE OR REPLACE with identical signatures.
-- Window = Aug 1 .. Jul 31 (half-open [Aug 1, next Aug 1)). The start year comes from the leading
-- 4-digit year of organizations.school_year ("2026–27", "2026-2027"); when school_year is NULL or
-- unparseable, the year containing today in the school's time zone (same rule as schoolYear() in the app).
-- Sign-up hours are dated by slot start (school tz); manual hours by work_date, else created_at (school tz).
-- Carryover is unaffected (it is already "from earlier years").

CREATE OR REPLACE FUNCTION private.school_year_window(p_org uuid)
RETURNS TABLE(y_start date, y_end date, label text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH o AS (SELECT school_year, timezone FROM public.organizations WHERE id = p_org),
  y AS (
    SELECT coalesce(
      (substring(o.school_year from '^\s*(\d{4})'))::int,
      CASE WHEN extract(month FROM (now() AT TIME ZONE o.timezone)) >= 8
           THEN extract(year FROM (now() AT TIME ZONE o.timezone))::int
           ELSE extract(year FROM (now() AT TIME ZONE o.timezone))::int - 1 END) AS y,
      o.school_year
    FROM o)
  SELECT make_date(y.y, 8, 1), make_date(y.y + 1, 8, 1),
         coalesce(nullif(btrim(y.school_year), ''), y.y::text || '–' || lpad(((y.y + 1) % 100)::text, 2, '0'))
  FROM y;
$$;
REVOKE ALL ON FUNCTION private.school_year_window(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.school_year_window(uuid) TO authenticated; -- amounts_owed() is SECURITY INVOKER

CREATE OR REPLACE FUNCTION private.year_report_for(p_org uuid, p_family uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH w AS (SELECT * FROM private.school_year_window(p_org)), o AS (
    SELECT id, name, timezone, (SELECT label FROM w) AS school_year, hour_target, coalesce(missing_hours_mode, 'carryover') AS mode, billing_rate
    FROM public.organizations WHERE id = p_org
  ), f AS (
    SELECT fa.id, fa.name, coalesce(fa.carryover_hours, 0) AS carry
    FROM public.families fa WHERE fa.id = p_family AND fa.org_id = p_org
  ), lines AS (
    SELECT (sl.start_at AT TIME ZONE (SELECT timezone FROM o))::date AS d, sl.start_at AS ts,
           CASE WHEN nullif(btrim(sl.title), '') IS NULL OR sl.title = e.title THEN e.title
                ELSE e.title || ' · ' || sl.title END AS role,
           coalesce(nullif(split_part(btrim(au.full_name), ' ', 1), ''), split_part(au.email, '@', 1), '—') AS who,
           coalesce(s.hours_earned, 0)::numeric AS hours, 'signup' AS kind
    FROM public.signups s
    JOIN public.event_slots sl ON sl.id = s.slot_id
    JOIN public.events e ON e.id = sl.event_id
    LEFT JOIN public.app_users au ON au.id = s.user_id
    WHERE s.family_id = p_family AND s.org_id = p_org AND s.status = 'completed'
      AND (sl.start_at AT TIME ZONE (SELECT timezone FROM o))::date >= (SELECT y_start FROM w)
      AND (sl.start_at AT TIME ZONE (SELECT timezone FROM o))::date <  (SELECT y_end FROM w)
    UNION ALL
    SELECT coalesce(m.work_date, (m.created_at AT TIME ZONE (SELECT timezone FROM o))::date), m.created_at,
           coalesce(nullif(btrim(m.activity), ''), nullif(btrim(m.note), ''), 'Hours')
             || CASE WHEN m.entry_kind = 'adjustment' THEN ' (admin adjusted)' ELSE '' END,
           coalesce(nullif(split_part(btrim(au.full_name), ' ', 1), ''), split_part(au.email, '@', 1), '—'),
           m.hours::numeric, 'manual'
    FROM public.manual_hours m
    LEFT JOIN public.app_users au ON au.id = m.user_id
    WHERE m.family_id = p_family AND m.org_id = p_org AND m.status = 'approved'
      AND coalesce(m.work_date, (m.created_at AT TIME ZONE (SELECT timezone FROM o))::date) >= (SELECT y_start FROM w)
      AND coalesce(m.work_date, (m.created_at AT TIME ZONE (SELECT timezone FROM o))::date) <  (SELECT y_end FROM w)
  ), t AS (
    SELECT round(greatest(coalesce(sum(hours), 0), 0), 2) AS done FROM lines
  ), calc AS (
    SELECT o.*, f.id AS fid, f.name AS fname, f.carry, t.done,
           CASE WHEN o.hour_target IS NULL THEN NULL ELSE o.hour_target + f.carry END AS goal
    FROM o, f, t
  )
  SELECT jsonb_build_object(
    'family_id', c.fid, 'family', c.fname, 'school', c.name, 'school_year', c.school_year, 'timezone', c.timezone,
    'adults', coalesce((SELECT string_agg(coalesce(nullif(btrim(au.full_name), ''), au.email), ' & ' ORDER BY au.full_name, au.email)
                        FROM public.family_members fm JOIN public.app_users au ON au.id = fm.user_id WHERE fm.family_id = c.fid), ''),
    'mode', c.mode, 'rate', c.billing_rate, 'target', c.hour_target, 'carryover_in', c.carry,
    'goal', c.goal, 'done', c.done,
    'missing', CASE WHEN c.goal IS NULL THEN NULL ELSE round(greatest(c.goal - c.done, 0), 2) END,
    'owed', CASE WHEN c.goal IS NULL OR c.mode <> 'billing' OR c.billing_rate IS NULL THEN NULL
                 ELSE round(greatest(c.goal - c.done, 0) * c.billing_rate, 2) END,
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('date', l.d, 'role', l.role, 'who', l.who, 'hours', l.hours, 'kind', l.kind)
                                        ORDER BY l.d, l.ts) FROM lines l), '[]'::jsonb))
  FROM calc c;
$$;
REVOKE ALL ON FUNCTION private.year_report_for(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.amounts_owed()
 RETURNS TABLE(family_id uuid, family_name text, contact_email text, goal numeric, done numeric, missing numeric, owed numeric)
 LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_org uuid := private.current_org_id(); v_target numeric; v_rate numeric; v_tz text; v_start date; v_end date;
BEGIN
  IF v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Only admins can see amounts owed'; END IF;
  SELECT o.hour_target, coalesce(o.billing_rate, 0), o.timezone INTO v_target, v_rate, v_tz FROM public.organizations o WHERE o.id = v_org;
  SELECT w.y_start, w.y_end INTO v_start, v_end FROM private.school_year_window(v_org) w;
  IF v_target IS NULL THEN RETURN; END IF;
  RETURN QUERY
  WITH d AS (
    SELECT x.family_id, sum(x.h) AS h FROM (
      SELECT s.family_id, coalesce(s.hours_earned, 0)::numeric AS h FROM public.signups s
        JOIN public.event_slots sl ON sl.id = s.slot_id
       WHERE s.org_id = v_org AND s.status = 'completed'
         AND (sl.start_at AT TIME ZONE v_tz)::date >= v_start AND (sl.start_at AT TIME ZONE v_tz)::date < v_end
      UNION ALL
      SELECT m.family_id, m.hours::numeric FROM public.manual_hours m WHERE m.org_id = v_org AND m.status = 'approved'
         AND coalesce(m.work_date, (m.created_at AT TIME ZONE v_tz)::date) >= v_start
         AND coalesce(m.work_date, (m.created_at AT TIME ZONE v_tz)::date) <  v_end
    ) x WHERE x.family_id IS NOT NULL GROUP BY x.family_id
  ), c AS (
    SELECT DISTINCT ON (fm.family_id) fm.family_id, a.email
      FROM public.family_members fm JOIN public.app_users a ON a.id = fm.user_id
     WHERE fm.org_id = v_org ORDER BY fm.family_id, fm.joined_at, a.created_at
  ), g AS (
    SELECT f.id, f.name, c.email, (v_target + coalesce(f.carryover_hours, 0))::numeric AS goal,
           round(greatest(coalesce(d.h, 0), 0), 2) AS done
      FROM public.families f LEFT JOIN d ON d.family_id = f.id LEFT JOIN c ON c.family_id = f.id
     WHERE f.org_id = v_org
  )
  SELECT g.id, g.name, g.email, round(g.goal, 2), g.done,
         greatest(round(g.goal - g.done, 2), 0),
         round(greatest(round(g.goal - g.done, 2), 0) * v_rate, 2)
    FROM g ORDER BY g.name;
END $function$;
