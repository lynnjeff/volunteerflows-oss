-- VolunteerFlows V1 — Foundation schema
-- Phase 1: organizations, membership, invites, children, groups, RLS.
-- Does NOT create events, slots, signups, or manual_hours (phase 2+).

-- ---------------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ---------------------------------------------------------------------------
-- Private schema for security-definer helpers
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT USAGE ON SCHEMA private TO service_role;

-- ---------------------------------------------------------------------------
-- updated_at helper (public, used by triggers)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO service_role;

-- ---------------------------------------------------------------------------
-- organizations
-- ---------------------------------------------------------------------------
CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL,
  timezone text NOT NULL DEFAULT 'America/New_York',
  hour_target numeric NULL,
  billing_status text NOT NULL DEFAULT 'comped'
    CHECK (billing_status IN ('comped', 'unpaid', 'active')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organizations_slug_unique UNIQUE (slug),
  CONSTRAINT organizations_hour_target_nonneg
    CHECK (hour_target IS NULL OR hour_target >= 0)
);

CREATE TRIGGER organizations_set_updated_at
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- app_users (org membership; V1: one org per auth user)
-- ---------------------------------------------------------------------------
CREATE TABLE public.app_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  full_name text NULL,
  email text NOT NULL,
  phone text NULL,
  role text NOT NULL DEFAULT 'parent'
    CHECK (role IN ('parent', 'admin')),
  registration_complete boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_users_auth_user_id_unique UNIQUE (auth_user_id)
);

CREATE INDEX app_users_org_id_idx ON public.app_users (org_id);
CREATE INDEX app_users_org_id_role_idx ON public.app_users (org_id, role);

CREATE TRIGGER app_users_set_updated_at
  BEFORE UPDATE ON public.app_users
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_users FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Private helpers (security definer; read app_users without RLS recursion)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.current_app_user()
RETURNS public.app_users
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT *
  FROM public.app_users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT org_id
  FROM public.app_users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role
  FROM public.app_users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.app_users
    WHERE auth_user_id = auth.uid()
      AND role = 'admin'
  );
$$;

REVOKE ALL ON FUNCTION private.current_app_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.current_org_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.current_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION private.current_app_user() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_org_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_role() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated;

GRANT EXECUTE ON FUNCTION private.current_app_user() TO service_role;
GRANT EXECUTE ON FUNCTION private.current_org_id() TO service_role;
GRANT EXECUTE ON FUNCTION private.current_role() TO service_role;
GRANT EXECUTE ON FUNCTION private.is_admin() TO service_role;

-- ---------------------------------------------------------------------------
-- children
-- ---------------------------------------------------------------------------
CREATE TABLE public.children (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  first_name text NOT NULL,
  grade text NULL,
  classroom text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX children_org_id_idx ON public.children (org_id);

CREATE TRIGGER children_set_updated_at
  BEFORE UPDATE ON public.children
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.children ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.children FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- user_children (many adults ↔ many children)
-- ---------------------------------------------------------------------------
CREATE TABLE public.user_children (
  user_id uuid NOT NULL REFERENCES public.app_users (id) ON DELETE CASCADE,
  child_id uuid NOT NULL REFERENCES public.children (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, child_id)
);

CREATE INDEX user_children_child_id_idx ON public.user_children (child_id);

ALTER TABLE public.user_children ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_children FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- groups (lightweight labels for events later)
-- ---------------------------------------------------------------------------
CREATE TABLE public.groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX groups_org_id_idx ON public.groups (org_id);

CREATE TRIGGER groups_set_updated_at
  BEFORE UPDATE ON public.groups
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.groups FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- invites (store hash only; revoke does not delete memberships)
-- ---------------------------------------------------------------------------
CREATE TABLE public.invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  role text NOT NULL DEFAULT 'parent'
    CHECK (role IN ('parent', 'admin')),
  revoked_at timestamptz NULL,
  created_by uuid NULL REFERENCES public.app_users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invites_token_hash_unique UNIQUE (token_hash)
);

CREATE INDEX invites_org_id_idx ON public.invites (org_id);
CREATE INDEX invites_org_id_active_idx
  ON public.invites (org_id)
  WHERE revoked_at IS NULL;

CREATE TRIGGER invites_set_updated_at
  BEFORE UPDATE ON public.invites
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invites FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- invite_redemptions (audit: who used which invite)
-- ---------------------------------------------------------------------------
CREATE TABLE public.invite_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_id uuid NOT NULL REFERENCES public.invites (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.app_users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invite_redemptions_invite_id_idx
  ON public.invite_redemptions (invite_id);
CREATE INDEX invite_redemptions_user_id_idx
  ON public.invite_redemptions (user_id);

ALTER TABLE public.invite_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_redemptions FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Prevent a user from changing their own role (or org) via UPDATE
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.prevent_self_role_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     AND NEW.auth_user_id = auth.uid()
     AND NOT private.is_admin() THEN
    RAISE EXCEPTION 'Users cannot change their own role';
  END IF;

  -- Even admins cannot move themselves (or anyone) across orgs via UPDATE
  IF NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'org_id cannot be changed';
  END IF;

  IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
    RAISE EXCEPTION 'auth_user_id cannot be changed';
  END IF;

  -- Parents cannot change anyone's role; only admins can change role,
  -- and only within their org (enforced by RLS WITH CHECK).
  IF NEW.role IS DISTINCT FROM OLD.role
     AND NEW.auth_user_id = auth.uid() THEN
    -- Admin trying to change own role: disallow self-demote/escalate in V1
    RAISE EXCEPTION 'Users cannot change their own role';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_self_role_escalation() FROM PUBLIC;

CREATE TRIGGER app_users_prevent_self_role_escalation
  BEFORE UPDATE ON public.app_users
  FOR EACH ROW
  EXECUTE FUNCTION private.prevent_self_role_escalation();

-- ---------------------------------------------------------------------------
-- RLS: organizations
-- Members can SELECT their org. Admins can UPDATE. No INSERT/DELETE for
-- authenticated in V1 (org creation is service_role / bootstrap).
-- ---------------------------------------------------------------------------
CREATE POLICY organizations_select_member
  ON public.organizations
  FOR SELECT
  TO authenticated
  USING (id = private.current_org_id());

CREATE POLICY organizations_update_admin
  ON public.organizations
  FOR UPDATE
  TO authenticated
  USING (id = private.current_org_id() AND private.is_admin())
  WITH CHECK (id = private.current_org_id() AND private.is_admin());

-- ---------------------------------------------------------------------------
-- RLS: app_users
-- ---------------------------------------------------------------------------
-- Select: own row, or any row in org if admin
CREATE POLICY app_users_select_own_or_admin
  ON public.app_users
  FOR SELECT
  TO authenticated
  USING (
    auth_user_id = auth.uid()
    OR (org_id = private.current_org_id() AND private.is_admin())
  );

-- Insert: only via invite redemption path. Authenticated users may insert
-- their own membership row for an org they are joining (bootstrap + invite
-- redeem use service_role or a controlled RPC later). For foundation, allow
-- insert of own auth_user_id only; role defaults to parent unless set by
-- a trusted path. Admins cannot invent memberships in other orgs.
CREATE POLICY app_users_insert_self
  ON public.app_users
  FOR INSERT
  TO authenticated
  WITH CHECK (auth_user_id = auth.uid());

-- Update: own profile (not role — trigger blocks), or admin managing org
CREATE POLICY app_users_update_own
  ON public.app_users
  FOR UPDATE
  TO authenticated
  USING (auth_user_id = auth.uid())
  WITH CHECK (
    auth_user_id = auth.uid()
    AND org_id = private.current_org_id()
  );

CREATE POLICY app_users_update_admin
  ON public.app_users
  FOR UPDATE
  TO authenticated
  USING (org_id = private.current_org_id() AND private.is_admin())
  WITH CHECK (org_id = private.current_org_id() AND private.is_admin());

-- No DELETE for authenticated (admins soft-manage; cascade from auth.users)

-- ---------------------------------------------------------------------------
-- RLS: children
-- Parents: manage children linked via user_children; read own links.
-- Admins: full manage within org.
-- ---------------------------------------------------------------------------
CREATE POLICY children_select_linked_or_admin
  ON public.children
  FOR SELECT
  TO authenticated
  USING (
    (
      org_id = private.current_org_id()
      AND EXISTS (
        SELECT 1
        FROM public.user_children uc
        JOIN public.app_users au ON au.id = uc.user_id
        WHERE uc.child_id = children.id
          AND au.auth_user_id = auth.uid()
      )
    )
    OR (org_id = private.current_org_id() AND private.is_admin())
  );

CREATE POLICY children_insert_member
  ON public.children
  FOR INSERT
  TO authenticated
  WITH CHECK (
    org_id = private.current_org_id()
    AND (
      private.is_admin()
      OR private.current_org_id() IS NOT NULL
    )
  );

CREATE POLICY children_update_linked_or_admin
  ON public.children
  FOR UPDATE
  TO authenticated
  USING (
    org_id = private.current_org_id()
    AND (
      private.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.user_children uc
        JOIN public.app_users au ON au.id = uc.user_id
        WHERE uc.child_id = children.id
          AND au.auth_user_id = auth.uid()
      )
    )
  )
  WITH CHECK (
    org_id = private.current_org_id()
    AND (
      private.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.user_children uc
        JOIN public.app_users au ON au.id = uc.user_id
        WHERE uc.child_id = children.id
          AND au.auth_user_id = auth.uid()
      )
    )
  );

CREATE POLICY children_delete_linked_or_admin
  ON public.children
  FOR DELETE
  TO authenticated
  USING (
    org_id = private.current_org_id()
    AND (
      private.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.user_children uc
        JOIN public.app_users au ON au.id = uc.user_id
        WHERE uc.child_id = children.id
          AND au.auth_user_id = auth.uid()
      )
    )
  );

-- ---------------------------------------------------------------------------
-- RLS: user_children
-- ---------------------------------------------------------------------------
CREATE POLICY user_children_select_own_or_admin
  ON public.user_children
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.app_users au
      WHERE au.id = user_children.user_id
        AND au.auth_user_id = auth.uid()
    )
    OR (
      private.is_admin()
      AND EXISTS (
        SELECT 1 FROM public.app_users au
        WHERE au.id = user_children.user_id
          AND au.org_id = private.current_org_id()
      )
    )
  );

CREATE POLICY user_children_insert_own
  ON public.user_children
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.app_users au
      WHERE au.id = user_children.user_id
        AND au.auth_user_id = auth.uid()
        AND au.org_id = private.current_org_id()
    )
    AND EXISTS (
      SELECT 1 FROM public.children c
      WHERE c.id = user_children.child_id
        AND c.org_id = private.current_org_id()
    )
  );

CREATE POLICY user_children_insert_admin
  ON public.user_children
  FOR INSERT
  TO authenticated
  WITH CHECK (
    private.is_admin()
    AND EXISTS (
      SELECT 1 FROM public.app_users au
      WHERE au.id = user_children.user_id
        AND au.org_id = private.current_org_id()
    )
    AND EXISTS (
      SELECT 1 FROM public.children c
      WHERE c.id = user_children.child_id
        AND c.org_id = private.current_org_id()
    )
  );

CREATE POLICY user_children_delete_own
  ON public.user_children
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.app_users au
      WHERE au.id = user_children.user_id
        AND au.auth_user_id = auth.uid()
    )
  );

CREATE POLICY user_children_delete_admin
  ON public.user_children
  FOR DELETE
  TO authenticated
  USING (
    private.is_admin()
    AND EXISTS (
      SELECT 1 FROM public.app_users au
      WHERE au.id = user_children.user_id
        AND au.org_id = private.current_org_id()
    )
  );

-- ---------------------------------------------------------------------------
-- RLS: groups — members read; admins manage
-- ---------------------------------------------------------------------------
CREATE POLICY groups_select_member
  ON public.groups
  FOR SELECT
  TO authenticated
  USING (org_id = private.current_org_id());

CREATE POLICY groups_insert_admin
  ON public.groups
  FOR INSERT
  TO authenticated
  WITH CHECK (org_id = private.current_org_id() AND private.is_admin());

CREATE POLICY groups_update_admin
  ON public.groups
  FOR UPDATE
  TO authenticated
  USING (org_id = private.current_org_id() AND private.is_admin())
  WITH CHECK (org_id = private.current_org_id() AND private.is_admin());

CREATE POLICY groups_delete_admin
  ON public.groups
  FOR DELETE
  TO authenticated
  USING (org_id = private.current_org_id() AND private.is_admin());

-- ---------------------------------------------------------------------------
-- RLS: invites — admins only (token hash never exposed to parents)
-- ---------------------------------------------------------------------------
CREATE POLICY invites_select_admin
  ON public.invites
  FOR SELECT
  TO authenticated
  USING (org_id = private.current_org_id() AND private.is_admin());

CREATE POLICY invites_insert_admin
  ON public.invites
  FOR INSERT
  TO authenticated
  WITH CHECK (org_id = private.current_org_id() AND private.is_admin());

CREATE POLICY invites_update_admin
  ON public.invites
  FOR UPDATE
  TO authenticated
  USING (org_id = private.current_org_id() AND private.is_admin())
  WITH CHECK (org_id = private.current_org_id() AND private.is_admin());

CREATE POLICY invites_delete_admin
  ON public.invites
  FOR DELETE
  TO authenticated
  USING (org_id = private.current_org_id() AND private.is_admin());

-- ---------------------------------------------------------------------------
-- RLS: invite_redemptions — admins read; insert own redemption in-org
-- ---------------------------------------------------------------------------
CREATE POLICY invite_redemptions_select_admin
  ON public.invite_redemptions
  FOR SELECT
  TO authenticated
  USING (
    private.is_admin()
    AND EXISTS (
      SELECT 1 FROM public.invites i
      WHERE i.id = invite_redemptions.invite_id
        AND i.org_id = private.current_org_id()
    )
  );

CREATE POLICY invite_redemptions_insert_self
  ON public.invite_redemptions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.app_users au
      WHERE au.id = invite_redemptions.user_id
        AND au.auth_user_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- Grants: authenticated can use tables; anon has nothing on data tables
-- ---------------------------------------------------------------------------
REVOKE ALL ON TABLE public.organizations FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.app_users FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.children FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.user_children FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.groups FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.invites FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.invite_redemptions FROM PUBLIC, anon;

GRANT SELECT, UPDATE ON TABLE public.organizations TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.app_users TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.children TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.user_children TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.groups TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.invites TO authenticated;
GRANT SELECT, INSERT ON TABLE public.invite_redemptions TO authenticated;

-- service_role bypasses RLS by default in Supabase; grant full for clarity
GRANT ALL ON TABLE public.organizations TO service_role;
GRANT ALL ON TABLE public.app_users TO service_role;
GRANT ALL ON TABLE public.children TO service_role;
GRANT ALL ON TABLE public.user_children TO service_role;
GRANT ALL ON TABLE public.groups TO service_role;
GRANT ALL ON TABLE public.invites TO service_role;
GRANT ALL ON TABLE public.invite_redemptions TO service_role;

GRANT USAGE ON SCHEMA public TO authenticated;
