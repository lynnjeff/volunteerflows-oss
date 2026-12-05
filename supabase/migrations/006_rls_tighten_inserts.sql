-- 006: tighten direct INSERT paths.
-- 1) app_users: no direct self-insert. Joining only via public.redeem_invite (SECURITY DEFINER).
DROP POLICY IF EXISTS app_users_insert_self ON public.app_users;

-- Belt and braces: block INSERT into app_users by API roles even if a policy is re-added.
-- SECURITY INVOKER so current_user reflects the caller: inside redeem_invite (definer,
-- owner postgres) current_user = postgres and is allowed; service_role/postgres bootstrap allowed.
CREATE OR REPLACE FUNCTION private.app_users_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Join an organization through an invite link';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.app_users_insert_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS app_users_insert_guard ON public.app_users;
CREATE TRIGGER app_users_insert_guard
  BEFORE INSERT ON public.app_users
  FOR EACH ROW EXECUTE FUNCTION private.app_users_insert_guard();
-- (Existing BEFORE UPDATE escalation trigger is unchanged; its OLD-based checks are UPDATE-only.)

REVOKE INSERT ON public.app_users FROM anon, authenticated;

-- 2) children / user_children: parents create + link only via public.add_my_child.
DROP POLICY IF EXISTS user_children_insert_own ON public.user_children;
DROP POLICY IF EXISTS children_insert_member ON public.children;
-- user_children_insert_admin (admin linking within own org) is kept.
