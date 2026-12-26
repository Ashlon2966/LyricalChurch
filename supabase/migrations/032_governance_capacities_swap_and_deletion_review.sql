-- ============================================================================
-- Migration 032 (FORWARD-ONLY LOCAL DRAFT — AWAITING APPROVAL BEFORE EXECUTION):
-- 1. Role Capacities (Superadmin 1-10, Admin 1-20) & Zero-Active Support
-- 2. Slot Swap 23505 Collision Fix & Automatic Slot Compaction / Rearrangement
-- 3. Superadmin Slot-Rank Hierarchy Parity Across Templates & Song Versions (028/029)
-- 4. Close Direct Permanent-Delete Loopholes for Ordinary Admins (Templates/Quotes/Testimonies/Versions)
-- 5. Storage Policy Alignment (`contact`/`seats` & `branding`) + 030 Song Audit/Actor Hardening
-- 6. Cross-Module Permanent Deletion Review Workflow (`deletion_requests` + RPCs)
-- Never modifies migrations 001-030.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Enforce Configurable Role Capacities: Superadmin (1-10), Admin (1-20)
--    Supports 1 Owner + 0 active Superadmins + 0 active Admins cleanly.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  c_name TEXT;
  v_occupied_above_10 INT := 0;
BEGIN
  SELECT COUNT(*) INTO v_occupied_above_10
  FROM public.superadmin_slots
  WHERE slot_number > 10 AND user_id IS NOT NULL;

  IF v_occupied_above_10 > 0 THEN
    RAISE EXCEPTION 'Cannot enforce Superadmin slot cap (1-10): % occupied slot(s) exist above slot 10. Vacate them first.', v_occupied_above_10;
  END IF;

  DELETE FROM public.superadmin_slots
  WHERE slot_number > 10 AND user_id IS NULL;

  FOR c_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.superadmin_slots'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%slot_number%'
  LOOP
    EXECUTE format('ALTER TABLE public.superadmin_slots DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.superadmin_slots
    ADD CONSTRAINT superadmin_slots_slot_number_check CHECK (slot_number BETWEEN 1 AND 10);
END $$;

INSERT INTO public.platform_settings (key, value, description, is_public)
VALUES (
  'admin_role_capacity',
  jsonb_build_object('capacity', 10, 'min', 1, 'max', 20),
  'Owner-configured maximum Admin & Steward role capacity (1-20)',
  FALSE
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.owner_set_superadmin_capacity(p_next_capacity SMALLINT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_highest_occupied INT := 0;
  v_cur INT;
  v_contact JSONB;
BEGIN
  IF NOT public.is_platform_owner(auth.uid()) THEN
    RAISE EXCEPTION 'Only the permanent platform Owner may resize Superadmin slot capacity.';
  END IF;
  IF p_next_capacity < 1 OR p_next_capacity > 10 THEN
    RAISE EXCEPTION 'Superadmin capacity must be between 1 and 10.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));
  SELECT COALESCE(MAX(slot_number), 0) INTO v_highest_occupied
  FROM public.superadmin_slots
  WHERE user_id IS NOT NULL;

  IF p_next_capacity < v_highest_occupied THEN
    RAISE EXCEPTION 'Cannot reduce Superadmin capacity below occupied slot #%: vacate or compact affected slot first.', v_highest_occupied;
  END IF;

  FOR v_cur IN 1..p_next_capacity LOOP
    INSERT INTO public.superadmin_slots (slot_number, user_id)
    VALUES (v_cur, NULL)
    ON CONFLICT (slot_number) DO NOTHING;
  END LOOP;

  DELETE FROM public.superadmin_slots
  WHERE slot_number > p_next_capacity AND user_id IS NULL;

  SELECT value INTO v_contact FROM public.platform_settings WHERE key = 'contact_page_config' LIMIT 1;
  IF jsonb_typeof(v_contact) = 'object' THEN
    UPDATE public.platform_settings
    SET value = v_contact || jsonb_build_object('superadminCapacity', p_next_capacity),
        updated_by = auth.uid(),
        updated_at = NOW()
    WHERE key = 'contact_page_config';
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
  VALUES (
    auth.uid(),
    'owner_set_superadmin_capacity',
    'governance',
    format('Set Superadmin slot capacity to %s (max 10)', p_next_capacity),
    jsonb_build_object('superadmin_capacity', p_next_capacity)
  );

  RETURN p_next_capacity;
END;
$$;
ALTER FUNCTION public.owner_set_superadmin_capacity(SMALLINT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.owner_set_superadmin_capacity(SMALLINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_set_superadmin_capacity(SMALLINT) TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_set_admin_capacity(p_next_capacity SMALLINT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_occupied_admins INT := 0;
  v_contact JSONB;
BEGIN
  IF NOT public.is_platform_owner(v_uid) THEN
    RAISE EXCEPTION 'Only the permanent platform Owner may resize Admin capacity.';
  END IF;
  IF p_next_capacity < 1 OR p_next_capacity > 20 THEN
    RAISE EXCEPTION 'Admin capacity must be between 1 and 20.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));

  SELECT COUNT(*) INTO v_occupied_admins
  FROM public.user_roles ur
  WHERE ur.role IN ('admin', 'moderator');

  IF p_next_capacity < v_occupied_admins THEN
    RAISE EXCEPTION 'Cannot reduce Admin capacity to % while % Admin/Moderator account(s) are occupied. Revoke or reassign first.', p_next_capacity, v_occupied_admins;
  END IF;

  INSERT INTO public.platform_settings (key, value, description, is_public, updated_by)
  VALUES (
    'admin_role_capacity',
    jsonb_build_object('capacity', p_next_capacity, 'min', 1, 'max', 20),
    'Owner-configured maximum Admin & Steward role capacity (1-20)',
    FALSE,
    v_uid
  )
  ON CONFLICT (key) DO UPDATE
  SET value = jsonb_build_object('capacity', p_next_capacity, 'min', 1, 'max', 20),
      updated_by = v_uid,
      updated_at = NOW();

  SELECT value INTO v_contact FROM public.platform_settings WHERE key = 'contact_page_config' LIMIT 1;
  IF jsonb_typeof(v_contact) = 'object' THEN
    UPDATE public.platform_settings
    SET value = v_contact || jsonb_build_object('adminCapacity', p_next_capacity),
        updated_by = v_uid,
        updated_at = NOW()
    WHERE key = 'contact_page_config';
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
  VALUES (
    v_uid,
    'owner_set_admin_capacity',
    'governance',
    format('Set Admin capacity to %s (max 20)', p_next_capacity),
    jsonb_build_object('admin_capacity', p_next_capacity)
  );

  RETURN p_next_capacity;
END;
$$;
ALTER FUNCTION public.owner_set_admin_capacity(SMALLINT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.owner_set_admin_capacity(SMALLINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_set_admin_capacity(SMALLINT) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_platform_role_capacities()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_super_cap INT := 5;
  v_super_occ INT := 0;
  v_admin_cap INT := 10;
  v_admin_occ INT := 0;
  v_raw JSONB;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin(v_uid) THEN
    RAISE EXCEPTION 'Platform administrator privileges required.';
  END IF;

  SELECT LEAST(10, GREATEST(1, COALESCE(MAX(slot_number), 5)))::INT,
         COUNT(*) FILTER (WHERE user_id IS NOT NULL)::INT
  INTO v_super_cap, v_super_occ
  FROM public.superadmin_slots;

  SELECT value INTO v_raw FROM public.platform_settings WHERE key = 'admin_role_capacity' LIMIT 1;
  IF jsonb_typeof(v_raw) = 'object' AND (v_raw->>'capacity') ~ '^[0-9]+$' THEN
    v_admin_cap := LEAST(20, GREATEST(1, (v_raw->>'capacity')::INT));
  END IF;

  SELECT COUNT(*)::INT INTO v_admin_occ
  FROM public.user_roles ur
  WHERE ur.role IN ('admin', 'moderator');

  RETURN jsonb_build_object(
    'superadmin_capacity', v_super_cap,
    'superadmin_occupied', v_super_occ,
    'superadmin_min', 1,
    'superadmin_max', 10,
    'admin_capacity', GREATEST(v_admin_cap, v_admin_occ),
    'admin_occupied', v_admin_occ,
    'admin_min', 1,
    'admin_max', 20
  );
END;
$$;
ALTER FUNCTION public.get_platform_role_capacities() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_platform_role_capacities() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_platform_role_capacities() TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Fix Slot Swap Collision (`23505`) & Support Automatic Compaction
--    Actions: 'assign' | 'vacate' | 'vacate_compact' | 'move_up' | 'move_down' | 'compact'
-- ----------------------------------------------------------------------------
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
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_prev_user UUID;
  v_swap_slot SMALLINT;
  v_other_user UUID;
  v_other_assigned_by UUID;
  v_other_assigned_at TIMESTAMPTZ;
  v_prev_assigned_by UUID;
  v_prev_assigned_at TIMESTAMPTZ;
  v_existing_slot SMALLINT;
  v_max_slot SMALLINT := 5;
  v_occupants JSONB := '[]'::jsonb;
  v_item JSONB;
  v_idx SMALLINT := 0;
BEGIN
  IF NOT public.is_platform_owner(v_uid) THEN
    RAISE EXCEPTION 'Only the permanent platform Owner may manage superadmin slots.';
  END IF;

  SELECT LEAST(10, GREATEST(1, COALESCE(MAX(slot_number), 5)))::SMALLINT
  INTO v_max_slot
  FROM public.superadmin_slots;

  IF p_action <> 'compact' AND (p_slot_number < 1 OR p_slot_number > v_max_slot) THEN
    RAISE EXCEPTION 'Superadmin slot number must be between 1 and %.', v_max_slot;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));

  IF p_action = 'compact' THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'user_id', user_id,
          'assigned_by', assigned_by,
          'assigned_at', assigned_at
        )
        ORDER BY slot_number ASC
      ),
      '[]'::jsonb
    )
    INTO v_occupants
    FROM public.superadmin_slots
    WHERE user_id IS NOT NULL;

    -- Clear before reassigning to guarantee zero unique (user_id) collisions
    UPDATE public.superadmin_slots
    SET user_id = NULL, assigned_by = NULL, assigned_at = NULL, updated_at = NOW();

    FOR v_item IN SELECT * FROM jsonb_array_elements(v_occupants) LOOP
      v_idx := v_idx + 1;
      UPDATE public.superadmin_slots
      SET user_id = (v_item->>'user_id')::uuid,
          assigned_by = COALESCE(NULLIF(v_item->>'assigned_by', '')::uuid, v_uid),
          assigned_at = COALESCE(NULLIF(v_item->>'assigned_at', '')::timestamptz, NOW()),
          updated_at = NOW()
      WHERE slot_number = v_idx;
    END LOOP;

    INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
    VALUES (
      v_uid,
      'superadmin_slots_compacted',
      'governance',
      format('Compacted %s occupied Superadmin slot(s) cleanly into top positions.', v_idx),
      jsonb_build_object('occupied_count', v_idx)
    );
    RETURN;
  END IF;

  SELECT user_id, assigned_by, assigned_at
  INTO v_prev_user, v_prev_assigned_by, v_prev_assigned_at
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

    SELECT slot_number INTO v_existing_slot FROM public.superadmin_slots WHERE user_id = p_target_user_id FOR UPDATE;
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
        assigned_by = v_uid,
        assigned_at = NOW(),
        updated_at = NOW()
    WHERE slot_number = p_slot_number;

    INSERT INTO public.user_roles (user_id, role, granted_by)
    VALUES (p_target_user_id, 'super_admin', v_uid)
    ON CONFLICT (user_id, role) DO NOTHING;

  ELSIF p_action IN ('vacate', 'vacate_compact') THEN
    IF v_prev_user IS NOT NULL THEN
      DELETE FROM public.user_roles WHERE user_id = v_prev_user AND role = 'super_admin';
    END IF;
    UPDATE public.superadmin_slots
    SET user_id = NULL, assigned_by = NULL, assigned_at = NULL, updated_at = NOW()
    WHERE slot_number = p_slot_number;

    IF p_action = 'vacate_compact' THEN
      PERFORM public.owner_manage_superadmin_slot(1::SMALLINT, 'compact', NULL);
    END IF;

  ELSIF p_action IN ('move_up', 'move_down') THEN
    IF v_prev_user IS NULL THEN
      RAISE EXCEPTION 'Cannot change rank of a vacant slot.';
    END IF;
    v_swap_slot := CASE WHEN p_action = 'move_up' THEN p_slot_number - 1 ELSE p_slot_number + 1 END;
    IF v_swap_slot < 1 OR v_swap_slot > v_max_slot THEN
      RAISE EXCEPTION 'Slot % cannot move further %.', p_slot_number, p_action;
    END IF;

    SELECT user_id, assigned_by, assigned_at
    INTO v_other_user, v_other_assigned_by, v_other_assigned_at
    FROM public.superadmin_slots
    WHERE slot_number = v_swap_slot
    FOR UPDATE;

    -- Temporary NULL reset avoids superadmin_slots_user_id_key (23505) collision when swapping 2 occupied slots
    UPDATE public.superadmin_slots
    SET user_id = NULL, assigned_by = NULL, assigned_at = NULL, updated_at = NOW()
    WHERE slot_number IN (p_slot_number, v_swap_slot);

    UPDATE public.superadmin_slots
    SET user_id = v_other_user,
        assigned_by = CASE WHEN v_other_user IS NOT NULL THEN COALESCE(v_other_assigned_by, v_uid) ELSE NULL END,
        assigned_at = CASE WHEN v_other_user IS NOT NULL THEN COALESCE(v_other_assigned_at, NOW()) ELSE NULL END,
        updated_at = NOW()
    WHERE slot_number = p_slot_number;

    UPDATE public.superadmin_slots
    SET user_id = v_prev_user,
        assigned_by = COALESCE(v_prev_assigned_by, v_uid),
        assigned_at = COALESCE(v_prev_assigned_at, NOW()),
        updated_at = NOW()
    WHERE slot_number = v_swap_slot;

  ELSE
    RAISE EXCEPTION 'Invalid slot management action: %', p_action;
  END IF;
END;
$$;
ALTER FUNCTION public.owner_manage_superadmin_slot(SMALLINT, TEXT, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.owner_manage_superadmin_slot(SMALLINT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_manage_superadmin_slot(SMALLINT, TEXT, UUID) TO authenticated;

-- Route all role writes through rank & capacity enforced RPCs (close direct user_roles bypass)
DROP POLICY IF EXISTS "Only owner inserts roles directly" ON public.user_roles;
DROP POLICY IF EXISTS "Only owner updates roles directly" ON public.user_roles;
DROP POLICY IF EXISTS "Only owner revokes roles directly" ON public.user_roles;

CREATE OR REPLACE FUNCTION public.admin_set_user_role(
  p_target_user_id UUID,
  p_role TEXT,
  p_action TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_caller_rank INT;
  v_target_rank INT;
  v_vacant_slot SMALLINT;
  v_admin_cap INT := 10;
  v_occupied_admins INT := 0;
  v_raw JSONB;
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) THEN
    RAISE EXCEPTION 'Superadmin or Owner privileges required to manage roles.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot modify roles.';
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

  IF p_action = 'grant' AND NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = p_target_user_id AND account_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Cannot grant privileged roles to a missing or suspended account.';
  END IF;

  v_caller_rank := public.internal_user_authority_rank(v_uid);
  v_target_rank := public.internal_user_authority_rank(p_target_user_id);

  IF p_role = 'super_admin' THEN
    IF NOT public.is_platform_owner(v_uid) THEN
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
        RAISE EXCEPTION 'All configured Superadmin slots are occupied. Vacate or increase Superadmin capacity (up to 10) first.';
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

  IF p_target_user_id <> v_uid AND v_caller_rank >= v_target_rank THEN
    RAISE EXCEPTION 'Insufficient rank: lower-ranked superadmins cannot modify higher or equal rank accounts.';
  END IF;
  IF p_target_user_id = v_uid AND v_caller_rank > 0 THEN
    RAISE EXCEPTION 'Superadmins cannot modify their own privileged role assignments.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));

  IF p_action = 'grant' THEN
    IF p_role IN ('admin', 'moderator') AND NOT EXISTS (
      SELECT 1 FROM public.user_roles WHERE user_id = p_target_user_id AND role IN ('admin', 'moderator')
    ) THEN
      SELECT value INTO v_raw FROM public.platform_settings WHERE key = 'admin_role_capacity' LIMIT 1;
      IF jsonb_typeof(v_raw) = 'object' AND (v_raw->>'capacity') ~ '^[0-9]+$' THEN
        v_admin_cap := LEAST(20, GREATEST(1, (v_raw->>'capacity')::INT));
      END IF;
      SELECT COUNT(*)::INT INTO v_occupied_admins
      FROM public.user_roles ur
      WHERE ur.role IN ('admin', 'moderator');
      IF v_occupied_admins >= v_admin_cap THEN
        RAISE EXCEPTION 'Admin capacity (% / %) is full. Revoke an Admin role or increase Admin capacity (up to 20) first.', v_occupied_admins, v_admin_cap;
      END IF;
    END IF;

    INSERT INTO public.user_roles (user_id, role, granted_by)
    VALUES (p_target_user_id, p_role, v_uid)
    ON CONFLICT (user_id, role) DO NOTHING;
  ELSIF p_action = 'revoke' THEN
    DELETE FROM public.user_roles
    WHERE user_id = p_target_user_id AND role = p_role;
  ELSE
    RAISE EXCEPTION 'Action must be grant or revoke.';
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'admin_role_' || p_action,
    'user_role',
    p_target_user_id,
    'Role ' || p_role || ' ' || p_action || 'ed',
    jsonb_build_object('target_user_id', p_target_user_id, 'role', p_role, 'action', p_action)
  );
END;
$$;
ALTER FUNCTION public.admin_set_user_role(UUID, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_set_user_role(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(UUID, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Close Permanent Deletion Loopholes & Enforce Superadmin Slot Rank (028/029/030/025/018)
--    Ordinary Admins CANNOT permanently delete published, community, or foreign items.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_delete_template_by_actor(
  p_template_id UUID,
  p_actor_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tpl public.templates%ROWTYPE;
  v_owner_id UUID;
  v_actor_is_owner BOOLEAN := FALSE;
  v_actor_is_super BOOLEAN := FALSE;
  v_caller_slot INT;
  v_target_slot INT;
BEGIN
  IF p_template_id IS NULL OR p_actor_id IS NULL OR auth.uid() IS NULL OR p_actor_id <> auth.uid() THEN
    RETURN FALSE;
  END IF;
  IF public.is_user_suspended(p_actor_id) THEN
    RETURN FALSE;
  END IF;

  SELECT * INTO v_tpl FROM public.templates WHERE id = p_template_id;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_actor_is_owner := public.is_platform_owner(p_actor_id);
  IF v_actor_is_owner THEN
    RETURN TRUE;
  END IF;

  IF v_tpl.creator_id IS NULL OR (v_owner_id IS NOT NULL AND v_tpl.creator_id = v_owner_id) THEN
    RETURN FALSE;
  END IF;

  v_actor_is_super := public.is_super_admin(p_actor_id);
  IF v_actor_is_super THEN
    SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = p_actor_id;
    SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_tpl.creator_id;
    IF v_target_slot IS NOT NULL
       AND v_tpl.creator_id IS DISTINCT FROM p_actor_id
       AND (v_caller_slot IS NULL OR v_caller_slot >= v_target_slot) THEN
      RETURN FALSE;
    END IF;
    RETURN TRUE;
  END IF;

  -- Ordinary Admins & regular creators may ONLY permanently delete their own private unapproved drafts;
  -- public/community/other templates require Owner/Superadmin permanent deletion approval.
  RETURN (
    v_tpl.creator_id = p_actor_id
    AND COALESCE(v_tpl.is_public, FALSE) = FALSE
    AND COALESCE(v_tpl.is_platform_approved, FALSE) = FALSE
    AND COALESCE(v_tpl.is_featured, FALSE) = FALSE
  );
END;
$$;
ALTER FUNCTION public.can_delete_template_by_actor(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_delete_template_by_actor(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_delete_template_by_actor(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.protect_template_ownership_and_moderation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_is_trusted_service BOOLEAN := FALSE;
  v_is_owner BOOLEAN := FALSE;
  v_is_super BOOLEAN := FALSE;
  v_is_admin BOOLEAN := FALSE;
  v_target_slot INT;
  v_caller_slot INT;
BEGIN
  v_is_trusted_service := (current_user = 'service_role')
    OR (
      current_user IN ('postgres', 'supabase_admin')
      AND session_user IN ('postgres', 'supabase_admin')
      AND v_uid IS NULL
    );

  IF v_is_trusted_service THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authenticated session required to modify templates.';
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot modify or delete templates.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(v_uid);
  v_is_super := public.is_super_admin(v_uid);
  v_is_admin := public.is_platform_admin(v_uid);

  IF TG_OP = 'DELETE' THEN
    IF NOT public.can_delete_template_by_actor(OLD.id, v_uid) THEN
      IF (OLD.creator_id = v_owner_id OR OLD.creator_id IS NULL) AND NOT v_is_owner THEN
        RAISE EXCEPTION 'Only the permanent Owner may delete Owner-managed templates.';
      ELSIF v_is_super THEN
        RAISE EXCEPTION 'Protected by Superadmin slot hierarchy: cannot delete a higher-ranked Superadmin template.';
      ELSIF v_is_admin THEN
        RAISE EXCEPTION 'Admins cannot permanently delete public or foreign templates. Submit a Deletion Request for Owner/Superadmin review.';
      ELSE
        RAISE EXCEPTION 'You do not have permission to delete this template.';
      END IF;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.template_merge_history mh
      WHERE (mh.canonical_template_id = OLD.id OR mh.merged_template_id = OLD.id)
        AND mh.merge_status = 'merged'
    ) THEN
      RAISE EXCEPTION 'Cannot permanently delete a template involved in an active merge history entry. Restore the merge first.';
    END IF;
    RETURN OLD;
  END IF;

  IF NOT public.is_approved_media_url(NEW.preview_url, 'catalog') THEN
    RAISE EXCEPTION 'Invalid or unapproved template preview_url.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_admin THEN
      IF NEW.creator_id IS DISTINCT FROM v_uid
         OR NEW.is_featured IS TRUE
         OR NEW.is_platform_approved IS TRUE
         OR NEW.approved_by IS NOT NULL
         OR NEW.approved_at IS NOT NULL
         OR COALESCE(NEW.moderation_note, '') <> ''
         OR NEW.moderated_by IS NOT NULL
         OR NEW.moderated_at IS NOT NULL
         OR NEW.moderation_status NOT IN ('published', 'unpublished') THEN
        RAISE EXCEPTION 'Only an authorized administrator can set template approval, featured, or moderation fields.';
      END IF;
    ELSE
      IF NEW.moderation_status IN ('hidden', 'removed') THEN
        NEW.is_platform_approved := FALSE;
        NEW.is_featured := FALSE;
      END IF;
      IF NEW.is_featured IS TRUE AND NEW.is_platform_approved IS NOT TRUE THEN
        NEW.is_platform_approved := TRUE;
      END IF;
      IF NEW.is_platform_approved IS TRUE THEN
        NEW.approved_by := COALESCE(NEW.approved_by, v_uid);
        NEW.approved_at := COALESCE(NEW.approved_at, NOW());
      ELSE
        NEW.approved_by := NULL;
        NEW.approved_at := NULL;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (OLD.creator_id = v_owner_id OR OLD.creator_id IS NULL) AND NOT v_is_owner THEN
    RAISE EXCEPTION 'Only the permanent Owner may modify Owner-managed or platform templates.';
  END IF;

  IF OLD.creator_id IS NOT NULL AND OLD.creator_id IS DISTINCT FROM v_uid THEN
    SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = OLD.creator_id;
    IF v_target_slot IS NOT NULL THEN
      IF NOT v_is_super THEN
        RAISE EXCEPTION 'Only the Owner or a higher-ranked Superadmin may modify Superadmin-created templates.';
      END IF;
      SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
      IF NOT v_is_owner AND (v_caller_slot IS NULL OR v_caller_slot >= v_target_slot) THEN
        RAISE EXCEPTION 'Cannot modify templates created by a higher- or equal-ranked Superadmin.';
      END IF;
    END IF;
  END IF;

  IF OLD.creator_id IS NOT NULL AND NEW.creator_id IS DISTINCT FROM OLD.creator_id THEN
    RAISE EXCEPTION 'Original template creator attribution (templates.creator_id) cannot be altered.';
  END IF;

  IF OLD.creator_id IS NULL AND NEW.creator_id IS NOT NULL AND NOT v_is_owner THEN
    RAISE EXCEPTION 'Only the permanent Owner can reassign ownership on a platform template.';
  END IF;

  IF NOT v_is_admin THEN
    IF OLD.is_platform_approved OR OLD.is_featured THEN
      RAISE EXCEPTION 'Platform-approved or featured templates cannot be modified by non-administrators.';
    END IF;
    IF NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR NEW.is_platform_approved IS DISTINCT FROM OLD.is_platform_approved
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.moderation_note IS DISTINCT FROM OLD.moderation_note
       OR NEW.moderated_by IS DISTINCT FROM OLD.moderated_by
       OR NEW.moderated_at IS DISTINCT FROM OLD.moderated_at
       OR NEW.moderation_status IN ('hidden', 'removed')
       OR (OLD.moderation_status IN ('hidden', 'removed')
           AND NEW.moderation_status IS DISTINCT FROM OLD.moderation_status) THEN
      RAISE EXCEPTION 'Only an authorized administrator can modify template approval, featured, or moderated status.';
    END IF;
  ELSE
    IF NEW.moderation_status IN ('hidden', 'removed') THEN
      NEW.is_platform_approved := FALSE;
      NEW.is_featured := FALSE;
    ELSIF NEW.is_featured IS TRUE AND NEW.is_platform_approved IS NOT TRUE THEN
      NEW.is_platform_approved := TRUE;
    END IF;

    IF NEW.is_platform_approved IS TRUE AND OLD.is_platform_approved IS NOT TRUE THEN
      NEW.approved_by := v_uid;
      NEW.approved_at := NOW();
    ELSIF NEW.is_platform_approved IS FALSE THEN
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.protect_template_ownership_and_moderation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_template_ownership_and_moderation() FROM PUBLIC;

-- Bind p_actor_id = auth.uid() on can_actor_delete_or_archive_song (030:222 cross-account oracle fix)
CREATE OR REPLACE FUNCTION public.can_actor_delete_or_archive_song(
  p_actor_id UUID,
  p_song_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
  v_song public.songs%ROWTYPE;
  v_is_owner BOOLEAN := FALSE;
  v_is_super BOOLEAN := FALSE;
  v_caller_slot INT;
  v_target_slot INT;
BEGIN
  IF p_actor_id IS NULL OR p_song_id IS NULL OR auth.uid() IS NULL OR p_actor_id <> auth.uid() THEN
    RETURN FALSE;
  END IF;
  IF public.is_user_suspended(p_actor_id) THEN
    RETURN FALSE;
  END IF;

  SELECT * INTO v_song FROM public.songs WHERE id = p_song_id;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(p_actor_id);
  IF v_is_owner THEN
    RETURN TRUE;
  END IF;

  IF v_song.created_by IS NULL OR (v_owner_id IS NOT NULL AND v_song.created_by = v_owner_id) THEN
    RETURN FALSE;
  END IF;

  v_is_super := public.is_super_admin(p_actor_id);
  IF v_is_super THEN
    SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = p_actor_id;
    SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_song.created_by;
    IF v_target_slot IS NOT NULL
       AND v_song.created_by IS DISTINCT FROM p_actor_id
       AND (v_caller_slot IS NULL OR v_caller_slot >= v_target_slot) THEN
      RETURN FALSE;
    END IF;
    RETURN TRUE;
  END IF;

  RETURN (
    v_song.created_by = p_actor_id
    AND v_song.is_public = FALSE
    AND v_song.moderation_status = 'unpublished'
    AND v_song.merged_into_song_id IS NULL
  );
END;
$$;
ALTER FUNCTION public.can_actor_delete_or_archive_song(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_actor_delete_or_archive_song(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_actor_delete_or_archive_song(UUID, UUID) TO authenticated;

-- Enforce Superadmin slot rank parity on song_versions + block Admin public version deletion
CREATE OR REPLACE FUNCTION public.protect_song_version_governance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_canon public.songs%ROWTYPE;
  v_is_trusted_service BOOLEAN := FALSE;
  v_is_owner BOOLEAN := FALSE;
  v_is_super BOOLEAN := FALSE;
  v_is_admin BOOLEAN := FALSE;
  v_target_slot INT;
  v_caller_slot INT;
  v_tx_action TEXT := NULL;
  v_only_default_or_archive_fields BOOLEAN := FALSE;
BEGIN
  v_is_trusted_service := (current_user = 'service_role')
    OR (
      current_user IN ('postgres', 'supabase_admin')
      AND session_user IN ('postgres', 'supabase_admin')
      AND v_uid IS NULL
    );

  IF v_is_trusted_service THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authenticated session required to manage song musical versions.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot modify musical versions.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(v_uid);
  v_is_super := public.is_super_admin(v_uid);
  v_is_admin := public.is_platform_admin(v_uid);

  IF TG_OP = 'DELETE' THEN
    IF EXISTS (
      SELECT 1 FROM public._internal_tx_locks l
      WHERE l.txid = txid_current()
        AND l.action IN ('song_delete_cleanup', 'deletion_review_exec')
        AND (l.target_id = OLD.canonical_song_id OR l.target_id = OLD.id)
    ) THEN
      RETURN OLD;
    END IF;

    IF OLD.is_default = TRUE THEN
      RAISE EXCEPTION 'Cannot delete the active default version directly. Assign another default version first.';
    END IF;
    IF (OLD.created_by = v_owner_id OR OLD.created_by IS NULL) AND NOT v_is_owner THEN
      RAISE EXCEPTION 'Only the permanent Owner may delete Owner-created song versions.';
    END IF;
    IF v_is_super AND NOT v_is_owner AND OLD.created_by IS DISTINCT FROM v_uid THEN
      SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = OLD.created_by;
      IF v_target_slot IS NOT NULL THEN
        SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
        IF v_caller_slot IS NULL OR v_caller_slot >= v_target_slot THEN
          RAISE EXCEPTION 'Protected by Superadmin hierarchy: cannot delete a higher-ranked Superadmin song version.';
        END IF;
      END IF;
    ELSIF NOT v_is_super THEN
      IF OLD.created_by IS DISTINCT FROM v_uid OR COALESCE(OLD.is_public, FALSE) = TRUE THEN
        RAISE EXCEPTION 'Ordinary users and Admins cannot permanently delete public or foreign song versions.';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  SELECT * INTO v_canon FROM public.songs WHERE id = NEW.canonical_song_id;
  IF NOT FOUND OR v_canon.merged_into_song_id IS NOT NULL OR v_canon.moderation_status = 'removed' THEN
    IF NOT (
      TG_OP = 'UPDATE'
      AND FOUND
      AND v_canon.merged_into_song_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public._internal_tx_locks l
        WHERE l.txid = txid_current()
          AND l.target_id = NEW.canonical_song_id
          AND l.action IN ('archive_song', 'restore_song')
      )
    ) THEN
      RAISE EXCEPTION 'Target canonical song does not exist or has been merged/removed.';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_owner AND v_canon.created_by IS DISTINCT FROM v_uid THEN
      IF v_canon.is_public IS DISTINCT FROM TRUE
         OR COALESCE(v_canon.moderation_status, 'published') <> 'published' THEN
        IF NOT (v_is_super AND v_canon.created_by IS DISTINCT FROM v_owner_id AND v_canon.created_by IS NOT NULL) THEN
          RAISE EXCEPTION 'Cannot add musical versions to another user''s private or unpublished song.';
        END IF;
      END IF;
    END IF;

    IF NEW.created_by IS DISTINCT FROM v_uid AND NOT v_is_admin THEN
      RAISE EXCEPTION 'Song version created_by must match authenticated user.';
    END IF;
    NEW.created_by := COALESCE(NEW.created_by, v_uid);

    IF NOT v_is_super THEN
      NEW.source_legacy_song_id := NULL;
    END IF;

    IF (v_canon.created_by = v_owner_id OR v_canon.created_by IS NULL) AND NOT v_is_owner THEN
      IF NEW.is_default = TRUE THEN
        RAISE EXCEPTION 'Only the permanent Owner may set a default version on Owner-managed songs.';
      END IF;
      NEW.is_public := FALSE;
      NEW.moderation_status := 'unpublished';
    ELSIF NOT v_is_admin AND v_canon.created_by IS DISTINCT FROM v_uid THEN
      NEW.is_default := FALSE;
      NEW.is_public := FALSE;
      NEW.moderation_status := 'unpublished';
    ELSIF NOT v_is_admin THEN
      NEW.is_default := FALSE;
      IF NEW.moderation_status NOT IN ('published', 'unpublished') THEN
        RAISE EXCEPTION 'Only an administrator may set hidden or removed moderation status on song versions.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Song version primary key cannot be altered.';
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Song version creation timestamp cannot be altered.';
  END IF;
  IF NEW.canonical_song_id IS DISTINCT FROM OLD.canonical_song_id THEN
    RAISE EXCEPTION 'Cannot reassign a version to a different canonical song directly.';
  END IF;
  IF OLD.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Version creator attribution (created_by) cannot be altered.';
  END IF;
  IF NEW.source_legacy_song_id IS DISTINCT FROM OLD.source_legacy_song_id AND NOT v_is_super THEN
    RAISE EXCEPTION 'Legacy version linkage cannot be modified.';
  END IF;

  SELECT l.action INTO v_tx_action
  FROM public._internal_tx_locks l
  WHERE l.txid = txid_current()
    AND l.target_id = NEW.canonical_song_id
    AND l.action IN ('set_default_song_version', 'archive_song', 'restore_song')
  LIMIT 1;

  IF v_tx_action IS NOT NULL THEN
    v_only_default_or_archive_fields := (
      NEW.version_label IS NOT DISTINCT FROM OLD.version_label
      AND NEW.musical_key IS NOT DISTINCT FROM OLD.musical_key
      AND NEW.tempo_bpm IS NOT DISTINCT FROM OLD.tempo_bpm
      AND NEW.time_signature IS NOT DISTINCT FROM OLD.time_signature
      AND NEW.language IS NOT DISTINCT FROM OLD.language
      AND NEW.arrangement_name IS NOT DISTINCT FROM OLD.arrangement_name
      AND NEW.lyrics_text IS NOT DISTINCT FROM OLD.lyrics_text
      AND NEW.chord_pro_text IS NOT DISTINCT FROM OLD.chord_pro_text
      AND NEW.arrangement_order IS NOT DISTINCT FROM OLD.arrangement_order
      AND NEW.notes IS NOT DISTINCT FROM OLD.notes
      AND NEW.source_legacy_song_id IS NOT DISTINCT FROM OLD.source_legacy_song_id
      AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
    );

    IF NOT v_only_default_or_archive_fields THEN
      RAISE EXCEPTION 'Governance transition cannot alter version lyrics, chords, metadata, or creator attribution.';
    END IF;

    IF v_tx_action = 'set_default_song_version' THEN
      IF NEW.is_default = FALSE AND (
        NEW.is_public IS DISTINCT FROM OLD.is_public
        OR NEW.moderation_status IS DISTINCT FROM OLD.moderation_status
      ) THEN
        RAISE EXCEPTION 'Demoting previous default version cannot alter visibility or moderation status.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF (OLD.created_by = v_owner_id OR v_canon.created_by = v_owner_id OR OLD.created_by IS NULL OR v_canon.created_by IS NULL)
     AND NOT v_is_owner THEN
    IF OLD.created_by = v_owner_id OR OLD.created_by IS NULL THEN
      RAISE EXCEPTION 'Only the permanent Owner may edit Owner-created song versions.';
    END IF;
  END IF;

  IF OLD.created_by IS DISTINCT FROM v_uid THEN
    SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = OLD.created_by;
    IF v_is_super AND NOT v_is_owner THEN
      IF v_target_slot IS NOT NULL THEN
        SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
        IF v_caller_slot IS NULL OR v_caller_slot >= v_target_slot THEN
          RAISE EXCEPTION 'Protected by Superadmin slot hierarchy: cannot modify a higher- or equal-ranked Superadmin song version.';
        END IF;
      END IF;
    ELSIF NOT v_is_super THEN
      IF NOT v_is_admin THEN
        RAISE EXCEPTION 'You cannot edit another creator''s musical version.';
      END IF;
      IF v_target_slot IS NOT NULL THEN
        RAISE EXCEPTION 'Only Owner or Superadmins may modify Superadmin song versions.';
      END IF;
    END IF;
  END IF;

  IF NEW.is_default IS DISTINCT FROM OLD.is_default AND NOT v_is_owner THEN
    IF v_canon.created_by = v_owner_id
       OR v_canon.created_by IS NULL
       OR (NOT v_is_super AND v_canon.created_by IS DISTINCT FROM v_uid) THEN
      RAISE EXCEPTION 'Insufficient authority to change default musical version.';
    END IF;
  END IF;

  IF NOT v_is_admin THEN
    IF NEW.moderation_status IN ('hidden', 'removed')
       OR (OLD.moderation_status IN ('hidden', 'removed') AND NEW.moderation_status IS DISTINCT FROM OLD.moderation_status) THEN
      RAISE EXCEPTION 'Only an authorized administrator can moderate song version status.';
    END IF;
    IF v_canon.created_by IS DISTINCT FROM v_uid AND (NEW.is_public IS TRUE OR NEW.moderation_status = 'published') THEN
      RAISE EXCEPTION 'Contributor versions on another user''s song require review before publishing.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.protect_song_version_governance() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_song_version_governance() FROM PUBLIC;

-- Fix 030:1084 early return so Archive moderation preserves moderation_note & creator notification
CREATE OR REPLACE FUNCTION public.admin_moderate_content(
  p_content_type TEXT,
  p_content_id UUID,
  p_moderation_status TEXT,
  p_is_featured BOOLEAN DEFAULT NULL,
  p_moderation_note TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_owner UUID;
  v_title TEXT;
  v_old_mod TEXT;
  v_caller_slot INT;
  v_target_slot INT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin(v_uid) THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot moderate content.';
  END IF;
  IF p_moderation_status NOT IN ('published', 'unpublished', 'hidden', 'removed') THEN
    RAISE EXCEPTION 'Invalid moderation status.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;

  IF p_content_type = 'song' THEN
    SELECT created_by, title, moderation_status INTO v_owner, v_title, v_old_mod
    FROM public.songs WHERE id = p_content_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target song not found.';
    END IF;

    IF NOT public.is_platform_owner(v_uid) THEN
      IF v_owner IS NULL OR (v_owner_id IS NOT NULL AND v_owner = v_owner_id) THEN
        RAISE EXCEPTION 'Songs stewarded by the permanent Owner cannot be moderated by other accounts.';
      END IF;
      SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_owner;
      IF v_target_slot IS NOT NULL AND v_owner IS DISTINCT FROM v_uid THEN
        SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
        IF NOT public.is_super_admin(v_uid) OR v_caller_slot IS NULL OR v_caller_slot >= v_target_slot THEN
          RAISE EXCEPTION 'Cannot moderate songs owned by a higher- or equal-ranked Superadmin.';
        END IF;
      END IF;
      IF NOT public.is_super_admin(v_uid) AND (p_moderation_status = 'removed' OR v_old_mod = 'removed') THEN
        RAISE EXCEPTION 'Only the permanent Owner or an authorized Superadmin can archive or restore removed songs.';
      END IF;
    END IF;

    IF p_moderation_status = 'removed' AND v_old_mod IS DISTINCT FROM 'removed' THEN
      PERFORM public.delete_song_safe(p_content_id, FALSE);
      INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
      VALUES (txid_current(), 'archive_song', p_content_id, v_uid)
      ON CONFLICT (txid, action, target_id) DO NOTHING;

      UPDATE public.songs
      SET moderation_note = COALESCE(p_moderation_note, ''),
          moderated_by = v_uid,
          moderated_at = NOW()
      WHERE id = p_content_id;

      DELETE FROM public._internal_tx_locks
      WHERE txid = txid_current() AND action = 'archive_song' AND target_id = p_content_id;
    ELSIF v_old_mod = 'removed' AND p_moderation_status <> 'removed' THEN
      PERFORM public.restore_archived_song_safe(p_content_id);
      IF p_moderation_status IN ('published', 'unpublished', 'hidden') THEN
        UPDATE public.songs
        SET moderation_status = p_moderation_status,
            is_public = (p_moderation_status = 'published'),
            moderation_note = COALESCE(p_moderation_note, ''),
            moderated_by = v_uid,
            moderated_at = NOW(),
            is_featured = COALESCE(p_is_featured, is_featured)
        WHERE id = p_content_id;
      END IF;
    ELSE
      UPDATE public.songs
      SET
        moderation_status = p_moderation_status,
        is_public = CASE WHEN p_moderation_status = 'hidden' THEN FALSE WHEN p_moderation_status = 'published' THEN TRUE ELSE is_public END,
        moderation_note = COALESCE(p_moderation_note, ''),
        moderated_by = v_uid,
        moderated_at = NOW(),
        is_featured = COALESCE(p_is_featured, is_featured)
      WHERE id = p_content_id;
    END IF;
  ELSIF p_content_type = 'template' THEN
    SELECT creator_id, title INTO v_owner, v_title FROM public.templates WHERE id = p_content_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target template not found.';
    END IF;

    IF NOT public.is_platform_owner(v_uid) THEN
      IF v_owner IS NULL OR (v_owner_id IS NOT NULL AND v_owner = v_owner_id) THEN
        RAISE EXCEPTION 'Templates owned by the permanent Owner cannot be moderated by other accounts.';
      END IF;
      SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_owner;
      IF v_target_slot IS NOT NULL AND v_owner IS DISTINCT FROM v_uid THEN
        SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
        IF NOT public.is_super_admin(v_uid) OR v_caller_slot IS NULL OR v_caller_slot >= v_target_slot THEN
          RAISE EXCEPTION 'Cannot moderate templates owned by a higher- or equal-ranked Superadmin.';
        END IF;
      END IF;
    END IF;

    UPDATE public.templates
    SET
      moderation_status = p_moderation_status,
      moderation_note = COALESCE(p_moderation_note, ''),
      moderated_by = v_uid,
      moderated_at = NOW(),
      is_featured = COALESCE(p_is_featured, is_featured)
    WHERE id = p_content_id;
  ELSE
    RAISE EXCEPTION 'Unsupported content_type: %', p_content_type;
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'admin_moderate_' || p_content_type,
    p_content_type,
    p_content_id,
    'Set ' || p_content_type || ' "' || COALESCE(v_title, p_content_id::text) || '" status=' || p_moderation_status,
    jsonb_build_object('moderation_status', p_moderation_status, 'is_featured', p_is_featured, 'note', COALESCE(p_moderation_note, ''))
  );

  IF v_owner IS NOT NULL AND p_moderation_status IN ('hidden', 'removed') THEN
    PERFORM public.send_user_notification(
      v_owner,
      'moderation_alerts',
      'content_moderated',
      'Moderation Notice: "' || COALESCE(v_title, p_content_type) || '"',
      COALESCE(NULLIF(p_moderation_note, ''), 'Status changed to ' || p_moderation_status || ' by an administrator.'),
      '/account',
      jsonb_build_object('content_type', p_content_type, 'content_id', p_content_id, 'moderation_status', p_moderation_status)
    );
  END IF;
END;
$$;
ALTER FUNCTION public.admin_moderate_content(TEXT, UUID, TEXT, BOOLEAN, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_moderate_content(TEXT, UUID, TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_moderate_content(TEXT, UUID, TEXT, BOOLEAN, TEXT) TO authenticated;

-- Close direct DELETE bypasses on christian_quotes and testimonies for ordinary Admins
DROP POLICY IF EXISTS "Authenticated users manage own christian quotes" ON public.christian_quotes;
DROP POLICY IF EXISTS "Active users insert christian quotes" ON public.christian_quotes;
DROP POLICY IF EXISTS "Active creators or admins update christian quotes" ON public.christian_quotes;
DROP POLICY IF EXISTS "Superadmins or private owners delete christian quotes" ON public.christian_quotes;

CREATE POLICY "Active users insert christian quotes" ON public.christian_quotes
  FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

CREATE POLICY "Active creators or admins update christian quotes" ON public.christian_quotes
  FOR UPDATE TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  )
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  );

CREATE POLICY "Superadmins or private owners delete christian quotes" ON public.christian_quotes
  FOR DELETE TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR (created_by = auth.uid() AND is_public = FALSE AND NOT public.is_user_suspended(auth.uid()))
  );

DROP POLICY IF EXISTS "Authors or admins delete testimonies" ON public.testimonies;
CREATE POLICY "Authors or superadmins delete testimonies" ON public.testimonies
  FOR DELETE TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR (
      author_id = auth.uid()
      AND moderation_status IN ('draft', 'rejected')
      AND NOT public.is_user_suspended(auth.uid())
    )
  );

-- Align Storage platform-branding policies so 'branding/...' and 'contact/'/'seats/' both succeed for Owner/Superadmins
DROP POLICY IF EXISTS "Only superadmins upload platform branding images" ON storage.objects;
CREATE POLICY "Only superadmins upload platform branding images"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'platform-branding'
    AND public.is_super_admin(auth.uid())
    AND name ~* '^(hero|branding|contact|seats)/([A-Za-z0-9._-]+/)?[A-Za-z0-9][A-Za-z0-9._-]*\.(png|webp|jpe?g|avif)$'
    AND name NOT LIKE '%..%'
  );

DROP POLICY IF EXISTS "Only superadmins update platform branding images" ON storage.objects;
CREATE POLICY "Only superadmins update platform branding images"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'platform-branding'
    AND public.is_super_admin(auth.uid())
  )
  WITH CHECK (
    bucket_id = 'platform-branding'
    AND public.is_super_admin(auth.uid())
    AND name ~* '^(hero|branding|contact|seats)/([A-Za-z0-9._-]+/)?[A-Za-z0-9][A-Za-z0-9._-]*\.(png|webp|jpe?g|avif)$'
    AND name NOT LIKE '%..%'
  );

-- ----------------------------------------------------------------------------
-- 4. Cross-Module Permanent Deletion Review Workflow (`public.deletion_requests`)
--    - Requesters: Resource creator OR active Admin / Superadmin / Owner
--    - Reviewers/Executors: STRICTLY Owner or authorized Superadmins ONLY
--      (Admins are explicitly blocked from approving or executing permanent deletions)
--    - Preserves real creator display name (never overwrites with role labels)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.deletion_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_type TEXT NOT NULL CHECK (
    resource_type IN ('song', 'song_version', 'template', 'presentation', 'ministry', 'prayer', 'quote', 'testimony')
  ),
  resource_id TEXT NOT NULL CHECK (char_length(trim(resource_id)) >= 1),
  resource_title TEXT NOT NULL CHECK (char_length(trim(resource_title)) >= 1),
  creator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  creator_display_name TEXT NOT NULL DEFAULT 'Community Contributor',
  requested_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requester_display_name TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 5),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  executed_at TIMESTAMPTZ,
  execution_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_deletion_requests_pending_unique
  ON public.deletion_requests (resource_type, resource_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_deletion_requests_status_created
  ON public.deletion_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_deletion_requests_requester
  ON public.deletion_requests (requested_by, created_at DESC);

DROP TRIGGER IF EXISTS trg_deletion_requests_updated_at ON public.deletion_requests;
CREATE TRIGGER trg_deletion_requests_updated_at BEFORE UPDATE ON public.deletion_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_audit_deletion_requests ON public.deletion_requests;
CREATE TRIGGER trg_audit_deletion_requests
  AFTER INSERT OR UPDATE OR DELETE ON public.deletion_requests
  FOR EACH ROW EXECUTE FUNCTION public.trg_capture_platform_audit();

ALTER TABLE public.deletion_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.deletion_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.deletion_requests TO authenticated;

DROP POLICY IF EXISTS "View own or admin deletion requests" ON public.deletion_requests;
CREATE POLICY "View own or admin deletion requests" ON public.deletion_requests
  FOR SELECT TO authenticated
  USING (
    requested_by = auth.uid()
    OR creator_id = auth.uid()
    OR public.is_platform_admin(auth.uid())
  );

CREATE OR REPLACE FUNCTION public.protect_deletion_request_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public._internal_tx_locks l
      WHERE l.txid = txid_current()
        AND l.action = 'submit_deletion_request'
        AND l.actor_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'Deletion requests must be submitted through submit_deletion_request().';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public._internal_tx_locks l
      WHERE l.txid = txid_current()
        AND l.action IN ('review_deletion_request', 'cancel_deletion_request')
        AND l.target_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'Deletion requests can only be modified through authorized governance RPCs.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT public.is_platform_owner(auth.uid()) THEN
      RAISE EXCEPTION 'Deletion request audit records cannot be deleted directly.';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.protect_deletion_request_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_deletion_request_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_deletion_request_mutation ON public.deletion_requests;
CREATE TRIGGER trg_protect_deletion_request_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON public.deletion_requests
  FOR EACH ROW EXECUTE FUNCTION public.protect_deletion_request_mutation();

-- Helper: resolve authoritative resource metadata + normal creator name
CREATE OR REPLACE FUNCTION public.submit_deletion_request(
  p_resource_type TEXT,
  p_resource_id TEXT,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_clean_id TEXT := TRIM(COALESCE(p_resource_id, ''));
  v_clean_reason TEXT := LEFT(TRIM(COALESCE(p_reason, '')), 600);
  v_uuid UUID;
  v_title TEXT;
  v_creator_id UUID;
  v_creator_name TEXT := 'Community Contributor';
  v_requester_name TEXT := 'User';
  v_is_admin BOOLEAN := FALSE;
  v_is_super BOOLEAN := FALSE;
  v_is_owner BOOLEAN := FALSE;
  v_min_row JSONB;
  v_min_list JSONB;
  v_is_default BOOLEAN := FALSE;
  v_caller_slot INT;
  v_target_slot INT;
  v_req public.deletion_requests%ROWTYPE;
  v_tx_uuid UUID := '00000000-0000-4000-8000-000000000032'::uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to submit a deletion request.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot submit deletion requests.';
  END IF;
  IF p_resource_type NOT IN ('song', 'song_version', 'template', 'presentation', 'ministry', 'prayer', 'quote', 'testimony') THEN
    RAISE EXCEPTION 'Unsupported resource_type: %', p_resource_type;
  END IF;
  IF v_clean_id = '' THEN
    RAISE EXCEPTION 'Resource ID is required.';
  END IF;
  IF char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'Please provide a deletion reason (at least 5 characters).';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(v_uid);
  v_is_super := public.is_super_admin(v_uid);
  v_is_admin := public.is_platform_admin(v_uid);

  SELECT COALESCE(NULLIF(TRIM(p.display_name), ''), NULLIF(TRIM(p.username), ''), 'User')
  INTO v_requester_name
  FROM public.profiles p WHERE p.id = v_uid;

  IF p_resource_type = 'ministry' THEN
    IF v_clean_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_uuid := v_clean_id::uuid;
      SELECT m.name, m.created_by, COALESCE(m.is_default, FALSE)
      INTO v_title, v_creator_id, v_is_default
      FROM public.ministries m WHERE m.id = v_uuid;
    ELSE
      SELECT value INTO v_min_list FROM public.platform_settings WHERE key = 'platform_ministries' LIMIT 1;
      IF jsonb_typeof(v_min_list) = 'array' THEN
        SELECT elem INTO v_min_row
        FROM jsonb_array_elements(v_min_list) elem
        WHERE (elem->>'id' = v_clean_id OR elem->>'slug' = v_clean_id)
        LIMIT 1;
      END IF;
      IF v_min_row IS NOT NULL THEN
        v_title := COALESCE(v_min_row->>'name', v_clean_id);
        v_creator_id := v_owner_id;
        v_is_default := COALESCE((v_min_row->>'isDefault')::boolean, FALSE);
      END IF;
    END IF;

    IF v_title IS NULL THEN
      RAISE EXCEPTION 'Target ministry not found.';
    END IF;
    IF v_is_default THEN
      RAISE EXCEPTION 'Built-in default ministries cannot be requested for permanent deletion.';
    END IF;
  ELSE
    IF v_clean_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Invalid resource UUID for %.', p_resource_type;
    END IF;
    v_uuid := v_clean_id::uuid;

    IF p_resource_type = 'song' THEN
      SELECT title, created_by INTO v_title, v_creator_id FROM public.songs WHERE id = v_uuid;
    ELSIF p_resource_type = 'song_version' THEN
      SELECT version_label, created_by INTO v_title, v_creator_id FROM public.song_versions WHERE id = v_uuid;
    ELSIF p_resource_type = 'template' THEN
      SELECT title, creator_id INTO v_title, v_creator_id FROM public.templates WHERE id = v_uuid;
    ELSIF p_resource_type = 'presentation' THEN
      SELECT title, created_by INTO v_title, v_creator_id FROM public.presentations WHERE id = v_uuid;
    ELSIF p_resource_type = 'prayer' THEN
      SELECT title, created_by INTO v_title, v_creator_id FROM public.public_prayers WHERE id = v_uuid;
    ELSIF p_resource_type = 'quote' THEN
      SELECT LEFT(quote_text, 90), created_by INTO v_title, v_creator_id FROM public.christian_quotes WHERE id = v_uuid;
    ELSIF p_resource_type = 'testimony' THEN
      SELECT title, author_id INTO v_title, v_creator_id FROM public.testimonies WHERE id = v_uuid;
    END IF;

    IF v_title IS NULL THEN
      RAISE EXCEPTION 'Target % record was not found or is already deleted.', p_resource_type;
    END IF;
  END IF;

  -- Authorization check: creator OR active platform admin/superadmin/owner
  IF v_creator_id IS DISTINCT FROM v_uid AND NOT v_is_admin THEN
    RAISE EXCEPTION 'Only the creator or an authorized administrator can submit a permanent deletion request.';
  END IF;

  IF NOT v_is_owner AND (v_creator_id IS NULL OR (v_owner_id IS NOT NULL AND v_creator_id = v_owner_id)) THEN
    RAISE EXCEPTION 'Owner-managed content can only be queued for permanent deletion by the permanent Owner.';
  END IF;

  IF NOT v_is_owner AND v_creator_id IS DISTINCT FROM v_uid THEN
    SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_creator_id;
    IF v_target_slot IS NOT NULL THEN
      IF NOT v_is_super THEN
        RAISE EXCEPTION 'Content owned by a Superadmin cannot be queued for deletion by an ordinary Admin.';
      END IF;
      SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
      IF v_caller_slot IS NULL OR v_caller_slot >= v_target_slot THEN
        RAISE EXCEPTION 'Cannot request permanent deletion of content created by a higher- or equal-ranked Superadmin.';
      END IF;
    END IF;
  END IF;

  IF v_creator_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(p.display_name), ''), NULLIF(TRIM(p.username), ''), 'Community Contributor')
    INTO v_creator_name
    FROM public.profiles p WHERE p.id = v_creator_id;
  END IF;

  INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
  VALUES (txid_current(), 'submit_deletion_request', v_tx_uuid, v_uid)
  ON CONFLICT (txid, action, target_id) DO NOTHING;

  BEGIN
    INSERT INTO public.deletion_requests (
      resource_type, resource_id, resource_title,
      creator_id, creator_display_name,
      requested_by, requester_display_name,
      reason, status
    )
    VALUES (
      p_resource_type, v_clean_id, LEFT(TRIM(v_title), 160),
      v_creator_id, v_creator_name,
      v_uid, v_requester_name,
      v_clean_reason, 'pending'
    )
    RETURNING * INTO v_req;

    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current() AND action = 'submit_deletion_request' AND target_id = v_tx_uuid;
  EXCEPTION WHEN OTHERS THEN
    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current() AND action = 'submit_deletion_request' AND target_id = v_tx_uuid;
    RAISE;
  END;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
  VALUES (
    v_uid,
    'deletion_request_submitted',
    p_resource_type,
    format('Submitted permanent deletion request for %s "%s"', p_resource_type, LEFT(TRIM(v_title), 120)),
    jsonb_build_object('request_id', v_req.id, 'resource_type', p_resource_type, 'resource_id', v_clean_id)
  );

  RETURN to_jsonb(v_req);
END;
$$;
ALTER FUNCTION public.submit_deletion_request(TEXT, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.submit_deletion_request(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_deletion_request(TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_deletion_request(p_request_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_req public.deletion_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  SELECT * INTO v_req FROM public.deletion_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deletion request not found.';
  END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending deletion requests can be cancelled.';
  END IF;
  IF v_req.requested_by IS DISTINCT FROM v_uid AND NOT public.is_platform_owner(v_uid) THEN
    RAISE EXCEPTION 'Only the requester or Owner may cancel this pending deletion request.';
  END IF;

  INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
  VALUES (txid_current(), 'cancel_deletion_request', p_request_id, v_uid)
  ON CONFLICT (txid, action, target_id) DO NOTHING;

  BEGIN
    UPDATE public.deletion_requests
    SET status = 'cancelled', updated_at = NOW()
    WHERE id = p_request_id
    RETURNING * INTO v_req;

    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current() AND action = 'cancel_deletion_request' AND target_id = p_request_id;
  EXCEPTION WHEN OTHERS THEN
    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current() AND action = 'cancel_deletion_request' AND target_id = p_request_id;
    RAISE;
  END;

  RETURN to_jsonb(v_req);
END;
$$;
ALTER FUNCTION public.cancel_deletion_request(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cancel_deletion_request(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_deletion_request(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_deletion_request(
  p_request_id UUID,
  p_decision TEXT, -- 'approved' | 'rejected'
  p_review_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_is_owner BOOLEAN := FALSE;
  v_req public.deletion_requests%ROWTYPE;
  v_uuid UUID;
  v_caller_slot INT;
  v_target_slot INT;
  v_ver public.song_versions%ROWTYPE;
  v_min_list JSONB;
  v_next_mins JSONB := '[]'::jsonb;
  v_elem JSONB;
  v_found BOOLEAN := FALSE;
  v_exec_summary JSONB := '{}'::jsonb;
  v_note TEXT := LEFT(TRIM(COALESCE(p_review_note, '')), 600);
BEGIN
  -- STRICT RULE: Only Owner and Superadmins can approve or execute permanent deletions.
  -- Ordinary Admins are blocked even from reviewing permanent deletion requests.
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) THEN
    RAISE EXCEPTION 'Only the permanent Owner or an authorized Superadmin may review or execute permanent deletions.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot review permanent deletion requests.';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be approved or rejected.';
  END IF;

  SELECT * INTO v_req FROM public.deletion_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deletion request not found.';
  END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'This deletion request has already been processed (%).', v_req.status;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(v_uid);

  IF NOT v_is_owner AND (v_req.creator_id IS NULL OR (v_owner_id IS NOT NULL AND v_req.creator_id = v_owner_id)) THEN
    RAISE EXCEPTION 'Only the permanent Owner can permanently delete Owner-stewarded or unattributed platform content.';
  END IF;

  IF NOT v_is_owner AND v_req.creator_id IS DISTINCT FROM v_uid THEN
    SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_req.creator_id;
    IF v_target_slot IS NOT NULL THEN
      SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
      IF v_caller_slot IS NULL OR v_caller_slot >= v_target_slot THEN
        RAISE EXCEPTION 'Cannot approve permanent deletion of content owned by a higher- or equal-ranked Superadmin.';
      END IF;
    END IF;
  END IF;

  INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
  VALUES (txid_current(), 'review_deletion_request', p_request_id, v_uid)
  ON CONFLICT (txid, action, target_id) DO NOTHING;

  BEGIN
    IF p_decision = 'approved' THEN
      IF v_req.resource_type = 'song' THEN
        v_uuid := v_req.resource_id::uuid;
        v_exec_summary := public.delete_song_safe(v_uuid, TRUE);

      ELSIF v_req.resource_type = 'song_version' THEN
        v_uuid := v_req.resource_id::uuid;
        SELECT * INTO v_ver FROM public.song_versions WHERE id = v_uuid FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Target song version no longer exists.';
        END IF;
        IF v_ver.is_default THEN
          RAISE EXCEPTION 'Cannot delete the active default song version. Promote another default version first.';
        END IF;
        INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
        VALUES
          (txid_current(), 'deletion_review_exec', v_uuid, v_uid),
          (txid_current(), 'song_delete_cleanup', v_ver.canonical_song_id, v_uid)
        ON CONFLICT (txid, action, target_id) DO NOTHING;

        UPDATE public.presentations SET song_version_id = NULL WHERE song_version_id = v_uuid;
        UPDATE public.service_plan_items SET song_version_id = NULL WHERE song_version_id = v_uuid;
        DELETE FROM public.song_versions WHERE id = v_uuid;

        DELETE FROM public._internal_tx_locks
        WHERE txid = txid_current()
          AND (
            (action = 'deletion_review_exec' AND target_id = v_uuid)
            OR (action = 'song_delete_cleanup' AND target_id = v_ver.canonical_song_id)
          );
        v_exec_summary := jsonb_build_object('deleted_version_id', v_uuid, 'canonical_song_id', v_ver.canonical_song_id);

      ELSIF v_req.resource_type = 'template' THEN
        v_uuid := v_req.resource_id::uuid;
        v_exec_summary := public.delete_template_safe(v_uuid);

      ELSIF v_req.resource_type = 'presentation' THEN
        v_uuid := v_req.resource_id::uuid;
        UPDATE public.service_plan_items SET presentation_id = NULL WHERE presentation_id = v_uuid;
        DELETE FROM public.comments WHERE resource_type = 'presentation' AND resource_id = v_uuid;
        DELETE FROM public.shared_links WHERE resource_type = 'presentation' AND resource_id = v_uuid;
        DELETE FROM public.content_likes WHERE content_type = 'presentation' AND content_id = v_uuid;
        DELETE FROM public.presentations WHERE id = v_uuid;
        v_exec_summary := jsonb_build_object('deleted_presentation_id', v_uuid);

      ELSIF v_req.resource_type = 'ministry' THEN
        IF v_req.resource_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          v_uuid := v_req.resource_id::uuid;
          DELETE FROM public.ministries WHERE id = v_uuid AND COALESCE(is_default, FALSE) = FALSE;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'Built-in default workspace ministries cannot be deleted or row missing.';
          END IF;
          v_exec_summary := jsonb_build_object('deleted_workspace_ministry_id', v_uuid);
        ELSE
          PERFORM pg_advisory_xact_lock(hashtext('lc_platform_ministries'));
          SELECT value INTO v_min_list FROM public.platform_settings WHERE key = 'platform_ministries' LIMIT 1;
          IF jsonb_typeof(v_min_list) = 'array' THEN
            FOR v_elem IN SELECT * FROM jsonb_array_elements(v_min_list) LOOP
              IF (v_elem->>'id' = v_req.resource_id OR v_elem->>'slug' = v_req.resource_id) THEN
                IF COALESCE((v_elem->>'isDefault')::boolean, FALSE) THEN
                  RAISE EXCEPTION 'Built-in default platform ministries cannot be deleted.';
                END IF;
                v_found := TRUE;
              ELSE
                v_next_mins := v_next_mins || jsonb_build_array(v_elem);
              END IF;
            END LOOP;
          END IF;
          IF NOT v_found THEN
            RAISE EXCEPTION 'Target platform ministry not found.';
          END IF;
          UPDATE public.platform_settings
          SET value = v_next_mins, updated_by = v_uid, updated_at = NOW()
          WHERE key = 'platform_ministries';
          v_exec_summary := jsonb_build_object('deleted_platform_ministry_id', v_req.resource_id);
        END IF;

      ELSIF v_req.resource_type = 'prayer' THEN
        v_uuid := v_req.resource_id::uuid;
        DELETE FROM public.comments WHERE resource_type = 'prayer' AND resource_id = v_uuid;
        DELETE FROM public.content_reports WHERE content_type = 'prayer' AND content_id = v_uuid;
        DELETE FROM public.public_prayers WHERE id = v_uuid;
        v_exec_summary := jsonb_build_object('deleted_prayer_id', v_uuid);

      ELSIF v_req.resource_type = 'quote' THEN
        v_uuid := v_req.resource_id::uuid;
        DELETE FROM public.comments WHERE resource_type = 'quote' AND resource_id = v_uuid;
        DELETE FROM public.content_reports WHERE content_type = 'quote' AND content_id = v_uuid;
        DELETE FROM public.christian_quotes WHERE id = v_uuid;
        v_exec_summary := jsonb_build_object('deleted_quote_id', v_uuid);

      ELSIF v_req.resource_type = 'testimony' THEN
        v_uuid := v_req.resource_id::uuid;
        DELETE FROM public.content_reports WHERE content_type = 'testimony' AND content_id = v_uuid;
        DELETE FROM public.testimonies WHERE id = v_uuid;
        v_exec_summary := jsonb_build_object('deleted_testimony_id', v_uuid);
      END IF;
    END IF;

    UPDATE public.deletion_requests
    SET status = p_decision,
        reviewed_by = v_uid,
        review_note = v_note,
        reviewed_at = NOW(),
        executed_at = CASE WHEN p_decision = 'approved' THEN NOW() ELSE NULL END,
        execution_summary = v_exec_summary,
        updated_at = NOW()
    WHERE id = p_request_id
    RETURNING * INTO v_req;

    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current() AND action = 'review_deletion_request' AND target_id = p_request_id;
  EXCEPTION WHEN OTHERS THEN
    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current()
      AND ((action = 'review_deletion_request' AND target_id = p_request_id)
        OR action = 'deletion_review_exec');
    RAISE;
  END;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
  VALUES (
    v_uid,
    'deletion_request_' || p_decision,
    v_req.resource_type,
    format('%s permanent deletion request for %s "%s"', INITCAP(p_decision), v_req.resource_type, v_req.resource_title),
    jsonb_build_object(
      'request_id', p_request_id,
      'resource_id', v_req.resource_id,
      'decision', p_decision,
      'creator_display_name', v_req.creator_display_name,
      'execution_summary', v_exec_summary
    )
  );

  IF v_req.requested_by IS NOT NULL THEN
    PERFORM public.send_user_notification(
      v_req.requested_by,
      'moderation_alerts',
      'deletion_request_reviewed',
      format('Deletion Request %s: %s', INITCAP(p_decision), v_req.resource_title),
      CASE WHEN p_decision = 'approved'
        THEN format('Permanent deletion of "%s" (%s) was approved and completed.', v_req.resource_title, v_req.resource_type)
        ELSE COALESCE(NULLIF(v_note, ''), format('Permanent deletion of "%s" was declined and the content was preserved.', v_req.resource_title))
      END,
      '/admin',
      jsonb_build_object('request_id', p_request_id, 'status', p_decision)
    );
  END IF;

  IF v_req.creator_id IS NOT NULL AND v_req.creator_id IS DISTINCT FROM v_req.requested_by THEN
    PERFORM public.send_user_notification(
      v_req.creator_id,
      'moderation_alerts',
      'deletion_request_creator_notice',
      format('Content Deletion %s: %s', INITCAP(p_decision), v_req.resource_title),
      CASE WHEN p_decision = 'approved'
        THEN format('"%s" (%s) was permanently removed following governance review.', v_req.resource_title, v_req.resource_type)
        ELSE format('"%s" (%s) was preserved after governance review.', v_req.resource_title, v_req.resource_type)
      END,
      '/account',
      jsonb_build_object('request_id', p_request_id, 'status', p_decision)
    );
  END IF;

  RETURN to_jsonb(v_req);
END;
$$;
ALTER FUNCTION public.review_deletion_request(UUID, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.review_deletion_request(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_deletion_request(UUID, TEXT, TEXT) TO authenticated;

COMMIT;
