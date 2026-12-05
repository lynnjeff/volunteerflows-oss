-- Email-code login: passwords must not sign anyone in, and must not be stored.
-- Safe to re-run.
-- Login is an emailed 6-digit code (and optional Google). There is no official
-- GoTrue setting that turns off password sign-up while leaving email OTP on, so
-- this migration does two things:
--
-- 1. Custom Access Token hook (vf_auth_hooks.custom_access_token). GoTrue calls
--    it before issuing any access token. It refuses authentication_method
--    'password' and any session AMR that includes 'password' (including a
--    refresh of an old password session). Email OTP, Google, and a refresh of a
--    code session pass through. If the hook is enabled but this function is missing or broken, ALL
--    sign-ins fail (HTTP 500); keep RAISE out of this function. If the hook is not
--    enabled at all there is no hook layer, though the trigger in (2) still keeps
--    passwords from being stored. Wire it in supabase/config.jsonc as
--    auth.hook.custom_access_token, and enable the
--    same hook on a hosted project after applying this migration.
--
-- 2. Trigger on auth.users that keeps encrypted_password empty. GoTrue still
--    writes a random hash on some inserts; this trigger drops it. Clearing to
--    '' or NULL is allowed (GoTrue does that when a code is verified). On a
--    confirmed account, a new non-empty password is refused (GoTrue rolls back;
--    the password is not stored). Existing hashes are cleared once at apply.

create schema if not exists vf_auth_hooks;
revoke all on schema vf_auth_hooks from public;
-- Only the Auth server's own role enters this schema (it calls the hook).
grant usage on schema vf_auth_hooks to supabase_auth_admin;

create or replace function vf_auth_hooks.custom_access_token(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_method text := event ->> 'authentication_method';
  v_amr jsonb := event -> 'claims' -> 'amr';
begin
  if v_method = 'password'
     or (jsonb_typeof(v_amr) = 'string' and v_amr #>> '{}' = 'password')
     or (jsonb_typeof(v_amr) = 'array' and exists (
           select 1 from jsonb_array_elements(v_amr) a
           where case jsonb_typeof(a) when 'object' then a ->> 'method' when 'string' then a #>> '{}' end = 'password')) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403, 'message', 'VF_PASSWORD_SIGNIN_DISABLED: sign in with the email code'));
  end if;
  return jsonb_build_object('claims', event -> 'claims');
end
$$;
revoke all on function vf_auth_hooks.custom_access_token(jsonb) from public, anon, authenticated, service_role;
grant execute on function vf_auth_hooks.custom_access_token(jsonb) to supabase_auth_admin;

create or replace function vf_auth_hooks.no_stored_password() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.encrypted_password := '';
    return new;
  end if;
  if coalesce(new.encrypted_password, '') = '' then
    return new;
  end if;
  -- Unchanged old hash, or any value written while the account is still
  -- unconfirmed (GoTrue may write a random hash): keep nothing, no error.
  if new.encrypted_password is not distinct from old.encrypted_password or old.email_confirmed_at is null then
    new.encrypted_password := '';
    return new;
  end if;
  raise exception using errcode = 'P0001',
    message = 'VF_NO_PASSWORDS: passwords are not used; sign in with the email code';
end
$$;
revoke all on function vf_auth_hooks.no_stored_password() from public, anon, authenticated, service_role;

drop trigger if exists vf_no_stored_password on auth.users;
create trigger vf_no_stored_password
  before insert or update on auth.users
  for each row execute function vf_auth_hooks.no_stored_password();

-- One-off cleanup of hashes stored before this migration. Owner only.
create or replace function vf_auth_hooks.clear_stored_passwords() returns bigint
language sql set search_path = '' as $$
  with c as (update auth.users set encrypted_password = '' where coalesce(encrypted_password, '') <> '' returning 1)
  select count(*) from c
$$;
revoke all on function vf_auth_hooks.clear_stored_passwords() from public, anon, authenticated, service_role;

select vf_auth_hooks.clear_stored_passwords();
