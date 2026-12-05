-- 037: find an unconfirmed Auth user by email, so an invited person is not locked out once public
-- sign-up is off (Security Audit S-2 / SA-VF-2).
--
-- While enable_signup was on, anyone could call Supabase Auth directly and leave an UNCONFIRMED Auth
-- user for any address. With enable_signup off, Auth refuses to email a code to an unconfirmed user
-- (422 signup_disabled), so the real owner of that address could never sign in, even when invited.
-- After the invite check passes, the app looks the leftover up here and confirms it with the admin
-- API; the person still has to type the code mailed to that address. Service role only.
create or replace function public.unconfirmed_user_id(p_email text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from auth.users
  where lower(email) = lower(btrim(p_email))
    and email_confirmed_at is null
  limit 1
$$;
revoke all on function public.unconfirmed_user_id(text) from public, anon, authenticated;
grant execute on function public.unconfirmed_user_id(text) to service_role;
