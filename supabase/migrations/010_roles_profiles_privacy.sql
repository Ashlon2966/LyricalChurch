-- ============================================================================
-- Migration 010: Roles, Creator Profiles, Privacy, Contacts & ACL Grants
-- Safe, additive-only migration (does NOT modify 001-009 or delete any data)
-- ============================================================================

-- 1. EXTEND EXISTING public.profiles (Additively)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username TEXT,
  ADD COLUMN IF NOT EXISTS country_region TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ministry_interests TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS notification_prefs JSONB NOT NULL DEFAULT '{"song_suggestions":true,"suggestion_decisions":true,"content_likes":true,"moderation_alerts":true}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_account_status_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_account_status_check CHECK (account_status IN ('active', 'suspended'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_username_format_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_username_format_check CHECK (
        username IS NULL OR username ~ '^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$'
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_username_lower
  ON public.profiles (LOWER(username))
  WHERE username IS NOT NULL;

-- Safe username generator (uses display_name or fallback handle, NEVER exposes full email)
CREATE OR REPLACE FUNCTION public.generate_unique_username(base_text TEXT, target_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  cleaned TEXT;
  candidate TEXT;
  suffix INT := 0;
BEGIN
  cleaned := LOWER(REGEXP_REPLACE(COALESCE(base_text, ''), '[^a-zA-Z0-9._-]+', '-', 'g'));
  cleaned := TRIM(BOTH '-_.' FROM cleaned);
  IF LENGTH(cleaned) < 3 THEN
    cleaned := 'worshipper-' || SUBSTR(REPLACE(target_id::text, '-', ''), 1, 6);
  END IF;
  cleaned := LEFT(cleaned, 24);
  cleaned := TRIM(BOTH '-_.' FROM cleaned);
  IF LENGTH(cleaned) < 3 THEN
    cleaned := 'user-' || SUBSTR(REPLACE(target_id::text, '-', ''), 1, 6);
  END IF;

  candidate := cleaned;
  WHILE EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE LOWER(p.username) = LOWER(candidate) AND p.id <> target_id
  ) LOOP
    suffix := suffix + 1;
    candidate := LEFT(cleaned, 24) || '-' || suffix::text;
  END LOOP;

  RETURN candidate;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_unique_username(TEXT, UUID) FROM PUBLIC;

-- Backfill missing usernames for any existing profiles without touching emails
UPDATE public.profiles
SET username = public.generate_unique_username(
  COALESCE(NULLIF(display_name, ''), NULLIF(full_name, ''), 'member'),
  id
)
WHERE username IS NULL OR username = '';

-- Update handle_new_user() to populate safe username & ministry_interests on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  base_name TEXT;
  gen_username TEXT;
BEGIN
  base_name := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'username', ''),
    NULLIF(NEW.raw_user_meta_data->>'display_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
    'worshipper'
  );
  gen_username := public.generate_unique_username(base_name, NEW.id);

  INSERT INTO public.profiles (id, email, full_name, display_name, username, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.raw_user_meta_data->>'display_name', NEW.raw_user_meta_data->>'full_name', split_part(COALESCE(NEW.email, 'Member'), '@', 1)),
    gen_username,
    COALESCE(NEW.raw_user_meta_data->>'avatar_url', '')
  )
  ON CONFLICT (id) DO UPDATE SET
    username = COALESCE(NULLIF(public.profiles.username, ''), EXCLUDED.username);
  RETURN NEW;
END;
$$;

-- 2. USER ROLES TABLE & TRUSTED DATABASE AUTHORIZATION HELPERS
CREATE TABLE IF NOT EXISTS public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'moderator', 'creator')),
  granted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, role)
);

CREATE INDEX IF NOT EXISTS idx_user_roles_user ON public.user_roles(user_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_role ON public.user_roles(role);

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_user_suspended(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT p.account_status = 'suspended' FROM public.profiles p WHERE p.id = uid),
    FALSE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = uid
      AND ur.role = 'super_admin'
      AND p.account_status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_platform_admin(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = uid
      AND ur.role IN ('super_admin', 'admin')
      AND p.account_status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_platform_moderator(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = uid
      AND ur.role IN ('super_admin', 'admin', 'moderator')
      AND p.account_status = 'active'
  );
$$;

REVOKE ALL ON FUNCTION public.is_user_suspended(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_user_suspended(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.is_super_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_super_admin(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.is_platform_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_admin(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.is_platform_moderator(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_moderator(UUID) TO authenticated;

-- Protect against removing or demoting the last super_admin at trigger level (serialized via advisory lock)
CREATE OR REPLACE FUNCTION public.protect_last_super_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  remaining_count INT;
BEGIN
  IF (TG_OP = 'DELETE' AND OLD.role = 'super_admin')
     OR (TG_OP = 'UPDATE' AND OLD.role = 'super_admin' AND NEW.role <> 'super_admin') THEN
    PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));

    SELECT COUNT(*) INTO remaining_count
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.role = 'super_admin'
      AND ur.id <> OLD.id
      AND p.account_status = 'active';

    IF remaining_count = 0 THEN
      RAISE EXCEPTION 'Cannot remove or demote the last active super_admin account.';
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
  BEFORE UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.protect_last_super_admin();

-- user_roles RLS: users can inspect own roles; ONLY super_admin can write/manage any role
DROP POLICY IF EXISTS "Users view own roles or admins view roles" ON public.user_roles;
CREATE POLICY "Users view own roles or admins view roles"
  ON public.user_roles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "Only super admins grant roles" ON public.user_roles;
CREATE POLICY "Only super admins grant roles"
  ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Only super admins update roles" ON public.user_roles;
CREATE POLICY "Only super admins update roles"
  ON public.user_roles FOR UPDATE TO authenticated
  USING (public.is_super_admin(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Only super admins revoke roles" ON public.user_roles;
CREATE POLICY "Only super admins revoke roles"
  ON public.user_roles FOR DELETE TO authenticated
  USING (public.is_super_admin(auth.uid()));

-- 3. PREVENT PROFILE PRIVILEGE/SUSPENSION SELF-TAMPERING + PROTECT EMAIL PRIVACY
CREATE OR REPLACE FUNCTION public.protect_profile_moderation_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
BEGIN
  -- Allow privileged DB role (SQL Editor / service_role) or verified platform admin RPCs
  IF current_user IN ('postgres', 'supabase_admin') OR jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_platform_admin(auth.uid()) THEN
    IF NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.suspended_reason IS DISTINCT FROM OLD.suspended_reason
       OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
       OR NEW.suspended_by IS DISTINCT FROM OLD.suspended_by
       OR NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Unauthorized modification of protected account fields.';
    END IF;
  END IF;

  -- Even regular admins cannot suspend another admin or a super_admin, and cannot suspend the last active super_admin
  IF NEW.account_status IS DISTINCT FROM OLD.account_status
     AND EXISTS (
       SELECT 1 FROM public.user_roles ur
       WHERE ur.user_id = OLD.id AND ur.role IN ('super_admin', 'admin')
     )
     AND NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only an active super_admin can alter admin or super_admin account status.';
  END IF;

  IF NEW.account_status = 'suspended' AND OLD.account_status <> 'suspended' THEN
    IF EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = OLD.id AND ur.role = 'super_admin') THEN
      PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));
      IF NOT EXISTS (
        SELECT 1 FROM public.user_roles ur
        JOIN public.profiles p ON p.id = ur.user_id
        WHERE ur.role = 'super_admin' AND ur.user_id <> OLD.id AND p.account_status = 'active'
      ) THEN
        RAISE EXCEPTION 'Cannot suspend the last active super_admin.';
      END IF;
    END IF;
  END IF;

  -- Prevent clearing username completely on update
  IF NEW.username IS NULL AND OLD.username IS NOT NULL THEN
    NEW.username := OLD.username;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_moderation ON public.profiles;
CREATE TRIGGER trg_protect_profile_moderation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_moderation_fields();

-- Restrict direct SELECT on public.profiles so authentication emails and moderation fields are NEVER public
DROP POLICY IF EXISTS "Public profiles are viewable or own profile" ON public.profiles;
DROP POLICY IF EXISTS "Profiles viewable by owner or platform admin" ON public.profiles;
CREATE POLICY "Profiles viewable by owner or platform admin"
  ON public.profiles FOR SELECT TO authenticated
  USING (auth.uid() = id OR public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND account_status = 'active'
    AND suspended_reason = ''
    AND suspended_at IS NULL
    AND suspended_by IS NULL
  );

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE TO authenticated
  USING (
    (auth.uid() = id AND account_status = 'active')
    OR public.is_platform_admin(auth.uid())
  )
  WITH CHECK (
    (auth.uid() = id AND account_status = 'active')
    OR public.is_platform_admin(auth.uid())
  );

-- Safe Public Creator Profiles View (NEVER exposes email, full_name, moderation fields, or notification_prefs)
DROP VIEW IF EXISTS public.public_creator_profiles;
CREATE VIEW public.public_creator_profiles
WITH (security_invoker = false) AS
SELECT
  p.id,
  p.username,
  p.display_name,
  p.avatar_url,
  p.church_name,
  p.role_title,
  p.bio,
  p.country_region,
  p.ministry_interests,
  p.is_public,
  p.created_at
FROM public.profiles p
WHERE p.is_public = TRUE
  AND p.account_status = 'active'
  AND p.username IS NOT NULL;

-- 4. OPT-IN CREATOR CONTACTS TABLE & PUBLIC RPC (ZERO AUTOMATIC AUTH EMAIL EXPOSURE)
CREATE TABLE IF NOT EXISTS public.creator_contacts (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  phone_country_code TEXT NOT NULL DEFAULT '' CHECK (
    phone_country_code = '' OR phone_country_code ~ '^\+[1-9][0-9]{0,3}$'
  ),
  phone_number TEXT NOT NULL DEFAULT '' CHECK (
    phone_number = '' OR phone_number ~ '^[0-9 ()-]{4,20}$'
  ),
  show_phone BOOLEAN NOT NULL DEFAULT FALSE,
  contact_email TEXT NOT NULL DEFAULT '' CHECK (
    contact_email = '' OR contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  show_email BOOLEAN NOT NULL DEFAULT FALSE,
  linkedin_url TEXT NOT NULL DEFAULT '' CHECK (
    linkedin_url = '' OR linkedin_url ~* '^https?://'
  ),
  show_linkedin BOOLEAN NOT NULL DEFAULT FALSE,
  website_url TEXT NOT NULL DEFAULT '' CHECK (
    website_url = '' OR website_url ~* '^https?://'
  ),
  show_website BOOLEAN NOT NULL DEFAULT FALSE,
  instagram_url TEXT NOT NULL DEFAULT '' CHECK (
    instagram_url = '' OR instagram_url ~* '^https?://'
  ),
  show_instagram BOOLEAN NOT NULL DEFAULT FALSE,
  youtube_url TEXT NOT NULL DEFAULT '' CHECK (
    youtube_url = '' OR youtube_url ~* '^https?://'
  ),
  show_youtube BOOLEAN NOT NULL DEFAULT FALSE,
  other_links JSONB NOT NULL DEFAULT '[]'::jsonb,
  show_other_links BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_creator_contacts_updated_at ON public.creator_contacts;
CREATE TRIGGER trg_creator_contacts_updated_at BEFORE UPDATE ON public.creator_contacts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.creator_contacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own contact settings" ON public.creator_contacts;
CREATE POLICY "Users manage own contact settings"
  ON public.creator_contacts FOR ALL TO authenticated
  USING (
    (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
    OR public.is_super_admin(auth.uid())
  )
  WITH CHECK (
    (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
    OR public.is_super_admin(auth.uid())
  );

-- Returns ONLY individually opted-in contact methods for active, public profiles
CREATE OR REPLACE FUNCTION public.get_public_creator_contacts(target_user_id UUID)
RETURNS TABLE (
  phone_country_code TEXT,
  phone_number TEXT,
  contact_email TEXT,
  linkedin_url TEXT,
  website_url TEXT,
  instagram_url TEXT,
  youtube_url TEXT,
  other_links JSONB
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = target_user_id AND p.is_public = TRUE AND p.account_status = 'active'
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    CASE WHEN cc.show_phone AND cc.phone_number <> '' THEN cc.phone_country_code ELSE NULL END,
    CASE WHEN cc.show_phone AND cc.phone_number <> '' THEN cc.phone_number ELSE NULL END,
    CASE WHEN cc.show_email AND cc.contact_email <> '' THEN cc.contact_email ELSE NULL END,
    CASE WHEN cc.show_linkedin AND cc.linkedin_url <> '' THEN cc.linkedin_url ELSE NULL END,
    CASE WHEN cc.show_website AND cc.website_url <> '' THEN cc.website_url ELSE NULL END,
    CASE WHEN cc.show_instagram AND cc.instagram_url <> '' THEN cc.instagram_url ELSE NULL END,
    CASE WHEN cc.show_youtube AND cc.youtube_url <> '' THEN cc.youtube_url ELSE NULL END,
    CASE
      WHEN cc.show_other_links AND jsonb_typeof(cc.other_links) = 'array' THEN
        COALESCE(
          (
            SELECT jsonb_agg(item)
            FROM jsonb_array_elements(cc.other_links) item
            WHERE COALESCE((item->>'isPublic')::boolean, TRUE) = TRUE
              AND COALESCE(item->>'url', '') ~* '^https?://'
          ),
          '[]'::jsonb
        )
      ELSE '[]'::jsonb
    END
  FROM public.creator_contacts cc
  WHERE cc.user_id = target_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_creator_contacts(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_creator_contacts(UUID) TO anon, authenticated;

-- 5. PLATFORM SETTINGS (PUBLIC COMMUNITY SETTINGS SEPARATE FROM ADMIN-ONLY CONFIG)
CREATE TABLE IF NOT EXISTS public.platform_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  description TEXT NOT NULL DEFAULT '',
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT FALSE;

DROP TRIGGER IF EXISTS trg_platform_settings_updated_at ON public.platform_settings;
CREATE TRIGGER trg_platform_settings_updated_at BEFORE UPDATE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Platform settings readable by authenticated users" ON public.platform_settings;
CREATE POLICY "Public settings or admin-only settings readable by policy"
  ON public.platform_settings FOR SELECT TO authenticated
  USING (is_public = TRUE OR public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "Only super admins manage platform settings" ON public.platform_settings;
CREATE POLICY "Only super admins manage platform settings"
  ON public.platform_settings FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()));

INSERT INTO public.platform_settings (key, value, description, is_public) VALUES
  ('community_policy', '{"allow_public_suggestions":true,"allow_public_profiles":true,"require_authenticated_voting":true}'::jsonb, 'Publicly readable community contribution and voting rules', TRUE),
  ('role_permissions', '{"super_admin":["all"],"admin":["moderate_songs","moderate_templates","review_suggestions","resolve_reports","suspend_non_super_admin"],"moderator":["review_suggestions","resolve_reports"],"creator":["create_songs","edit_own_songs","review_own_song_suggestions","manage_own_contact"]}'::jsonb, 'Private administrative role capability matrix', FALSE)
ON CONFLICT (key) DO UPDATE SET is_public = EXCLUDED.is_public;

-- 6. PRIVILEGED ADMIN RPCS FOR ROLE & SUSPENSION MANAGEMENT (WITH AUDIT LOGS)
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
BEGIN
  IF NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only an authorized Super Admin can grant or revoke roles.';
  END IF;

  IF p_role NOT IN ('super_admin', 'admin', 'moderator', 'creator') THEN
    RAISE EXCEPTION 'Invalid role: %', p_role;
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
    'Super Admin ' || p_action || 'ed role ' || p_role,
    jsonb_build_object('target_user_id', p_target_user_id, 'role', p_role, 'action', p_action)
  );
END;
$$;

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
BEGIN
  IF NOT public.is_platform_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  IF p_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Invalid status: %', p_status;
  END IF;

  IF p_target_user_id = auth.uid() AND p_status = 'suspended' THEN
    RAISE EXCEPTION 'Administrators cannot suspend their own account.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = p_target_user_id AND ur.role IN ('super_admin', 'admin')
  ) AND NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only an authorized Super Admin can suspend or restore an admin or super_admin account.';
  END IF;

  IF p_status = 'suspended' AND EXISTS (
    SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p_target_user_id AND ur.role = 'super_admin'
  ) THEN
    PERFORM pg_advisory_xact_lock(hashtext('lyricalchurch_super_admin_guard'));
    IF NOT EXISTS (
      SELECT 1 FROM public.user_roles ur
      JOIN public.profiles p ON p.id = ur.user_id
      WHERE ur.role = 'super_admin' AND ur.user_id <> p_target_user_id AND p.account_status = 'active'
    ) THEN
      RAISE EXCEPTION 'Cannot suspend the last active super_admin account.';
    END IF;
  END IF;

  UPDATE public.profiles
  SET
    account_status = p_status,
    suspended_reason = CASE WHEN p_status = 'suspended' THEN COALESCE(p_reason, '') ELSE '' END,
    suspended_at = CASE WHEN p_status = 'suspended' THEN NOW() ELSE NULL END,
    suspended_by = CASE WHEN p_status = 'suspended' THEN auth.uid() ELSE NULL END
  WHERE id = p_target_user_id;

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

REVOKE ALL ON FUNCTION public.admin_set_user_role(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(UUID, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_set_account_status(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_account_status(UUID, TEXT, TEXT) TO authenticated;

-- 7. EXPLICIT LEAST-PRIVILEGE SCHEMA & TABLE GRANTS (FIXES HTTP 401 42501 ON REMOTE DB)
GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- NEVER expose private tables or raw profiles/contacts/votes to anon
REVOKE ALL ON TABLE
  public.profiles,
  public.user_roles,
  public.creator_contacts,
  public.platform_settings,
  public.workspaces,
  public.workspace_members,
  public.ministries,
  public.ministry_members,
  public.workspace_folders,
  public.song_favourites,
  public.song_edit_suggestions,
  public.user_fonts,
  public.presentation_assets,
  public.presentation_versions,
  public.template_favourites,
  public.template_copies,
  public.shared_links,
  public.invitations,
  public.collaboration_sessions,
  public.comments,
  public.notifications,
  public.bible_bookmarks,
  public.bible_highlights,
  public.bible_journal_entries,
  public.bible_reading_progress,
  public.bible_reading_history,
  public.bible_verse_collections,
  public.bible_verse_collection_items,
  public.bible_notes,
  public.journal_categories,
  public.service_plans,
  public.service_plan_items
FROM anon;

-- Public-read views & catalog tables (still strictly row-filtered by RLS)
GRANT SELECT ON public.public_creator_profiles TO anon, authenticated;

GRANT SELECT ON TABLE
  public.song_categories,
  public.song_artists,
  public.songs,
  public.lyrics,
  public.lyric_sections,
  public.chords,
  public.templates,
  public.collections,
  public.collection_songs,
  public.presentations,
  public.presentation_slides,
  public.slide_elements,
  public.media_assets,
  public.bible_translations,
  public.bible_books,
  public.bible_chapters,
  public.bible_verses,
  public.bible_cross_references,
  public.bible_reading_plans,
  public.christian_quotes,
  public.master_slide_templates,
  public.presentation_animations,
  public.background_assets,
  public.live_presentation_sessions
TO anon;

-- Explicit column-restricted grants for profiles (authenticated users can NEVER update email or suspension columns via REST)
REVOKE ALL ON TABLE public.profiles, public.user_roles, public.platform_settings FROM authenticated;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT INSERT (id, email, full_name, display_name, avatar_url, church_name, role_title, bio, is_public, preferred_theme, preferred_language, username, country_region, ministry_interests, notification_prefs) ON TABLE public.profiles TO authenticated;
GRANT UPDATE (full_name, display_name, avatar_url, church_name, role_title, bio, is_public, preferred_theme, preferred_language, username, country_region, ministry_interests, notification_prefs) ON TABLE public.profiles TO authenticated;

-- User roles & immutable audit logs & read-only reference Bible tables
GRANT SELECT ON TABLE public.user_roles TO authenticated;
GRANT SELECT, INSERT ON TABLE public.activity_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_settings TO authenticated;
GRANT SELECT ON TABLE
  public.bible_translations,
  public.bible_books,
  public.bible_chapters,
  public.bible_verses,
  public.bible_cross_references,
  public.bible_reading_plans
TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.creator_contacts,
  public.song_categories,
  public.song_artists,
  public.workspaces,
  public.workspace_members,
  public.ministries,
  public.ministry_members,
  public.workspace_folders,
  public.songs,
  public.lyrics,
  public.lyric_sections,
  public.chords,
  public.song_favourites,
  public.song_edit_suggestions,
  public.media_assets,
  public.user_fonts,
  public.presentations,
  public.presentation_slides,
  public.slide_elements,
  public.presentation_assets,
  public.presentation_versions,
  public.templates,
  public.template_favourites,
  public.template_copies,
  public.collections,
  public.collection_songs,
  public.shared_links,
  public.invitations,
  public.collaboration_sessions,
  public.comments,
  public.notifications,
  public.bible_bookmarks,
  public.bible_highlights,
  public.bible_journal_entries,
  public.bible_reading_progress,
  public.bible_reading_history,
  public.bible_verse_collections,
  public.bible_verse_collection_items,
  public.bible_notes,
  public.journal_categories,
  public.christian_quotes,
  public.master_slide_templates,
  public.presentation_animations,
  public.background_assets,
  public.service_plans,
  public.service_plan_items,
  public.live_presentation_sessions
TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- Safe RPC execute permissions for existing helpers
GRANT EXECUTE ON FUNCTION public.resolve_shared_link(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_workspace_member(UUID, TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_presentation(UUID, BOOLEAN) TO anon, authenticated;
