-- 035: find an Auth user this app refused (and banned) by email, without scanning every account.
--
-- When a first-time Google sign-in has no invitation, the app deletes the new Auth user. If the
-- delete fails it bans the user and sets app_metadata.vf_invite_refused = true. If that person is
-- invited later, the app looks the leftover up by email and lifts that ban. This lookup returns the
-- id ONLY for a flagged user, so an operator's own ban (no flag) is never lifted. Service role only.
create or replace function public.invite_refused_user_id(p_email text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from auth.users
  where lower(email) = lower(btrim(p_email))
    and (raw_app_meta_data ->> 'vf_invite_refused') = 'true'
  limit 1
$$;
revoke all on function public.invite_refused_user_id(text) from public, anon, authenticated;
grant execute on function public.invite_refused_user_id(text) to service_role;
