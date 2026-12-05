-- M6: reminder + invite emails. Switches per school, all OFF by default (no row = off).
-- Nothing here sends mail or runs on a schedule: the app's send layer (src/lib/email/*) asks these
-- functions what is due, claims a unique log row per (school, type, recipient, target, channel) and
-- only then delivers (dry-run by default). Re-running never sends the same thing twice.

CREATE TABLE IF NOT EXISTS public.org_email_settings (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  shift_reminder boolean NOT NULL DEFAULT false,
  behind_nudge boolean NOT NULL DEFAULT false,
  invite_email boolean NOT NULL DEFAULT false,
  invite_on_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE public.org_email_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.org_email_settings FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.email_send_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('shift_reminder','behind_nudge','invite')),
  recipient text NOT NULL CHECK (recipient = lower(btrim(recipient)) AND char_length(recipient) BETWEEN 3 AND 254),
  target_key text NOT NULL CHECK (char_length(target_key) BETWEEN 1 AND 200),
  channel text NOT NULL CHECK (channel IN ('dry_run','live','dropped')),
  status text NOT NULL CHECK (status IN ('claimed','sent','dry_run','dropped','failed')),
  subject text CHECK (subject IS NULL OR char_length(subject) <= 300),
  detail text CHECK (detail IS NULL OR char_length(detail) <= 500),
  provider_id text CHECK (provider_id IS NULL OR char_length(provider_id) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
-- Idempotency: one row per recipient + type + target (+ channel), unless a live attempt failed.
CREATE UNIQUE INDEX IF NOT EXISTS email_send_log_once
  ON public.email_send_log (org_id, kind, recipient, target_key, channel) WHERE status <> 'failed';
CREATE INDEX IF NOT EXISTS email_send_log_org_created ON public.email_send_log (org_id, created_at DESC);
ALTER TABLE public.email_send_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_send_log FROM PUBLIC, anon, authenticated;

-- Hash of the CRON_SECRET (the secret itself lives only in the app's env). No row = cron refused.
CREATE TABLE IF NOT EXISTS private.email_cron_auth (
  id int PRIMARY KEY CHECK (id = 1),
  token_sha256 text NOT NULL CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.email_cron_auth ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.email_cron_auth FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.email_cron_ok(p_token text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_token IS NOT NULL AND char_length(p_token) BETWEEN 32 AND 200
     AND EXISTS (SELECT 1 FROM private.email_cron_auth a
                 WHERE a.token_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex'));
$$;
REVOKE ALL ON FUNCTION private.email_cron_ok(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.email_on(p_org uuid, p_kind text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT CASE p_kind WHEN 'shift_reminder' THEN s.shift_reminder WHEN 'behind_nudge' THEN s.behind_nudge
                                      WHEN 'invite' THEN s.invite_email ELSE false END
                   FROM public.org_email_settings s WHERE s.org_id = p_org), false);
$$;
REVOKE ALL ON FUNCTION private.email_on(uuid, text) FROM PUBLIC, anon, authenticated;

-- ---------- admin: switches ----------
CREATE OR REPLACE FUNCTION public.email_settings()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id();
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('shift_reminder', private.email_on(v_org, 'shift_reminder'),
                            'behind_nudge', private.email_on(v_org, 'behind_nudge'),
                            'invite_email', private.email_on(v_org, 'invite'));
END $$;

CREATE OR REPLACE FUNCTION public.set_email_setting(p_kind text, p_on boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_me uuid;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('shift_reminder','behind_nudge','invite') OR p_on IS NULL THEN RAISE EXCEPTION 'Unknown email setting'; END IF;
  SELECT id INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() AND org_id = v_org;
  INSERT INTO public.org_email_settings(org_id) VALUES (v_org) ON CONFLICT (org_id) DO NOTHING;
  UPDATE public.org_email_settings SET
    shift_reminder = CASE WHEN p_kind = 'shift_reminder' THEN p_on ELSE shift_reminder END,
    behind_nudge   = CASE WHEN p_kind = 'behind_nudge'   THEN p_on ELSE behind_nudge END,
    invite_on_at   = CASE WHEN p_kind = 'invite' AND p_on AND NOT invite_email THEN now() ELSE invite_on_at END,
    invite_email   = CASE WHEN p_kind = 'invite'         THEN p_on ELSE invite_email END,
    updated_at = now(), updated_by = v_me
  WHERE org_id = v_org;
  RETURN public.email_settings();
END $$;

-- ---------- what is due (shared by cron + tests) ----------
CREATE OR REPLACE FUNCTION private.email_due(p_kind text, p_org uuid DEFAULT NULL)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_kind = 'shift_reminder' THEN
    -- the day before each shift (school time zone), one per sign-up
    RETURN QUERY
    SELECT jsonb_build_object('org_id', o.id, 'kind', p_kind, 'recipient', lower(btrim(au.email)),
      'target_key', 'signup:' || s.id, 'school', o.name,
      'first_name', coalesce(nullif(split_part(btrim(au.full_name), ' ', 1), ''), 'there'),
      'role', CASE WHEN nullif(btrim(sl.title), '') IS NULL OR sl.title = e.title THEN e.title ELSE e.title || ' · ' || sl.title END,
      'start', to_char(sl.start_at AT TIME ZONE o.timezone, 'FMHH12:MI AM'),
      'end', to_char(sl.end_at AT TIME ZONE o.timezone, 'FMHH12:MI AM'),
      'day', to_char(sl.start_at AT TIME ZONE o.timezone, 'Dy, Mon FMDD'),
      'location', coalesce(nullif(btrim(sl.location), ''), nullif(btrim(e.location), '')),
      'event_id', e.id)
    FROM public.signups s
    JOIN public.event_slots sl ON sl.id = s.slot_id AND sl.archived_at IS NULL
    JOIN public.events e ON e.id = sl.event_id AND e.status = 'published' AND e.archived_at IS NULL
    JOIN public.organizations o ON o.id = s.org_id
    JOIN public.app_users au ON au.id = s.user_id AND au.org_id = s.org_id
    WHERE s.status = 'signed_up' AND (p_org IS NULL OR s.org_id = p_org)
      AND private.email_on(o.id, 'shift_reminder')
      AND (sl.start_at AT TIME ZONE o.timezone)::date = (now() AT TIME ZONE o.timezone)::date + 1
    ORDER BY o.id, sl.start_at LIMIT 500;
  ELSIF p_kind = 'behind_nudge' THEN
    -- once per calendar month (school tz) to each adult of a family below the expected pace.
    -- Expected pace = goal x share of Sep 1 .. Jun 1 elapsed (clamped 0..1), current school year only.
    RETURN QUERY
    WITH o AS (
      SELECT org.id, org.name, org.timezone, (now() AT TIME ZONE org.timezone)::date AS today, w.y_start, w.label
      FROM public.organizations org CROSS JOIN LATERAL private.school_year_window(org.id) w
      WHERE org.hour_target IS NOT NULL AND (p_org IS NULL OR org.id = p_org) AND private.email_on(org.id, 'behind_nudge')
    ), fam AS (
      SELECT o.*, f.id AS fid, private.year_report_for(o.id, f.id) AS rep,
             least(greatest((o.today - (o.y_start + interval '1 month')::date)::numeric
                   / nullif(((o.y_start + interval '10 months')::date - (o.y_start + interval '1 month')::date), 0), 0), 1) AS frac
      FROM o JOIN public.families f ON f.org_id = o.id
    ), behind AS (
      SELECT fam.*, (rep->>'goal')::numeric AS goal, (rep->>'done')::numeric AS done,
             (round(((rep->>'goal')::numeric * frac) * 4) / 4)::numeric(8,2) AS expected
      FROM fam WHERE rep->>'goal' IS NOT NULL
    )
    SELECT jsonb_build_object('org_id', b.id, 'kind', p_kind, 'recipient', lower(btrim(au.email)),
      'target_key', 'month:' || to_char(b.today, 'YYYY-MM') || ':family:' || b.fid, 'school', b.name,
      'first_name', coalesce(nullif(split_part(btrim(au.full_name), ' ', 1), ''), 'there'),
      'family', b.rep->>'family', 'done', b.done, 'goal', b.goal, 'expected', b.expected,
      'open_shifts', (SELECT count(*) FROM public.event_slots sl JOIN public.events e ON e.id = sl.event_id
                       WHERE sl.org_id = b.id AND sl.archived_at IS NULL AND e.status = 'published' AND e.archived_at IS NULL
                         AND sl.start_at > now()
                         AND (sl.start_at AT TIME ZONE b.timezone)::date < (date_trunc('month', b.today) + interval '1 month')::date
                         AND sl.capacity > (SELECT count(*) FROM public.signups x WHERE x.slot_id = sl.id AND x.status IN ('signed_up','completed'))))
    FROM behind b
    JOIN public.family_members fm ON fm.family_id = b.fid
    JOIN public.app_users au ON au.id = fm.user_id
    WHERE b.expected > 0 AND b.done < b.expected AND b.done < b.goal
    ORDER BY b.id, b.fid LIMIT 500;
  ELSIF p_kind = 'invite' THEN
    -- exact-email invites created after the school turned invite emails on, not yet claimed
    RETURN QUERY
    SELECT jsonb_build_object('org_id', o.id, 'kind', p_kind, 'recipient', i.email, 'target_key', 'invite:' || i.id,
      'school', o.name, 'first_name', coalesce(nullif(split_part(btrim(i.parent_name), ' ', 1), ''), 'there'),
      'family', f.name, 'invite_id', i.id)
    FROM public.family_email_invites i
    JOIN public.organizations o ON o.id = i.org_id
    JOIN public.families f ON f.id = i.family_id
    JOIN public.org_email_settings st ON st.org_id = o.id AND st.invite_email AND st.invite_on_at IS NOT NULL
    WHERE i.status = 'invited' AND i.created_at >= st.invite_on_at AND (p_org IS NULL OR o.id = p_org)
    ORDER BY o.id, i.created_at LIMIT 500;
  ELSE
    RAISE EXCEPTION 'Unknown email type';
  END IF;
END $$;
REVOKE ALL ON FUNCTION private.email_due(text, uuid) FROM PUBLIC, anon, authenticated;

-- claim = the idempotency gate. Returns the log id, or NULL when this exact email was already handled.
CREATE OR REPLACE FUNCTION private.email_claim(p_org uuid, p_kind text, p_recipient text, p_target text,
  p_channel text, p_subject text, p_detail text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF p_channel NOT IN ('dry_run','live','dropped') THEN RAISE EXCEPTION 'Bad channel'; END IF;
  IF NOT private.email_on(p_org, p_kind) THEN RAISE EXCEPTION 'Emails of this type are off for this school'; END IF;
  INSERT INTO public.email_send_log(org_id, kind, recipient, target_key, channel, status, subject, detail, finished_at)
  VALUES (p_org, p_kind, lower(btrim(p_recipient)), p_target, p_channel,
          CASE p_channel WHEN 'live' THEN 'claimed' ELSE p_channel END, left(p_subject, 300), left(p_detail, 500),
          CASE WHEN p_channel = 'live' THEN NULL ELSE now() END)
  ON CONFLICT (org_id, kind, recipient, target_key, channel) WHERE status <> 'failed' DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION private.email_claim(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.email_finish(p_id uuid, p_org uuid, p_status text, p_provider text, p_detail text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_status NOT IN ('sent','failed') THEN RAISE EXCEPTION 'Bad status'; END IF;
  UPDATE public.email_send_log SET status = p_status, provider_id = left(p_provider, 200), detail = left(p_detail, 500), finished_at = now()
   WHERE id = p_id AND status = 'claimed' AND (p_org IS NULL OR org_id = p_org);
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION private.email_finish(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;

-- ---------- cron entry points (token = CRON_SECRET; refused when no hash is stored) ----------
CREATE OR REPLACE FUNCTION public.email_cron_due(p_token text, p_kind text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT private.email_cron_ok(p_token) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x) FROM private.email_due(p_kind) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.email_cron_claim(p_token text, p_org uuid, p_kind text, p_recipient text, p_target text,
  p_channel text, p_subject text, p_detail text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT private.email_cron_ok(p_token) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  RETURN private.email_claim(p_org, p_kind, p_recipient, p_target, p_channel, p_subject, p_detail);
END $$;

CREATE OR REPLACE FUNCTION public.email_cron_finish(p_token text, p_id uuid, p_status text, p_provider text, p_detail text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT private.email_cron_ok(p_token) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  RETURN private.email_finish(p_id, NULL, p_status, p_provider, p_detail);
END $$;

-- ---------- admin: invite emails (after import, and "Resend invite") ----------
-- p_invite NULL = every not-yet-emailed invite in the admin's school (created since the switch went on).
-- p_resend = one extra send per invite per day (target 'invite:<id>:resend:<date>').
CREATE OR REPLACE FUNCTION public.invite_email_targets(p_invite uuid DEFAULT NULL, p_resend boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_tz text;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501'; END IF;
  IF NOT private.email_on(v_org, 'invite') THEN RAISE EXCEPTION 'Invite emails are off for this school'; END IF;
  SELECT timezone INTO v_tz FROM public.organizations WHERE id = v_org;
  IF p_resend THEN
    IF p_invite IS NULL THEN RAISE EXCEPTION 'Pick an invite to resend'; END IF;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('org_id', o.id, 'kind', 'invite', 'recipient', i.email,
        'target_key', 'invite:' || i.id || ':resend:' || to_char(now() AT TIME ZONE v_tz, 'YYYY-MM-DD'),
        'school', o.name, 'first_name', coalesce(nullif(split_part(btrim(i.parent_name), ' ', 1), ''), 'there'),
        'family', f.name, 'invite_id', i.id))
      FROM public.family_email_invites i JOIN public.organizations o ON o.id = i.org_id JOIN public.families f ON f.id = i.family_id
      WHERE i.id = p_invite AND i.org_id = v_org AND i.status = 'invited'), '[]'::jsonb);
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x) FROM private.email_due('invite', v_org) x
                   WHERE p_invite IS NULL OR (x->>'invite_id')::uuid = p_invite), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.invite_email_claim(p_invite uuid, p_target text, p_channel text, p_subject text, p_detail text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_email text;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501'; END IF;
  SELECT email INTO v_email FROM public.family_email_invites WHERE id = p_invite AND org_id = v_org AND status = 'invited';
  IF v_email IS NULL THEN RAISE EXCEPTION 'That invite was not found'; END IF;
  IF p_target IS DISTINCT FROM 'invite:' || p_invite AND p_target !~ ('^invite:' || p_invite || ':resend:\d{4}-\d{2}-\d{2}$') THEN
    RAISE EXCEPTION 'Bad target';
  END IF;
  RETURN private.email_claim(v_org, 'invite', v_email, p_target, p_channel, p_subject, p_detail);
END $$;

CREATE OR REPLACE FUNCTION public.invite_email_finish(p_id uuid, p_status text, p_provider text, p_detail text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id();
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501'; END IF;
  RETURN private.email_finish(p_id, v_org, p_status, p_provider, p_detail);
END $$;

REVOKE ALL ON FUNCTION public.email_settings(), public.set_email_setting(text, boolean),
  public.invite_email_targets(uuid, boolean), public.invite_email_claim(uuid, text, text, text, text),
  public.invite_email_finish(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.email_settings(), public.set_email_setting(text, boolean),
  public.invite_email_targets(uuid, boolean), public.invite_email_claim(uuid, text, text, text, text),
  public.invite_email_finish(uuid, text, text, text) TO authenticated;
-- cron functions are reachable with the anon key but refuse without the CRON_SECRET (hash check above)
REVOKE ALL ON FUNCTION public.email_cron_due(text, text), public.email_cron_claim(text, uuid, text, text, text, text, text, text),
  public.email_cron_finish(text, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.email_cron_due(text, text), public.email_cron_claim(text, uuid, text, text, text, text, text, text),
  public.email_cron_finish(text, uuid, text, text, text) TO anon, authenticated;
