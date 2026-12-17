-- ============================================================================
-- Migration 018: Platform Branding & Curated Resource Governance
-- Execute manually in Supabase Dashboard -> SQL Editor (additive & transactional).
-- Security invariants:
--   - All BEFORE guard triggers are SECURITY INVOKER and inspect execution roles
--     (current_user / session_user / auth.uid()), never caller-settable JWT GUCs.
--   - Uniform is_platform_approved gating across templates, master_slide_templates,
--     and background_assets; creator templates require approval before global read.
--   - Strict URL allowlist (rejects traversal, percent escapes, ports, queries,
--     fragments, credentials, double slashes, and arbitrary external hosts).
--   - Superadmin check in record_storage_audit_event() runs BEFORE early return.
--   - Preserves existing buckets & existing admin hero/settings values.
--   - Does NOT modify public.songs or preserve_song_creator() (deferred to Phase 2).
-- ============================================================================

BEGIN;

-- 1. STRICT MEDIA URL ALLOWLIST & HERO BRANDING VALIDATOR
CREATE OR REPLACE FUNCTION public.is_approved_media_url(
  p_url TEXT,
  p_scope TEXT DEFAULT 'catalog' -- 'hero' | 'catalog'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url TEXT := TRIM(COALESCE(p_url, ''));
  v_path TEXT;
BEGIN
  IF v_url = '' THEN
    RETURN TRUE;
  END IF;

  IF LENGTH(v_url) > 1000
     OR v_url ~ '[\x00-\x20\x7F<>''"\\?#@;]'
     OR v_url LIKE '%..%'
     OR v_url ~* '%(0[0-9a-f]|1[0-9a-f]|2e|2f|3f|23|3b|40|5c|7f)'
     OR v_url ~ '%([^0-9A-Fa-f]|$)|%[0-9A-Fa-f]([^0-9A-Fa-f]|$)'
     OR v_url LIKE '//%' THEN
    RETURN FALSE;
  END IF;

  IF v_url ~ '^https://' THEN
    v_path := SUBSTRING(v_url FROM 9);
  ELSIF v_url ~ '^/' THEN
    v_path := v_url;
  ELSE
    RETURN FALSE;
  END IF;

  IF v_path LIKE '%//%' OR v_path ~ '(^|/)\.' THEN
    RETURN FALSE;
  END IF;

  IF v_url ~* '^/hero-[A-Za-z0-9][A-Za-z0-9._-]*\.(svg|png|webp|jpe?g|avif)$' THEN
    RETURN TRUE;
  END IF;

  IF p_scope = 'hero' THEN
    IF v_url ~* '^https://dbjmfkgacyvcdlotawlu\.supabase\.co/storage/v1/object/public/platform-branding/[A-Za-z0-9][A-Za-z0-9._/-]*\.(png|webp|jpe?g|avif)$' THEN
      RETURN TRUE;
    END IF;
    RETURN FALSE;
  END IF;

  IF p_scope = 'catalog' THEN
    IF v_url ~* '^/icons/[A-Za-z0-9][A-Za-z0-9._-]*\.(svg|png|webp)$' THEN
      RETURN TRUE;
    END IF;

    IF v_url ~* '^https://dbjmfkgacyvcdlotawlu\.supabase\.co/storage/v1/object/public/(platform-branding|song-covers|avatars)/[A-Za-z0-9][A-Za-z0-9._/-]*\.(png|webp|jpe?g|avif)$' THEN
      RETURN TRUE;
    END IF;

    IF v_url ~* '^https://upload\.wikimedia\.org/wikipedia/commons/[A-Za-z0-9][A-Za-z0-9._/%()-]*\.(png|webp|jpe?g)$' THEN
      RETURN TRUE;
    END IF;

    RETURN FALSE;
  END IF;

  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_homepage_hero_config(p_config JSONB)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url TEXT;
  v_source TEXT;
  v_blur NUMERIC;
  v_opacity NUMERIC;
  v_color TEXT;
  v_focal TEXT;
  v_alt TEXT;
BEGIN
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    RAISE EXCEPTION 'homepage_hero value must be a JSON object.';
  END IF;

  v_url := TRIM(COALESCE(p_config->>'imageUrl', ''));
  IF v_url = '' THEN
    v_url := '/hero-sanctuary.svg';
  END IF;

  IF NOT public.is_approved_media_url(v_url, 'hero') THEN
    RAISE EXCEPTION 'homepage_hero.imageUrl must be /hero-sanctuary.svg, an approved /hero-* bundled file, or a verified platform-branding Storage image URL.';
  END IF;

  v_source := COALESCE(NULLIF(TRIM(COALESCE(p_config->>'source', '')), ''),
    CASE
      WHEN v_url = '/hero-sanctuary.svg' THEN 'default_local'
      ELSE 'platform_approved'
    END
  );
  IF v_source NOT IN ('default_local', 'platform_approved') THEN
    RAISE EXCEPTION 'Invalid homepage_hero.source: %. Expected default_local or platform_approved.', v_source;
  END IF;

  BEGIN
    v_blur := COALESCE(NULLIF(p_config->>'blurPx', '')::numeric, 2);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'homepage_hero.blurPx must be numeric.';
  END;
  IF v_blur < 0 OR v_blur > 12 THEN
    RAISE EXCEPTION 'homepage_hero.blurPx must be between 0 and 12.';
  END IF;

  BEGIN
    v_opacity := COALESCE(NULLIF(p_config->>'overlayOpacity', '')::numeric, 0.72);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'homepage_hero.overlayOpacity must be numeric.';
  END;
  IF v_opacity < 0.45 OR v_opacity > 0.92 THEN
    RAISE EXCEPTION 'homepage_hero.overlayOpacity must be between 0.45 and 0.92.';
  END IF;

  v_color := UPPER(COALESCE(NULLIF(TRIM(COALESCE(p_config->>'overlayColor', '')), ''), '#0F0A1A'));
  IF v_color !~ '^#[0-9A-F]{6}$' THEN
    RAISE EXCEPTION 'homepage_hero.overlayColor must be a 6-digit hex color (#RRGGBB).';
  END IF;

  v_focal := COALESCE(NULLIF(TRIM(COALESCE(p_config->>'focalPoint', '')), ''), 'center');
  IF v_focal NOT IN ('center', 'top', 'bottom', 'left', 'right') THEN
    RAISE EXCEPTION 'homepage_hero.focalPoint must be center, top, bottom, left, or right.';
  END IF;

  v_alt := LEFT(
    REGEXP_REPLACE(
      TRIM(COALESCE(NULLIF(p_config->>'altText', ''), 'Sanctuary worship backdrop with stained-glass light rays and warm altar glow')),
      '[<>]',
      '',
      'g'
    ),
    200
  );

  RETURN jsonb_build_object(
    'imageUrl', v_url,
    'source', v_source,
    'blurPx', ROUND(v_blur, 2),
    'overlayOpacity', ROUND(v_opacity, 3),
    'overlayColor', v_color,
    'focalPoint', v_focal,
    'altText', v_alt
  );
END;
$$;

-- 2. PLATFORM_SETTINGS WRITE GUARD (SECURITY INVOKER; PRESERVES adminStore.ts)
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
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_platform_settings_write() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_protect_platform_settings_write ON public.platform_settings;
CREATE TRIGGER trg_protect_platform_settings_write
  BEFORE INSERT OR UPDATE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.protect_platform_settings_write();

INSERT INTO public.platform_settings (key, value, description, is_public)
VALUES (
  'homepage_hero',
  '{
    "imageUrl": "/hero-sanctuary.svg",
    "source": "default_local",
    "blurPx": 2,
    "overlayOpacity": 0.72,
    "overlayColor": "#0F0A1A",
    "focalPoint": "center",
    "altText": "Sanctuary worship backdrop with stained-glass light rays and warm altar glow"
  }'::jsonb,
  'Public homepage hero branding configuration (Owner/Superadmin managed)',
  TRUE
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_public_platform_branding()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_build_object(
        'imageUrl', COALESCE(ps.value->>'imageUrl', '/hero-sanctuary.svg'),
        'source', COALESCE(ps.value->>'source', 'default_local'),
        'blurPx', COALESCE((ps.value->>'blurPx')::numeric, 2),
        'overlayOpacity', COALESCE((ps.value->>'overlayOpacity')::numeric, 0.72),
        'overlayColor', COALESCE(ps.value->>'overlayColor', '#0F0A1A'),
        'focalPoint', COALESCE(ps.value->>'focalPoint', 'center'),
        'altText', COALESCE(ps.value->>'altText', 'Sanctuary worship backdrop with stained-glass light rays and warm altar glow'),
        'updatedAt', ps.updated_at
      )
      FROM public.platform_settings ps
      WHERE ps.key = 'homepage_hero' AND ps.is_public = TRUE
      LIMIT 1
    ),
    jsonb_build_object(
      'imageUrl', '/hero-sanctuary.svg',
      'source', 'default_local',
      'blurPx', 2,
      'overlayOpacity', 0.72,
      'overlayColor', '#0F0A1A',
      'focalPoint', 'center',
      'altText', 'Sanctuary worship backdrop with stained-glass light rays and warm altar glow',
      'updatedAt', NULL
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_platform_branding() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_platform_branding() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_homepage_hero(p_config JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_validated JSONB;
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) THEN
    RAISE EXCEPTION 'Only the permanent Owner or an active Superadmin may update homepage hero branding.';
  END IF;

  v_validated := public.validate_homepage_hero_config(p_config);

  INSERT INTO public.platform_settings (key, value, description, is_public, updated_by)
  VALUES (
    'homepage_hero',
    v_validated,
    'Public homepage hero branding configuration (Owner/Superadmin managed)',
    TRUE,
    v_uid
  )
  ON CONFLICT (key) DO UPDATE
  SET
    value = EXCLUDED.value,
    is_public = TRUE,
    updated_by = v_uid;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'admin_update_homepage_hero',
    'platform_settings',
    NULL,
    'Updated homepage hero branding configuration',
    v_validated
  );

  RETURN public.get_public_platform_branding();
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_homepage_hero(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_homepage_hero(JSONB) TO authenticated;

-- 3. STORAGE BUCKET & STRICT SUPERADMIN-ONLY WRITE POLICIES FOR platform-branding
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'platform-branding',
  'platform-branding',
  TRUE,
  5242880,
  ARRAY['image/webp', 'image/png', 'image/jpeg', 'image/avif']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Platform branding images are publicly readable" ON storage.objects;
CREATE POLICY "Platform branding images are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'platform-branding');

DROP POLICY IF EXISTS "Only superadmins upload platform branding images" ON storage.objects;
CREATE POLICY "Only superadmins upload platform branding images"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'platform-branding'
    AND public.is_super_admin(auth.uid())
    AND name ~* '^(hero|branding)/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|webp|jpe?g|avif)$'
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
    AND name ~* '^(hero|branding)/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|webp|jpe?g|avif)$'
    AND name NOT LIKE '%..%'
  );

DROP POLICY IF EXISTS "Only superadmins delete platform branding images" ON storage.objects;
CREATE POLICY "Only superadmins delete platform branding images"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'platform-branding'
    AND public.is_super_admin(auth.uid())
  );

-- Extend Migration 014 storage fallback audit RPC; Superadmin check runs BEFORE early return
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
  IF auth.uid() IS NULL OR public.is_user_suspended(auth.uid()) THEN
    RAISE EXCEPTION 'Active authenticated account required.';
  END IF;

  IF p_bucket_id NOT IN ('avatars', 'song-covers', 'media-assets', 'user-fonts', 'platform-branding') THEN
    RAISE EXCEPTION 'Invalid storage bucket: %', p_bucket_id;
  END IF;

  IF p_operation NOT IN ('upload', 'replace', 'delete') THEN
    RAISE EXCEPTION 'Invalid storage audit operation: %', p_operation;
  END IF;

  IF TRIM(COALESCE(p_object_path, '')) = '' OR LENGTH(p_object_path) > 500 THEN
    RAISE EXCEPTION 'Invalid storage object path.';
  END IF;

  IF p_bucket_id = 'platform-branding' AND NOT public.is_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only Superadmins may record platform-branding storage operations.';
  END IF;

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

  v_is_admin := public.is_platform_admin(auth.uid());

  IF p_operation IN ('upload', 'replace') THEN
    SELECT id, owner, metadata INTO v_obj
    FROM storage.objects
    WHERE bucket_id = p_bucket_id AND name = p_object_path
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Verified storage object not found.';
    END IF;

    IF NOT (
      (p_bucket_id = 'platform-branding' AND public.is_super_admin(auth.uid()))
      OR (p_bucket_id <> 'platform-branding' AND (v_is_admin OR v_obj.owner = auth.uid()))
    ) THEN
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
    IF p_bucket_id = 'platform-branding' THEN
      v_authorized := public.is_super_admin(auth.uid());
    ELSIF v_is_admin OR (v_parts[1] = auth.uid()::text) THEN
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

-- 4. PUBLIC.TEMPLATES GOVERNANCE
ALTER TABLE public.templates
  ADD COLUMN IF NOT EXISTS is_platform_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

UPDATE public.templates
SET
  is_platform_approved = TRUE,
  approved_at = COALESCE(approved_at, updated_at, created_at, NOW())
WHERE (creator_id IS NULL OR is_featured = TRUE)
  AND moderation_status = 'published'
  AND is_platform_approved = FALSE;

CREATE OR REPLACE FUNCTION public.protect_template_ownership_and_moderation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_trusted_service BOOLEAN := FALSE;
  v_is_admin BOOLEAN := FALSE;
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

  v_is_admin := public.is_platform_admin(v_uid);

  IF TG_OP = 'DELETE' THEN
    IF NOT v_is_admin AND (OLD.is_platform_approved OR OLD.is_featured) THEN
      RAISE EXCEPTION 'Platform-approved or featured templates can only be deleted by an authorized administrator.';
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

  IF OLD.creator_id IS NOT NULL AND NEW.creator_id IS DISTINCT FROM OLD.creator_id THEN
    RAISE EXCEPTION 'Original template creator attribution (templates.creator_id) cannot be altered.';
  END IF;

  IF OLD.creator_id IS NULL AND NEW.creator_id IS NOT NULL AND NOT v_is_admin THEN
    RAISE EXCEPTION 'Only an authorized administrator can assign ownership on a platform template.';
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

REVOKE ALL ON FUNCTION public.protect_template_ownership_and_moderation() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_protect_template_ownership_moderation ON public.templates;
CREATE TRIGGER trg_protect_template_ownership_moderation
  BEFORE INSERT OR UPDATE OR DELETE ON public.templates
  FOR EACH ROW EXECUTE FUNCTION public.protect_template_ownership_and_moderation();

DROP POLICY IF EXISTS "Public or own templates viewable" ON public.templates;
CREATE POLICY "Public or own templates viewable"
  ON public.templates FOR SELECT
  USING (
    public.is_platform_admin(auth.uid())
    OR creator_id = auth.uid()
    OR (
      is_public = TRUE
      AND is_platform_approved = TRUE
      AND moderation_status = 'published'
    )
  );

DROP POLICY IF EXISTS "Authenticated users create templates" ON public.templates;
CREATE POLICY "Authenticated users create templates"
  ON public.templates FOR INSERT TO authenticated
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND (
      public.is_platform_admin(auth.uid())
      OR (
        creator_id = auth.uid()
        AND is_featured = FALSE
        AND is_platform_approved = FALSE
        AND approved_by IS NULL
        AND approved_at IS NULL
        AND moderation_status IN ('published', 'unpublished')
      )
    )
  );

DROP POLICY IF EXISTS "Creators or admins update templates" ON public.templates;
CREATE POLICY "Creators or admins update templates"
  ON public.templates FOR UPDATE TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (
      creator_id = auth.uid()
      AND NOT public.is_user_suspended(auth.uid())
      AND is_featured = FALSE
      AND is_platform_approved = FALSE
    )
  )
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (
      creator_id = auth.uid()
      AND NOT public.is_user_suspended(auth.uid())
      AND moderation_status IN ('published', 'unpublished')
      AND is_featured = FALSE
      AND is_platform_approved = FALSE
    )
  );

DROP POLICY IF EXISTS "Creators or admins delete templates" ON public.templates;
CREATE POLICY "Creators or admins delete templates"
  ON public.templates FOR DELETE TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (
      creator_id = auth.uid()
      AND NOT public.is_user_suspended(auth.uid())
      AND is_featured = FALSE
      AND is_platform_approved = FALSE
    )
  );

-- 5. PROTECT public.master_slide_templates
ALTER TABLE public.master_slide_templates
  ADD COLUMN IF NOT EXISTS is_builtin BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_platform_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

UPDATE public.master_slide_templates
SET
  is_builtin = TRUE,
  is_platform_approved = TRUE,
  approved_at = COALESCE(approved_at, updated_at, created_at, NOW())
WHERE owner_id IS NULL
  AND workspace_id IS NULL
  AND is_public = TRUE;

UPDATE public.master_slide_templates
SET is_public = FALSE
WHERE owner_id IS NOT NULL
  AND is_public = TRUE
  AND is_platform_approved = FALSE;

CREATE OR REPLACE FUNCTION public.protect_master_slide_template_governance()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_trusted_service BOOLEAN := FALSE;
  v_is_admin BOOLEAN := FALSE;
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
    RAISE EXCEPTION 'Authenticated session required to modify master slide templates.';
  END IF;

  v_is_admin := public.is_platform_admin(v_uid);

  IF TG_OP = 'DELETE' THEN
    IF NOT v_is_admin AND (OLD.is_builtin OR OLD.is_platform_approved OR OLD.is_public) THEN
      RAISE EXCEPTION 'Built-in or platform-approved master slide templates can only be deleted by an administrator.';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_admin THEN
      IF NEW.owner_id IS DISTINCT FROM v_uid
         OR NEW.is_builtin IS TRUE
         OR NEW.is_platform_approved IS TRUE
         OR NEW.is_public IS TRUE
         OR NEW.approved_by IS NOT NULL
         OR NEW.approved_at IS NOT NULL THEN
        RAISE EXCEPTION 'Only an authorized administrator can create built-in or public master slide templates.';
      END IF;
    ELSE
      IF (NEW.is_builtin IS TRUE OR NEW.is_public IS TRUE) AND NEW.is_platform_approved IS NOT TRUE THEN
        RAISE EXCEPTION 'Built-in or globally public master slide templates must also have is_platform_approved = TRUE.';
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

  IF OLD.owner_id IS NOT NULL AND NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'Master slide template owner_id cannot be reassigned.';
  END IF;

  IF NOT v_is_admin THEN
    IF OLD.is_builtin OR OLD.is_platform_approved THEN
      RAISE EXCEPTION 'Built-in or platform-approved master slide templates cannot be modified by ordinary users.';
    END IF;
    IF NEW.is_builtin IS DISTINCT FROM OLD.is_builtin
       OR NEW.is_platform_approved IS DISTINCT FROM OLD.is_platform_approved
       OR NEW.is_public IS DISTINCT FROM OLD.is_public
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR (OLD.workspace_id IS NOT NULL AND NEW.workspace_id IS DISTINCT FROM OLD.workspace_id) THEN
      RAISE EXCEPTION 'Only an authorized administrator can change master slide template approval or public visibility.';
    END IF;
  ELSE
    IF (NEW.is_builtin IS TRUE OR NEW.is_public IS TRUE) AND NEW.is_platform_approved IS NOT TRUE THEN
      RAISE EXCEPTION 'Built-in or globally public master slide templates require is_platform_approved = TRUE.';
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

REVOKE ALL ON FUNCTION public.protect_master_slide_template_governance() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_protect_master_slide_template_governance ON public.master_slide_templates;
CREATE TRIGGER trg_protect_master_slide_template_governance
  BEFORE INSERT OR UPDATE OR DELETE ON public.master_slide_templates
  FOR EACH ROW EXECUTE FUNCTION public.protect_master_slide_template_governance();

DROP POLICY IF EXISTS "View public, own, or workspace master slide templates" ON public.master_slide_templates;
CREATE POLICY "View public, own, or workspace master slide templates"
  ON public.master_slide_templates FOR SELECT
  USING (
    public.is_platform_admin(auth.uid())
    OR (is_public = TRUE AND is_platform_approved = TRUE)
    OR owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Manage own or workspace master slide templates" ON public.master_slide_templates;
DROP POLICY IF EXISTS "Create own or workspace master slide templates" ON public.master_slide_templates;
CREATE POLICY "Create own or workspace master slide templates"
  ON public.master_slide_templates FOR INSERT TO authenticated
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND owner_id = auth.uid()
      AND is_builtin = FALSE
      AND is_platform_approved = FALSE
      AND is_public = FALSE
      AND approved_by IS NULL
      AND approved_at IS NULL
      AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
    )
  );

DROP POLICY IF EXISTS "Update own or workspace master slide templates" ON public.master_slide_templates;
CREATE POLICY "Update own or workspace master slide templates"
  ON public.master_slide_templates FOR UPDATE TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND is_builtin = FALSE
      AND is_platform_approved = FALSE
      AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
    )
  )
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND is_builtin = FALSE
      AND is_platform_approved = FALSE
      AND is_public = FALSE
      AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
    )
  );

DROP POLICY IF EXISTS "Delete own or workspace master slide templates" ON public.master_slide_templates;
CREATE POLICY "Delete own or workspace master slide templates"
  ON public.master_slide_templates FOR DELETE TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND is_builtin = FALSE
      AND is_platform_approved = FALSE
      AND is_public = FALSE
      AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin'])))
    )
  );

-- 6. PROTECT public.background_assets
ALTER TABLE public.background_assets
  ADD COLUMN IF NOT EXISTS is_platform_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DROP TRIGGER IF EXISTS trg_background_assets_updated_at ON public.background_assets;
CREATE TRIGGER trg_background_assets_updated_at
  BEFORE UPDATE ON public.background_assets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

UPDATE public.background_assets
SET
  is_platform_approved = TRUE,
  approved_at = COALESCE(approved_at, updated_at, created_at, NOW())
WHERE is_builtin = TRUE
  AND owner_id IS NULL
  AND workspace_id IS NULL;

UPDATE public.background_assets
SET is_builtin = FALSE
WHERE is_builtin = TRUE
  AND owner_id IS NOT NULL
  AND is_platform_approved = FALSE;

CREATE OR REPLACE FUNCTION public.protect_background_asset_governance()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_trusted_service BOOLEAN := FALSE;
  v_is_admin BOOLEAN := FALSE;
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
    RAISE EXCEPTION 'Authenticated session required to modify background assets.';
  END IF;

  v_is_admin := public.is_platform_admin(v_uid);

  IF TG_OP = 'DELETE' THEN
    IF NOT v_is_admin AND (OLD.is_builtin OR OLD.is_platform_approved) THEN
      RAISE EXCEPTION 'Built-in or platform-approved background assets can only be deleted by an administrator.';
    END IF;
    RETURN OLD;
  END IF;

  IF NOT public.is_approved_media_url(NEW.thumbnail_url, 'catalog') THEN
    RAISE EXCEPTION 'Invalid or unapproved background asset thumbnail_url.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_admin THEN
      IF NEW.owner_id IS DISTINCT FROM v_uid
         OR NEW.is_builtin IS TRUE
         OR NEW.is_platform_approved IS TRUE
         OR NEW.approved_by IS NOT NULL
         OR NEW.approved_at IS NOT NULL THEN
        RAISE EXCEPTION 'Only an authorized administrator can create built-in or platform-approved background assets.';
      END IF;
    ELSE
      IF NEW.is_builtin IS TRUE AND NEW.is_platform_approved IS NOT TRUE THEN
        RAISE EXCEPTION 'Built-in background assets must also have is_platform_approved = TRUE.';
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

  IF OLD.owner_id IS NOT NULL AND NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'Background asset owner_id cannot be reassigned.';
  END IF;

  IF NOT v_is_admin THEN
    IF OLD.is_builtin OR OLD.is_platform_approved THEN
      RAISE EXCEPTION 'Built-in or platform-approved background assets cannot be modified by ordinary users.';
    END IF;
    IF NEW.is_builtin IS DISTINCT FROM OLD.is_builtin
       OR NEW.is_platform_approved IS DISTINCT FROM OLD.is_platform_approved
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR (OLD.workspace_id IS NOT NULL AND NEW.workspace_id IS DISTINCT FROM OLD.workspace_id) THEN
      RAISE EXCEPTION 'Only an authorized administrator can change built-in or platform-approved status.';
    END IF;
  ELSE
    IF NEW.is_builtin IS TRUE AND NEW.is_platform_approved IS NOT TRUE THEN
      RAISE EXCEPTION 'Built-in background assets require is_platform_approved = TRUE.';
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

REVOKE ALL ON FUNCTION public.protect_background_asset_governance() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_protect_background_asset_governance ON public.background_assets;
CREATE TRIGGER trg_protect_background_asset_governance
  BEFORE INSERT OR UPDATE OR DELETE ON public.background_assets
  FOR EACH ROW EXECUTE FUNCTION public.protect_background_asset_governance();

DROP POLICY IF EXISTS "View builtin, own, or workspace background assets" ON public.background_assets;
CREATE POLICY "View builtin, own, or workspace background assets"
  ON public.background_assets FOR SELECT
  USING (
    public.is_platform_admin(auth.uid())
    OR is_platform_approved = TRUE
    OR owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Manage own or workspace background assets" ON public.background_assets;
DROP POLICY IF EXISTS "Create own or workspace background assets" ON public.background_assets;
CREATE POLICY "Create own or workspace background assets"
  ON public.background_assets FOR INSERT TO authenticated
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND owner_id = auth.uid()
      AND is_builtin = FALSE
      AND is_platform_approved = FALSE
      AND approved_by IS NULL
      AND approved_at IS NULL
      AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
    )
  );

DROP POLICY IF EXISTS "Update own or workspace background assets" ON public.background_assets;
CREATE POLICY "Update own or workspace background assets"
  ON public.background_assets FOR UPDATE TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND is_builtin = FALSE
      AND is_platform_approved = FALSE
      AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
    )
  )
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND is_builtin = FALSE
      AND is_platform_approved = FALSE
      AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
    )
  );

DROP POLICY IF EXISTS "Delete own or workspace background assets" ON public.background_assets;
CREATE POLICY "Delete own or workspace background assets"
  ON public.background_assets FOR DELETE TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND is_builtin = FALSE
      AND is_platform_approved = FALSE
      AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin'])))
    )
  );

-- 7. ADMIN CURATION RPC
CREATE OR REPLACE FUNCTION public.admin_set_curated_resource_approval(
  p_resource_table TEXT,
  p_resource_id UUID,
  p_is_platform_approved BOOLEAN DEFAULT NULL,
  p_is_featured BOOLEAN DEFAULT NULL,
  p_is_builtin BOOLEAN DEFAULT NULL,
  p_is_public BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tpl RECORD;
  v_mst RECORD;
  v_bg RECORD;
  v_next_approved BOOLEAN;
  v_next_featured BOOLEAN;
  v_next_builtin BOOLEAN;
  v_next_public BOOLEAN;
  v_next_approved_by UUID;
  v_next_approved_at TIMESTAMPTZ;
  v_title TEXT;
BEGIN
  IF v_uid IS NULL OR public.is_user_suspended(v_uid) OR NOT public.is_platform_admin(v_uid) THEN
    RAISE EXCEPTION 'Authorized platform administrator required.';
  END IF;

  IF p_resource_table = 'templates' THEN
    SELECT * INTO v_tpl FROM public.templates WHERE id = p_resource_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Template not found.'; END IF;

    v_next_approved := COALESCE(p_is_platform_approved, v_tpl.is_platform_approved);
    v_next_featured := COALESCE(p_is_featured, v_tpl.is_featured);
    v_next_public   := COALESCE(p_is_public, v_tpl.is_public);

    IF p_is_platform_approved IS FALSE THEN
      v_next_featured := FALSE;
      v_next_approved_by := NULL;
      v_next_approved_at := NULL;
    ELSIF p_is_platform_approved IS TRUE THEN
      v_next_approved_by := CASE WHEN v_tpl.is_platform_approved THEN COALESCE(v_tpl.approved_by, v_uid) ELSE v_uid END;
      v_next_approved_at := CASE WHEN v_tpl.is_platform_approved THEN COALESCE(v_tpl.approved_at, NOW()) ELSE NOW() END;
    ELSE
      v_next_approved_by := v_tpl.approved_by;
      v_next_approved_at := v_tpl.approved_at;
    END IF;

    IF v_next_featured AND NOT v_next_approved THEN
      RAISE EXCEPTION 'Cannot mark a template as featured unless it is platform-approved.';
    END IF;

    UPDATE public.templates
    SET
      is_platform_approved = v_next_approved,
      approved_by = v_next_approved_by,
      approved_at = v_next_approved_at,
      is_featured = v_next_featured,
      is_public = v_next_public
    WHERE id = p_resource_id
    RETURNING title INTO v_title;

  ELSIF p_resource_table = 'master_slide_templates' THEN
    SELECT * INTO v_mst FROM public.master_slide_templates WHERE id = p_resource_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Master slide template not found.'; END IF;

    v_next_approved := COALESCE(p_is_platform_approved, v_mst.is_platform_approved);
    v_next_builtin  := COALESCE(p_is_builtin, v_mst.is_builtin);
    v_next_public   := CASE
      WHEN p_is_public IS NOT NULL THEN p_is_public
      WHEN p_is_platform_approved IS TRUE THEN TRUE
      WHEN p_is_platform_approved IS FALSE THEN FALSE
      ELSE v_mst.is_public
    END;

    IF p_is_platform_approved IS FALSE THEN
      v_next_builtin := FALSE;
      v_next_public := FALSE;
      v_next_approved_by := NULL;
      v_next_approved_at := NULL;
    ELSIF p_is_platform_approved IS TRUE THEN
      v_next_approved_by := CASE WHEN v_mst.is_platform_approved THEN COALESCE(v_mst.approved_by, v_uid) ELSE v_uid END;
      v_next_approved_at := CASE WHEN v_mst.is_platform_approved THEN COALESCE(v_mst.approved_at, NOW()) ELSE NOW() END;
    ELSE
      v_next_approved_by := v_mst.approved_by;
      v_next_approved_at := v_mst.approved_at;
    END IF;

    IF (v_next_builtin OR v_next_public) AND NOT v_next_approved THEN
      RAISE EXCEPTION 'Built-in or globally public master slide templates require platform approval.';
    END IF;

    UPDATE public.master_slide_templates
    SET
      is_platform_approved = v_next_approved,
      approved_by = v_next_approved_by,
      approved_at = v_next_approved_at,
      is_builtin = v_next_builtin,
      is_public = v_next_public
    WHERE id = p_resource_id
    RETURNING title INTO v_title;

  ELSIF p_resource_table = 'background_assets' THEN
    SELECT * INTO v_bg FROM public.background_assets WHERE id = p_resource_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Background asset not found.'; END IF;

    v_next_approved := COALESCE(p_is_platform_approved, v_bg.is_platform_approved);
    v_next_builtin  := COALESCE(p_is_builtin, v_bg.is_builtin);

    IF p_is_platform_approved IS FALSE THEN
      v_next_builtin := FALSE;
      v_next_approved_by := NULL;
      v_next_approved_at := NULL;
    ELSIF p_is_platform_approved IS TRUE THEN
      v_next_approved_by := CASE WHEN v_bg.is_platform_approved THEN COALESCE(v_bg.approved_by, v_uid) ELSE v_uid END;
      v_next_approved_at := CASE WHEN v_bg.is_platform_approved THEN COALESCE(v_bg.approved_at, NOW()) ELSE NOW() END;
    ELSE
      v_next_approved_by := v_bg.approved_by;
      v_next_approved_at := v_bg.approved_at;
    END IF;

    IF v_next_builtin AND NOT v_next_approved THEN
      RAISE EXCEPTION 'Built-in background assets require platform approval.';
    END IF;

    UPDATE public.background_assets
    SET
      is_platform_approved = v_next_approved,
      approved_by = v_next_approved_by,
      approved_at = v_next_approved_at,
      is_builtin = v_next_builtin
    WHERE id = p_resource_id
    RETURNING title INTO v_title;

  ELSE
    RAISE EXCEPTION 'Unsupported curated resource table: %.', p_resource_table;
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'admin_curate_' || p_resource_table,
    p_resource_table,
    p_resource_id,
    'Updated governance flags on ' || p_resource_table || ' "' || COALESCE(v_title, p_resource_id::text) || '"',
    jsonb_build_object(
      'is_platform_approved', v_next_approved,
      'is_featured', p_is_featured,
      'is_builtin', v_next_builtin,
      'is_public', v_next_public
    )
  );

  RETURN jsonb_build_object(
    'table', p_resource_table,
    'id', p_resource_id,
    'is_platform_approved', v_next_approved
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_curated_resource_approval(TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_curated_resource_approval(TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN) TO authenticated;

COMMIT;
