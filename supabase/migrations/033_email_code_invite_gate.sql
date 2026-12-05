-- First-time email-code sign-in is invite-gated. The app calls this with the
-- service role only (see requestSignInCodeAction). An uninvited address cannot
-- create an Auth user. Existing Auth users can still request a code without
-- this function (signInWithOtp with shouldCreateUser false).
--
-- Allowed when any of these is true:
--   * the email has an open imported/emailed family invite (status = invited);
--   * p_invite_token is a currently valid school invite (same rules as peek_invite);
--   * p_family_code matches a family's invite code (family-join links are not
--     bound to an email, and peek_family_invite requires a signed-in user).
-- Returns only true or false; it does not say which reason matched.

create function public.email_code_signup_allowed(p_email text, p_invite_token text, p_family_code text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_token text := btrim(coalesce(p_invite_token, ''));
  v_code text := btrim(coalesce(p_family_code, ''));
  v_valid boolean;
begin
  if v_email = '' or length(v_email) > 254 or position('@' in v_email) = 0 then
    return false;
  end if;
  if exists (
    select 1 from public.family_email_invites
    where email = v_email and status = 'invited'
  ) then
    return true;
  end if;
  if v_token <> '' then
    select r.valid into v_valid from public.peek_invite(v_token) r;
    if coalesce(v_valid, false) then
      return true;
    end if;
  end if;
  if v_code <> '' and exists (
    select 1 from public.families where invite_code = v_code
  ) then
    return true;
  end if;
  return false;
end
$$;

revoke all on function public.email_code_signup_allowed(text, text, text) from public, anon, authenticated;
grant execute on function public.email_code_signup_allowed(text, text, text) to service_role;
