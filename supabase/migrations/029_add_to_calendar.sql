-- 029: add-to-calendar. Additive only: new private tables/functions, new public RPCs, and the email log accepts one more kind.
-- Nothing existing changes meaning, so the live (production) code keeps working while this is applied.
--
--  * One private calendar link per FAMILY. The link secret is HMAC-SHA256 (key in private.calendar_key, no grants) over
--    family + epoch, so it is 256 bits and unguessable. Only sha256(secret) and the epoch are stored for lookup; resetting
--    the link bumps the epoch, which kills the old secret and every signed single-shift link at once.
--    (Deviation from "random token": the secret is derived, not stored, so "Copy link" can show it again on any device.)
--  * calendar_feed(token, client) / calendar_shift_signed(signup, sig) are the only anon-callable pieces. They return only that
--    family's / that one signup's upcoming-shift facts, and every failure looks the same ({"ok":false}). Failures are written
--    to private.calendar_failures and rate-limited per client (30 per 15 minutes), like the 028 cron limiter.
--  * Signup confirmation email: three session-based RPCs (prepare / claim / finish) that only ever work for the caller's OWN
--    fresh signup and only ever target the caller's own email address. Gated by the school's Reminders switch and the
--    family's unsubscribe. email_on/email_claim are untouched.

-- ===== storage (private, closed to every API role) ========================================================
CREATE TABLE IF NOT EXISTS private.calendar_key (
  id int PRIMARY KEY CHECK (id = 1),
  k bytea NOT NULL CHECK (octet_length(k) >= 32),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO private.calendar_key (id, k) VALUES (1, extensions.gen_random_bytes(32)) ON CONFLICT (id) DO NOTHING;
ALTER TABLE private.calendar_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.calendar_key FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private.calendar_key FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS private.calendar_feeds (
  family_id uuid PRIMARY KEY REFERENCES public.families (id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  epoch int NOT NULL DEFAULT 1 CHECK (epoch >= 1),
  token_sha256 text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  reset_at timestamptz
);
ALTER TABLE private.calendar_feeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.calendar_feeds FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private.calendar_feeds FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS private.calendar_failures (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  src text NOT NULL
);
CREATE INDEX IF NOT EXISTS calendar_failures_src_at ON private.calendar_failures (src, at);
ALTER TABLE private.calendar_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.calendar_failures FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private.calendar_failures FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE private.calendar_failures_id_seq FROM PUBLIC, anon, authenticated;

-- the email log accepts the new kind (existing kinds and rows are untouched)
ALTER TABLE public.email_send_log DROP CONSTRAINT IF EXISTS email_send_log_kind_check;
ALTER TABLE public.email_send_log ADD CONSTRAINT email_send_log_kind_check
  CHECK (kind IN ('shift_reminder','behind_nudge','invite','signup_confirm'));

-- ===== secret derivation (private) ========================================================================
CREATE OR REPLACE FUNCTION private.calendar_token(p_family uuid, p_epoch int)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT encode(extensions.hmac(convert_to('feed:' || p_family || ':' || p_epoch, 'UTF8'), k.k, 'sha256'), 'hex')
  FROM private.calendar_key k WHERE k.id = 1 AND p_family IS NOT NULL AND p_epoch >= 1;
$$;
CREATE OR REPLACE FUNCTION private.calendar_sig(p_signup uuid, p_epoch int)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT encode(extensions.hmac(convert_to('shift:' || p_signup || ':' || p_epoch, 'UTF8'), k.k, 'sha256'), 'hex')
  FROM private.calendar_key k WHERE k.id = 1 AND p_signup IS NOT NULL AND p_epoch >= 1;
$$;
CREATE OR REPLACE FUNCTION private.calendar_token_hash(p_family uuid, p_epoch int)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT encode(sha256(convert_to(private.calendar_token(p_family, p_epoch), 'UTF8')), 'hex');
$$;
-- the family's current epoch, creating its row on first use
CREATE OR REPLACE FUNCTION private.calendar_epoch(p_org uuid, p_family uuid)
RETURNS int LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v int;
BEGIN
  INSERT INTO private.calendar_feeds (family_id, org_id, epoch, token_sha256)
  VALUES (p_family, p_org, 1, private.calendar_token_hash(p_family, 1))
  ON CONFLICT (family_id) DO NOTHING;
  SELECT epoch INTO v FROM private.calendar_feeds WHERE family_id = p_family AND org_id = p_org;
  RETURN v;
END $$;

-- the caller's own app user, family and school (NULL family = no calendar for this person)
CREATE OR REPLACE FUNCTION private.calendar_me(OUT o_org uuid, OUT o_user uuid, OUT o_family uuid)
RETURNS record LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  o_org := private.current_org_id();
  IF auth.uid() IS NULL OR o_org IS NULL THEN o_org := NULL; RETURN; END IF;
  SELECT id INTO o_user FROM public.app_users WHERE auth_user_id = auth.uid() AND org_id = o_org;
  IF o_user IS NULL THEN o_org := NULL; RETURN; END IF;
  o_family := private.family_of(o_user);
  IF o_family IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.families f WHERE f.id = o_family AND f.org_id = o_org) THEN o_family := NULL; END IF;
END $$;

-- ===== rate limit (failures only; successes are free) =====================================================
CREATE OR REPLACE FUNCTION private.calendar_src(p_client text)
RETURNS text LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT left(coalesce(nullif(regexp_replace(btrim(coalesce(p_client, '')), '[^0-9a-fA-F:.]', '', 'g'), ''), private.email_cron_src()), 64);
$$;
-- true when this source is over the limit; otherwise false
CREATE OR REPLACE FUNCTION private.calendar_limited(p_src text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (SELECT count(*) FROM private.calendar_failures WHERE src = p_src AND at > now() - interval '15 minutes') >= 30;
$$;
CREATE OR REPLACE FUNCTION private.calendar_fail(p_src text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO private.calendar_failures (src) VALUES (p_src);
  DELETE FROM private.calendar_failures WHERE at < now() - interval '1 day';
END $$;

-- ===== the one shape of a shift, shared by the feed and the single download ================================
CREATE OR REPLACE FUNCTION private.calendar_shift_json(p_signup uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'uid', s.id,
    'role', CASE WHEN nullif(btrim(sl.title), '') IS NULL OR sl.title = e.title THEN e.title ELSE e.title || ' · ' || sl.title END,
    'start_at', to_char(sl.start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'end_at', to_char(sl.end_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'location', coalesce(nullif(btrim(sl.location), ''), nullif(btrim(e.location), '')),
    'seq', greatest(floor((extract(epoch FROM greatest(sl.updated_at, e.updated_at, s.updated_at)) - 1767225600) / 60), 0)::int)
  FROM public.signups s
  JOIN public.event_slots sl ON sl.id = s.slot_id AND sl.org_id = s.org_id AND sl.archived_at IS NULL
  JOIN public.events e ON e.id = sl.event_id AND e.org_id = s.org_id AND e.status = 'published' AND e.archived_at IS NULL
  WHERE s.id = p_signup;
$$;

-- ===== anon: the private calendar (token only) ============================================================
CREATE OR REPLACE FUNCTION public.calendar_feed(p_token text, p_client text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_src text := private.calendar_src(p_client); f record; v_shifts jsonb;
BEGIN
  IF private.calendar_limited(v_src) THEN RETURN jsonb_build_object('ok', false); END IF;
  IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN PERFORM private.calendar_fail(v_src); RETURN jsonb_build_object('ok', false); END IF;
  SELECT cf.family_id, cf.org_id, o.name AS school, o.timezone AS tz INTO f
    FROM private.calendar_feeds cf
    JOIN public.families fa ON fa.id = cf.family_id AND fa.org_id = cf.org_id
    JOIN public.organizations o ON o.id = cf.org_id
   WHERE cf.token_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND THEN PERFORM private.calendar_fail(v_src); RETURN jsonb_build_object('ok', false); END IF;
  SELECT coalesce(jsonb_agg(private.calendar_shift_json(x.id) ORDER BY x.start_at), '[]'::jsonb) INTO v_shifts
    FROM (SELECT s.id, sl.start_at FROM public.signups s
            JOIN public.event_slots sl ON sl.id = s.slot_id AND sl.org_id = s.org_id AND sl.archived_at IS NULL
            JOIN public.events e ON e.id = sl.event_id AND e.org_id = s.org_id AND e.status = 'published' AND e.archived_at IS NULL
           WHERE s.family_id = f.family_id AND s.org_id = f.org_id AND s.status = 'signed_up' AND sl.end_at > now()
           ORDER BY sl.start_at LIMIT 500) x;
  RETURN jsonb_build_object('ok', true, 'school', f.school, 'tz', f.tz, 'shifts', v_shifts);
END $$;

CREATE OR REPLACE FUNCTION public.calendar_shift_signed(p_signup uuid, p_sig text, p_client text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_src text := private.calendar_src(p_client); f record; v_shift jsonb;
BEGIN
  IF private.calendar_limited(v_src) THEN RETURN jsonb_build_object('ok', false); END IF;
  IF p_signup IS NULL OR p_sig IS NULL OR p_sig !~ '^[0-9a-f]{64}$' THEN PERFORM private.calendar_fail(v_src); RETURN jsonb_build_object('ok', false); END IF;
  SELECT s.id, o.name AS school, o.timezone AS tz, cf.epoch INTO f
    FROM public.signups s
    JOIN private.calendar_feeds cf ON cf.family_id = s.family_id AND cf.org_id = s.org_id
    JOIN public.organizations o ON o.id = s.org_id
   WHERE s.id = p_signup AND s.status IN ('signed_up', 'completed');
  IF NOT FOUND OR private.calendar_sig(f.id, f.epoch) IS DISTINCT FROM p_sig THEN
    PERFORM private.calendar_fail(v_src); RETURN jsonb_build_object('ok', false);
  END IF;
  v_shift := private.calendar_shift_json(f.id);
  IF v_shift IS NULL THEN PERFORM private.calendar_fail(v_src); RETURN jsonb_build_object('ok', false); END IF;
  RETURN jsonb_build_object('ok', true, 'school', f.school, 'tz', f.tz, 'shift', v_shift);
END $$;

-- ===== authenticated: show / reset my family's link =======================================================
-- p_signup (optional) also returns the signed link part for ONE of the caller's own shifts.
CREATE OR REPLACE FUNCTION public.my_calendar_links(p_signup uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me record; v_epoch int; v_sig text;
BEGIN
  SELECT * INTO me FROM private.calendar_me();
  IF me.o_org IS NULL OR me.o_family IS NULL THEN RETURN NULL; END IF;
  v_epoch := private.calendar_epoch(me.o_org, me.o_family);
  IF p_signup IS NOT NULL AND EXISTS (SELECT 1 FROM public.signups s WHERE s.id = p_signup AND s.user_id = me.o_user
        AND s.org_id = me.o_org AND s.family_id = me.o_family AND s.status IN ('signed_up', 'completed')) THEN
    v_sig := private.calendar_sig(p_signup, v_epoch);
  END IF;
  RETURN jsonb_build_object('token', private.calendar_token(me.o_family, v_epoch), 'sig', v_sig,
                            'school', (SELECT name FROM public.organizations WHERE id = me.o_org));
END $$;

CREATE OR REPLACE FUNCTION public.reset_my_calendar_link()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me record; v_epoch int;
BEGIN
  SELECT * INTO me FROM private.calendar_me();
  IF me.o_org IS NULL OR me.o_family IS NULL THEN RAISE EXCEPTION 'No family' USING ERRCODE = '42501'; END IF;
  PERFORM private.calendar_epoch(me.o_org, me.o_family);
  UPDATE private.calendar_feeds
     SET epoch = epoch + 1, token_sha256 = private.calendar_token_hash(me.o_family, epoch + 1), reset_at = now()
   WHERE family_id = me.o_family AND org_id = me.o_org
  RETURNING epoch INTO v_epoch;
  RETURN jsonb_build_object('token', private.calendar_token(me.o_family, v_epoch));
END $$;

-- ===== authenticated: signup confirmation email ===========================================================
-- Works only for the caller's own signup, still signed up, made in the last 10 minutes, for a future slot.
CREATE OR REPLACE FUNCTION private.signup_confirm_own(p_signup uuid)
RETURNS TABLE(o_org uuid, o_user uuid, o_family uuid, o_email text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me record;
BEGIN
  SELECT * INTO me FROM private.calendar_me();
  IF me.o_org IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT s.org_id, s.user_id, s.family_id, lower(btrim(au.email))
    FROM public.signups s
    JOIN public.app_users au ON au.id = s.user_id AND au.org_id = s.org_id
    JOIN public.event_slots sl ON sl.id = s.slot_id AND sl.org_id = s.org_id
   WHERE s.id = p_signup AND s.user_id = me.o_user AND s.org_id = me.o_org AND s.status = 'signed_up'
     AND s.created_at > now() - interval '10 minutes' AND sl.start_at > now();
END $$;

CREATE OR REPLACE FUNCTION public.signup_confirm_prepare(p_signup uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c record; r jsonb; v_epoch int;
BEGIN
  SELECT * INTO c FROM private.signup_confirm_own(p_signup);
  IF c.o_org IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  IF NOT private.email_on(c.o_org, 'shift_reminder') THEN RETURN jsonb_build_object('ok', false, 'off', true); END IF;
  SELECT jsonb_build_object('ok', true, 'org_id', o.id, 'recipient', c.o_email, 'school', o.name,
      'first_name', coalesce(nullif(split_part(btrim(au.full_name), ' ', 1), ''), 'there'),
      'role', CASE WHEN nullif(btrim(sl.title), '') IS NULL OR sl.title = e.title THEN e.title ELSE e.title || ' · ' || sl.title END,
      'start', to_char(sl.start_at AT TIME ZONE o.timezone, 'FMHH12:MI AM'),
      'end', to_char(sl.end_at AT TIME ZONE o.timezone, 'FMHH12:MI AM'),
      'day', to_char(sl.start_at AT TIME ZONE o.timezone, 'Dy, Mon FMDD'),
      'location', coalesce(nullif(btrim(sl.location), ''), nullif(btrim(e.location), '')),
      'start_at', to_char(sl.start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'end_at', to_char(sl.end_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'signup_id', s.id, 'target_key', 'signup:' || s.id || ':confirm')
    INTO r
    FROM public.signups s
    JOIN public.event_slots sl ON sl.id = s.slot_id AND sl.org_id = s.org_id
    JOIN public.events e ON e.id = sl.event_id AND e.org_id = s.org_id
    JOIN public.organizations o ON o.id = s.org_id
    JOIN public.app_users au ON au.id = s.user_id AND au.org_id = s.org_id
   WHERE s.id = p_signup;
  IF r IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  IF c.o_family IS NOT NULL THEN
    v_epoch := private.calendar_epoch(c.o_org, c.o_family);
    r := r || jsonb_build_object('family_id', c.o_family,
          'opted_out', coalesce(private.family_opted_out(c.o_org, c.o_family), false),
          'unsub_token', private.unsub_token(c.o_org, c.o_family),
          'feed_token', private.calendar_token(c.o_family, v_epoch),
          'shift_sig', private.calendar_sig(p_signup, v_epoch));
  END IF;
  RETURN r;
END $$;

-- one log row per signup (idempotent); the recipient is always the caller's own address
CREATE OR REPLACE FUNCTION public.signup_confirm_claim(p_signup uuid, p_channel text, p_subject text, p_detail text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c record; v_id uuid;
BEGIN
  SELECT * INTO c FROM private.signup_confirm_own(p_signup);
  IF c.o_org IS NULL THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  IF p_channel NOT IN ('dry_run', 'live', 'dropped', 'skipped') THEN RAISE EXCEPTION 'Bad channel'; END IF;
  IF NOT private.email_on(c.o_org, 'shift_reminder') THEN RAISE EXCEPTION 'Emails of this type are off for this school'; END IF;
  IF c.o_family IS NOT NULL AND private.family_opted_out(c.o_org, c.o_family) AND p_channel <> 'skipped' THEN
    RAISE EXCEPTION 'This family unsubscribed from these emails';
  END IF;
  INSERT INTO public.email_send_log (org_id, kind, recipient, target_key, channel, status, subject, detail, finished_at)
  VALUES (c.o_org, 'signup_confirm', c.o_email, 'signup:' || p_signup || ':confirm', p_channel,
          CASE p_channel WHEN 'live' THEN 'claimed' ELSE p_channel END, left(p_subject, 300), left(p_detail, 500),
          CASE WHEN p_channel = 'live' THEN NULL ELSE now() END)
  ON CONFLICT (org_id, kind, recipient, target_key, channel) WHERE status <> 'failed' DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.signup_confirm_finish(p_id uuid, p_status text, p_provider text, p_detail text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me record; v_email text;
BEGIN
  SELECT * INTO me FROM private.calendar_me();
  IF me.o_org IS NULL THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('sent', 'failed') THEN RAISE EXCEPTION 'Bad status'; END IF;
  SELECT lower(btrim(email)) INTO v_email FROM public.app_users WHERE id = me.o_user;
  UPDATE public.email_send_log SET status = p_status, provider_id = left(p_provider, 200), detail = left(p_detail, 500), finished_at = now()
   WHERE id = p_id AND kind = 'signup_confirm' AND org_id = me.o_org AND recipient = v_email AND status = 'claimed';
  RETURN FOUND;
END $$;

-- ===== grants: nothing by default, then exactly these =====================================================
REVOKE ALL ON FUNCTION private.calendar_token(uuid, int), private.calendar_sig(uuid, int), private.calendar_token_hash(uuid, int),
  private.calendar_epoch(uuid, uuid), private.calendar_me(), private.calendar_src(text), private.calendar_limited(text),
  private.calendar_fail(text), private.calendar_shift_json(uuid), private.signup_confirm_own(uuid)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.calendar_feed(text, text), public.calendar_shift_signed(uuid, text, text),
  public.my_calendar_links(uuid), public.reset_my_calendar_link(), public.signup_confirm_prepare(uuid),
  public.signup_confirm_claim(uuid, text, text, text), public.signup_confirm_finish(uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_feed(text, text), public.calendar_shift_signed(uuid, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_calendar_links(uuid), public.reset_my_calendar_link(), public.signup_confirm_prepare(uuid),
  public.signup_confirm_claim(uuid, text, text, text), public.signup_confirm_finish(uuid, text, text, text) TO authenticated;
