-- 005: Fix infinite RLS recursion between children <-> user_children and add
-- atomic, owner-scoped child add/remove RPCs.
--
-- Root cause: user_children INSERT policies check EXISTS(children ...), which
-- applies children's SELECT policy, which checks EXISTS(user_children ...),
-- which applies user_children's SELECT policy ... -> 42P17 infinite recursion.
-- The child row insert (separate statement) had already succeeded, leaving an
-- orphan. Fix: policy checks go through SECURITY DEFINER helpers (no RLS
-- re-entry), and the app uses single-transaction RPCs.

-- Helpers (bypass RLS; only answer questions about the caller) -------------
CREATE OR REPLACE FUNCTION private.child_in_my_org(p_child_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.children c
    WHERE c.id = p_child_id AND c.org_id = private.current_org_id()
  );
$$;

CREATE OR REPLACE FUNCTION private.child_linked_to_me(p_child_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_children uc
    JOIN public.app_users au ON au.id = uc.user_id
    WHERE uc.child_id = p_child_id AND au.auth_user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION private.child_in_my_org(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.child_linked_to_me(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.child_in_my_org(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.child_linked_to_me(uuid) TO authenticated, service_role;

-- Rewrite policies without cross-table RLS recursion (same semantics) --------
DROP POLICY children_select_linked_or_admin ON public.children;
CREATE POLICY children_select_linked_or_admin ON public.children
  FOR SELECT TO authenticated
  USING (org_id = private.current_org_id()
         AND (private.is_admin() OR private.child_linked_to_me(id)));

DROP POLICY children_update_linked_or_admin ON public.children;
CREATE POLICY children_update_linked_or_admin ON public.children
  FOR UPDATE TO authenticated
  USING (org_id = private.current_org_id()
         AND (private.is_admin() OR private.child_linked_to_me(id)))
  WITH CHECK (org_id = private.current_org_id()
         AND (private.is_admin() OR private.child_linked_to_me(id)));

DROP POLICY children_delete_linked_or_admin ON public.children;
CREATE POLICY children_delete_linked_or_admin ON public.children
  FOR DELETE TO authenticated
  USING (org_id = private.current_org_id()
         AND (private.is_admin() OR private.child_linked_to_me(id)));

DROP POLICY user_children_insert_own ON public.user_children;
CREATE POLICY user_children_insert_own ON public.user_children
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.app_users au
            WHERE au.id = user_children.user_id
              AND au.auth_user_id = auth.uid()
              AND au.org_id = private.current_org_id())
    AND private.child_in_my_org(child_id)
  );

DROP POLICY user_children_insert_admin ON public.user_children;
CREATE POLICY user_children_insert_admin ON public.user_children
  FOR INSERT TO authenticated
  WITH CHECK (
    private.is_admin()
    AND EXISTS (SELECT 1 FROM public.app_users au
                WHERE au.id = user_children.user_id
                  AND au.org_id = private.current_org_id())
    AND private.child_in_my_org(child_id)
  );

-- user_children has no UPDATE policy; drop the unused table-level grant.
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON public.user_children FROM authenticated;

-- Atomic add: child + link to the caller in one transaction ------------------
CREATE OR REPLACE FUNCTION private.add_my_child(
  p_first_name text, p_grade text DEFAULT NULL, p_classroom text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me public.app_users%ROWTYPE;
  v_name text := left(btrim(coalesce(p_first_name, '')), 80);
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No membership'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'First name is required'; END IF;

  INSERT INTO public.children (org_id, first_name, grade, classroom)
  VALUES (v_me.org_id, v_name,
          nullif(left(btrim(coalesce(p_grade, '')), 40), ''),
          nullif(left(btrim(coalesce(p_classroom, '')), 80), ''))
  RETURNING id INTO v_id;

  INSERT INTO public.user_children (user_id, child_id) VALUES (v_me.id, v_id);
  RETURN v_id;
END;
$$;

-- Owner-only remove: unlink caller; delete the child row only if no other
-- adult is still linked. Signups are per adult (signups.user_id), not per
-- child, so no signup or hours rows are touched.
CREATE OR REPLACE FUNCTION private.remove_my_child(p_child_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me public.app_users%ROWTYPE;
  v_deleted boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No membership'; END IF;

  -- Lock the child to serialize with a concurrent co-parent removal.
  PERFORM 1 FROM public.children WHERE id = p_child_id AND org_id = v_me.org_id FOR UPDATE;

  DELETE FROM public.user_children WHERE user_id = v_me.id AND child_id = p_child_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Child not linked to you'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.user_children WHERE child_id = p_child_id) THEN
    DELETE FROM public.children WHERE id = p_child_id AND org_id = v_me.org_id;
    v_deleted := true;
  END IF;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION private.add_my_child(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.remove_my_child(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.add_my_child(text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.remove_my_child(uuid) TO authenticated, service_role;

-- Public invoker wrappers (same pattern as redeem_invite) --------------------
CREATE OR REPLACE FUNCTION public.add_my_child(
  p_first_name text, p_grade text DEFAULT NULL, p_classroom text DEFAULT NULL)
RETURNS uuid LANGUAGE sql SET search_path = public, pg_temp
AS $$ SELECT private.add_my_child(p_first_name, p_grade, p_classroom); $$;

CREATE OR REPLACE FUNCTION public.remove_my_child(p_child_id uuid)
RETURNS boolean LANGUAGE sql SET search_path = public, pg_temp
AS $$ SELECT private.remove_my_child(p_child_id); $$;

REVOKE ALL ON FUNCTION public.add_my_child(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_my_child(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_my_child(text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.remove_my_child(uuid) TO authenticated, service_role;
