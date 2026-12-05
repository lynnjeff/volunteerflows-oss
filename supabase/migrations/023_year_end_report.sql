-- M5: year-end report. One printable summary per family plus an all-families export.
-- Totals use exactly the amounts_owed() rules: completed sign-ups (hours_earned) plus
-- APPROVED manual hours (parent entries, admin entries, adjustments), floored at 0;
-- goal = hour_target + carryover; missing = max(goal - done, 0); owed = missing x rate (billing mode).
-- Pending/rejected manual hours and non-completed sign-ups are excluded.
-- Access: a parent sees only their own family; an admin sees any family in their own school; anon none.

CREATE OR REPLACE FUNCTION private.year_report_for(p_org uuid, p_family uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH o AS (
    SELECT id, name, timezone, school_year, hour_target, coalesce(missing_hours_mode, 'carryover') AS mode, billing_rate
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
    UNION ALL
    SELECT coalesce(m.work_date, (m.created_at AT TIME ZONE (SELECT timezone FROM o))::date), m.created_at,
           coalesce(nullif(btrim(m.activity), ''), nullif(btrim(m.note), ''), 'Hours')
             || CASE WHEN m.entry_kind = 'adjustment' THEN ' (admin adjusted)' ELSE '' END,
           coalesce(nullif(split_part(btrim(au.full_name), ' ', 1), ''), split_part(au.email, '@', 1), '—'),
           m.hours::numeric, 'manual'
    FROM public.manual_hours m
    LEFT JOIN public.app_users au ON au.id = m.user_id
    WHERE m.family_id = p_family AND m.org_id = p_org AND m.status = 'approved'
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

-- One family. NULL = the caller's own family.
CREATE OR REPLACE FUNCTION public.family_year_report(p_family uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_mine uuid := private.my_family_id(); v_fam uuid;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501'; END IF;
  v_fam := coalesce(p_family, v_mine);
  IF v_fam IS NULL THEN RAISE EXCEPTION 'You are not in a family yet' USING ERRCODE = 'P0002'; END IF;
  IF v_fam IS DISTINCT FROM v_mine AND NOT (private.is_admin()
       AND EXISTS (SELECT 1 FROM public.families WHERE id = v_fam AND org_id = v_org)) THEN
    RAISE EXCEPTION 'Family not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN private.year_report_for(v_org, v_fam);
END $$;
REVOKE ALL ON FUNCTION public.family_year_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.family_year_report(uuid) TO authenticated;

-- Every family in the admin's own school (summary + lines), ordered by family name.
CREATE OR REPLACE FUNCTION public.year_report_all()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id();
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(private.year_report_for(v_org, f.id) ORDER BY lower(f.name), f.id)
                   FROM public.families f WHERE f.org_id = v_org), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.year_report_all() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.year_report_all() TO authenticated;
