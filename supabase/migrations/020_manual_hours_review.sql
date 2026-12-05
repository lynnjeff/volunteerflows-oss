-- 020 (M3): manual hours review + admin adjustments + append-only audit trail.
-- Additive & backward-compatible: every existing row becomes status 'approved', kind 'admin';
-- the legacy admin insert/delete path keeps working and still counts immediately.
-- Pending/rejected rows are hidden from the table's SELECT policy, so every existing reader
-- (ring, Hours tab, reports, amounts_owed, live production code) counts approved rows only.

ALTER TABLE public.manual_hours
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS entry_kind text NOT NULL DEFAULT 'admin',
  ADD COLUMN IF NOT EXISTS work_date date,
  ADD COLUMN IF NOT EXISTS activity text,
  ADD COLUMN IF NOT EXISTS parent_note text,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.app_users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reject_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'manual_hours_status_chk') THEN
    ALTER TABLE public.manual_hours
      ADD CONSTRAINT manual_hours_status_chk CHECK (status IN ('pending','approved','rejected')),
      ADD CONSTRAINT manual_hours_kind_chk CHECK (entry_kind IN ('admin','parent','adjustment')),
      -- widened copy of manual_hours_hours_range: adjustments may be negative (never 0)
      ADD CONSTRAINT manual_hours_hours_range_v2 CHECK (
        (hours > 0 AND hours <= 200)
        OR (entry_kind = 'adjustment' AND hours <> 0 AND hours >= -200 AND hours <= 200)),
      ADD CONSTRAINT manual_hours_parent_limits CHECK (
        entry_kind <> 'parent' OR (hours <= 24 AND work_date IS NOT NULL AND activity IS NOT NULL)),
      ADD CONSTRAINT manual_hours_activity_len CHECK (activity IS NULL OR char_length(activity) BETWEEN 3 AND 120),
      ADD CONSTRAINT manual_hours_parent_note_len CHECK (parent_note IS NULL OR char_length(parent_note) <= 500),
      ADD CONSTRAINT manual_hours_reject_reason CHECK (
        status <> 'rejected' OR char_length(btrim(coalesce(reject_reason, ''))) BETWEEN 3 AND 500),
      ADD CONSTRAINT manual_hours_adjust_family CHECK (entry_kind <> 'adjustment' OR family_id IS NOT NULL);
    ALTER TABLE public.manual_hours DROP CONSTRAINT IF EXISTS manual_hours_hours_range;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS manual_hours_org_status_idx ON public.manual_hours (org_id, status);
CREATE INDEX IF NOT EXISTS manual_hours_reviewed_by_idx ON public.manual_hours (reviewed_by);

-- Guard: direct client inserts (legacy admin path) are always approved admin entries.
CREATE OR REPLACE FUNCTION private.manual_hours_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    NEW.created_by := (private.current_app_user()).id;
    NEW.created_at := now();
    NEW.status := 'approved';
    NEW.entry_kind := 'admin';
    NEW.reviewed_by := NEW.created_by;
    NEW.reviewed_at := now();
    NEW.reject_reason := NULL;
  END IF;
  NEW.note := btrim(NEW.note);
  NEW.updated_at := now();
  IF NEW.user_id IS NOT NULL AND (SELECT count(*) FROM public.manual_hours WHERE user_id = NEW.user_id) >= 200 THEN
    RAISE EXCEPTION 'This volunteer already has 200 manual entries';
  END IF;
  IF NEW.entry_kind = 'adjustment'
     AND (SELECT count(*) FROM public.manual_hours WHERE family_id = NEW.family_id AND entry_kind = 'adjustment') >= 200 THEN
    RAISE EXCEPTION 'This family already has 200 adjustments';
  END IF;
  IF NEW.entry_kind = 'parent' AND NEW.status = 'pending'
     AND (SELECT count(*) FROM public.manual_hours WHERE user_id = NEW.user_id AND status = 'pending') >= 20 THEN
    RAISE EXCEPTION 'You already have 20 entries waiting for review';
  END IF;
  RETURN NEW;
END $function$;

-- Only approved rows are visible through the table (pending/rejected via RPCs below).
DROP POLICY IF EXISTS manual_hours_select ON public.manual_hours;
CREATE POLICY manual_hours_select ON public.manual_hours FOR SELECT TO authenticated
  USING (status = 'approved'
    AND org_id = (SELECT private.current_org_id())
    AND ((SELECT private.is_admin())
      OR user_id = (SELECT private.current_app_user_id())
      OR (family_id IS NOT NULL AND family_id = (SELECT private.my_family_id()))));

-- ===== Audit trail (append-only) =====
CREATE TABLE IF NOT EXISTS public.manual_hours_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  entry_id uuid NOT NULL,
  family_id uuid,
  user_id uuid,
  action text NOT NULL CHECK (action IN ('submitted','added','adjusted','edited','approved','rejected','deleted')),
  hours numeric,
  old_hours numeric,
  detail text,
  actor_id uuid,
  actor_name text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS manual_hours_audit_org_family_idx ON public.manual_hours_audit (org_id, family_id, at DESC);
CREATE INDEX IF NOT EXISTS manual_hours_audit_entry_idx ON public.manual_hours_audit (entry_id);
ALTER TABLE public.manual_hours_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_hours_audit FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.manual_hours_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.manual_hours_audit TO authenticated;
GRANT ALL ON TABLE public.manual_hours_audit TO service_role;
DROP POLICY IF EXISTS manual_hours_audit_select ON public.manual_hours_audit;
CREATE POLICY manual_hours_audit_select ON public.manual_hours_audit FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id())
    AND ((SELECT private.is_admin())
      OR user_id = (SELECT private.current_app_user_id())
      OR (family_id IS NOT NULL AND family_id = (SELECT private.my_family_id()))));

CREATE OR REPLACE FUNCTION private.manual_hours_audit_lock()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- only the organization's own deletion (FK cascade) may remove audit rows
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = OLD.org_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'The hours audit trail can''t be changed';
END $function$;
REVOKE ALL ON FUNCTION private.manual_hours_audit_lock() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS manual_hours_audit_lock ON public.manual_hours_audit;
CREATE TRIGGER manual_hours_audit_lock BEFORE UPDATE OR DELETE ON public.manual_hours_audit
  FOR EACH ROW EXECUTE FUNCTION private.manual_hours_audit_lock();
CREATE OR REPLACE FUNCTION private.manual_hours_audit_no_truncate()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp'
AS $function$ BEGIN RAISE EXCEPTION 'The hours audit trail can''t be changed'; END $function$;
REVOKE ALL ON FUNCTION private.manual_hours_audit_no_truncate() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS manual_hours_audit_no_truncate ON public.manual_hours_audit;
CREATE TRIGGER manual_hours_audit_no_truncate BEFORE TRUNCATE ON public.manual_hours_audit
  FOR EACH STATEMENT EXECUTE FUNCTION private.manual_hours_audit_no_truncate();

CREATE OR REPLACE FUNCTION private.manual_hours_write_audit()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_actor uuid := private.current_app_user_id(); v_name text;
BEGIN
  SELECT coalesce(nullif(btrim(full_name), ''), email) INTO v_name FROM public.app_users WHERE id = v_actor;
  v_name := coalesce(v_name, 'System');
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.manual_hours_audit (org_id, entry_id, family_id, user_id, action, hours, detail, actor_id, actor_name)
    VALUES (NEW.org_id, NEW.id, NEW.family_id, NEW.user_id,
      CASE NEW.entry_kind WHEN 'parent' THEN 'submitted' WHEN 'adjustment' THEN 'adjusted' ELSE 'added' END,
      NEW.hours, coalesce(NEW.activity, NEW.note), v_actor, v_name);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    -- skip when the whole org is being deleted (cascade)
    IF EXISTS (SELECT 1 FROM public.organizations WHERE id = OLD.org_id) THEN
      INSERT INTO public.manual_hours_audit (org_id, entry_id, family_id, user_id, action, hours, detail, actor_id, actor_name)
      VALUES (OLD.org_id, OLD.id, OLD.family_id, OLD.user_id, 'deleted', OLD.hours, coalesce(OLD.activity, OLD.note), v_actor, v_name);
    END IF;
    RETURN OLD;
  END IF;
  -- UPDATE
  IF NEW.hours IS DISTINCT FROM OLD.hours OR NEW.work_date IS DISTINCT FROM OLD.work_date
     OR NEW.activity IS DISTINCT FROM OLD.activity OR NEW.note IS DISTINCT FROM OLD.note THEN
    INSERT INTO public.manual_hours_audit (org_id, entry_id, family_id, user_id, action, hours, old_hours, detail, actor_id, actor_name)
    VALUES (NEW.org_id, NEW.id, NEW.family_id, NEW.user_id, 'edited', NEW.hours, OLD.hours,
      concat_ws(' · ', coalesce(NEW.activity, NEW.note), to_char(NEW.work_date, 'Mon FMDD, YYYY')), v_actor, v_name);
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved','rejected') THEN
    INSERT INTO public.manual_hours_audit (org_id, entry_id, family_id, user_id, action, hours, detail, actor_id, actor_name)
    VALUES (NEW.org_id, NEW.id, NEW.family_id, NEW.user_id, NEW.status, NEW.hours,
      CASE WHEN NEW.status = 'rejected' THEN NEW.reject_reason ELSE coalesce(NEW.activity, NEW.note) END, v_actor, v_name);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION private.manual_hours_write_audit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS manual_hours_write_audit ON public.manual_hours;
CREATE TRIGGER manual_hours_write_audit AFTER INSERT OR UPDATE OR DELETE ON public.manual_hours
  FOR EACH ROW EXECUTE FUNCTION private.manual_hours_write_audit();

-- ===== RPCs =====
-- Parent (any member) submits hours for review; pending never counts.
CREATE OR REPLACE FUNCTION public.submit_manual_hours(p_date date, p_hours numeric, p_activity text, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_me uuid := private.current_app_user_id();
  v_fam uuid; v_today date; v_id uuid; v_act text := btrim(coalesce(p_activity, '')); v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF v_org IS NULL OR v_me IS NULL THEN RAISE EXCEPTION 'Sign in to add hours'; END IF;
  v_fam := private.my_family_id();
  SELECT (now() AT TIME ZONE coalesce(o.timezone, 'America/New_York'))::date INTO v_today FROM public.organizations o WHERE o.id = v_org;
  IF p_date IS NULL OR p_date > v_today THEN RAISE EXCEPTION 'Pick a date that isn''t in the future'; END IF;
  IF p_date < v_today - 400 THEN RAISE EXCEPTION 'Pick a date within the last year'; END IF;
  IF p_hours IS NULL OR round(p_hours, 2) <= 0 OR p_hours > 24 THEN RAISE EXCEPTION 'Hours must be more than 0 and at most 24'; END IF;
  IF char_length(v_act) < 3 OR char_length(v_act) > 120 THEN RAISE EXCEPTION 'Say what you did (3–120 characters)'; END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN RAISE EXCEPTION 'Keep the note under 500 characters'; END IF;
  INSERT INTO public.manual_hours (org_id, user_id, family_id, hours, note, created_by, status, entry_kind, work_date, activity, parent_note)
  VALUES (v_org, v_me, v_fam, round(p_hours, 2), v_act, v_me, 'pending', 'parent', p_date, v_act, v_note)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Admin approves (optionally after editing) or rejects (reason required) a pending entry.
CREATE OR REPLACE FUNCTION public.review_manual_hours(p_id uuid, p_action text, p_hours numeric DEFAULT NULL,
  p_date date DEFAULT NULL, p_activity text DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_me uuid := private.current_app_user_id();
  r public.manual_hours%ROWTYPE; v_act text; v_reason text := btrim(coalesce(p_reason, '')); v_today date;
BEGIN
  IF v_org IS NULL OR v_me IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Only admins can review hours'; END IF;
  SELECT * INTO r FROM public.manual_hours WHERE id = p_id AND org_id = v_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That entry wasn''t found'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'That entry was already reviewed'; END IF;
  IF p_action = 'approve' THEN
    v_act := coalesce(nullif(btrim(coalesce(p_activity, '')), ''), r.activity);
    IF p_hours IS NOT NULL AND (round(p_hours, 2) <= 0 OR p_hours > 24) THEN RAISE EXCEPTION 'Hours must be more than 0 and at most 24'; END IF;
    IF char_length(v_act) < 3 OR char_length(v_act) > 120 THEN RAISE EXCEPTION 'Say what they did (3–120 characters)'; END IF;
    SELECT (now() AT TIME ZONE coalesce(o.timezone, 'America/New_York'))::date INTO v_today FROM public.organizations o WHERE o.id = v_org;
    IF p_date IS NOT NULL AND (p_date > v_today OR p_date < v_today - 400) THEN RAISE EXCEPTION 'Pick a date within the last year'; END IF;
    UPDATE public.manual_hours SET
      hours = coalesce(round(p_hours, 2), hours), work_date = coalesce(p_date, work_date),
      activity = v_act, note = v_act, status = 'approved', reviewed_by = v_me, reviewed_at = now(), updated_at = now()
     WHERE id = p_id;
  ELSIF p_action = 'reject' THEN
    IF char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN RAISE EXCEPTION 'Add a reason for rejecting (3–500 characters)'; END IF;
    UPDATE public.manual_hours SET status = 'rejected', reject_reason = v_reason, reviewed_by = v_me, reviewed_at = now(), updated_at = now()
     WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'Pick approve or reject';
  END IF;
END $$;

-- Admin adds (+) or removes (−) a family's hours directly; note required; approved immediately.
CREATE OR REPLACE FUNCTION public.adjust_family_hours(p_family uuid, p_hours numeric, p_note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_me uuid := private.current_app_user_id();
  v_note text := btrim(coalesce(p_note, '')); v_done numeric; v_id uuid; v_h numeric := round(p_hours, 2);
BEGIN
  IF v_org IS NULL OR v_me IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Only admins can adjust hours'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.families WHERE id = p_family AND org_id = v_org) THEN RAISE EXCEPTION 'That family wasn''t found'; END IF;
  IF v_h IS NULL OR v_h = 0 OR v_h < -200 OR v_h > 200 THEN RAISE EXCEPTION 'Change must be between −200 and +200 hours, and not 0'; END IF;
  IF char_length(v_note) < 3 OR char_length(v_note) > 500 THEN RAISE EXCEPTION 'Add a note (3–500 characters)'; END IF;
  IF v_h < 0 THEN
    SELECT coalesce((SELECT sum(coalesce(s.hours_earned, 0)) FROM public.signups s WHERE s.family_id = p_family AND s.status = 'completed'), 0)
         + coalesce((SELECT sum(m.hours) FROM public.manual_hours m WHERE m.family_id = p_family AND m.status = 'approved'), 0)
      INTO v_done;
    IF v_done + v_h < 0 THEN RAISE EXCEPTION 'That would take the family below 0 hours'; END IF;
  END IF;
  INSERT INTO public.manual_hours (org_id, user_id, family_id, hours, note, created_by, status, entry_kind, reviewed_by, reviewed_at)
  VALUES (v_org, NULL, p_family, v_h, v_note, v_me, 'approved', 'adjustment', v_me, now())
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Admin review queue for the current org.
CREATE OR REPLACE FUNCTION public.manual_hours_queue()
RETURNS TABLE (id uuid, family_id uuid, family_name text, volunteer text, work_date date, hours numeric,
  activity text, parent_note text, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id();
BEGIN
  IF v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Only admins can review hours'; END IF;
  RETURN QUERY
  SELECT m.id, m.family_id, f.name, coalesce(nullif(btrim(a.full_name), ''), a.email, 'Former member'),
         m.work_date, m.hours, m.activity, m.parent_note, m.created_at
    FROM public.manual_hours m
    LEFT JOIN public.families f ON f.id = m.family_id
    LEFT JOIN public.app_users a ON a.id = m.user_id
   WHERE m.org_id = v_org AND m.status = 'pending'
   ORDER BY m.created_at;
END $$;

-- A member's own family's submitted entries (any status) for the Hours tab.
CREATE OR REPLACE FUNCTION public.my_manual_entries()
RETURNS TABLE (id uuid, work_date date, hours numeric, activity text, parent_note text, status text,
  reject_reason text, created_at timestamptz, reviewed_at timestamptz, volunteer text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_me uuid := private.current_app_user_id(); v_fam uuid := private.my_family_id();
BEGIN
  IF v_org IS NULL OR v_me IS NULL THEN RAISE EXCEPTION 'Sign in to see your hours'; END IF;
  RETURN QUERY
  SELECT m.id, m.work_date, m.hours, m.activity, m.parent_note, m.status, m.reject_reason, m.created_at, m.reviewed_at,
         coalesce(nullif(btrim(a.full_name), ''), a.email)
    FROM public.manual_hours m LEFT JOIN public.app_users a ON a.id = m.user_id
   WHERE m.org_id = v_org AND m.entry_kind = 'parent'
     AND (m.user_id = v_me OR (v_fam IS NOT NULL AND m.family_id = v_fam))
   ORDER BY m.created_at DESC
   LIMIT 200;
END $$;

REVOKE ALL ON FUNCTION public.submit_manual_hours(date, numeric, text, text), public.review_manual_hours(uuid, text, numeric, date, text, text),
  public.adjust_family_hours(uuid, numeric, text), public.manual_hours_queue(), public.my_manual_entries() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_manual_hours(date, numeric, text, text), public.review_manual_hours(uuid, text, numeric, date, text, text),
  public.adjust_family_hours(uuid, numeric, text), public.manual_hours_queue(), public.my_manual_entries() TO authenticated, service_role;

-- amounts_owed: explicit approved-only (also enforced by RLS since it is INVOKER).
CREATE OR REPLACE FUNCTION public.amounts_owed()
 RETURNS TABLE(family_id uuid, family_name text, contact_email text, goal numeric, done numeric, missing numeric, owed numeric)
 LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_temp'
AS $function$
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
      SELECT m.family_id, m.hours::numeric FROM public.manual_hours m WHERE m.org_id = v_org AND m.status = 'approved'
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
