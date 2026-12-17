-- ============================================================================
-- Migration 021: Phase 3 Homepage Written Copy Governance
-- Execute manually in Supabase Dashboard -> SQL Editor (additive & transactional).
-- Security invariants:
--   - Extends platform_settings validation to sanitize and enforce public flag
--     on homepage_content alongside 018's homepage_hero branding guard.
--   - Keeps SECURITY INVOKER protect_platform_settings_write() trigger and
--     Owner/Superadmin-only admin_set_homepage_content() RPC.
--   - Preserves all 018 public.templates ownership & curation protections.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.validate_homepage_content_config(p_config JSONB)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean JSONB;
  v_fn TEXT;
BEGIN
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    RAISE EXCEPTION 'Homepage content config must be a JSON object.';
  END IF;

  v_clean := jsonb_build_object(
    'badgeText', LEFT(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(p_config->>'badgeText', ''), 'Built exclusively for Christian church worship teams & ministries')), '[<>]', '', 'g'), 120),
    'headingLinePrefix', LEFT(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(p_config->>'headingLinePrefix', ''), 'Worship Lyrics, Chords &')), '[<>]', '', 'g'), 100),
    'headingHighlight', LEFT(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(p_config->>'headingHighlight', ''), 'Presentation Studio')), '[<>]', '', 'g'), 80),
    'headingLineSuffix', LEFT(REGEXP_REPLACE(TRIM(COALESCE(p_config->>'headingLineSuffix', '')), '[<>]', '', 'g'), 80),
    'subtitle', LEFT(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(p_config->>'subtitle', ''), 'Discover worship anthems and hymns, transpose aligned chord sheets across 24 major & minor keys, project scripture from the 66-book Bible reader, and design sanctuary slides with your ministry team.')), '[<>]', '', 'g'), 420),
    'searchPlaceholder', LEFT(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(p_config->>'searchPlaceholder', ''), 'Search worship songs, hymns, artists, or scripture references...')), '[<>]', '', 'g'), 140),
    'primaryCtaLabel', LEFT(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(p_config->>'primaryCtaLabel', ''), 'Open Presentation Studio')), '[<>]', '', 'g'), 60),
    'secondaryCtaLabel', LEFT(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(p_config->>'secondaryCtaLabel', ''), 'Browse Song Library')), '[<>]', '', 'g'), 60),
    'announcementBanner', LEFT(REGEXP_REPLACE(TRIM(COALESCE(p_config->>'announcementBanner', '')), '[<>]', '', 'g'), 240),
    'featuredTitle', LEFT(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(p_config->>'featuredTitle', ''), 'Featured Worship Songs')), '[<>]', '', 'g'), 90),
    'featuredSubtitle', LEFT(REGEXP_REPLACE(TRIM(COALESCE(NULLIF(p_config->>'featuredSubtitle', ''), 'Curated worship anthems and public-domain hymns ready for Sunday service.')), '[<>]', '', 'g'), 200)
  );

  RETURN v_clean;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_platform_settings_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_trusted_service BOOLEAN := FALSE;
BEGIN
  v_is_trusted_service := (current_user = 'service_role')
    OR (
      current_user IN ('postgres', 'supabase_admin')
      AND session_user IN ('postgres', 'supabase_admin')
      AND v_uid IS NULL
    );

  IF NOT v_is_trusted_service THEN
    IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) THEN
      RAISE EXCEPTION 'Only the permanent Owner or an active Superadmin may modify platform settings.';
    END IF;
    NEW.updated_by := v_uid;
  END IF;

  IF NEW.key = 'homepage_hero' THEN
    NEW.value := public.validate_homepage_hero_config(NEW.value);
    NEW.is_public := TRUE;
  ELSIF NEW.key = 'homepage_content' THEN
    NEW.value := public.validate_homepage_content_config(NEW.value);
    NEW.is_public := TRUE;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_platform_settings_write() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.admin_set_homepage_content(p_config JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_sanitized JSONB;
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) THEN
    RAISE EXCEPTION 'Only the permanent Owner or an active Superadmin may update homepage written content.';
  END IF;

  v_sanitized := public.validate_homepage_content_config(p_config);

  INSERT INTO public.platform_settings (key, value, description, is_public, updated_by, updated_at)
  VALUES (
    'homepage_content',
    v_sanitized,
    'Public homepage hero copy, CTAs, dashboard title, and sanctuary banner',
    TRUE,
    v_uid,
    NOW()
  )
  ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    description = EXCLUDED.description,
    is_public = TRUE,
    updated_by = v_uid,
    updated_at = NOW();

  RETURN v_sanitized;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_homepage_content(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_homepage_content(JSONB) TO authenticated;

COMMIT;
