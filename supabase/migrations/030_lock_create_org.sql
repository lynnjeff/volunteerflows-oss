-- 030: lock create_org (self-serve school signup is hidden; this closes the same door at the database).
-- Security Audit option (a): take EXECUTE on public.create_org away from signed-in users. Nothing is dropped or rewritten.
--
--  * create_org(text, text, numeric) is the only overload (checked on the reference deployment). There is no private
--    implementation behind it, and no other function calls it. Its owner (postgres) and service_role keep EXECUTE.
--  * The app's only caller is createOrgAction (src/app/actions/org.ts), which is already refused on the server unless
--    SELF_SERVE_SIGNUP_ENABLED is exactly "true". Invite redemption, family join, the school switcher, calendar feeds and
--    the email functions never call it, so they are unaffected.
--  * REVOKE is idempotent: running this twice, or on a database where anon/PUBLIC never had it, changes nothing more.
--
-- CURRENT GRANTS before this migration (read from the reference deployment), proacl:
--     {postgres=X/postgres, authenticated=X/postgres, service_role=X/postgres}
--   i.e. PUBLIC no, anon no, authenticated YES, service_role yes, postgres (owner) yes.
--
-- ROLLBACK (re-grants exactly the grants above; run only if you turn self-serve back on, then also set
-- SELF_SERVE_SIGNUP_ENABLED=true on the project and redeploy):
--   REVOKE ALL ON FUNCTION public.create_org(text, text, numeric) FROM PUBLIC, anon;
--   GRANT EXECUTE ON FUNCTION public.create_org(text, text, numeric) TO authenticated;
--   -- service_role and postgres are untouched by this migration, so they need no re-grant.

REVOKE ALL ON FUNCTION public.create_org(text, text, numeric) FROM PUBLIC, anon, authenticated;
-- keep the owner and the service role explicit (they already have it; this is a no-op that documents intent)
GRANT EXECUTE ON FUNCTION public.create_org(text, text, numeric) TO service_role;
