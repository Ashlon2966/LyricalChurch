-- ============================================================================
-- Migration 024 (UNAPPLIED LOCAL DRAFT FOR REVIEW):
-- Phase 3 — Dynamic Admin/Superadmin Capacities, Public Owner Contact RPC &
-- Immutable-UUID Owner Email Verification Sync
-- DO NOT EXECUTE WITHOUT EXPLICIT REVIEW & APPROVAL.
-- Preserves all Phase 1–2 functionality, Owner protection, and RLS boundaries.
-- ============================================================================

BEGIN;

-- 1. Public anonymous-safe governance summary RPC for /contact
--    Reads live Owner identity strictly by immutable platform_owner.owner_user_id UUID
--    so /contact always stays in sync with Profile Settings even for logged-out visitors.
CREATE OR REPLACE FUNCTION public.get_public_contact_governance()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner RECORD;
  v_config JSONB := '{}'::jsonb;
  v_slots JSONB := '[]'::jsonb;
  v_admins JSONB := '[]'::jsonb;
BEGIN
  SELECT
    p.id,
    p.username,
    p.display_name,
    p.avatar_url,
    p.role_title,
    p.church_name,
    p.bio,
    p.is_public,
    p.account_status
  INTO v_owner
  FROM public.platform_owner po
  JOIN public.profiles p ON p.id = po.owner_user_id
  LIMIT 1;

  SELECT value INTO v_config
  FROM public.platform_settings
  WHERE key = 'contact_page_config'
    AND is_public = TRUE
  LIMIT 1;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'slot_number', ss.slot_number,
        'user_id', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN ss.user_id ELSE NULL END,
        'display_name', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN p.display_name ELSE 'Assigned Steward' END,
        'username', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.username, '') ELSE '' END,
        'avatar_url', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.avatar_url, '') ELSE '' END,
        'role_title', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.role_title, '') ELSE '' END,
        'church_name', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.church_name, '') ELSE '' END,
        'bio', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.bio, '') ELSE '' END,
        'occupied', ss.user_id IS NOT NULL
      )
      ORDER BY ss.slot_number
    ),
    '[]'::jsonb
  ) INTO v_slots
  FROM public.superadmin_slots ss
  LEFT JOIN public.profiles p ON p.id = ss.user_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', ur.user_id,
        'role', ur.role,
        'display_name', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN p.display_name ELSE 'Ministry Admin' END,
        'username', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.username, '') ELSE '' END,
        'avatar_url', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.avatar_url, '') ELSE '' END,
        'role_title', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.role_title, '') ELSE '' END,
        'church_name', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.church_name, '') ELSE '' END,
        'bio', CASE WHEN p.is_public = TRUE AND p.account_status = 'active' THEN COALESCE(p.bio, '') ELSE '' END
      )
      ORDER BY ur.created_at
    ),
    '[]'::jsonb
  ) INTO v_admins
  FROM public.user_roles ur
  JOIN public.profiles p ON p.id = ur.user_id
  WHERE ur.role IN ('admin', 'moderator')
    AND p.account_status = 'active';

  RETURN jsonb_build_object(
    'contact_config', COALESCE(v_config, '{}'::jsonb),
    'owner', CASE WHEN v_owner.id IS NOT NULL AND v_owner.account_status = 'active' THEN jsonb_build_object(
      'id', v_owner.id,
      'username', CASE WHEN v_owner.is_public THEN COALESCE(v_owner.username, '') ELSE '' END,
      'display_name', v_owner.display_name,
      'avatar_url', COALESCE(v_owner.avatar_url, ''),
      'role_title', COALESCE(v_owner.role_title, ''),
      'church_name', COALESCE(v_owner.church_name, ''),
      'bio', CASE WHEN v_owner.is_public THEN COALESCE(v_owner.bio, '') ELSE '' END
    ) ELSE NULL END,
    'superadmin_slots', v_slots,
    'admins', v_admins
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_contact_governance() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_contact_governance() TO anon, authenticated;
ALTER FUNCTION public.get_public_contact_governance() OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.get_public_owner_profile()
RETURNS TABLE (
  id UUID,
  username TEXT,
  display_name TEXT,
  avatar_url TEXT,
  church_name TEXT,
  role_title TEXT,
  bio TEXT,
  country_region TEXT,
  ministry_interests TEXT[],
  is_public BOOLEAN,
  share_bible_progress BOOLEAN,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p.id,
    COALESCE(NULLIF(TRIM(p.username), ''), 'ashlon-braganca')::text AS username,
    p.display_name,
    COALESCE(p.avatar_url, ''),
    COALESCE(p.church_name, ''),
    COALESCE(p.role_title, 'Founder & Permanent Platform Owner'),
    COALESCE(p.bio, ''),
    COALESCE(p.country_region, ''),
    COALESCE(p.ministry_interests, '{}'::text[]),
    TRUE AS is_public,
    COALESCE(p.share_bible_progress, FALSE),
    p.created_at
  FROM public.platform_owner po
  JOIN public.profiles p ON p.id = po.owner_user_id
  WHERE p.account_status = 'active'
  LIMIT 1;
$$;
ALTER FUNCTION public.get_public_owner_profile() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_public_owner_profile() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_owner_profile() TO anon, authenticated;

-- 2. Sync verified Auth email changes into public.profiles (and platform_owner.owner_auth_email
--    while keeping owner_user_id strictly immutable)
DO $$
BEGIN
  ALTER TABLE public.platform_owner
    DROP CONSTRAINT IF EXISTS platform_owner_owner_auth_email_check;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

CREATE OR REPLACE FUNCTION public.handle_user_email_verified()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email
     AND NEW.email_confirmed_at IS NOT NULL
     AND COALESCE(TRIM(NEW.email), '') <> '' THEN
    UPDATE public.profiles
    SET email = NEW.email,
        updated_at = NOW()
    WHERE id = NEW.id;

    UPDATE public.platform_owner
    SET owner_auth_email = NEW.email
    WHERE owner_user_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_user_email_verified() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.handle_user_email_verified() OWNER TO postgres;

DROP TRIGGER IF EXISTS on_auth_user_email_updated ON auth.users;
CREATE TRIGGER on_auth_user_email_updated
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_user_email_verified();

-- 3. Make protect_platform_owner_row() SECURITY INVOKER so `current_user = 'postgres'` cannot be forged
--    and verified Auth email updates from handle_user_email_verified() sync cleanly with immutable owner_user_id.
CREATE OR REPLACE FUNCTION public.protect_platform_owner_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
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

  IF TG_OP = 'UPDATE'
     AND NEW.id = OLD.id
     AND NEW.owner_user_id = OLD.owner_user_id
     AND NEW.locked_at = OLD.locked_at
     AND current_user = 'postgres'
     AND OLD.owner_auth_email IS DISTINCT FROM NEW.owner_auth_email THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'The permanent platform Owner record cannot be modified, replaced, or deleted.';
END;
$$;
ALTER FUNCTION public.protect_platform_owner_row() OWNER TO postgres;

-- 3b. Bind is_platform_owner to immutable owner_user_id + confirmed email matching platform_owner.owner_auth_email,
--     and keep Admin (100) / Moderator (200) ranks strictly below dynamic Superadmin slots (1..20).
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
        AND LOWER(au.email) = LOWER(po.owner_auth_email)
        AND au.email_confirmed_at IS NOT NULL
        AND p.account_status = 'active'
    )
  END;
$$;
ALTER FUNCTION public.is_platform_owner(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_platform_owner(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_platform_owner(UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.internal_user_authority_rank(target_uid UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN target_uid IS NULL THEN 9999
    WHEN EXISTS (SELECT 1 FROM public.platform_owner po WHERE po.owner_user_id = target_uid) THEN 0
    WHEN EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = target_uid)
      THEN (SELECT ss.slot_number::int FROM public.superadmin_slots ss WHERE ss.user_id = target_uid LIMIT 1)
    WHEN EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = target_uid AND ur.role = 'admin') THEN 100
    WHEN EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = target_uid AND ur.role = 'moderator') THEN 200
    ELSE 1000
  END;
$$;
ALTER FUNCTION public.internal_user_authority_rank(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.internal_user_authority_rank(UUID) FROM PUBLIC, anon, authenticated;

-- 4. Relax fixed 1..5 slot limit on superadmin_slots so Owner can scale capacity dynamically (1..20)
DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.superadmin_slots'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%slot_number%'
  LOOP
    EXECUTE format('ALTER TABLE public.superadmin_slots DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.superadmin_slots
    ADD CONSTRAINT superadmin_slots_slot_number_check CHECK (slot_number BETWEEN 1 AND 20);
END $$;

CREATE OR REPLACE FUNCTION public.protect_superadmin_slots_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
  v_trusted_db BOOLEAN := (session_user IN ('postgres', 'supabase_admin') AND auth.uid() IS NULL AND v_jwt_role = '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.user_id IS NOT NULL OR NOT (public.is_platform_owner(auth.uid()) OR v_trusted_db) THEN
      RAISE EXCEPTION 'Occupied or unauthorized superadmin slots cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  IF NEW.user_id IS NOT NULL AND NEW.user_id = v_owner_id THEN
    RAISE EXCEPTION 'The permanent Owner cannot be assigned to a superadmin slot.';
  END IF;

  IF NOT (public.is_platform_owner(auth.uid()) OR v_trusted_db) THEN
    RAISE EXCEPTION 'Superadmin slot changes must be performed by the permanent Owner.';
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.protect_superadmin_slots_row() OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.owner_set_superadmin_capacity(p_next_capacity SMALLINT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_highest_occupied INT := 0;
  v_cur INT;
BEGIN
  IF NOT public.is_platform_owner(auth.uid()) THEN
    RAISE EXCEPTION 'Only the permanent platform Owner may resize Superadmin slot capacity.';
  END IF;
  IF p_next_capacity < 1 OR p_next_capacity > 20 THEN
    RAISE EXCEPTION 'Superadmin capacity must be between 1 and 20.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));
  SELECT COALESCE(MAX(slot_number), 0) INTO v_highest_occupied
  FROM public.superadmin_slots
  WHERE user_id IS NOT NULL;

  IF p_next_capacity < v_highest_occupied THEN
    RAISE EXCEPTION 'Cannot reduce capacity below occupied slot #%: vacate affected slot first.', v_highest_occupied;
  END IF;

  FOR v_cur IN 1..p_next_capacity LOOP
    INSERT INTO public.superadmin_slots (slot_number, user_id)
    VALUES (v_cur, NULL)
    ON CONFLICT (slot_number) DO NOTHING;
  END LOOP;

  DELETE FROM public.superadmin_slots
  WHERE slot_number > p_next_capacity AND user_id IS NULL;

  RETURN p_next_capacity;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_set_superadmin_capacity(SMALLINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_set_superadmin_capacity(SMALLINT) TO authenticated;
ALTER FUNCTION public.owner_set_superadmin_capacity(SMALLINT) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.owner_manage_superadmin_slot(
  p_slot_number SMALLINT,
  p_action TEXT,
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
  v_max_slot SMALLINT := 5;
BEGIN
  IF NOT public.is_platform_owner(auth.uid()) THEN
    RAISE EXCEPTION 'Only the permanent platform Owner may manage superadmin slots.';
  END IF;

  SELECT COALESCE(MAX(slot_number), 5)::SMALLINT INTO v_max_slot FROM public.superadmin_slots;
  IF p_slot_number < 1 OR p_slot_number > v_max_slot THEN
    RAISE EXCEPTION 'Superadmin slot number must be between 1 and %.', v_max_slot;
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
      RAISE EXCEPTION 'The permanent Owner already holds highest platform authority outside slots.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id AND account_status = 'active') THEN
      RAISE EXCEPTION 'Target user must have an active profile.';
    END IF;

    SELECT slot_number INTO v_existing_slot FROM public.superadmin_slots WHERE user_id = p_target_user_id;
    IF v_existing_slot IS NOT NULL AND v_existing_slot <> p_slot_number THEN
      UPDATE public.superadmin_slots
      SET user_id = NULL, assigned_by = NULL, assigned_at = NULL, updated_at = NOW()
      WHERE slot_number = v_existing_slot;
    END IF;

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
    IF v_swap_slot < 1 OR v_swap_slot > v_max_slot THEN
      RAISE EXCEPTION 'Slot % cannot move further %.', p_slot_number, p_action;
    END IF;

    SELECT user_id INTO v_other_user FROM public.superadmin_slots WHERE slot_number = v_swap_slot FOR UPDATE;

    UPDATE public.superadmin_slots
    SET user_id = v_other_user, assigned_by = CASE WHEN v_other_user IS NOT NULL THEN auth.uid() ELSE NULL END,
        assigned_at = CASE WHEN v_other_user IS NOT NULL THEN NOW() ELSE NULL END, updated_at = NOW()
    WHERE slot_number = p_slot_number;

    UPDATE public.superadmin_slots
    SET user_id = v_prev_user, assigned_by = auth.uid(), assigned_at = NOW(), updated_at = NOW()
    WHERE slot_number = v_swap_slot;
  ELSE
    RAISE EXCEPTION 'Invalid slot management action: %', p_action;
  END IF;
END;
$$;
ALTER FUNCTION public.owner_manage_superadmin_slot(SMALLINT, TEXT, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.owner_manage_superadmin_slot(SMALLINT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_manage_superadmin_slot(SMALLINT, TEXT, UUID) TO authenticated;

COMMIT;
