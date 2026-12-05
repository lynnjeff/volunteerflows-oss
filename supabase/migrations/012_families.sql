-- 012: Families (households). One family per adult (V1); hours roll up to the family.
-- Hours rows keep user_id (who logged it) and get family_id (stamped at insert; stays with
-- the family if the adult leaves). Deleting an account keeps its hours (user_id -> NULL).

-- ===== Tables =====
CREATE TABLE public.families (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  name text NOT NULL,
  carryover_hours numeric(6,2) NOT NULL DEFAULT 0,
  carryover_note text NULL,
  invite_code text NOT NULL DEFAULT encode(extensions.gen_random_bytes(9), 'hex'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT families_id_org_unique UNIQUE (id, org_id),
  CONSTRAINT families_invite_code_unique UNIQUE (invite_code),
  CONSTRAINT families_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT families_carryover_range CHECK (carryover_hours >= 0 AND carryover_hours <= 500),
  CONSTRAINT families_carryover_note_len CHECK (carryover_note IS NULL OR char_length(carryover_note) <= 300)
);
CREATE INDEX families_org_id_idx ON public.families (org_id);
CREATE TRIGGER families_set_updated_at BEFORE UPDATE ON public.families
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.family_members (
  family_id uuid NOT NULL,
  user_id uuid NOT NULL,
  org_id uuid NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id),
  CONSTRAINT family_members_family_fk FOREIGN KEY (family_id, org_id)
    REFERENCES public.families (id, org_id) ON DELETE CASCADE,
  CONSTRAINT family_members_user_fk FOREIGN KEY (user_id, org_id)
    REFERENCES public.app_users (id, org_id) ON DELETE CASCADE
);
CREATE INDEX family_members_family_idx ON public.family_members (family_id);

ALTER TABLE public.families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.families FORCE ROW LEVEL SECURITY;
ALTER TABLE public.family_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_members FORCE ROW LEVEL SECURITY;

ALTER TABLE public.children ADD COLUMN family_id uuid NULL REFERENCES public.families (id) ON DELETE CASCADE;
CREATE INDEX children_family_id_idx ON public.children (family_id);
ALTER TABLE public.signups ADD COLUMN family_id uuid NULL REFERENCES public.families (id) ON DELETE SET NULL;
CREATE INDEX signups_family_id_idx ON public.signups (family_id);
ALTER TABLE public.manual_hours ADD COLUMN family_id uuid NULL REFERENCES public.families (id) ON DELETE SET NULL;
CREATE INDEX manual_hours_family_id_idx ON public.manual_hours (family_id);

-- Keep hours when an account is deleted.
ALTER TABLE public.signups ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.signups DROP CONSTRAINT signups_user_same_org;
ALTER TABLE public.signups ADD CONSTRAINT signups_user_same_org FOREIGN KEY (user_id, org_id)
  REFERENCES public.app_users (id, org_id) ON DELETE SET NULL (user_id);
ALTER TABLE public.manual_hours ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.manual_hours DROP CONSTRAINT manual_hours_user_same_org;
ALTER TABLE public.manual_hours ADD CONSTRAINT manual_hours_user_same_org FOREIGN KEY (user_id, org_id)
  REFERENCES public.app_users (id, org_id) ON DELETE SET NULL (user_id);

-- ===== Helpers (SECURITY DEFINER: no RLS recursion) =====
CREATE OR REPLACE FUNCTION private.my_family_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT fm.family_id FROM public.family_members fm
  JOIN public.app_users au ON au.id = fm.user_id
  WHERE au.auth_user_id = auth.uid() LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION private.family_of(p_user uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT family_id FROM public.family_members WHERE user_id = p_user;
$$;
REVOKE ALL ON FUNCTION private.my_family_id(), private.family_of(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_family_id(), private.family_of(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.default_family_name(p_full_name text, p_email text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT left(CASE
    WHEN nullif(btrim(p_full_name), '') IS NULL THEN split_part(coalesce(p_email, 'My'), '@', 1) || ' family'
    ELSE regexp_replace(split_part(btrim(p_full_name), ',', 1), '^.*\s', '') || ' family' END, 80);
$$;

-- Child access = same family (or legacy direct link).
CREATE OR REPLACE FUNCTION private.child_linked_to_me(p_child_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.children c
                 WHERE c.id = p_child_id AND c.family_id IS NOT NULL AND c.family_id = private.my_family_id())
      OR EXISTS (SELECT 1 FROM public.user_children uc JOIN public.app_users au ON au.id = uc.user_id
                 WHERE uc.child_id = p_child_id AND au.auth_user_id = auth.uid());
$$;

-- ===== Stamp family_id on hours rows =====
CREATE OR REPLACE FUNCTION private.stamp_family_id()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.family_id IS NULL OR current_user IN ('authenticated', 'anon') THEN
      NEW.family_id := private.family_of(NEW.user_id);
    END IF;
  ELSIF NEW.family_id IS DISTINCT FROM OLD.family_id AND current_user IN ('authenticated', 'anon') THEN
    NEW.family_id := OLD.family_id;  -- only RPCs (definer) move hours between families
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.stamp_family_id() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER signups_stamp_family BEFORE INSERT OR UPDATE ON public.signups
  FOR EACH ROW EXECUTE FUNCTION private.stamp_family_id();
CREATE TRIGGER manual_hours_stamp_family BEFORE INSERT OR UPDATE ON public.manual_hours
  FOR EACH ROW EXECUTE FUNCTION private.stamp_family_id();

-- Every new adult gets a 1-person family (unless joining one via join_family).
CREATE OR REPLACE FUNCTION private.app_users_create_family()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_f uuid;
BEGIN
  IF coalesce(current_setting('vf.joining_family', true), '') <> '' THEN RETURN NEW; END IF;
  INSERT INTO public.families (org_id, name)
  VALUES (NEW.org_id, private.default_family_name(NEW.full_name, NEW.email)) RETURNING id INTO v_f;
  INSERT INTO public.family_members (family_id, user_id, org_id) VALUES (v_f, NEW.id, NEW.org_id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.app_users_create_family() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER app_users_create_family AFTER INSERT ON public.app_users
  FOR EACH ROW EXECUTE FUNCTION private.app_users_create_family();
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
  -- 012: FK ON DELETE SET NULL (user_id) after an account is deleted: keep the row (family hours).
  IF TG_OP = 'UPDATE' AND NEW.user_id IS NULL AND OLD.user_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = OLD.user_id) THEN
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

-- ===== Backfill =====
DO $$
DECLARE r record; v_f uuid;
BEGIN
  FOR r IN SELECT * FROM public.app_users ORDER BY created_at LOOP
    INSERT INTO public.families (org_id, name, created_at)
    VALUES (r.org_id, private.default_family_name(r.full_name, r.email), r.created_at) RETURNING id INTO v_f;
    INSERT INTO public.family_members (family_id, user_id, org_id, joined_at) VALUES (v_f, r.id, r.org_id, r.created_at);
  END LOOP;
  -- Child -> family of its earliest-linked adult.
  UPDATE public.children c SET family_id = x.family_id FROM (
    SELECT DISTINCT ON (uc.child_id) uc.child_id, fm.family_id
    FROM public.user_children uc JOIN public.family_members fm ON fm.user_id = uc.user_id
    JOIN public.app_users au ON au.id = uc.user_id
    ORDER BY uc.child_id, au.created_at) x
  WHERE x.child_id = c.id;
  UPDATE public.signups s SET family_id = fm.family_id FROM public.family_members fm WHERE fm.user_id = s.user_id;
  UPDATE public.manual_hours m SET family_id = fm.family_id FROM public.family_members fm WHERE fm.user_id = m.user_id;
END $$;

-- Orphan children (no linked adult) are removed; none expected.
DELETE FROM public.children WHERE family_id IS NULL;
ALTER TABLE public.children ALTER COLUMN family_id SET NOT NULL;

-- ===== Children follow the family =====
CREATE OR REPLACE FUNCTION private.add_my_child(p_first_name text, p_grade text DEFAULT NULL::text, p_classroom text DEFAULT NULL::text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  v_me public.app_users%ROWTYPE;
  v_name text := left(btrim(coalesce(p_first_name, '')), 80);
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No membership'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'First name is required'; END IF;
  INSERT INTO public.children (org_id, first_name, grade, classroom, family_id)
  VALUES (v_me.org_id, v_name,
          nullif(left(btrim(coalesce(p_grade, '')), 40), ''),
          nullif(left(btrim(coalesce(p_classroom, '')), 80), ''),
          private.family_of(v_me.id))
  RETURNING id INTO v_id;
  INSERT INTO public.user_children (user_id, child_id) VALUES (v_me.id, v_id);
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION private.remove_my_child(p_child_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE v_me public.app_users%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No membership'; END IF;
  DELETE FROM public.children
  WHERE id = p_child_id AND org_id = v_me.org_id AND family_id = private.family_of(v_me.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Child not in your family'; END IF;
  RETURN true;
END;
$function$;

-- ===== RLS =====
CREATE POLICY families_select ON public.families FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id())
         AND ((SELECT private.is_admin()) OR id = (SELECT private.my_family_id())));
CREATE POLICY families_update_admin ON public.families FOR UPDATE TO authenticated
  USING (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()))
  WITH CHECK (org_id = (SELECT private.current_org_id()) AND (SELECT private.is_admin()));
CREATE POLICY family_members_select ON public.family_members FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id())
         AND ((SELECT private.is_admin()) OR family_id = (SELECT private.my_family_id())));
GRANT SELECT, UPDATE (name, carryover_hours, carryover_note) ON public.families TO authenticated;
GRANT SELECT ON public.family_members TO authenticated;
REVOKE ALL ON public.families, public.family_members FROM anon;

DROP POLICY signups_select ON public.signups;
CREATE POLICY signups_select ON public.signups FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id())
         AND (user_id = (SELECT private.current_app_user_id()) OR (SELECT private.is_admin())
              OR (family_id IS NOT NULL AND family_id = (SELECT private.my_family_id()))));
DROP POLICY manual_hours_select ON public.manual_hours;
CREATE POLICY manual_hours_select ON public.manual_hours FOR SELECT TO authenticated
  USING (org_id = (SELECT private.current_org_id())
         AND ((SELECT private.is_admin()) OR user_id = (SELECT private.current_app_user_id())
              OR (family_id IS NOT NULL AND family_id = (SELECT private.my_family_id()))));

-- ===== RPCs =====
-- Members' names for "who logged what" (app_users RLS stays own/admin).
CREATE OR REPLACE FUNCTION public.my_family()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', f.id, 'name', f.name, 'carryover_hours', f.carryover_hours, 'carryover_note', f.carryover_note,
    'invite_code', f.invite_code,
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('id', au.id, 'full_name', au.full_name, 'email', au.email) ORDER BY fm.joined_at)
                         FROM public.family_members fm JOIN public.app_users au ON au.id = fm.user_id
                         WHERE fm.family_id = f.id), '[]'::jsonb))
  FROM public.families f WHERE f.id = private.my_family_id();
$$;

CREATE OR REPLACE FUNCTION public.peek_family_invite(p_code text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('family_name', f.name, 'org_name', o.name,
    'is_member', f.id = private.my_family_id())
  FROM public.families f JOIN public.organizations o ON o.id = f.org_id
  WHERE auth.uid() IS NOT NULL AND f.invite_code = btrim(coalesce(p_code, ''));
$$;

-- Move all of one family into another (definer-only core).
CREATE OR REPLACE FUNCTION private.fold_family(p_from uuid, p_into uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_from = p_into THEN RETURN; END IF;
  UPDATE public.family_members SET family_id = p_into WHERE family_id = p_from;
  UPDATE public.children SET family_id = p_into WHERE family_id = p_from;
  UPDATE public.signups SET family_id = p_into WHERE family_id = p_from;
  UPDATE public.manual_hours SET family_id = p_into WHERE family_id = p_from;
  UPDATE public.families t SET carryover_hours = least(500, t.carryover_hours + f.carryover_hours),
    carryover_note = nullif(concat_ws(' · ', t.carryover_note, f.carryover_note), '')
    FROM public.families f WHERE t.id = p_into AND f.id = p_from;
  DELETE FROM public.families WHERE id = p_from;
END $$;
REVOKE ALL ON FUNCTION private.fold_family(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.join_family(p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
      PERFORM private.fold_family(v_old, v_f.id);   -- solo family: bring kids + hours along
    ELSE
      DELETE FROM public.family_members WHERE user_id = v_me.id;  -- hours stay with old family
      INSERT INTO public.family_members (family_id, user_id, org_id) VALUES (v_f.id, v_me.id, v_f.org_id);
    END IF;
  END IF;
  RETURN jsonb_build_object('family_id', v_f.id, 'registration_complete', v_me.registration_complete, 'already', false);
END $$;

CREATE OR REPLACE FUNCTION public.leave_family()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_me public.app_users%ROWTYPE; v_old uuid; v_f uuid;
BEGIN
  SELECT * INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No membership'; END IF;
  v_old := private.family_of(v_me.id);
  IF NOT EXISTS (SELECT 1 FROM public.family_members WHERE family_id = v_old AND user_id <> v_me.id) THEN
    RAISE EXCEPTION 'You are the only adult in this family';
  END IF;
  DELETE FROM public.family_members WHERE user_id = v_me.id;
  INSERT INTO public.families (org_id, name) VALUES (v_me.org_id, private.default_family_name(v_me.full_name, v_me.email)) RETURNING id INTO v_f;
  INSERT INTO public.family_members (family_id, user_id, org_id) VALUES (v_f, v_me.id, v_me.org_id);
  RETURN v_f;
END $$;

CREATE OR REPLACE FUNCTION public.rename_my_family(p_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v text := left(btrim(coalesce(p_name, '')), 80);
BEGIN
  IF v = '' THEN RAISE EXCEPTION 'Family name is required'; END IF;
  UPDATE public.families SET name = v WHERE id = private.my_family_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'No family'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.reset_family_invite_code()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v text;
BEGIN
  UPDATE public.families SET invite_code = encode(extensions.gen_random_bytes(9), 'hex')
  WHERE id = private.my_family_id() RETURNING invite_code INTO v;
  IF v IS NULL THEN RAISE EXCEPTION 'No family'; END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.admin_merge_families(p_from uuid, p_into uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only'; END IF;
  IF p_from = p_into THEN RAISE EXCEPTION 'Pick two different families'; END IF;
  IF (SELECT count(*) FROM public.families WHERE id IN (p_from, p_into) AND org_id = private.current_org_id()) <> 2 THEN
    RAISE EXCEPTION 'Family not found';
  END IF;
  PERFORM private.fold_family(p_from, p_into);
END $$;

CREATE OR REPLACE FUNCTION public.admin_move_to_family(p_user uuid, p_family uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_old uuid;
BEGIN
  IF NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = p_user AND org_id = private.current_org_id())
     OR NOT EXISTS (SELECT 1 FROM public.families WHERE id = p_family AND org_id = private.current_org_id()) THEN
    RAISE EXCEPTION 'Not found';
  END IF;
  v_old := private.family_of(p_user);
  IF v_old = p_family THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.family_members WHERE family_id = v_old AND user_id <> p_user) THEN
    PERFORM private.fold_family(v_old, p_family);
  ELSE
    UPDATE public.family_members SET family_id = p_family WHERE user_id = p_user;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.my_family(), public.peek_family_invite(text), public.join_family(text),
  public.leave_family(), public.rename_my_family(text), public.reset_family_invite_code(),
  public.admin_merge_families(uuid, uuid), public.admin_move_to_family(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_family(), public.peek_family_invite(text), public.join_family(text),
  public.leave_family(), public.rename_my_family(text), public.reset_family_invite_code(),
  public.admin_merge_families(uuid, uuid), public.admin_move_to_family(uuid, uuid) TO authenticated;
