-- 036: no self-service email change.
--
-- The app has no email-change screen, but Supabase Auth still accepts PUT /auth/v1/user {email}
-- from any signed-in user. Once the code sent to the new address is entered, the account's email
-- (and its email identity) become that address, and claim_email_invites() (034) then joins the
-- account to any family a school imported for that address. That hands an invited family to
-- whoever obtained the code (Security Audit SA-VF-1).
--
-- This trigger refuses any new pending self-service change (auth.users.email_change being set).
-- GoTrue rolls the request back and no code is mailed. Admin changes made with the service role
-- (Dashboard or admin API) set email directly, not email_change, so operators can still fix an
-- address by hand. Pending changes requested before this migration are cancelled below.
create or replace function vf_auth_hooks.no_self_email_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(new.email_change, '') <> '' and new.email_change is distinct from old.email_change then
    raise exception using errcode = 'P0001',
      message = 'VF_NO_EMAIL_CHANGE: email changes are not available; ask your school administrator';
  end if;
  return new;
end
$$;
revoke all on function vf_auth_hooks.no_self_email_change() from public, anon, authenticated, service_role;

drop trigger if exists vf_no_self_email_change on auth.users;
create trigger vf_no_self_email_change
  before update on auth.users
  for each row execute function vf_auth_hooks.no_self_email_change();

-- Cancel any change that was requested before this migration but not yet confirmed.
update auth.users
   set email_change = '', email_change_token_new = '', email_change_token_current = '',
       email_change_confirm_status = 0, email_change_sent_at = null
 where coalesce(email_change, '') <> '';
