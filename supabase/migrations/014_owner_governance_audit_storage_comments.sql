-- ============================================================================
-- Migration 014: Permanent Owner Governance, 5-Slot Superadmin Hierarchy,
-- Owner-Only Complete Audit History, Song Cover Art Storage, & Threaded Comments
--
-- IMPORTANT:
--   - Additive, non-destructive migration built on top of 001-013.
--   - Wrapped in an explicit BEGIN ... COMMIT transaction for atomic execution.
--   - Execute manually in Supabase Dashboard -> SQL Editor.
--   - Permanent Owner is locked to the confirmed auth.users account for:
--     ashlonpcce@gmail.com
-- ============================================================================

BEGIN;

-- ============================================================================
-- PART 1: PERMANENT OWNER & 5-SLOT SUPERADMIN HIERARCHY
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.platform_owner (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
  owner_user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE RESTRICT,
  owner_auth_email TEXT NOT NULL CHECK (LOWER(owner_auth_email) = 'ashlonpcce@gmail.com'),
  locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.superadmin_slots (
  slot_number SMALLINT PRIMARY KEY CHECK (slot_number BETWEEN 1 AND 5),
  user_id UUID UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.superadmin_slots (slot_number, user_id)
VALUES (1, NULL), (2, NULL), (3, NULL), (4, NULL), (5, NULL)
ON CONFLICT (slot_number) DO NOTHING;

-- Allow 'owner' role inside user_roles alongside existing roles
DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.user_roles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_roles DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.user_roles
    ADD CONSTRAINT user_roles_role_check
    CHECK (role IN ('owner', 'super_admin', 'admin', 'moderator', 'creator'));
END $$;

-- Verify & bind permanent Owner account (ashlonpcce@gmail.com) strictly from auth.users
-- Preserves the Owner's existing 'super_admin' role and 'active' status while also granting 'owner'.
DO $$
DECLARE
  v_owner RECORD;
  v_slot SMALLINT := 1;
  v_extra RECORD;
BEGIN
  SELECT id, email, email_confirmed_at
  INTO v_owner
  FROM auth.users
  WHERE LOWER(email) = 'ashlonpcce@gmail.com'
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Migration 014 aborted: auth.users account for ashlonpcce@gmail.com not found.';
  END IF;

  IF v_owner.email_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'Migration 014 aborted: auth.users account for ashlonpcce@gmail.com is not email-confirmed.';
  END IF;

  UPDATE public.profiles
  SET account_status = 'active',
      suspended_reason = '',
      suspended_at = NULL,
      suspended_by = NULL
  WHERE id = v_owner.id;

  INSERT INTO public.platform_owner (id, owner_user_id, owner_auth_email)
  VALUES (TRUE, v_owner.id, LOWER(v_owner.email))
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role, granted_by)
  VALUES (v_owner.id, 'owner', v_owner.id)
  ON CONFLICT (user_id, role) DO NOTHING;

  -- Preserve Owner's existing 'super_admin' row in user_roles so protect_last_super_admin()
  -- is never bypassed or weakened during bootstrap; Owner remains strictly excluded from slots 1-5.

  -- Migrate any pre-existing non-owner super_admins into vacant slots 1..5 cleanly (idempotent)
  FOR v_extra IN
    SELECT ur.user_id, ur.granted_by, ur.created_at
    FROM public.user_roles ur
    WHERE ur.role = 'super_admin'
      AND ur.user_id <> v_owner.id
      AND NOT EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = ur.user_id)
    ORDER BY ur.created_at ASC
  LOOP
    WHILE v_slot <= 5 AND EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.slot_number = v_slot AND ss.user_id IS NOT NULL) LOOP
      v_slot := v_slot + 1;
    END LOOP;
    EXIT WHEN v_slot > 5;
    UPDATE public.superadmin_slots
    SET user_id = v_extra.user_id,
        assigned_by = COALESCE(v_extra.granted_by, v_owner.id),
        assigned_at = COALESCE(v_extra.created_at, NOW()),
        updated_at = NOW()
    WHERE slot_number = v_slot AND user_id IS NULL;
    v_slot := v_slot + 1;
  END LOOP;
END $$;

ALTER TABLE public.platform_owner ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.superadmin_slots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_owner FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.superadmin_slots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.superadmin_slots TO authenticated;

DROP POLICY IF EXISTS "Owner can view platform_owner" ON public.platform_owner;
DROP POLICY IF EXISTS "Owner reads platform_owner" ON public.platform_owner;
CREATE POLICY "Owner reads platform_owner" ON public.platform_owner
  FOR SELECT TO authenticated
  USING (owner_user_id = auth.uid());

DROP POLICY IF EXISTS "Admins view superadmin slots" ON public.superadmin_slots;
CREATE POLICY "Admins view superadmin slots" ON public.superadmin_slots
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.platform_owner po WHERE po.owner_user_id = auth.uid()
    )
    OR user_id = auth.uid()
  );

-- Immutability triggers on platform_owner (cannot delete, replace, or demote Owner)
CREATE OR REPLACE FUNCTION public.protect_platform_owner_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
BEGIN
  IF TG_OP = 'INSERT'
     AND session_user IN ('postgres', 'supabase_admin')
     AND auth.uid() IS NULL
     AND v_jwt_role = ''
     AND NOT EXISTS (SELECT 1 FROM public.platform_owner) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'The permanent platform Owner record cannot be modified, replaced, or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_platform_owner ON public.platform_owner;
CREATE TRIGGER trg_protect_platform_owner
  BEFORE INSERT OR UPDATE OR DELETE ON public.platform_owner
  FOR EACH ROW EXECUTE FUNCTION public.protect_platform_owner_row();

-- Enforce fixed 5 slots (1-5), exclude Owner, and verify live authenticated Owner authorization
-- directly (never trust any user-settable custom PostgreSQL GUC).
CREATE OR REPLACE FUNCTION public.protect_superadmin_slots_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Superadmin slots 1-5 are fixed and cannot be deleted.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  IF NEW.user_id IS NOT NULL AND NEW.user_id = v_owner_id THEN
    RAISE EXCEPTION 'The permanent Owner cannot be assigned to a superadmin slot.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT (session_user IN ('postgres', 'supabase_admin') AND auth.uid() IS NULL AND v_jwt_role = '') THEN
      RAISE EXCEPTION 'Additional superadmin slots beyond 1-5 cannot be created.';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT (
    public.is_platform_owner(auth.uid())
    OR (session_user IN ('postgres', 'supabase_admin') AND auth.uid() IS NULL AND v_jwt_role = '')
  ) THEN
    RAISE EXCEPTION 'Only the authenticated permanent Owner may modify superadmin slots.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_superadmin_slots ON public.superadmin_slots;
CREATE TRIGGER trg_protect_superadmin_slots
  BEFORE INSERT OR UPDATE OR DELETE ON public.superadmin_slots
  FOR EACH ROW EXECUTE FUNCTION public.protect_superadmin_slots_row();

-- Secure authority helpers (strictly bound to caller auth.uid() + live auth.users verification for Owner)
CREATE OR REPLACE FUNCTION public.is_platform_owner(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN uid IS NULL OR auth.uid() IS NULL OR uid <> auth.uid() THEN FALSE
    ELSE EXISTS (
      SELECT 1
      FROM public.platform_owner po
      JOIN public.profiles p ON p.id = po.owner_user_id
      JOIN auth.users au ON au.id = po.owner_user_id
      WHERE po.owner_user_id = auth.uid()
        AND LOWER(au.email) = 'ashlonpcce@gmail.com'
        AND au.email_confirmed_at IS NOT NULL
        AND p.account_status = 'active'
    )
  END;
$$;

-- Returns 0 for Owner, 1..5 for active Superadmin Slot 1..5, NULL otherwise
CREATE OR REPLACE FUNCTION public.get_caller_superadmin_slot()
RETURNS SMALLINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN public.is_platform_owner(auth.uid()) THEN 0::smallint
    ELSE (
      SELECT ss.slot_number
      FROM public.superadmin_slots ss
      JOIN public.profiles p ON p.id = ss.user_id
      WHERE ss.user_id = auth.uid()
        AND p.account_status = 'active'
      LIMIT 1
    )
  END;
$$;

-- Internal rank helper (callable by SECURITY DEFINER RPCs for rank comparison):
-- 0 = Owner, 1..5 = Superadmin Slot 1..5, 10 = Admin, 20 = Moderator, 100 = Regular User/Creator
CREATE OR REPLACE FUNCTION public.internal_user_authority_rank(target_uid UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN target_uid IS NULL THEN 999
    WHEN EXISTS (SELECT 1 FROM public.platform_owner po WHERE po.owner_user_id = target_uid) THEN 0
    WHEN EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = target_uid)
      THEN (SELECT ss.slot_number::int FROM public.superadmin_slots ss WHERE ss.user_id = target_uid LIMIT 1)
    WHEN EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = target_uid AND ur.role = 'admin') THEN 10
    WHEN EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = target_uid AND ur.role = 'moderator') THEN 20
    ELSE 100
  END;
$$;

REVOKE ALL ON FUNCTION public.internal_user_authority_rank(UUID) FROM PUBLIC, anon, authenticated;

-- Update existing helper functions so Owner + Slots 1..5 seamlessly satisfy superadmin/admin/moderator policies
CREATE OR REPLACE FUNCTION public.is_super_admin(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN uid IS NULL OR auth.uid() IS NULL OR uid <> auth.uid() THEN FALSE
    ELSE (
      public.is_platform_owner(auth.uid())
      OR EXISTS (
        SELECT 1
        FROM public.superadmin_slots ss
        JOIN public.profiles p ON p.id = ss.user_id
        WHERE ss.user_id = auth.uid()
          AND p.account_status = 'active'
      )
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_platform_admin(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN uid IS NULL OR auth.uid() IS NULL OR uid <> auth.uid() THEN FALSE
    ELSE (
      public.is_super_admin(auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.user_roles ur
        JOIN public.profiles p ON p.id = ur.user_id
        WHERE ur.user_id = auth.uid()
          AND ur.role = 'admin'
          AND p.account_status = 'active'
      )
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_platform_moderator(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN uid IS NULL OR auth.uid() IS NULL OR uid <> auth.uid() THEN FALSE
    ELSE (
      public.is_platform_admin(auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.user_roles ur
        JOIN public.profiles p ON p.id = ur.user_id
        WHERE ur.user_id = auth.uid()
          AND ur.role = 'moderator'
          AND p.account_status = 'active'
      )
    )
  END;
$$;

-- Never treat the permanent Owner as suspended
CREATE OR REPLACE FUNCTION public.is_user_suspended(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN uid IS NULL OR auth.uid() IS NULL OR uid <> auth.uid() THEN FALSE
    WHEN EXISTS (SELECT 1 FROM public.platform_owner po WHERE po.owner_user_id = auth.uid()) THEN FALSE
    ELSE COALESCE((SELECT p.account_status = 'suspended' FROM public.profiles p WHERE p.id = auth.uid()), FALSE)
  END;
$$;

REVOKE ALL ON FUNCTION public.is_platform_owner(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_owner(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.get_caller_superadmin_slot() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_caller_superadmin_slot() TO authenticated;
REVOKE ALL ON FUNCTION public.is_super_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_super_admin(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.is_platform_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_admin(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.is_platform_moderator(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_moderator(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.is_user_suspended(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_user_suspended(UUID) TO anon, authenticated;

-- Protect Owner ('owner' + 'super_admin' roles) & enforce authenticated Owner authority on super_admin rows
CREATE OR REPLACE FUNCTION public.protect_last_super_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
BEGIN
  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;

  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.user_id = v_owner_id AND OLD.role IN ('owner', 'super_admin') THEN
    IF TG_OP = 'DELETE' OR NEW.role <> OLD.role OR NEW.user_id <> OLD.user_id THEN
      RAISE EXCEPTION 'The permanent Owner roles cannot be removed, demoted, or transferred.';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.role = 'owner' AND NEW.user_id <> v_owner_id THEN
    RAISE EXCEPTION 'Only the designated permanent Owner may hold the owner role.';
  END IF;

  -- Strictly verify authenticated permanent Owner via auth.uid() (or non-JWT DBA migration session);
  -- never rely on any user-settable custom PostgreSQL GUC.
  IF (TG_OP = 'INSERT' AND NEW.role = 'super_admin')
     OR (TG_OP = 'UPDATE' AND (OLD.role = 'super_admin' OR NEW.role = 'super_admin'))
     OR (TG_OP = 'DELETE' AND OLD.role = 'super_admin') THEN
    IF NOT (
      public.is_platform_owner(auth.uid())
      OR (session_user IN ('postgres', 'supabase_admin') AND auth.uid() IS NULL AND v_jwt_role = '')
    ) THEN
      RAISE EXCEPTION 'Superadmin slot changes must be performed by the permanent Owner through governance RPCs.';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_last_super_admin ON public.user_roles;
CREATE TRIGGER trg_protect_last_super_admin
  BEFORE INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.protect_last_super_admin();

-- Tighten RLS on user_roles: superadmins CANNOT write user_roles directly;
-- superadmin appointments must go through owner_manage_superadmin_slot;
-- regular role writes for admin/moderator/creator go through rank-enforced admin_set_user_role RPC.
DROP POLICY IF EXISTS "Users view own roles or admins view roles" ON public.user_roles;
CREATE POLICY "Users view own roles or admins view roles"
  ON public.user_roles FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_platform_owner(auth.uid())
    OR (public.is_platform_admin(auth.uid()) AND role <> 'owner')
  );

DROP POLICY IF EXISTS "Only super admins grant roles" ON public.user_roles;
DROP POLICY IF EXISTS "Only owner inserts roles directly" ON public.user_roles;
CREATE POLICY "Only owner inserts roles directly"
  ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (
    public.is_platform_owner(auth.uid())
    AND role NOT IN ('owner', 'super_admin')
  );

DROP POLICY IF EXISTS "Only super admins update roles" ON public.user_roles;
DROP POLICY IF EXISTS "Only owner updates roles directly" ON public.user_roles;
CREATE POLICY "Only owner updates roles directly"
  ON public.user_roles FOR UPDATE TO authenticated
  USING (
    public.is_platform_owner(auth.uid())
    AND role NOT IN ('owner', 'super_admin')
  )
  WITH CHECK (
    public.is_platform_owner(auth.uid())
    AND role NOT IN ('owner', 'super_admin')
  );

DROP POLICY IF EXISTS "Only super admins revoke roles" ON public.user_roles;
DROP POLICY IF EXISTS "Only owner revokes roles directly" ON public.user_roles;
CREATE POLICY "Only owner revokes roles directly"
  ON public.user_roles FOR DELETE TO authenticated
  USING (
    public.is_platform_owner(auth.uid())
    AND role NOT IN ('owner', 'super_admin')
  );

-- Harden profile protection trigger so Owner & higher ranks cannot be modified on ANY column by lower ranks,
-- while allowing users to edit their own permitted profile fields normally.
CREATE OR REPLACE FUNCTION public.protect_profile_moderation_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
  v_owner_id UUID;
  v_caller_rank INT;
  v_target_rank INT;
BEGIN
  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;

  IF NEW.id = v_owner_id AND NEW.account_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'The permanent platform Owner account can never be suspended or deactivated.';
  END IF;

  IF current_user IN ('postgres', 'supabase_admin') OR jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF OLD.id IS DISTINCT FROM NEW.id THEN
    RAISE EXCEPTION 'Profile identity cannot be altered.';
  END IF;

  -- Protect authentication email from non-Owner edits across ALL users (prevents invitation/account hijacking)
  IF NEW.email IS DISTINCT FROM OLD.email AND NOT public.is_platform_owner(auth.uid()) THEN
    RAISE EXCEPTION 'Unauthorized modification of profile email.';
  END IF;

  -- Nobody except the Owner or higher-ranked active admin may edit another user's profile
  IF OLD.id <> auth.uid() THEN
    IF NOT public.is_platform_admin(auth.uid()) THEN
      RAISE EXCEPTION 'Users cannot modify another user''s profile.';
    END IF;
    v_caller_rank := public.internal_user_authority_rank(auth.uid());
    v_target_rank := public.internal_user_authority_rank(OLD.id);
    IF OLD.id = v_owner_id OR v_caller_rank >= v_target_rank THEN
      RAISE EXCEPTION 'Insufficient authority rank to modify this user''s profile.';
    END IF;
  END IF;

  -- Users (and non-admins) cannot self-alter moderation or suspension fields
  IF NOT public.is_platform_admin(auth.uid()) THEN
    IF NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.suspended_reason IS DISTINCT FROM OLD.suspended_reason
       OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
       OR NEW.suspended_by IS DISTINCT FROM OLD.suspended_by THEN
      RAISE EXCEPTION 'Unauthorized modification of protected account moderation fields.';
    END IF;
  END IF;

  IF NEW.account_status IS DISTINCT FROM OLD.account_status AND OLD.id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot suspend or alter your own moderation status.';
  END IF;

  IF NEW.username IS NULL AND OLD.username IS NOT NULL THEN
    NEW.username := OLD.username;
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================================
-- PART 2: OWNER-ONLY COMPLETE AUDIT HISTORY (SANITISED & IMMUTABLE)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.platform_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  guest_identifier TEXT NOT NULL DEFAULT '',
  actor_type TEXT NOT NULL CHECK (
    actor_type IN ('owner', 'superadmin', 'admin', 'moderator', 'creator', 'user', 'guest', 'system')
  ),
  action TEXT NOT NULL,
  entity_table TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  before_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  after_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_context TEXT NOT NULL DEFAULT 'database',
  status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'failure')),
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_audit_created ON public.platform_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_actor ON public.platform_audit_logs(actor_id, actor_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_entity ON public.platform_audit_logs(entity_table, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_action ON public.platform_audit_logs(action, created_at DESC);

ALTER TABLE public.platform_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.platform_audit_logs TO authenticated;

DROP POLICY IF EXISTS "Only permanent owner reads platform_audit_logs" ON public.platform_audit_logs;
CREATE POLICY "Only permanent owner reads platform_audit_logs"
  ON public.platform_audit_logs FOR SELECT TO authenticated
  USING (public.is_platform_owner(auth.uid()));

-- Block all updates/deletes on audit rows forever (even Owner cannot tamper with audit trail)
CREATE OR REPLACE FUNCTION public.prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Platform audit history is append-only and cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_platform_audit_logs ON public.platform_audit_logs;
CREATE TRIGGER trg_immutable_platform_audit_logs
  BEFORE UPDATE OR DELETE ON public.platform_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_mutation();

-- Strip PII, private contact links, credentials, and private writing/large snapshots from audit JSONB
CREATE OR REPLACE FUNCTION public.sanitize_audit_payload(
  payload JSONB,
  p_table_name TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  cleaned JSONB;
BEGIN
  IF payload IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;

  cleaned := payload
    - 'email'
    - 'owner_auth_email'
    - 'password'
    - 'password_hash'
    - 'token'
    - 'access_token'
    - 'refresh_token'
    - 'secret'
    - 'service_role_key'
    - 'jwt'
    - 'phone_number'
    - 'phone_country_code'
    - 'contact_email'
    - 'invited_email'
    - 'suspended_by'
    - 'notification_prefs'
    - 'linkedin_url'
    - 'website_url'
    - 'instagram_url'
    - 'youtube_url'
    - 'other_links'
    - 'signed_url'
    - 'signedUrl';

  -- Never persist private Bible notes, journals, bookmarks, highlights, or personal reflection text
  IF p_table_name IN (
    'bible_notes',
    'bible_journal_entries',
    'bible_bookmarks',
    'bible_highlights',
    'bible_verse_collections',
    'bible_verse_collection_items',
    'journal_categories'
  ) THEN
    cleaned := cleaned - 'body' - 'note_text' - 'note' - 'title' - 'description' - 'label' - 'tags';
  END IF;

  -- Strip large serialized JSON decks/snapshots/schedules to keep audit snapshots compact
  IF cleaned ? 'snapshot' THEN
    cleaned := (cleaned - 'snapshot') || jsonb_build_object('snapshot_redacted', TRUE);
  END IF;
  IF cleaned ? 'payload' AND pg_column_size(cleaned->'payload') > 2048 THEN
    cleaned := (cleaned - 'payload') || jsonb_build_object('payload_bytes', pg_column_size(cleaned->'payload'));
  END IF;
  IF cleaned ? 'content' AND pg_column_size(cleaned->'content') > 2048 THEN
    cleaned := (cleaned - 'content') || jsonb_build_object('content_bytes', pg_column_size(cleaned->'content'));
  END IF;
  IF cleaned ? 'chord_pro_text' AND pg_column_size(cleaned->'chord_pro_text') > 2048 THEN
    cleaned := (cleaned - 'chord_pro_text') || jsonb_build_object('chord_pro_bytes', pg_column_size(cleaned->'chord_pro_text'));
  END IF;

  RETURN cleaned;
END;
$$;

-- Determine caller actor type safely for audit logs
CREATE OR REPLACE FUNCTION public.resolve_audit_actor_type(p_actor_id UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_actor_id IS NULL THEN 'system'
    WHEN EXISTS (SELECT 1 FROM public.platform_owner po WHERE po.owner_user_id = p_actor_id) THEN 'owner'
    WHEN EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = p_actor_id) THEN 'superadmin'
    WHEN EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p_actor_id AND ur.role = 'admin') THEN 'admin'
    WHEN EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p_actor_id AND ur.role = 'moderator') THEN 'moderator'
    WHEN EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p_actor_id AND ur.role = 'creator') THEN 'creator'
    ELSE 'user'
  END;
$$;

REVOKE ALL ON FUNCTION public.sanitize_audit_payload(JSONB, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_audit_actor_type(UUID) FROM PUBLIC;

-- Generic audit trigger attached across all key tables (records DB-level mutations regardless of source)
CREATE OR REPLACE FUNCTION public.trg_capture_platform_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_actor_type TEXT;
  v_guest_id TEXT := '';
  v_entity_id TEXT := '';
  v_action TEXT;
  v_source TEXT := 'db_trigger';
  v_before JSONB := '{}'::jsonb;
  v_after JSONB := '{}'::jsonb;
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_after := public.sanitize_audit_payload(to_jsonb(NEW), TG_TABLE_NAME);
    v_entity_id := COALESCE(
      v_after->>'id',
      v_after->>'song_id',
      v_after->>'template_id',
      v_after->>'collection_id',
      v_after->>'key',
      v_after->>'slot_number',
      v_after->>'user_id',
      ''
    );
    v_action := TG_TABLE_NAME || '_created';
  ELSIF TG_OP = 'UPDATE' THEN
    v_before := public.sanitize_audit_payload(to_jsonb(OLD), TG_TABLE_NAME);
    v_after := public.sanitize_audit_payload(to_jsonb(NEW), TG_TABLE_NAME);
    IF v_before = v_after THEN
      RETURN NEW;
    END IF;
    v_entity_id := COALESCE(
      v_after->>'id',
      v_after->>'song_id',
      v_after->>'template_id',
      v_after->>'collection_id',
      v_after->>'key',
      v_after->>'slot_number',
      v_after->>'user_id',
      ''
    );
    v_action := TG_TABLE_NAME || '_updated';
  ELSE
    v_before := public.sanitize_audit_payload(to_jsonb(OLD), TG_TABLE_NAME);
    v_entity_id := COALESCE(
      v_before->>'id',
      v_before->>'song_id',
      v_before->>'template_id',
      v_before->>'collection_id',
      v_before->>'key',
      v_before->>'slot_number',
      v_before->>'user_id',
      ''
    );
    v_action := TG_TABLE_NAME || '_deleted';
  END IF;

  -- Accurate attribution when new user registers via handle_new_user trigger (auth.uid() is NULL)
  IF TG_TABLE_NAME = 'profiles' AND TG_OP = 'INSERT' AND v_actor_id IS NULL THEN
    v_actor_id := NEW.id;
    v_actor_type := 'user';
    v_source := 'user_registration';
  END IF;

  -- Accurate attribution for guest song suggestions
  IF TG_TABLE_NAME = 'song_edit_suggestions' THEN
    IF TG_OP = 'INSERT' AND NEW.submitter_type = 'guest' THEN
      v_actor_type := 'guest';
      v_guest_id := COALESCE(NEW.guest_identifier, 'guest');
      v_actor_id := NULL;
      v_source := 'guest_submission';
    ELSIF TG_OP = 'DELETE' AND OLD.submitter_type = 'guest' AND v_actor_id IS NULL THEN
      v_actor_type := 'guest';
      v_guest_id := COALESCE(OLD.guest_identifier, 'guest');
      v_source := 'guest_submission';
    END IF;
  END IF;

  -- Attribute trusted service-role activity_logs writes cleanly to responsible actor_id
  IF TG_TABLE_NAME = 'activity_logs' AND TG_OP = 'INSERT' AND v_actor_id IS NULL AND NEW.actor_id IS NOT NULL THEN
    IF current_user IN ('postgres', 'supabase_admin') OR v_jwt_role = 'service_role' THEN
      v_actor_id := NEW.actor_id;
      v_source := 'service_role_action';
    END IF;
  END IF;

  IF v_actor_type IS NULL THEN
    v_actor_type := public.resolve_audit_actor_type(v_actor_id);
  END IF;

  INSERT INTO public.platform_audit_logs (
    actor_id, guest_identifier, actor_type, action, entity_table, entity_id,
    before_data, after_data, source_context, status
  )
  VALUES (
    v_actor_id,
    v_guest_id,
    v_actor_type,
    v_action,
    TG_TABLE_NAME,
    v_entity_id,
    v_before,
    v_after,
    v_source,
    'success'
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl TEXT;
  audited_tables TEXT[] := ARRAY[
    'profiles',
    'user_roles',
    'superadmin_slots',
    'songs',
    'song_artists',
    'lyrics',
    'lyric_sections',
    'chords',
    'song_favourites',
    'song_edit_suggestions',
    'templates',
    'template_favourites',
    'template_copies',
    'christian_quotes',
    'content_likes',
    'content_votes',
    'content_reports',
    'comments',
    'platform_settings',
    'song_categories',
    'workspaces',
    'workspace_members',
    'ministries',
    'ministry_members',
    'workspace_folders',
    'media_assets',
    'user_fonts',
    'presentations',
    'presentation_slides',
    'slide_elements',
    'presentation_assets',
    'presentation_versions',
    'master_slide_templates',
    'presentation_animations',
    'background_assets',
    'collections',
    'collection_songs',
    'shared_links',
    'invitations',
    'activity_logs',
    'creator_contacts',
    'service_plans',
    'service_plan_items',
    'live_presentation_sessions',
    'bible_bookmarks',
    'bible_highlights',
    'bible_journal_entries',
    'bible_reading_progress',
    'bible_reading_history',
    'bible_verse_collections',
    'bible_verse_collection_items',
    'bible_notes',
    'journal_categories'
  ];
BEGIN
  FOREACH tbl IN ARRAY audited_tables LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I;', tbl, tbl);
      EXECUTE format(
        'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.trg_capture_platform_audit();',
        tbl, tbl
      );
    END IF;
  END LOOP;
END $$;

-- Supabase Storage Audit Trigger (captures bucket_id, path, owner, operation; never file binaries or signed URLs)
CREATE OR REPLACE FUNCTION public.trg_capture_storage_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id UUID;
  v_actor_type TEXT;
  v_bucket TEXT;
  v_path TEXT;
  v_entity_id TEXT;
  v_action TEXT;
  v_before JSONB := '{}'::jsonb;
  v_after JSONB := '{}'::jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_bucket := COALESCE(NEW.bucket_id, '');
    v_path := COALESCE(NEW.name, '');
    v_entity_id := COALESCE(NEW.id::text, v_bucket || '/' || v_path);
    v_actor_id := COALESCE(auth.uid(), NEW.owner);
    v_action := 'storage_object_uploaded';
    v_after := jsonb_build_object(
      'bucket_id', v_bucket,
      'object_path', v_path,
      'mimetype', COALESCE(NEW.metadata->>'mimetype', ''),
      'size_bytes', COALESCE(NEW.metadata->>'size', '')
    );
  ELSIF TG_OP = 'UPDATE' THEN
    v_bucket := COALESCE(NEW.bucket_id, '');
    v_path := COALESCE(NEW.name, '');
    v_entity_id := COALESCE(NEW.id::text, v_bucket || '/' || v_path);
    v_actor_id := COALESCE(auth.uid(), NEW.owner, OLD.owner);
    v_action := 'storage_object_replaced';
    v_before := jsonb_build_object(
      'bucket_id', COALESCE(OLD.bucket_id, ''),
      'object_path', COALESCE(OLD.name, ''),
      'mimetype', COALESCE(OLD.metadata->>'mimetype', '')
    );
    v_after := jsonb_build_object(
      'bucket_id', v_bucket,
      'object_path', v_path,
      'mimetype', COALESCE(NEW.metadata->>'mimetype', ''),
      'size_bytes', COALESCE(NEW.metadata->>'size', '')
    );
  ELSE
    v_bucket := COALESCE(OLD.bucket_id, '');
    v_path := COALESCE(OLD.name, '');
    v_entity_id := COALESCE(OLD.id::text, v_bucket || '/' || v_path);
    v_actor_id := COALESCE(auth.uid(), OLD.owner);
    v_action := 'storage_object_deleted';
    v_before := jsonb_build_object(
      'bucket_id', v_bucket,
      'object_path', v_path,
      'mimetype', COALESCE(OLD.metadata->>'mimetype', '')
    );
  END IF;

  v_actor_type := public.resolve_audit_actor_type(v_actor_id);

  INSERT INTO public.platform_audit_logs (
    actor_id, guest_identifier, actor_type, action, entity_table, entity_id,
    before_data, after_data, source_context, status
  )
  VALUES (
    v_actor_id,
    '',
    v_actor_type,
    v_action,
    'storage.objects',
    v_entity_id,
    v_before,
    v_after,
    'storage_trigger',
    'success'
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- Safe Storage Audit Installation & Hosted Supabase Fallback:
-- On hosted Supabase, storage.objects is managed and owned by `supabase_storage_admin`, so the SQL Editor
-- role (`postgres`) usually lacks table ownership to attach triggers on `storage.objects`.
-- Rather than crashing Migration 014 or silently skipping Storage auditing:
--   1. Inspect table ownership / superuser privilege before attempting CREATE TRIGGER on storage.objects.
--   2. If unsupported, record an explicit `storage_trigger_unavailable` event in Owner-only platform_audit_logs
--      and activate `public.record_storage_audit_event()` (verified server-side against storage.objects)
--      alongside public-table triggers on profiles, songs, media_assets, user_fonts, presentation_assets, and background_assets.
DO $$
DECLARE
  v_storage_owner TEXT := '';
  v_is_superuser BOOLEAN := FALSE;
BEGIN
  SELECT tableowner INTO v_storage_owner
  FROM pg_tables
  WHERE schemaname = 'storage' AND tablename = 'objects'
  LIMIT 1;

  SELECT COALESCE(rolsuper, FALSE) INTO v_is_superuser
  FROM pg_roles
  WHERE rolname = current_user
  LIMIT 1;

  IF v_is_superuser OR current_user = v_storage_owner THEN
    DROP TRIGGER IF EXISTS trg_audit_storage_objects ON storage.objects;
    CREATE TRIGGER trg_audit_storage_objects
      AFTER INSERT OR UPDATE OR DELETE ON storage.objects
      FOR EACH ROW EXECUTE FUNCTION public.trg_capture_storage_audit();
  ELSE
    RAISE WARNING 'Hosted Supabase limitation: current role "%" does not own storage.objects (owner: "%"). Activating public metadata triggers + verified record_storage_audit_event RPC fallback.', current_user, COALESCE(v_storage_owner, 'unknown');
    INSERT INTO public.platform_audit_logs (
      actor_id, guest_identifier, actor_type, action, entity_table, entity_id,
      before_data, after_data, source_context, status, error_message
    )
    VALUES (
      NULL,
      '',
      'system',
      'storage_trigger_unavailable',
      'storage.objects',
      'trg_audit_storage_objects',
      '{}'::jsonb,
      jsonb_build_object(
        'current_role', current_user,
        'storage_owner', COALESCE(v_storage_owner, 'unknown'),
        'fallback_active', TRUE
      ),
      'migration_014_storage_audit_check',
      'failure',
      'SQL Editor role lacks ownership on Supabase-managed storage.objects; public-table storage triggers + verified record_storage_audit_event RPC fallback active.'
    );
  END IF;
END $$;

-- Verified server-side Storage audit fallback RPC (used when storage.objects trigger cannot be attached in SQL Editor)
CREATE OR REPLACE FUNCTION public.record_storage_audit_event(
  p_bucket_id TEXT,
  p_object_path TEXT,
  p_operation TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_obj RECORD;
  v_is_admin BOOLEAN;
  v_authorized BOOLEAN := FALSE;
  v_parts TEXT[];
  v_action TEXT;
BEGIN
  -- Avoid duplicate audit rows if DB-level storage.objects trigger is already active
  IF EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'storage'
      AND c.relname = 'objects'
      AND t.tgname = 'trg_audit_storage_objects'
      AND NOT t.tgisinternal
  ) THEN
    RETURN;
  END IF;

  IF auth.uid() IS NULL OR public.is_user_suspended(auth.uid()) THEN
    RAISE EXCEPTION 'Active authenticated account required.';
  END IF;

  IF p_bucket_id NOT IN ('avatars', 'song-covers', 'media-assets', 'user-fonts') THEN
    RAISE EXCEPTION 'Invalid storage bucket: %', p_bucket_id;
  END IF;

  IF p_operation NOT IN ('upload', 'replace', 'delete') THEN
    RAISE EXCEPTION 'Invalid storage audit operation: %', p_operation;
  END IF;

  IF TRIM(COALESCE(p_object_path, '')) = '' OR LENGTH(p_object_path) > 500 THEN
    RAISE EXCEPTION 'Invalid storage object path.';
  END IF;

  v_is_admin := public.is_platform_admin(auth.uid());

  IF p_operation IN ('upload', 'replace') THEN
    SELECT id, owner, metadata INTO v_obj
    FROM storage.objects
    WHERE bucket_id = p_bucket_id AND name = p_object_path
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Verified storage object not found.';
    END IF;

    IF NOT (v_is_admin OR v_obj.owner = auth.uid()) THEN
      RAISE EXCEPTION 'Unauthorized storage object audit claim.';
    END IF;

    v_action := CASE WHEN p_operation = 'upload' THEN 'storage_object_uploaded' ELSE 'storage_object_replaced' END;

    INSERT INTO public.platform_audit_logs (
      actor_id, guest_identifier, actor_type, action, entity_table, entity_id,
      before_data, after_data, source_context, status
    )
    VALUES (
      auth.uid(),
      '',
      public.resolve_audit_actor_type(auth.uid()),
      v_action,
      'storage.objects',
      COALESCE(v_obj.id::text, p_bucket_id || '/' || p_object_path),
      '{}'::jsonb,
      jsonb_build_object(
        'bucket_id', p_bucket_id,
        'object_path', p_object_path,
        'mimetype', COALESCE(v_obj.metadata->>'mimetype', ''),
        'size_bytes', COALESCE(v_obj.metadata->>'size', '')
      ),
      'verified_storage_rpc',
      'success'
    );
  ELSE
    IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = p_bucket_id AND name = p_object_path) THEN
      RAISE EXCEPTION 'Storage object still exists; deletion not verified.';
    END IF;

    v_parts := storage.foldername(p_object_path);
    IF v_is_admin OR (v_parts[1] = auth.uid()::text) THEN
      v_authorized := TRUE;
    ELSIF p_bucket_id = 'media-assets'
          AND v_parts[1] = 'workspace'
          AND v_parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND public.is_workspace_member(v_parts[2]::uuid, ARRAY['owner', 'admin', 'editor']) THEN
      v_authorized := TRUE;
    END IF;

    IF NOT v_authorized THEN
      RAISE EXCEPTION 'Unauthorized storage deletion audit claim.';
    END IF;

    INSERT INTO public.platform_audit_logs (
      actor_id, guest_identifier, actor_type, action, entity_table, entity_id,
      before_data, after_data, source_context, status
    )
    VALUES (
      auth.uid(),
      '',
      public.resolve_audit_actor_type(auth.uid()),
      'storage_object_deleted',
      'storage.objects',
      p_bucket_id || '/' || p_object_path,
      jsonb_build_object('bucket_id', p_bucket_id, 'object_path', p_object_path),
      '{}'::jsonb,
      'verified_storage_rpc',
      'success'
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.record_storage_audit_event(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_storage_audit_event(TEXT, TEXT, TEXT) TO authenticated;

-- Owner-ONLY RPC for viewing and filtering complete platform audit history
CREATE OR REPLACE FUNCTION public.owner_list_audit_logs(
  p_limit INT DEFAULT 100,
  p_offset INT DEFAULT 0,
  p_actor_type TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL,
  p_entity_table TEXT DEFAULT NULL,
  p_action_query TEXT DEFAULT NULL,
  p_search TEXT DEFAULT NULL,
  p_from_ts TIMESTAMPTZ DEFAULT NULL,
  p_to_ts TIMESTAMPTZ DEFAULT NULL
)
RETURNS SETOF public.platform_audit_logs
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_platform_owner(auth.uid()) THEN
    RAISE EXCEPTION 'Only the permanent platform Owner can view complete platform audit history.';
  END IF;

  RETURN QUERY
  SELECT pal.*
  FROM public.platform_audit_logs pal
  WHERE (p_actor_type IS NULL OR p_actor_type = '' OR pal.actor_type = p_actor_type)
    AND (p_actor_id IS NULL OR pal.actor_id = p_actor_id)
    AND (p_entity_table IS NULL OR p_entity_table = '' OR pal.entity_table = p_entity_table)
    AND (p_action_query IS NULL OR p_action_query = '' OR pal.action ILIKE '%' || p_action_query || '%')
    AND (
      p_search IS NULL OR p_search = ''
      OR pal.action ILIKE '%' || p_search || '%'
      OR pal.entity_table ILIKE '%' || p_search || '%'
      OR pal.entity_id ILIKE '%' || p_search || '%'
      OR pal.guest_identifier ILIKE '%' || p_search || '%'
      OR pal.after_data::text ILIKE '%' || p_search || '%'
      OR pal.before_data::text ILIKE '%' || p_search || '%'
    )
    AND (p_from_ts IS NULL OR pal.created_at >= p_from_ts)
    AND (p_to_ts IS NULL OR pal.created_at <= p_to_ts)
  ORDER BY pal.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 300)
  OFFSET GREATEST(COALESCE(p_offset, 0), 0);
END;
$$;

REVOKE ALL ON FUNCTION public.owner_list_audit_logs(INT, INT, TEXT, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_list_audit_logs(INT, INT, TEXT, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

-- ============================================================================
-- PART 3: OWNER SLOT MANAGEMENT & HIERARCHY GOVERNANCE RPCS
-- ============================================================================

-- Owner-ONLY RPC to assign, vacate, promote, or demote Superadmin Slots 1..5
CREATE OR REPLACE FUNCTION public.owner_manage_superadmin_slot(
  p_slot_number SMALLINT,
  p_action TEXT, -- 'assign' | 'vacate' | 'move_up' | 'move_down'
  p_target_user_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
  v_prev_user UUID;
  v_swap_slot SMALLINT;
  v_other_user UUID;
  v_existing_slot SMALLINT;
BEGIN
  IF NOT public.is_platform_owner(auth.uid()) THEN
    RAISE EXCEPTION 'Only the permanent platform Owner may manage superadmin slots.';
  END IF;

  IF p_slot_number < 1 OR p_slot_number > 5 THEN
    RAISE EXCEPTION 'Superadmin slot number must be between 1 and 5.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));

  SELECT user_id INTO v_prev_user
  FROM public.superadmin_slots
  WHERE slot_number = p_slot_number
  FOR UPDATE;

  IF p_action = 'assign' THEN
    IF p_target_user_id IS NULL THEN
      RAISE EXCEPTION 'Target user ID is required to fill a superadmin slot.';
    END IF;
    IF p_target_user_id = v_owner_id THEN
      RAISE EXCEPTION 'The permanent Owner already holds highest platform authority outside slots 1-5.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id AND account_status = 'active') THEN
      RAISE EXCEPTION 'Target user must have an active profile.';
    END IF;

    -- Remove user from any other slot if already occupying one
    SELECT slot_number INTO v_existing_slot FROM public.superadmin_slots WHERE user_id = p_target_user_id;
    IF v_existing_slot IS NOT NULL AND v_existing_slot <> p_slot_number THEN
      UPDATE public.superadmin_slots
      SET user_id = NULL, assigned_by = NULL, assigned_at = NULL, updated_at = NOW()
      WHERE slot_number = v_existing_slot;
    END IF;

    -- Revoke old occupant's super_admin role if slot is being replaced
    IF v_prev_user IS NOT NULL AND v_prev_user <> p_target_user_id THEN
      DELETE FROM public.user_roles WHERE user_id = v_prev_user AND role = 'super_admin';
    END IF;

    UPDATE public.superadmin_slots
    SET user_id = p_target_user_id,
        assigned_by = auth.uid(),
        assigned_at = NOW(),
        updated_at = NOW()
    WHERE slot_number = p_slot_number;

    INSERT INTO public.user_roles (user_id, role, granted_by)
    VALUES (p_target_user_id, 'super_admin', auth.uid())
    ON CONFLICT (user_id, role) DO NOTHING;

  ELSIF p_action = 'vacate' THEN
    IF v_prev_user IS NOT NULL THEN
      DELETE FROM public.user_roles WHERE user_id = v_prev_user AND role = 'super_admin';
    END IF;
    UPDATE public.superadmin_slots
    SET user_id = NULL, assigned_by = NULL, assigned_at = NULL, updated_at = NOW()
    WHERE slot_number = p_slot_number;

  ELSIF p_action IN ('move_up', 'move_down') THEN
    IF v_prev_user IS NULL THEN
      RAISE EXCEPTION 'Cannot change rank of a vacant slot.';
    END IF;
    v_swap_slot := CASE WHEN p_action = 'move_up' THEN p_slot_number - 1 ELSE p_slot_number + 1 END;
    IF v_swap_slot < 1 OR v_swap_slot > 5 THEN
      RAISE EXCEPTION 'Slot % cannot move further %.', p_slot_number, p_action;
    END IF;

    SELECT user_id INTO v_other_user FROM public.superadmin_slots WHERE slot_number = v_swap_slot FOR UPDATE;

    -- Temporarily clear both slots to satisfy UNIQUE(user_id), then swap atomically
    UPDATE public.superadmin_slots
    SET user_id = NULL, updated_at = NOW()
    WHERE slot_number IN (p_slot_number, v_swap_slot);

    UPDATE public.superadmin_slots
    SET user_id = v_other_user, assigned_by = CASE WHEN v_other_user IS NOT NULL THEN auth.uid() ELSE NULL END,
        assigned_at = CASE WHEN v_other_user IS NOT NULL THEN NOW() ELSE NULL END, updated_at = NOW()
    WHERE slot_number = p_slot_number;

    UPDATE public.superadmin_slots
    SET user_id = v_prev_user, assigned_by = auth.uid(), assigned_at = NOW(), updated_at = NOW()
    WHERE slot_number = v_swap_slot;
  ELSE
    RAISE EXCEPTION 'Unsupported slot action: %', p_action;
  END IF;

  -- Record Owner-exclusive slot governance solely in Owner-only platform_audit_logs (never in admin-visible activity_logs)
  INSERT INTO public.platform_audit_logs (
    actor_id, guest_identifier, actor_type, action, entity_table, entity_id,
    before_data, after_data, source_context, status
  )
  VALUES (
    auth.uid(),
    '',
    'owner',
    'owner_slot_' || p_action,
    'superadmin_slots',
    p_slot_number::text,
    jsonb_build_object('previous_user_id', v_prev_user),
    jsonb_build_object('slot_number', p_slot_number, 'action', p_action, 'target_user_id', p_target_user_id),
    'owner_governance_rpc',
    'success'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.owner_manage_superadmin_slot(SMALLINT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_manage_superadmin_slot(SMALLINT, TEXT, UUID) TO authenticated;

-- Rank-enforced admin_set_user_role:
--   * 'owner' cannot be altered by anyone.
--   * 'super_admin' can ONLY be granted/revoked by the permanent Owner (auto-assigns first vacant slot 1..5).
--   * 'admin', 'moderator', 'creator' require super_admin/Owner AND caller rank must strictly outrank target rank!
CREATE OR REPLACE FUNCTION public.admin_set_user_role(
  p_target_user_id UUID,
  p_role TEXT,
  p_action TEXT -- 'grant' | 'revoke'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
  v_caller_rank INT;
  v_target_rank INT;
  v_vacant_slot SMALLINT;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Superadmin or Owner privileges required to manage roles.';
  END IF;

  IF p_role = 'owner' THEN
    RAISE EXCEPTION 'Permanent Owner status cannot be granted or revoked through role management.';
  END IF;

  IF p_role NOT IN ('super_admin', 'admin', 'moderator', 'creator') THEN
    RAISE EXCEPTION 'Invalid role: %', p_role;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  IF p_target_user_id = v_owner_id THEN
    RAISE EXCEPTION 'Nobody can modify roles on the permanent Owner account.';
  END IF;

  v_caller_rank := public.internal_user_authority_rank(auth.uid());
  v_target_rank := public.internal_user_authority_rank(p_target_user_id);

  IF p_role = 'super_admin' THEN
    IF NOT public.is_platform_owner(auth.uid()) THEN
      RAISE EXCEPTION 'Only the permanent platform Owner can appoint or remove additional superadmins.';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));

    IF p_action = 'grant' THEN
      IF EXISTS (SELECT 1 FROM public.superadmin_slots WHERE user_id = p_target_user_id) THEN
        RETURN;
      END IF;
      SELECT slot_number INTO v_vacant_slot
      FROM public.superadmin_slots
      WHERE user_id IS NULL
      ORDER BY slot_number ASC
      LIMIT 1;
      IF v_vacant_slot IS NULL THEN
        RAISE EXCEPTION 'All 5 superadmin slots are currently occupied. Vacate or replace a slot first.';
      END IF;
      PERFORM public.owner_manage_superadmin_slot(v_vacant_slot, 'assign', p_target_user_id);
      RETURN;
    ELSIF p_action = 'revoke' THEN
      SELECT slot_number INTO v_vacant_slot
      FROM public.superadmin_slots
      WHERE user_id = p_target_user_id
      LIMIT 1;
      IF v_vacant_slot IS NOT NULL THEN
        PERFORM public.owner_manage_superadmin_slot(v_vacant_slot, 'vacate', NULL);
      ELSE
        DELETE FROM public.user_roles WHERE user_id = p_target_user_id AND role = 'super_admin';
      END IF;
      RETURN;
    ELSE
      RAISE EXCEPTION 'Action must be grant or revoke.';
    END IF;
  END IF;

  -- Non-superadmin role changes: higher-ranked superadmin can only modify strictly lower authority users
  IF p_target_user_id <> auth.uid() AND v_caller_rank >= v_target_rank THEN
    RAISE EXCEPTION 'Insufficient rank: lower-ranked superadmins cannot modify higher or equal rank accounts.';
  END IF;
  IF p_target_user_id = auth.uid() AND v_caller_rank > 0 THEN
    RAISE EXCEPTION 'Superadmins cannot modify their own privileged role assignments.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));

  IF p_action = 'grant' THEN
    INSERT INTO public.user_roles (user_id, role, granted_by)
    VALUES (p_target_user_id, p_role, auth.uid())
    ON CONFLICT (user_id, role) DO NOTHING;
  ELSIF p_action = 'revoke' THEN
    DELETE FROM public.user_roles
    WHERE user_id = p_target_user_id AND role = p_role;
  ELSE
    RAISE EXCEPTION 'Action must be grant or revoke.';
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    auth.uid(),
    'admin_role_' || p_action,
    'user_role',
    p_target_user_id,
    'Role ' || p_role || ' ' || p_action || 'ed',
    jsonb_build_object('target_user_id', p_target_user_id, 'role', p_role, 'action', p_action)
  );
END;
$$;

-- Rank-enforced account suspension/restoration (Owner immutable, higher slots protected from lower slots)
CREATE OR REPLACE FUNCTION public.admin_set_account_status(
  p_target_user_id UUID,
  p_status TEXT,
  p_reason TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
  v_caller_rank INT;
  v_target_rank INT;
BEGIN
  IF NOT public.is_platform_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  IF p_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Invalid status: %', p_status;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  IF p_target_user_id = v_owner_id THEN
    RAISE EXCEPTION 'The permanent Owner account cannot be suspended or modified by anyone.';
  END IF;

  IF p_target_user_id = auth.uid() AND p_status = 'suspended' THEN
    RAISE EXCEPTION 'Administrators cannot suspend their own account.';
  END IF;

  v_caller_rank := public.internal_user_authority_rank(auth.uid());
  v_target_rank := public.internal_user_authority_rank(p_target_user_id);

  IF v_caller_rank >= v_target_rank THEN
    RAISE EXCEPTION 'Insufficient rank: cannot suspend or restore an account of equal or higher authority.';
  END IF;

  UPDATE public.profiles
  SET
    account_status = p_status,
    suspended_reason = CASE WHEN p_status = 'suspended' THEN COALESCE(p_reason, '') ELSE '' END,
    suspended_at = CASE WHEN p_status = 'suspended' THEN NOW() ELSE NULL END,
    suspended_by = CASE WHEN p_status = 'suspended' THEN auth.uid() ELSE NULL END
  WHERE id = p_target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target profile not found.';
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    auth.uid(),
    'admin_account_' || p_status,
    'profile',
    p_target_user_id,
    'Administrator set account status to ' || p_status,
    jsonb_build_object('target_user_id', p_target_user_id, 'status', p_status, 'reason', COALESCE(p_reason, ''))
  );

  INSERT INTO public.notifications (user_id, type, title, body, link_url, metadata)
  VALUES (
    p_target_user_id,
    'admin_action',
    CASE WHEN p_status = 'suspended' THEN 'Account Suspended' ELSE 'Account Restored' END,
    CASE WHEN p_status = 'suspended'
      THEN COALESCE(NULLIF(p_reason, ''), 'Your account was suspended by a platform administrator.')
      ELSE 'Your account access has been restored.'
    END,
    '/account',
    jsonb_build_object('status', p_status)
  );
END;
$$;

-- Owner-exclusive overview counts + regular admin overview compatibility
CREATE OR REPLACE FUNCTION public.owner_get_governance_overview()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_platform_owner(auth.uid()) THEN
    RAISE EXCEPTION 'Only the permanent Owner may access Owner governance metrics.';
  END IF;

  RETURN jsonb_build_object(
    'occupied_superadmin_slots', (SELECT COUNT(*) FROM public.superadmin_slots WHERE user_id IS NOT NULL),
    'vacant_superadmin_slots', (SELECT COUNT(*) FROM public.superadmin_slots WHERE user_id IS NULL),
    'total_audit_events', (SELECT COUNT(*) FROM public.platform_audit_logs),
    'guest_suggestions_count', (SELECT COUNT(*) FROM public.song_edit_suggestions WHERE submitter_type = 'guest'),
    'total_comments', (SELECT COUNT(*) FROM public.comments)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.owner_get_governance_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_get_governance_overview() TO authenticated;

-- ============================================================================
-- PART 4: SAFE GUEST SUGGESTION SUPPORT (NO PRIVATE DATA EXPOSURE)
-- ============================================================================

ALTER TABLE public.song_edit_suggestions
  ALTER COLUMN suggested_by DROP NOT NULL;

ALTER TABLE public.song_edit_suggestions
  ADD COLUMN IF NOT EXISTS guest_identifier TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS submitter_type TEXT NOT NULL DEFAULT 'user';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.song_edit_suggestions'::regclass
      AND conname = 'song_edit_suggestions_submitter_type_check'
  ) THEN
    ALTER TABLE public.song_edit_suggestions
      ADD CONSTRAINT song_edit_suggestions_submitter_type_check
      CHECK (submitter_type IN ('user', 'guest'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.trg_notify_on_new_suggestion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_song RECORD;
BEGIN
  SELECT id, title, slug, created_by INTO v_song
  FROM public.songs WHERE id = NEW.song_id;

  IF v_song.created_by IS NOT NULL AND (NEW.suggested_by IS NULL OR v_song.created_by <> NEW.suggested_by) THEN
    PERFORM public.send_user_notification(
      v_song.created_by,
      'song_suggestions',
      'song_suggestion',
      'New suggestion on "' || v_song.title || '"',
      NEW.summary,
      '/songs/' || COALESCE(NULLIF(v_song.slug, ''), v_song.id::text),
      jsonb_build_object('suggestion_id', NEW.id, 'song_id', NEW.song_id, 'category', NEW.suggestion_category, 'submitter_type', NEW.submitter_type)
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_guest_song_suggestion(
  p_song_id UUID,
  p_category TEXT,
  p_summary TEXT,
  p_proposed_value JSONB,
  p_explanation TEXT DEFAULT '',
  p_reference_url TEXT DEFAULT '',
  p_guest_identifier TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_song RECORD;
  v_sug_id UUID;
  v_clean_guest TEXT;
  v_recent_count INT;
  v_payload JSONB;
BEGIN
  IF p_song_id IS NULL THEN
    RAISE EXCEPTION 'Target song ID is required.';
  END IF;

  IF p_category NOT IN ('lyrics', 'chords', 'links', 'artist', 'metadata', 'title', 'category') THEN
    RAISE EXCEPTION 'Invalid suggestion category.';
  END IF;

  IF LENGTH(TRIM(COALESCE(p_summary, ''))) < 4 OR LENGTH(TRIM(p_summary)) > 240 THEN
    RAISE EXCEPTION 'Summary must be between 4 and 240 characters.';
  END IF;

  IF COALESCE(TRIM(p_reference_url), '') <> '' AND (
    LENGTH(TRIM(p_reference_url)) > 500 OR p_reference_url !~* '^https?://'
  ) THEN
    RAISE EXCEPTION 'Reference URL must be an https:// or http:// link (max 500 characters).';
  END IF;

  v_payload := COALESCE(p_proposed_value, '{}'::jsonb);
  IF pg_column_size(v_payload) > 32768 THEN
    RAISE EXCEPTION 'Proposed suggestion payload exceeds maximum 32 KB limit.';
  END IF;

  SELECT id, is_public, moderation_status INTO v_song
  FROM public.songs WHERE id = p_song_id;

  IF NOT FOUND OR NOT v_song.is_public OR v_song.moderation_status <> 'published' THEN
    RAISE EXCEPTION 'Target song is not accepting public suggestions.';
  END IF;

  -- Serialize concurrent guest submissions per song so rate limit cannot be bypassed
  PERFORM pg_advisory_xact_lock(hashtext('guest_suggestion:' || p_song_id::text));

  SELECT COUNT(*) INTO v_recent_count
  FROM public.song_edit_suggestions
  WHERE song_id = p_song_id
    AND submitter_type = 'guest'
    AND status = 'pending'
    AND created_at >= NOW() - INTERVAL '24 hours';

  IF v_recent_count >= 5 THEN
    RAISE EXCEPTION 'Guest suggestion limit reached for this song (max 5 pending per 24 hours).';
  END IF;

  v_clean_guest := COALESCE(
    NULLIF(LEFT(REGEXP_REPLACE(COALESCE(p_guest_identifier, ''), '[^a-zA-Z0-9_-]', '', 'g'), 40), ''),
    'guest-' || SUBSTR(REPLACE(gen_random_uuid()::text, '-', ''), 1, 8)
  );

  INSERT INTO public.song_edit_suggestions (
    song_id, suggested_by, submitter_type, guest_identifier,
    suggestion_category, summary, original_value, proposed_value, proposed_payload,
    explanation, reference_url, status
  )
  VALUES (
    p_song_id, NULL, 'guest', v_clean_guest,
    p_category, TRIM(p_summary), '{}'::jsonb, v_payload, v_payload,
    LEFT(TRIM(COALESCE(p_explanation, '')), 1000), TRIM(COALESCE(p_reference_url, '')), 'pending'
  )
  RETURNING id INTO v_sug_id;

  RETURN v_sug_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_guest_song_suggestion(UUID, TEXT, TEXT, JSONB, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_guest_song_suggestion(UUID, TEXT, TEXT, JSONB, TEXT, TEXT, TEXT) TO anon, authenticated;

-- ============================================================================
-- PART 5: SONG COVER IMAGES (STORAGE BUCKET + ATTRIBUTION + OWNERSHIP RLS)
-- ============================================================================

ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS cover_attribution TEXT NOT NULL DEFAULT '';

INSERT INTO storage.buckets (id, name, public)
VALUES ('song-covers', 'song-covers', true)
ON CONFLICT (id) DO NOTHING;

-- Object naming convention enforced strictly in RLS: <user_id>/<song_uuid>/<filename>
DROP POLICY IF EXISTS "Song covers are publicly readable" ON storage.objects;
CREATE POLICY "Song covers are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'song-covers');

DROP POLICY IF EXISTS "Creators or admins upload song covers" ON storage.objects;
CREATE POLICY "Creators or admins upload song covers"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'song-covers'
    AND NOT public.is_user_suspended(auth.uid())
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (
      public.is_platform_admin(auth.uid())
      OR (
        (storage.foldername(name))[1] = auth.uid()::text
        AND EXISTS (
          SELECT 1 FROM public.songs s
          WHERE s.id = ((storage.foldername(name))[2])::uuid
            AND s.created_by = auth.uid()
        )
      )
    )
  );

DROP POLICY IF EXISTS "Creators or admins update song covers" ON storage.objects;
CREATE POLICY "Creators or admins update song covers"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'song-covers'
    AND (
      public.is_platform_admin(auth.uid())
      OR (
        NOT public.is_user_suspended(auth.uid())
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND EXISTS (
          SELECT 1 FROM public.songs s
          WHERE s.id = ((storage.foldername(name))[2])::uuid
            AND s.created_by = auth.uid()
        )
      )
    )
  )
  WITH CHECK (
    bucket_id = 'song-covers'
    AND (
      public.is_platform_admin(auth.uid())
      OR (
        NOT public.is_user_suspended(auth.uid())
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND EXISTS (
          SELECT 1 FROM public.songs s
          WHERE s.id = ((storage.foldername(name))[2])::uuid
            AND s.created_by = auth.uid()
        )
      )
    )
  );

DROP POLICY IF EXISTS "Creators or admins delete song covers" ON storage.objects;
CREATE POLICY "Creators or admins delete song covers"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'song-covers'
    AND (
      public.is_platform_admin(auth.uid())
      OR (
        NOT public.is_user_suspended(auth.uid())
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND EXISTS (
          SELECT 1 FROM public.songs s
          WHERE s.id = ((storage.foldername(name))[2])::uuid
            AND s.created_by = auth.uid()
        )
      )
    )
  );

-- ============================================================================
-- PART 6: THREADED COMMENTS FOR SONGS, TEMPLATES, QUOTES & RESOURCES
-- ============================================================================

DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.comments'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%resource_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.comments DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.comments
    ADD CONSTRAINT comments_resource_type_check
    CHECK (resource_type IN ('presentation', 'song', 'template', 'quote', 'collection', 'workspace'));
END $$;

CREATE INDEX IF NOT EXISTS idx_comments_resource
  ON public.comments(resource_type, resource_id, created_at ASC);

DROP POLICY IF EXISTS "View comments on accessible resources" ON public.comments;
CREATE POLICY "View comments on accessible resources" ON public.comments
  FOR SELECT TO authenticated
  USING (
    public.is_platform_moderator(auth.uid())
    OR author_id = auth.uid()
    OR (resource_type = 'song' AND EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = comments.resource_id AND (
        s.created_by = auth.uid() OR (s.is_public = TRUE AND s.moderation_status = 'published')
        OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id))
      )
    ))
    OR (resource_type = 'template' AND EXISTS (
      SELECT 1 FROM public.templates t WHERE t.id = comments.resource_id AND (
        t.creator_id = auth.uid() OR (t.is_public = TRUE AND t.moderation_status = 'published')
      )
    ))
    OR (resource_type = 'quote' AND EXISTS (
      SELECT 1 FROM public.christian_quotes q WHERE q.id = comments.resource_id AND (q.is_public = TRUE OR q.created_by = auth.uid())
    ))
    OR (resource_type = 'presentation' AND public.can_access_presentation(resource_id, FALSE))
    OR (resource_type = 'workspace' AND public.is_workspace_member(resource_id))
    OR (resource_type = 'collection' AND EXISTS (
      SELECT 1 FROM public.collections c WHERE c.id = comments.resource_id AND (
        c.is_public = TRUE OR c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id))
      )
    ))
  );

DROP POLICY IF EXISTS "Authenticated users post comments" ON public.comments;
CREATE POLICY "Authenticated users post comments" ON public.comments
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND LENGTH(TRIM(body)) BETWEEN 1 AND 2000
    AND (
      parent_comment_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.comments p
        WHERE p.id = comments.parent_comment_id
          AND p.resource_type = comments.resource_type
          AND p.resource_id = comments.resource_id
      )
    )
    AND (
      (resource_type = 'song' AND EXISTS (
        SELECT 1 FROM public.songs s WHERE s.id = comments.resource_id AND (
          s.created_by = auth.uid() OR (s.is_public = TRUE AND s.moderation_status = 'published')
          OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id))
        )
      ))
      OR (resource_type = 'template' AND EXISTS (
        SELECT 1 FROM public.templates t WHERE t.id = comments.resource_id AND (
          t.creator_id = auth.uid() OR (t.is_public = TRUE AND t.moderation_status = 'published')
        )
      ))
      OR (resource_type = 'quote' AND EXISTS (
        SELECT 1 FROM public.christian_quotes q WHERE q.id = comments.resource_id AND (q.is_public = TRUE OR q.created_by = auth.uid())
      ))
      OR (resource_type = 'presentation' AND public.can_access_presentation(resource_id, FALSE))
      OR (resource_type = 'workspace' AND public.is_workspace_member(resource_id))
      OR (resource_type = 'collection' AND EXISTS (
        SELECT 1 FROM public.collections c WHERE c.id = comments.resource_id AND (
          c.is_public = TRUE OR c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id))
        )
      ))
    )
  );

DROP POLICY IF EXISTS "Authors or moderators delete comments" ON public.comments;
CREATE POLICY "Authors or moderators delete comments" ON public.comments
  FOR DELETE TO authenticated
  USING (
    public.is_platform_moderator(auth.uid())
    OR (author_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  );

-- Enforce comment identity, resource target, and parent thread immutability on UPDATE
CREATE OR REPLACE FUNCTION public.protect_comment_immutable_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.author_id IS DISTINCT FROM OLD.author_id
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
     OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
     OR NEW.parent_comment_id IS DISTINCT FROM OLD.parent_comment_id THEN
    RAISE EXCEPTION 'Comment author, target resource, and parent thread cannot be modified.';
  END IF;

  IF LENGTH(TRIM(COALESCE(NEW.body, ''))) < 1 OR LENGTH(TRIM(NEW.body)) > 2000 THEN
    RAISE EXCEPTION 'Comment body must be between 1 and 2000 characters.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_comment_immutability ON public.comments;
CREATE TRIGGER trg_protect_comment_immutability
  BEFORE UPDATE ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.protect_comment_immutable_fields();

COMMIT;
