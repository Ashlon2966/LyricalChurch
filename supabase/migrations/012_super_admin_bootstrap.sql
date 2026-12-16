-- ============================================================================
-- Migration 012: Explicit One-Time Super Admin Bootstrap (ashlonpcce@gmail.com)
-- RUN MANUALLY IN SUPABASE DASHBOARD -> SQL EDITOR ONLY AFTER:
--   1. Migrations 010 and 011 have been applied cleanly.
--   2. The user account `ashlonpcce@gmail.com` has signed up AND verified email.
--
-- SECURITY PROPERTIES:
--   - Does NOT auto-promote the first registered user.
--   - Verifies exact auth.users record exists AND email_confirmed_at IS NOT NULL.
--   - Idempotent: safe to re-run; preserves existing profiles and roles.
-- ============================================================================

DO $$
DECLARE
  v_user RECORD;
  v_username TEXT;
BEGIN
  SELECT id, email, email_confirmed_at, banned_until, raw_user_meta_data
  INTO v_user
  FROM auth.users
  WHERE LOWER(email) = 'ashlonpcce@gmail.com'
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bootstrap aborted: auth.users does not contain an account for ashlonpcce@gmail.com. Sign up and verify email first.';
  END IF;

  IF v_user.email_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'Bootstrap aborted: account for ashlonpcce@gmail.com exists (id=%) but email_confirmed_at IS NULL. Confirm the email first.', v_user.id;
  END IF;

  IF v_user.banned_until IS NOT NULL AND v_user.banned_until > NOW() THEN
    RAISE EXCEPTION 'Bootstrap aborted: account for ashlonpcce@gmail.com is currently banned in auth.users.';
  END IF;

  v_username := public.generate_unique_username(
    COALESCE(
      NULLIF(v_user.raw_user_meta_data->>'display_name', ''),
      NULLIF(v_user.raw_user_meta_data->>'full_name', ''),
      'ashlon-admin'
    ),
    v_user.id
  );

  INSERT INTO public.profiles (id, email, full_name, display_name, username, account_status)
  VALUES (
    v_user.id,
    v_user.email,
    COALESCE(v_user.raw_user_meta_data->>'full_name', 'Super Admin'),
    COALESCE(v_user.raw_user_meta_data->>'display_name', 'Ashlon'),
    v_username,
    'active'
  )
  ON CONFLICT (id) DO UPDATE SET
    account_status = 'active',
    username = COALESCE(NULLIF(public.profiles.username, ''), EXCLUDED.username);

  INSERT INTO public.user_roles (user_id, role, granted_by)
  VALUES (v_user.id, 'super_admin', v_user.id)
  ON CONFLICT (user_id, role) DO NOTHING;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_user.id,
    'super_admin_bootstrapped',
    'user_role',
    v_user.id,
    'Explicit one-time Super Admin bootstrap completed',
    jsonb_build_object('role', 'super_admin')
  );
END $$;

-- ============================================================================
-- RECOVERY PROCEDURE (SQL Editor only, if all super admins lose access):
--   1. Ensure target account exists & is email-confirmed in Supabase Auth.
--   2. Execute in SQL Editor (postgres role):
--      INSERT INTO public.user_roles (user_id, role, granted_by)
--      SELECT id, 'super_admin', id FROM auth.users
--      WHERE LOWER(email) = '<verified-recovery-email>' AND email_confirmed_at IS NOT NULL
--      ON CONFLICT (user_id, role) DO NOTHING;
-- ============================================================================
