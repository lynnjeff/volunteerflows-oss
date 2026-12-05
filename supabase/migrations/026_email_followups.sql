-- M6 follow-ups (lead-approved):
--  1) email_cron_* are no longer reachable with the anon/authenticated keys: only service_role may execute
--     them (the cron route uses a server-only client). The CRON_SECRET hash check stays inside each function.
--  2) One-click unsubscribe for shift reminders + behind-on-hours nudges (never invites). Per-family, per-school
--     token = hex(org || family || HMAC-SHA256(key, 'unsub:'||org||':'||family)). The HMAC key is random,
--     generated here, and lives only in private.email_unsub_key (no env var). Opted-out families are skipped
--     and the skip is logged (channel/status 'skipped'); claim refuses any non-skipped send to them.
--  3) public.my_year_progress(): the family ring uses the same current-school-year scope as the report.

-- ---------- 1) lock down cron entry points ----------
REVOKE ALL ON FUNCTION public.email_cron_due(text, text), public.email_cron_claim(text, uuid, text, text, text, text, text, text),
  public.email_cron_finish(text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_cron_due(text, text), public.email_cron_claim(text, uuid, text, text, text, text, text, text),
  public.email_cron_finish(text, uuid, text, text, text) TO service_role;

-- ---------- 2) unsubscribe ----------
CREATE TABLE IF NOT EXISTS private.email_unsub_key (
  id int PRIMARY KEY CHECK (id = 1),
  k bytea NOT NULL CHECK (octet_length(k) = 32),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.email_unsub_key ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.email_unsub_key FROM PUBLIC, anon, authenticated;
INSERT INTO private.email_unsub_key(id, k) VALUES (1, extensions.gen_random_bytes(32)) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.family_email_optouts (
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  via text NOT NULL DEFAULT 'link' CHECK (via IN ('link','one_click')),
  PRIMARY KEY (org_id, family_id)
);
ALTER TABLE public.family_email_optouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.family_email_optouts FROM PUBLIC, anon, authenticated;

ALTER TABLE public.email_send_log DROP CONSTRAINT IF EXISTS email_send_log_channel_check;
ALTER TABLE public.email_send_log ADD CONSTRAINT email_send_log_channel_check CHECK (channel IN ('dry_run','live','dropped','skipped'));
ALTER TABLE public.email_send_log DROP CONSTRAINT IF EXISTS email_send_log_status_check;
ALTER TABLE public.email_send_log ADD CONSTRAINT email_send_log_status_check CHECK (status IN ('claimed','sent','dry_run','dropped','failed','skipped'));

CREATE OR REPLACE FUNCTION private.unsub_token(p_org uuid, p_family uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT encode(decode(replace(p_org::text, '-', ''), 'hex') || decode(replace(p_family::text, '-', ''), 'hex')
         || extensions.hmac(convert_to('unsub:' || p_org || ':' || p_family, 'UTF8'), k.k, 'sha256'), 'hex')
  FROM private.email_unsub_key k WHERE k.id = 1 AND p_org IS NOT NULL AND p_family IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION private.unsub_token(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- returns (org, family) only when the token is genuine AND the family belongs to that school
CREATE OR REPLACE FUNCTION private.unsub_parse(p_token text)
RETURNS TABLE(org_id uuid, family_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_fam uuid; t text := lower(btrim(coalesce(p_token, '')));
BEGIN
  IF t !~ '^[0-9a-f]{128}$' THEN RETURN; END IF;
  v_org := (substr(t, 1, 32))::uuid; v_fam := (substr(t, 33, 32))::uuid;
  IF private.unsub_token(v_org, v_fam) IS DISTINCT FROM t THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.families f WHERE f.id = v_fam AND f.org_id = v_org) THEN RETURN; END IF;
  org_id := v_org; family_id := v_fam; RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION private.unsub_parse(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.family_opted_out(p_org uuid, p_family uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.family_email_optouts x WHERE x.org_id = p_org AND x.family_id = p_family);
$$;
REVOKE ALL ON FUNCTION private.family_opted_out(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- family a reminder/nudge log target belongs to
CREATE OR REPLACE FUNCTION private.email_target_family(p_org uuid, p_kind text, p_target text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_kind = 'shift_reminder' AND p_target ~ '^signup:[0-9a-f-]{36}$' THEN
      (SELECT s.family_id FROM public.signups s WHERE s.id = substr(p_target, 8)::uuid AND s.org_id = p_org)
    WHEN p_kind = 'behind_nudge' AND p_target ~ ':family:[0-9a-f-]{36}$' THEN
      (SELECT f.id FROM public.families f WHERE f.id = right(p_target, 36)::uuid AND f.org_id = p_org)
    ELSE NULL END;
$$;
REVOKE ALL ON FUNCTION private.email_target_family(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- claim (replaces 025): adds 'skipped'; never lets a non-skipped reminder/nudge through to an opted-out family
CREATE OR REPLACE FUNCTION private.email_claim(p_org uuid, p_kind text, p_recipient text, p_target text,
  p_channel text, p_subject text, p_detail text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid; v_fam uuid;
BEGIN
  IF p_channel NOT IN ('dry_run','live','dropped','skipped') THEN RAISE EXCEPTION 'Bad channel'; END IF;
  IF NOT private.email_on(p_org, p_kind) THEN RAISE EXCEPTION 'Emails of this type are off for this school'; END IF;
  IF p_kind IN ('shift_reminder','behind_nudge') AND p_channel <> 'skipped' THEN
    v_fam := private.email_target_family(p_org, p_kind, p_target);
    IF v_fam IS NOT NULL AND private.family_opted_out(p_org, v_fam) THEN
      RAISE EXCEPTION 'This family unsubscribed from these emails';
    END IF;
  END IF;
  IF p_kind = 'invite' AND p_channel = 'skipped' THEN RAISE EXCEPTION 'Bad channel'; END IF;
  INSERT INTO public.email_send_log(org_id, kind, recipient, target_key, channel, status, subject, detail, finished_at)
  VALUES (p_org, p_kind, lower(btrim(p_recipient)), p_target, p_channel,
          CASE p_channel WHEN 'live' THEN 'claimed' ELSE p_channel END, left(p_subject, 300), left(p_detail, 500),
          CASE WHEN p_channel = 'live' THEN NULL ELSE now() END)
  ON CONFLICT (org_id, kind, recipient, target_key, channel) WHERE status <> 'failed' DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION private.email_claim(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;

-- due list for the cron (replaces 025): reminders/nudges carry family_id, opted_out and the unsubscribe token
CREATE OR REPLACE FUNCTION public.email_cron_due(p_token text, p_kind text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT private.email_cron_ok(p_token) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  IF p_kind = 'invite' THEN
    RETURN coalesce((SELECT jsonb_agg(x) FROM private.email_due(p_kind) x), '[]'::jsonb);
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(x || jsonb_build_object('family_id', y.fid,
             'opted_out', coalesce(private.family_opted_out((x->>'org_id')::uuid, y.fid), false),
             'unsub_token', private.unsub_token((x->>'org_id')::uuid, y.fid)))
    FROM private.email_due(p_kind) x
    CROSS JOIN LATERAL (SELECT private.email_target_family((x->>'org_id')::uuid, p_kind, x->>'target_key') AS fid) y), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.email_cron_due(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_cron_due(text, text) TO service_role;

-- public unsubscribe endpoint helpers (token-gated; anon is fine: the token is the credential)
CREATE OR REPLACE FUNCTION public.email_unsubscribe_peek(p_token text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v record;
BEGIN
  SELECT * INTO v FROM private.unsub_parse(p_token);
  IF v.org_id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  RETURN jsonb_build_object('ok', true, 'school', (SELECT name FROM public.organizations WHERE id = v.org_id),
                            'already', private.family_opted_out(v.org_id, v.family_id));
END $$;

CREATE OR REPLACE FUNCTION public.email_unsubscribe(p_token text, p_one_click boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v record; v_new boolean;
BEGIN
  SELECT * INTO v FROM private.unsub_parse(p_token);
  IF v.org_id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  INSERT INTO public.family_email_optouts(org_id, family_id, via)
  VALUES (v.org_id, v.family_id, CASE WHEN p_one_click THEN 'one_click' ELSE 'link' END)
  ON CONFLICT (org_id, family_id) DO NOTHING;
  v_new := FOUND;
  RETURN jsonb_build_object('ok', true, 'school', (SELECT name FROM public.organizations WHERE id = v.org_id), 'already', NOT v_new);
END $$;
REVOKE ALL ON FUNCTION public.email_unsubscribe_peek(text), public.email_unsubscribe(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.email_unsubscribe_peek(text), public.email_unsubscribe(text, boolean) TO anon, authenticated;

-- ---------- 3) ring: current school year, same rules as year_report_for / amounts_owed ----------
CREATE OR REPLACE FUNCTION public.my_year_progress()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := private.current_org_id(); v_me uuid; v_fam uuid; v_tz text; v_target numeric;
  v_start date; v_end date; v_label text; v_done numeric := 0; v_plan numeric := 0; v_carry numeric := 0; v_name text; r jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO v_me FROM public.app_users WHERE auth_user_id = auth.uid() AND org_id = v_org;
  IF v_me IS NULL THEN RETURN NULL; END IF;
  v_fam := private.family_of(v_me);
  IF v_fam IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.families f WHERE f.id = v_fam AND f.org_id = v_org) THEN v_fam := NULL; END IF;
  SELECT timezone, hour_target INTO v_tz, v_target FROM public.organizations WHERE id = v_org;
  SELECT w.y_start, w.y_end, w.label INTO v_start, v_end, v_label FROM private.school_year_window(v_org) w;
  IF v_fam IS NOT NULL THEN
    r := private.year_report_for(v_org, v_fam);
    v_done := (r->>'done')::numeric; v_carry := coalesce((r->>'carryover_in')::numeric, 0); v_name := r->>'family';
  ELSE
    SELECT round(greatest(coalesce(sum(h), 0), 0), 2) INTO v_done FROM (
      SELECT coalesce(s.hours_earned, 0)::numeric AS h FROM public.signups s JOIN public.event_slots sl ON sl.id = s.slot_id
       WHERE s.user_id = v_me AND s.org_id = v_org AND s.status = 'completed'
         AND (sl.start_at AT TIME ZONE v_tz)::date >= v_start AND (sl.start_at AT TIME ZONE v_tz)::date < v_end
      UNION ALL
      SELECT m.hours::numeric FROM public.manual_hours m
       WHERE m.user_id = v_me AND m.org_id = v_org AND m.status = 'approved'
         AND coalesce(m.work_date, (m.created_at AT TIME ZONE v_tz)::date) >= v_start
         AND coalesce(m.work_date, (m.created_at AT TIME ZONE v_tz)::date) <  v_end) q;
  END IF;
  -- planned = signed up, not yet over, in this school year (slot length, 2 decimals, same as attendance default)
  SELECT coalesce(sum(round((extract(epoch FROM (sl.end_at - sl.start_at)) / 3600)::numeric, 2)), 0) INTO v_plan
    FROM public.signups s JOIN public.event_slots sl ON sl.id = s.slot_id
   WHERE s.org_id = v_org AND s.status = 'signed_up' AND sl.end_at > now()
     AND (CASE WHEN v_fam IS NOT NULL THEN s.family_id = v_fam ELSE s.user_id = v_me END)
     AND (sl.start_at AT TIME ZONE v_tz)::date >= v_start AND (sl.start_at AT TIME ZONE v_tz)::date < v_end;
  RETURN jsonb_build_object('family', v_name, 'target', v_target, 'carry', v_carry,
    'goal', CASE WHEN v_target IS NULL THEN NULL ELSE v_target + v_carry END,
    'done', v_done, 'planned', v_plan, 'school_year', v_label);
END $$;
REVOKE ALL ON FUNCTION public.my_year_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_year_progress() TO authenticated;
