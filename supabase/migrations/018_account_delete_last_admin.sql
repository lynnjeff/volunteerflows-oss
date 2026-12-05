-- 018: deleting an account (auth.users, cascades to every membership) is blocked while it is the
-- only admin of ANY organization it belongs to. Additive: new functions + one BEFORE DELETE trigger.
CREATE OR REPLACE FUNCTION private.last_admin_org_names(p_auth uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT string_agg(o.name, ', ' ORDER BY o.name)
  FROM public.app_users a JOIN public.organizations o ON o.id = a.org_id
  WHERE a.auth_user_id = p_auth AND a.role = 'admin'
    AND NOT EXISTS (SELECT 1 FROM public.app_users b
                    WHERE b.org_id = a.org_id AND b.role = 'admin' AND b.auth_user_id <> p_auth)
$$;

CREATE OR REPLACE FUNCTION private.auth_users_last_admin_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_names text := private.last_admin_org_names(OLD.id);
BEGIN
  IF v_names IS NOT NULL THEN
    RAISE EXCEPTION 'This account can''t be deleted because it is the only admin of %. Make someone else an admin there first.', v_names
      USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END $$;

-- Pre-check for the signed-in user (only their own schools): NULL when deletion is allowed.
CREATE OR REPLACE FUNCTION public.account_delete_blockers()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT private.last_admin_org_names(auth.uid())
$$;

REVOKE ALL ON FUNCTION private.last_admin_org_names(uuid), private.auth_users_last_admin_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.account_delete_blockers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_delete_blockers() TO authenticated;

DROP TRIGGER IF EXISTS vf_auth_users_last_admin_guard ON auth.users;
CREATE TRIGGER vf_auth_users_last_admin_guard BEFORE DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.auth_users_last_admin_guard();
