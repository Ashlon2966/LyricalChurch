-- ============================================================================
-- Migration 023 (UNAPPLIED LOCAL DRAFT FOR REVIEW):
-- Share Link Security, Token-Scoped Private Resource Bundles,
-- Public Creator Profile RPCs, Signup church_name Persistence & Admin Merge Counts
-- DO NOT EXECUTE WITHOUT EXPLICIT REVIEW & APPROVAL.
-- Preserves existing RLS policies and backwards-compatible function signatures.
-- ============================================================================

BEGIN;

-- 1. Add optional expiry column to shared_links cleanly
ALTER TABLE public.shared_links
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

-- 2. Prevent users from forging shared_links targeting another user's resource_id
--    Also prevents non-owners from minting 'edit' links on public resources they cannot edit.
CREATE OR REPLACE FUNCTION public.can_manage_shared_resource(
  p_resource_type TEXT,
  p_resource_id UUID,
  p_permission TEXT DEFAULT 'view',
  p_user_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_user_id IS NULL OR auth.uid() IS NULL OR p_user_id <> auth.uid() THEN FALSE
    WHEN public.is_user_suspended(p_user_id) THEN FALSE
    WHEN public.is_platform_admin(p_user_id) THEN TRUE
    WHEN p_resource_type = 'presentation' THEN EXISTS (
      SELECT 1 FROM public.presentations p
      WHERE p.id = p_resource_id
        AND (
          p.created_by = p_user_id
          OR (p.workspace_id IS NOT NULL AND public.is_workspace_member(p.workspace_id, ARRAY['owner','admin','editor']))
          OR EXISTS (
            SELECT 1 FROM public.invitations inv
            WHERE inv.presentation_id = p.id
              AND inv.accepted_by = p_user_id
              AND inv.status = 'accepted'
              AND inv.role IN ('edit', 'manage')
          )
        )
    )
    WHEN p_resource_type IN ('song', 'lyrics', 'chords') THEN EXISTS (
      SELECT 1 FROM public.songs s
      WHERE s.id = p_resource_id
        AND s.moderation_status <> 'removed'
        AND (
          s.created_by = p_user_id
          OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor']))
          OR (p_permission <> 'edit' AND s.is_public = TRUE AND s.moderation_status = 'published')
        )
    )
    WHEN p_resource_type = 'template' THEN EXISTS (
      SELECT 1 FROM public.templates t
      WHERE t.id = p_resource_id
        AND (
          t.creator_id = p_user_id
          OR (p_permission <> 'edit' AND t.is_public = TRUE)
        )
    )
    WHEN p_resource_type = 'collection' THEN EXISTS (
      SELECT 1 FROM public.collections c
      WHERE c.id = p_resource_id
        AND (
          c.created_by = p_user_id
          OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id, ARRAY['owner','admin','editor']))
          OR (p_permission <> 'edit' AND c.is_public = TRUE)
        )
    )
    WHEN p_resource_type = 'workspace_resource' THEN public.is_workspace_member(p_resource_id, ARRAY['owner','admin','editor'])
    ELSE FALSE
  END;
$$;

REVOKE ALL ON FUNCTION public.can_manage_shared_resource(TEXT, UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_shared_resource(TEXT, UUID, TEXT, UUID) TO authenticated;

DROP POLICY IF EXISTS "Active creators write shared links" ON public.shared_links;
CREATE POLICY "Active creators write shared links" ON public.shared_links FOR ALL
  TO authenticated
  USING (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (
    created_by = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND public.can_manage_shared_resource(resource_type, resource_id, permission, auth.uid())
  );

-- 3. Side-effect-free shared link resolver (preserves exact 5-column 002 return signature)
CREATE OR REPLACE FUNCTION public.resolve_shared_link(link_token TEXT)
RETURNS TABLE (
  id UUID,
  resource_type TEXT,
  resource_id UUID,
  permission TEXT,
  created_by UUID
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_token TEXT := NULLIF(TRIM(link_token), '');
BEGIN
  IF v_clean_token IS NULL OR LENGTH(v_clean_token) < 16 OR LENGTH(v_clean_token) > 128 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT sl.id, sl.resource_type, sl.resource_id, sl.permission, sl.created_by
  FROM public.shared_links sl
  JOIN public.profiles creator ON creator.id = sl.created_by
  WHERE sl.token = v_clean_token
    AND creator.account_status = 'active'
    AND sl.is_revoked = FALSE
    AND (sl.expires_at IS NULL OR sl.expires_at > NOW())
    AND sl.permission IN ('view', 'download', 'duplicate', 'edit');
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_shared_link(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_shared_link(TEXT) TO anon, authenticated;

-- 4. Scoped presentation share bundle reader ('view' | 'download' | 'edit')
CREATE OR REPLACE FUNCTION public.get_shared_presentation_bundle(
  p_token TEXT,
  p_requested_mode TEXT DEFAULT 'view'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_token TEXT := NULLIF(TRIM(p_token), '');
  v_mode TEXT := LOWER(COALESCE(NULLIF(TRIM(p_requested_mode), ''), 'view'));
  v_link public.shared_links%ROWTYPE;
  v_pres public.presentations%ROWTYPE;
  v_link_creator_active BOOLEAN := FALSE;
  v_link_creator_authorized BOOLEAN := FALSE;
  v_can_edit_collaborator BOOLEAN := FALSE;
  v_include_hidden BOOLEAN := FALSE;
  v_include_notes BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL OR v_clean_token IS NULL OR LENGTH(v_clean_token) < 16 OR LENGTH(v_clean_token) > 128 THEN
    RETURN NULL;
  END IF;

  IF v_mode NOT IN ('view', 'download', 'edit') THEN
    RAISE EXCEPTION 'Invalid bundle mode (%): use duplicate_shared_presentation() for cloning', v_mode;
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot access shared presentation bundles';
  END IF;

  SELECT sl.* INTO v_link
  FROM public.shared_links sl
  WHERE sl.token = v_clean_token
    AND sl.resource_type = 'presentation'
    AND sl.is_revoked = FALSE
    AND (sl.expires_at IS NULL OR sl.expires_at > NOW());

  IF NOT FOUND OR v_link.permission NOT IN ('view', 'download', 'duplicate', 'edit') THEN
    RETURN NULL;
  END IF;

  IF v_mode = 'download' AND v_link.permission <> 'download' THEN
    RAISE EXCEPTION 'Share link permission (%) does not permit download export', v_link.permission;
  ELSIF v_mode = 'edit' AND v_link.permission <> 'edit' THEN
    RAISE EXCEPTION 'Share link permission (%) does not permit studio editing', v_link.permission;
  END IF;

  SELECT p.* INTO v_pres
  FROM public.presentations p
  JOIN public.profiles owner_prof ON owner_prof.id = p.created_by
  WHERE p.id = v_link.resource_id
    AND owner_prof.account_status = 'active';

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT (prof.account_status = 'active') INTO v_link_creator_active
  FROM public.profiles prof
  WHERE prof.id = v_link.created_by;

  IF NOT COALESCE(v_link_creator_active, FALSE) THEN
    RETURN NULL;
  END IF;

  v_link_creator_authorized :=
    v_link.created_by = v_pres.created_by
    OR (
      v_pres.workspace_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.workspace_members wm
        WHERE wm.workspace_id = v_pres.workspace_id
          AND wm.user_id = v_link.created_by
          AND wm.role IN ('owner', 'admin', 'editor')
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.invitations inv
      WHERE inv.presentation_id = v_pres.id
        AND inv.accepted_by = v_link.created_by
        AND inv.status = 'accepted'
        AND inv.role IN ('edit', 'manage')
    );

  IF NOT v_link_creator_authorized THEN
    RETURN NULL;
  END IF;

  IF v_mode = 'edit' THEN
    v_can_edit_collaborator := public.can_access_presentation(v_pres.id, TRUE);
    IF NOT v_can_edit_collaborator THEN
      RAISE EXCEPTION 'Edit access requires workspace editor membership or an accepted presentation invitation';
    END IF;
    v_include_hidden := TRUE;
    v_include_notes := TRUE;
  ELSE
    v_can_edit_collaborator := FALSE;
    v_include_hidden := FALSE;
    v_include_notes := FALSE;
  END IF;

  UPDATE public.shared_links
  SET access_count = access_count + 1,
      last_accessed_at = NOW()
  WHERE id = v_link.id;

  RETURN jsonb_build_object(
    'permission', v_link.permission,
    'granted_mode', v_mode,
    'can_edit', v_can_edit_collaborator,
    'presentation', jsonb_build_object(
      'id', v_pres.id,
      'title', v_pres.title,
      'description', CASE WHEN v_mode IN ('download', 'edit') THEN v_pres.description ELSE '' END,
      'content_category', v_pres.content_category,
      'aspect_ratio', v_pres.aspect_ratio,
      'canvas_width', v_pres.canvas_width,
      'canvas_height', v_pres.canvas_height,
      'dimension_unit', v_pres.dimension_unit,
      'default_transition', v_pres.default_transition,
      'header_footer_config', v_pres.header_footer_config,
      'theme_config', v_pres.theme_config
    ),
    'slides', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', s.id,
            'group_name', s.group_name,
            'sort_order', s.sort_order,
            'label', s.label,
            'background_config', s.background_config,
            'transition_config', s.transition_config,
            'duration_seconds', s.duration_seconds,
            'speaker_notes', CASE WHEN v_include_notes THEN s.speaker_notes ELSE '' END,
            'elements', COALESCE(
              (
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'id', el.id,
                    'element_type', el.element_type,
                    'layer_name', CASE WHEN v_mode = 'edit' THEN el.layer_name ELSE '' END,
                    'z_index', el.z_index,
                    'x', el.x,
                    'y', el.y,
                    'width', el.width,
                    'height', el.height,
                    'rotation', el.rotation,
                    'is_visible', el.is_visible,
                    'is_locked', CASE WHEN v_mode = 'edit' THEN el.is_locked ELSE FALSE END,
                    'content', el.content,
                    'style_config', el.style_config,
                    'animation_config', el.animation_config,
                    'metadata_binding', el.metadata_binding,
                    'blend_mode', el.blend_mode,
                    'mask_shape', el.mask_shape,
                    'crop_config', el.crop_config,
                    'filter_config', el.filter_config,
                    'glow_config', el.glow_config,
                    'group_id', CASE WHEN v_mode = 'edit' THEN el.group_id ELSE '' END
                  )
                  ORDER BY el.z_index
                )
                FROM public.slide_elements el
                WHERE el.slide_id = s.id
                  AND (v_include_hidden OR el.is_visible = TRUE)
              ),
              '[]'::jsonb
            )
          )
          ORDER BY s.sort_order
        )
        FROM public.presentation_slides s
        WHERE s.presentation_id = v_pres.id
      ),
      '[]'::jsonb
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_shared_presentation_bundle(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_shared_presentation_bundle(TEXT, TEXT) TO authenticated;

-- 5. Server-side clone RPC strictly for 'duplicate' presentation share links
CREATE OR REPLACE FUNCTION public.duplicate_shared_presentation(p_token TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_token TEXT := NULLIF(TRIM(p_token), '');
  v_link public.shared_links%ROWTYPE;
  v_src public.presentations%ROWTYPE;
  v_new_pres_id UUID;
  v_slide RECORD;
  v_new_slide_id UUID;
BEGIN
  IF v_uid IS NULL OR v_clean_token IS NULL OR LENGTH(v_clean_token) < 16 OR LENGTH(v_clean_token) > 128 THEN
    RAISE EXCEPTION 'Authentication and valid share token required';
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot duplicate presentations';
  END IF;

  SELECT sl.* INTO v_link
  FROM public.shared_links sl
  JOIN public.profiles creator ON creator.id = sl.created_by
  WHERE sl.token = v_clean_token
    AND sl.resource_type = 'presentation'
    AND sl.permission = 'duplicate'
    AND sl.is_revoked = FALSE
    AND (sl.expires_at IS NULL OR sl.expires_at > NOW())
    AND creator.account_status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Share link is invalid, expired, revoked, or does not permit duplication';
  END IF;

  SELECT p.* INTO v_src
  FROM public.presentations p
  JOIN public.profiles owner_prof ON owner_prof.id = p.created_by
  WHERE p.id = v_link.resource_id
    AND owner_prof.account_status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source presentation unavailable';
  END IF;

  IF NOT (
    v_link.created_by = v_src.created_by
    OR (
      v_src.workspace_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.workspace_members wm
        WHERE wm.workspace_id = v_src.workspace_id
          AND wm.user_id = v_link.created_by
          AND wm.role IN ('owner', 'admin', 'editor')
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.invitations inv
      WHERE inv.presentation_id = v_src.id
        AND inv.accepted_by = v_link.created_by
        AND inv.status = 'accepted'
        AND inv.role IN ('edit', 'manage')
    )
  ) THEN
    RAISE EXCEPTION 'Share link issuer is no longer authorized for this presentation';
  END IF;

  INSERT INTO public.presentations (
    title, description, workspace_id, ministry_id, folder_id, song_id,
    content_category, aspect_ratio, canvas_width, canvas_height, dimension_unit,
    default_transition, header_footer_config, theme_config, thumbnail_url,
    is_public, publication_status, submitted_at, reviewed_by, reviewed_at, published_at, review_note,
    created_by, updated_by
  ) VALUES (
    LEFT(COALESCE(NULLIF(TRIM(v_src.title), ''), 'Shared Presentation'), 130) || ' (Copy)',
    COALESCE(v_src.description, ''),
    NULL, NULL, NULL, NULL,
    v_src.content_category,
    v_src.aspect_ratio, v_src.canvas_width, v_src.canvas_height, v_src.dimension_unit,
    v_src.default_transition, v_src.header_footer_config, v_src.theme_config, '',
    FALSE, 'draft', NULL, NULL, NULL, NULL, '',
    v_uid, v_uid
  )
  RETURNING id INTO v_new_pres_id;

  FOR v_slide IN
    SELECT * FROM public.presentation_slides WHERE presentation_id = v_src.id ORDER BY sort_order
  LOOP
    INSERT INTO public.presentation_slides (
      presentation_id, group_name, sort_order, label, background_config, transition_config, speaker_notes, duration_seconds
    ) VALUES (
      v_new_pres_id, v_slide.group_name, v_slide.sort_order, v_slide.label,
      v_slide.background_config, v_slide.transition_config, '', v_slide.duration_seconds
    )
    RETURNING id INTO v_new_slide_id;

    INSERT INTO public.slide_elements (
      slide_id, element_type, layer_name, z_index, x, y, width, height, rotation,
      is_locked, is_visible, content, style_config, animation_config, metadata_binding,
      group_id, blend_mode, mask_shape, crop_config, filter_config, glow_config
    )
    SELECT
      v_new_slide_id, el.element_type, el.layer_name, el.z_index, el.x, el.y, el.width, el.height, el.rotation,
      FALSE, el.is_visible, el.content, el.style_config, el.animation_config, el.metadata_binding,
      el.group_id, el.blend_mode, el.mask_shape, el.crop_config, el.filter_config, el.glow_config
    FROM public.slide_elements el
    WHERE el.slide_id = v_slide.id AND el.is_visible = TRUE
    ORDER BY el.z_index;
  END LOOP;

  UPDATE public.shared_links
  SET access_count = access_count + 1,
      last_accessed_at = NOW()
  WHERE id = v_link.id;

  RETURN v_new_pres_id;
END;
$$;

REVOKE ALL ON FUNCTION public.duplicate_shared_presentation(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.duplicate_shared_presentation(TEXT) TO authenticated;

-- 6. Scoped song/lyrics/chords share bundle reader & duplicator (keeps private songs strictly scoped to token)
CREATE OR REPLACE FUNCTION public.get_shared_song_bundle(
  p_token TEXT,
  p_requested_mode TEXT DEFAULT 'view'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_token TEXT := NULLIF(TRIM(p_token), '');
  v_mode TEXT := LOWER(COALESCE(NULLIF(TRIM(p_requested_mode), ''), 'view'));
  v_link public.shared_links%ROWTYPE;
  v_song public.songs%ROWTYPE;
  v_link_creator_active BOOLEAN := FALSE;
  v_link_creator_authorized BOOLEAN := FALSE;
  v_can_edit BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL OR v_clean_token IS NULL OR LENGTH(v_clean_token) < 16 OR LENGTH(v_clean_token) > 128 THEN
    RETURN NULL;
  END IF;

  IF v_mode NOT IN ('view', 'download', 'edit') THEN
    RAISE EXCEPTION 'Invalid bundle mode (%): use duplicate_shared_song() for cloning', v_mode;
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot access shared songs';
  END IF;

  SELECT sl.* INTO v_link
  FROM public.shared_links sl
  WHERE sl.token = v_clean_token
    AND sl.resource_type IN ('song', 'lyrics', 'chords')
    AND sl.is_revoked = FALSE
    AND (sl.expires_at IS NULL OR sl.expires_at > NOW());

  IF NOT FOUND OR v_link.permission NOT IN ('view', 'download', 'duplicate', 'edit') THEN
    RETURN NULL;
  END IF;

  IF v_mode = 'download' AND v_link.permission <> 'download' THEN
    RAISE EXCEPTION 'Share link permission (%) does not permit download export', v_link.permission;
  ELSIF v_mode = 'edit' AND v_link.permission <> 'edit' THEN
    RAISE EXCEPTION 'Share link permission (%) does not permit editing', v_link.permission;
  END IF;

  SELECT s.* INTO v_song
  FROM public.songs s
  LEFT JOIN public.profiles owner_prof ON owner_prof.id = s.created_by
  WHERE s.id = v_link.resource_id
    AND s.moderation_status <> 'removed'
    AND (s.created_by IS NULL OR owner_prof.account_status = 'active');

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT (prof.account_status = 'active') INTO v_link_creator_active
  FROM public.profiles prof
  WHERE prof.id = v_link.created_by;

  IF NOT COALESCE(v_link_creator_active, FALSE) THEN
    RETURN NULL;
  END IF;

  v_link_creator_authorized :=
    v_link.created_by = v_song.created_by
    OR (v_song.is_public = TRUE AND v_song.moderation_status = 'published')
    OR (
      v_song.workspace_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.workspace_members wm
        WHERE wm.workspace_id = v_song.workspace_id
          AND wm.user_id = v_link.created_by
          AND wm.role IN ('owner', 'admin', 'editor')
      )
    );

  IF NOT v_link_creator_authorized THEN
    RETURN NULL;
  END IF;

  IF v_mode = 'edit' THEN
    v_can_edit := (
      v_song.created_by = v_uid
      OR public.is_platform_admin(v_uid)
      OR (v_song.workspace_id IS NOT NULL AND public.is_workspace_member(v_song.workspace_id, ARRAY['owner','admin','editor']))
    );
    IF NOT v_can_edit THEN
      RAISE EXCEPTION 'Edit access requires song ownership or workspace editor authorization';
    END IF;
  END IF;

  UPDATE public.shared_links
  SET access_count = access_count + 1,
      last_accessed_at = NOW()
  WHERE id = v_link.id;

  RETURN jsonb_build_object(
    'resource_type', v_link.resource_type,
    'permission', v_link.permission,
    'granted_mode', v_mode,
    'can_edit', v_can_edit,
    'song', jsonb_build_object(
      'id', v_song.id,
      'title', v_song.title,
      'slug', v_song.slug,
      'artist_name', v_song.artist_name,
      'worship_band', v_song.worship_band,
      'original_key', v_song.original_key,
      'tempo_bpm', v_song.tempo_bpm,
      'time_signature', v_song.time_signature,
      'language', v_song.language,
      'category_name', v_song.category_name,
      'bible_references', v_song.bible_references,
      'description', CASE WHEN v_mode IN ('download', 'edit') THEN v_song.description ELSE '' END,
      'cover_url', v_song.cover_url,
      'youtube_url', v_song.youtube_url,
      'youtube_videos', v_song.youtube_videos,
      'arrangement_order', v_song.arrangement_order,
      'credits', v_song.credits,
      'copyright_info', v_song.copyright_info
    ),
    'sections', CASE WHEN v_link.resource_type IN ('song', 'lyrics') THEN COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', ls.id,
            'section_type', ls.section_type,
            'section_label', ls.section_label,
            'sort_order', ls.sort_order,
            'content', ls.content
          )
          ORDER BY ls.sort_order
        )
        FROM public.lyric_sections ls
        WHERE ls.song_id = v_song.id
      ),
      '[]'::jsonb
    ) ELSE '[]'::jsonb END,
    'chord_pro', CASE WHEN v_link.resource_type IN ('song', 'chords') THEN COALESCE(
      (
        SELECT c.chord_pro_text
        FROM public.chords c
        WHERE c.song_id = v_song.id
        ORDER BY c.updated_at DESC
        LIMIT 1
      ),
      ''
    ) ELSE '' END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_shared_song_bundle(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_shared_song_bundle(TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.duplicate_shared_song(p_token TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_token TEXT := NULLIF(TRIM(p_token), '');
  v_link public.shared_links%ROWTYPE;
  v_src public.songs%ROWTYPE;
  v_new_song_id UUID := gen_random_uuid();
  v_new_slug TEXT;
  v_new_lyrics_id UUID;
  v_ch TEXT;
BEGIN
  IF v_uid IS NULL OR v_clean_token IS NULL OR LENGTH(v_clean_token) < 16 OR LENGTH(v_clean_token) > 128 THEN
    RAISE EXCEPTION 'Authentication and valid share token required';
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot duplicate songs';
  END IF;

  SELECT sl.* INTO v_link
  FROM public.shared_links sl
  JOIN public.profiles creator ON creator.id = sl.created_by
  WHERE sl.token = v_clean_token
    AND sl.resource_type IN ('song', 'lyrics', 'chords')
    AND sl.permission = 'duplicate'
    AND sl.is_revoked = FALSE
    AND (sl.expires_at IS NULL OR sl.expires_at > NOW())
    AND creator.account_status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Share link is invalid, expired, revoked, or does not permit duplication';
  END IF;

  SELECT s.* INTO v_src
  FROM public.songs s
  LEFT JOIN public.profiles owner_prof ON owner_prof.id = s.created_by
  WHERE s.id = v_link.resource_id
    AND s.moderation_status <> 'removed'
    AND (s.created_by IS NULL OR owner_prof.account_status = 'active');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source song unavailable';
  END IF;

  IF NOT (
    v_link.created_by = v_src.created_by
    OR (v_src.is_public = TRUE AND v_src.moderation_status = 'published')
    OR (
      v_src.workspace_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.workspace_members wm
        WHERE wm.workspace_id = v_src.workspace_id
          AND wm.user_id = v_link.created_by
          AND wm.role IN ('owner', 'admin', 'editor')
      )
    )
  ) THEN
    RAISE EXCEPTION 'Share link issuer is no longer authorized for this song';
  END IF;

  v_new_slug := LEFT(COALESCE(NULLIF(REGEXP_REPLACE(LOWER(v_src.slug || '-copy'), '[^a-z0-9-]+', '-', 'g'), ''), 'song-copy'), 80)
    || '-' || SUBSTR(REPLACE(v_new_song_id::text, '-', ''), 1, 6);

  INSERT INTO public.songs (
    id, title, slug, artist_name, worship_band, original_key, tempo_bpm, time_signature,
    language, category_name, mood_tags, occasion_tags, arrangement_order, bible_references, description,
    cover_url, youtube_url, youtube_videos, credits, copyright_info, license_type,
    has_lyrics, has_chords, is_featured, is_public, moderation_status, created_by
  ) VALUES (
    v_new_song_id,
    LEFT(COALESCE(NULLIF(TRIM(v_src.title), ''), 'Shared Song'), 130) || ' (Copy)',
    v_new_slug,
    v_src.artist_name, v_src.worship_band, v_src.original_key, v_src.tempo_bpm, v_src.time_signature,
    v_src.language, v_src.category_name, v_src.mood_tags, ARRAY[]::TEXT[], COALESCE(v_src.arrangement_order, '[]'::jsonb), v_src.bible_references, v_src.description,
    v_src.cover_url, v_src.youtube_url, COALESCE(v_src.youtube_videos, '[]'::jsonb),
    TRIM(BOTH ' •' FROM CONCAT_WS(' • ', NULLIF(v_src.credits, ''), 'Copied via share link from "' || v_src.title || '"')),
    v_src.copyright_info, v_src.license_type,
    v_src.has_lyrics, v_src.has_chords, FALSE, FALSE, 'unpublished', v_uid
  );

  IF v_link.resource_type IN ('song', 'lyrics') THEN
    INSERT INTO public.lyrics (song_id, language, version_name, arrangement_order, created_by, updated_by)
    VALUES (v_new_song_id, v_src.language, 'Standard', COALESCE(v_src.arrangement_order, '[]'::jsonb), v_uid, v_uid)
    RETURNING id INTO v_new_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content)
    SELECT v_new_lyrics_id, v_new_song_id, ls.section_type, ls.section_label, ls.sort_order, ls.content
    FROM public.lyric_sections ls
    WHERE ls.song_id = v_src.id
    ORDER BY ls.sort_order;
  END IF;

  IF v_link.resource_type IN ('song', 'chords') THEN
    SELECT c.chord_pro_text INTO v_ch
    FROM public.chords c
    WHERE c.song_id = v_src.id
    ORDER BY c.updated_at DESC
    LIMIT 1;

    IF COALESCE(TRIM(v_ch), '') <> '' THEN
      INSERT INTO public.chords (song_id, musical_key, chord_pro_text, created_by)
      VALUES (v_new_song_id, v_src.original_key, v_ch, v_uid);
    END IF;
  END IF;

  UPDATE public.shared_links
  SET access_count = access_count + 1,
      last_accessed_at = NOW()
  WHERE id = v_link.id;

  RETURN v_new_slug;
END;
$$;

REVOKE ALL ON FUNCTION public.duplicate_shared_song(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.duplicate_shared_song(TEXT) TO authenticated;

-- 7. Anon-safe public creator profile RPCs matching public_creator_profiles (010)
CREATE OR REPLACE FUNCTION public.get_public_creator_profile(p_username TEXT)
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
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p.id, p.username, p.display_name, p.avatar_url,
    p.church_name, p.role_title, p.bio, p.country_region,
    p.ministry_interests, p.is_public, p.created_at
  FROM public.profiles p
  WHERE p.is_public = TRUE
    AND p.account_status = 'active'
    AND p.username IS NOT NULL
    AND LENGTH(TRIM(COALESCE(p_username, ''))) BETWEEN 3 AND 64
    AND LOWER(p.username) = LOWER(TRIM(p_username))
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_public_creator_profiles(p_ids UUID[])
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
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p.id, p.username, p.display_name, p.avatar_url,
    p.church_name, p.role_title, p.bio, p.country_region,
    p.ministry_interests, p.is_public, p.created_at
  FROM public.profiles p
  WHERE p.is_public = TRUE
    AND p.account_status = 'active'
    AND p.username IS NOT NULL
    AND p_ids IS NOT NULL
    AND cardinality(p_ids) > 0
    AND p.id = ANY(
      ARRAY(
        SELECT DISTINCT u
        FROM unnest(p_ids) AS u
        WHERE u IS NOT NULL
        LIMIT 100
      )
    );
$$;

REVOKE ALL ON FUNCTION public.get_public_creator_profile(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_creator_profiles(UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_creator_profile(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_creator_profiles(UUID[]) TO anon, authenticated;

-- 8. Persist optional church_name metadata on new user signup (010 compatibility update)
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

  INSERT INTO public.profiles (id, email, full_name, display_name, username, avatar_url, church_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.raw_user_meta_data->>'display_name', NEW.raw_user_meta_data->>'full_name', split_part(COALESCE(NEW.email, 'Member'), '@', 1)),
    gen_username,
    COALESCE(NEW.raw_user_meta_data->>'avatar_url', ''),
    COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'church_name'), ''), '')
  )
  ON CONFLICT (id) DO UPDATE SET
    username = COALESCE(NULLIF(public.profiles.username, ''), EXCLUDED.username),
    church_name = COALESCE(NULLIF(public.profiles.church_name, ''), EXCLUDED.church_name)
  WHERE NULLIF(public.profiles.username, '') IS NULL
     OR NULLIF(public.profiles.church_name, '') IS NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- 9. Admin-only non-destructive song merge impact counts (handles private user favourites/collections/plans accurately)
CREATE OR REPLACE FUNCTION public.get_song_merge_reference_counts_admin(p_song_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_platform_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Platform administrator authorization required';
  END IF;

  IF p_song_id IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'favourites', (SELECT COUNT(*)::INT FROM public.song_favourites WHERE song_id = p_song_id),
    'likes', (SELECT COUNT(*)::INT FROM public.content_likes WHERE content_type = 'song' AND content_id = p_song_id),
    'votes', (SELECT COUNT(*)::INT FROM public.content_votes WHERE content_type = 'song' AND content_id = p_song_id),
    'comments', (SELECT COUNT(*)::INT FROM public.comments WHERE resource_type = 'song' AND resource_id = p_song_id),
    'suggestions', (SELECT COUNT(*)::INT FROM public.song_edit_suggestions WHERE song_id = p_song_id),
    'collections', (SELECT COUNT(*)::INT FROM public.collection_songs WHERE song_id = p_song_id),
    'servicePlans', (SELECT COUNT(*)::INT FROM public.service_plan_items WHERE song_id = p_song_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_song_merge_reference_counts_admin(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_song_merge_reference_counts_admin(UUID) TO authenticated;

COMMIT;
