-- 019 (M2): per-org missing-hours policy. Additive; every existing org stays 'carryover' (current behavior).
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS missing_hours_mode text NOT NULL DEFAULT 'carryover',
  ADD COLUMN IF NOT EXISTS billing_rate numeric(8,2);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizations_missing_hours_mode_chk') THEN
    ALTER TABLE public.organizations
      ADD CONSTRAINT organizations_missing_hours_mode_chk CHECK (missing_hours_mode IN ('carryover','billing')),
      ADD CONSTRAINT organizations_billing_rate_chk CHECK (billing_rate IS NULL OR (billing_rate >= 0 AND billing_rate <= 1000)),
      ADD CONSTRAINT organizations_billing_rate_required_chk CHECK (missing_hours_mode <> 'billing' OR billing_rate IS NOT NULL);
  END IF;
END $$;

-- Admin-only setter for the current org (RLS update policy is admin-only too).
CREATE OR REPLACE FUNCTION public.set_missing_hours_policy(p_mode text, p_rate numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id();
BEGIN
  IF v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Only admins can change this setting'; END IF;
  IF p_mode NOT IN ('carryover','billing') THEN RAISE EXCEPTION 'Pick carryover or billing'; END IF;
  IF p_mode = 'billing' AND (p_rate IS NULL OR p_rate < 0 OR p_rate > 1000) THEN
    RAISE EXCEPTION 'Enter an amount between $0.00 and $1,000.00';
  END IF;
  UPDATE public.organizations
     SET missing_hours_mode = p_mode,
         billing_rate = CASE WHEN p_rate IS NULL THEN billing_rate ELSE round(p_rate, 2) END
   WHERE id = v_org;
END $$;

-- Admin-only: one row per family of the current org. Invoker rights, so RLS also scopes every read.
CREATE OR REPLACE FUNCTION public.amounts_owed()
RETURNS TABLE (family_id uuid, family_name text, contact_email text, goal numeric, done numeric, missing numeric, owed numeric)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_target numeric; v_rate numeric;
BEGIN
  IF v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Only admins can see amounts owed'; END IF;
  SELECT o.hour_target, coalesce(o.billing_rate, 0) INTO v_target, v_rate FROM public.organizations o WHERE o.id = v_org;
  IF v_target IS NULL THEN RETURN; END IF;
  RETURN QUERY
  WITH d AS (
    SELECT x.family_id, sum(x.h) AS h FROM (
      SELECT s.family_id, coalesce(s.hours_earned, 0)::numeric AS h FROM public.signups s
       WHERE s.org_id = v_org AND s.status = 'completed'
      UNION ALL
      SELECT m.family_id, m.hours::numeric FROM public.manual_hours m WHERE m.org_id = v_org
    ) x WHERE x.family_id IS NOT NULL GROUP BY x.family_id
  ), c AS (
    SELECT DISTINCT ON (fm.family_id) fm.family_id, a.email
      FROM public.family_members fm JOIN public.app_users a ON a.id = fm.user_id
     WHERE fm.org_id = v_org ORDER BY fm.family_id, fm.joined_at, a.created_at
  ), g AS (
    SELECT f.id, f.name, c.email, (v_target + coalesce(f.carryover_hours, 0))::numeric AS goal,
           round(coalesce(d.h, 0), 2) AS done
      FROM public.families f LEFT JOIN d ON d.family_id = f.id LEFT JOIN c ON c.family_id = f.id
     WHERE f.org_id = v_org
  )
  SELECT g.id, g.name, g.email, round(g.goal, 2), g.done,
         greatest(round(g.goal - g.done, 2), 0),
         round(greatest(round(g.goal - g.done, 2), 0) * v_rate, 2)
    FROM g ORDER BY g.name;
END $$;

REVOKE ALL ON FUNCTION public.set_missing_hours_policy(text, numeric), public.amounts_owed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_missing_hours_policy(text, numeric), public.amounts_owed() TO authenticated;
