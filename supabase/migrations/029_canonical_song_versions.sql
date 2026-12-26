-- ============================================================================
-- Migration 029 (UNAPPLIED LOCAL DRAFT FOR REVIEW):
-- Canonical Song Musical Versions (`public.song_versions`),
-- Integration References (`presentations`, `service_plan_items`),
-- Safe Consolidation RPC, Merge-Revert Sync, Backfill & Audit Logging
-- Preserves migrations 001-028 cleanly.
-- ============================================================================

BEGIN;

-- 1. First-class Musical Versions child table referencing canonical public.songs(id)
CREATE TABLE IF NOT EXISTS public.song_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  version_label TEXT NOT NULL DEFAULT '',
  musical_key TEXT NOT NULL DEFAULT 'C',
  tempo_bpm INT CHECK (tempo_bpm IS NULL OR tempo_bpm BETWEEN 20 AND 300),
  time_signature TEXT NOT NULL DEFAULT '4/4',
  language TEXT NOT NULL DEFAULT 'English',
  arrangement_name TEXT NOT NULL DEFAULT '',
  lyrics_text TEXT NOT NULL DEFAULT '',
  chord_pro_text TEXT NOT NULL DEFAULT '',
  arrangement_order JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT NOT NULL DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  moderation_status TEXT NOT NULL DEFAULT 'published'
    CHECK (moderation_status IN ('published', 'unpublished', 'hidden', 'removed')),
  source_legacy_song_id UUID REFERENCES public.songs(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_song_versions_canonical
  ON public.song_versions(canonical_song_id, is_default DESC, created_at ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_song_versions_unique_sig
  ON public.song_versions (
    canonical_song_id,
    LOWER(TRIM(musical_key)),
    COALESCE(tempo_bpm, 0),
    LOWER(TRIM(time_signature)),
    LOWER(TRIM(language)),
    LOWER(TRIM(version_label))
  )
  WHERE moderation_status <> 'removed';

CREATE UNIQUE INDEX IF NOT EXISTS idx_song_versions_single_default
  ON public.song_versions(canonical_song_id)
  WHERE is_default = TRUE AND moderation_status <> 'removed';

DROP TRIGGER IF EXISTS trg_song_versions_updated_at ON public.song_versions;
CREATE TRIGGER trg_song_versions_updated_at BEFORE UPDATE ON public.song_versions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.song_versions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.song_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.song_versions TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.song_versions TO authenticated;

-- 2. Extend presentations & service_plan_items additively to preserve selected version
ALTER TABLE public.presentations
  ADD COLUMN IF NOT EXISTS song_version_id UUID REFERENCES public.song_versions(id) ON DELETE SET NULL;

ALTER TABLE public.service_plan_items
  ADD COLUMN IF NOT EXISTS song_version_id UUID REFERENCES public.song_versions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_presentations_song_version ON public.presentations(song_version_id)
  WHERE song_version_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_service_plan_items_song_version ON public.service_plan_items(song_version_id)
  WHERE song_version_id IS NOT NULL;

-- 3. Governance & RLS on public.song_versions (Owner > Superadmin > Admin > Creator; suspended blocked)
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
  v_creator_is_super BOOLEAN := FALSE;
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
    RAISE EXCEPTION 'Authenticated session required to manage song versions.';
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot create, edit, or delete song versions.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(v_uid);
  v_is_super := public.is_super_admin(v_uid);
  v_is_admin := public.is_platform_admin(v_uid);

  IF TG_OP = 'DELETE' THEN
    IF OLD.is_default = TRUE AND NOT v_is_owner THEN
      RAISE EXCEPTION 'Default canonical musical version cannot be deleted directly.';
    END IF;
    IF OLD.created_by = v_owner_id AND NOT v_is_owner THEN
      RAISE EXCEPTION 'Only the permanent Owner may delete Owner-created song versions.';
    END IF;
    IF NOT v_is_super AND OLD.created_by IS DISTINCT FROM v_uid THEN
      IF NOT v_is_admin THEN
        RAISE EXCEPTION 'You can only delete your own song versions.';
      END IF;
      SELECT EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = OLD.created_by) INTO v_creator_is_super;
      IF v_creator_is_super OR COALESCE(OLD.is_public, FALSE) = FALSE THEN
        RAISE EXCEPTION 'You do not have permission to delete this song version.';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  SELECT * INTO v_canon FROM public.songs WHERE id = NEW.canonical_song_id;
  IF NOT FOUND OR v_canon.merged_into_song_id IS NOT NULL OR v_canon.moderation_status = 'removed' THEN
    RAISE EXCEPTION 'Target canonical song does not exist or has been merged/removed.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Prevent attaching versions to another creator's private/unpublished/hidden song
    IF NOT v_is_owner AND v_canon.created_by IS DISTINCT FROM v_uid THEN
      IF v_canon.is_public IS DISTINCT FROM TRUE
         OR COALESCE(v_canon.moderation_status, 'published') <> 'published' THEN
        IF NOT (v_is_super AND v_canon.created_by IS DISTINCT FROM v_owner_id) THEN
          RAISE EXCEPTION 'Cannot add musical versions to another user''s private or unpublished song.';
        END IF;
      END IF;
    END IF;

    IF NEW.created_by IS DISTINCT FROM v_uid AND NOT v_is_admin THEN
      RAISE EXCEPTION 'Song version created_by must match authenticated user.';
    END IF;
    NEW.created_by := COALESCE(NEW.created_by, v_uid);

    -- Prevent setting source_legacy_song_id arbitrarily from client REST
    IF NOT v_is_super THEN
      NEW.source_legacy_song_id := NULL;
    END IF;

    -- Owner protection: non-Owners cannot set default OR publish directly onto Owner-managed songs
    IF v_canon.created_by = v_owner_id AND NOT v_is_owner THEN
      IF NEW.is_default = TRUE THEN
        RAISE EXCEPTION 'Only the permanent Owner may set a default version on Owner-managed songs.';
      END IF;
      NEW.is_public := FALSE;
      NEW.moderation_status := 'unpublished';
    ELSIF NOT v_is_admin AND v_canon.created_by IS DISTINCT FROM v_uid THEN
      -- Contributors on another creator's public song must save as private/submitted rather than self-publishing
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

  -- UPDATE guards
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

  IF (OLD.created_by = v_owner_id OR v_canon.created_by = v_owner_id) AND NOT v_is_owner THEN
    IF OLD.created_by = v_owner_id THEN
      RAISE EXCEPTION 'Only the permanent Owner may edit Owner-created song versions.';
    END IF;
  END IF;

  IF NOT v_is_super AND OLD.created_by IS DISTINCT FROM v_uid THEN
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'You cannot edit another creator''s musical version.';
    END IF;
    SELECT EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = OLD.created_by) INTO v_creator_is_super;
    IF v_creator_is_super THEN
      RAISE EXCEPTION 'Only Owner or Superadmins may modify Superadmin song versions.';
    END IF;
  END IF;

  IF NEW.is_default IS DISTINCT FROM OLD.is_default AND NOT v_is_owner THEN
    IF v_canon.created_by = v_owner_id OR (NOT v_is_super AND v_canon.created_by IS DISTINCT FROM v_uid) THEN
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
REVOKE ALL ON FUNCTION public.protect_song_version_governance() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_song_version_governance ON public.song_versions;
CREATE TRIGGER trg_protect_song_version_governance
  BEFORE INSERT OR UPDATE OR DELETE ON public.song_versions
  FOR EACH ROW EXECUTE FUNCTION public.protect_song_version_governance();

DROP TRIGGER IF EXISTS trg_audit_song_versions ON public.song_versions;
CREATE TRIGGER trg_audit_song_versions
  AFTER INSERT OR UPDATE OR DELETE ON public.song_versions
  FOR EACH ROW EXECUTE FUNCTION public.trg_capture_platform_audit();

DROP POLICY IF EXISTS "Public or own song versions viewable" ON public.song_versions;
CREATE POLICY "Public or own song versions viewable"
  ON public.song_versions FOR SELECT
  USING (
    public.is_platform_admin(auth.uid())
    OR created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.songs s
      WHERE s.id = song_versions.canonical_song_id
        AND (
          s.created_by = auth.uid()
          OR (
            s.is_public = TRUE
            AND COALESCE(s.moderation_status, 'published') = 'published'
            AND s.merged_into_song_id IS NULL
            AND song_versions.is_public = TRUE
            AND song_versions.moderation_status = 'published'
          )
        )
    )
  );

DROP POLICY IF EXISTS "Authenticated creators add song versions" ON public.song_versions;
CREATE POLICY "Authenticated creators add song versions"
  ON public.song_versions FOR INSERT TO authenticated
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND (
      public.is_platform_owner(auth.uid())
      OR (
        public.is_super_admin(auth.uid())
        AND EXISTS (
          SELECT 1 FROM public.songs s
          WHERE s.id = song_versions.canonical_song_id
            AND s.merged_into_song_id IS NULL
            AND (
              s.created_by IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
              OR (
                created_by = auth.uid()
                AND is_default = FALSE
                AND is_public = FALSE
                AND moderation_status = 'unpublished'
              )
            )
        )
      )
      OR (
        created_by = auth.uid()
        AND is_default = FALSE
        AND EXISTS (
          SELECT 1 FROM public.songs s
          WHERE s.id = song_versions.canonical_song_id
            AND s.merged_into_song_id IS NULL
            AND (
              (s.created_by = auth.uid() AND moderation_status IN ('published', 'unpublished'))
              OR (
                s.is_public = TRUE
                AND COALESCE(s.moderation_status, 'published') = 'published'
                AND is_public = FALSE
                AND moderation_status = 'unpublished'
              )
            )
        )
      )
    )
  );

DROP POLICY IF EXISTS "Creators or admins update song versions" ON public.song_versions;
CREATE POLICY "Creators or admins update song versions"
  ON public.song_versions FOR UPDATE TO authenticated
  USING (
    public.is_platform_owner(auth.uid())
    OR (
      public.is_super_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND created_by IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
    )
    OR (
      public.is_platform_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND created_by IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = created_by)
    )
    OR (
      created_by = auth.uid()
      AND NOT public.is_user_suspended(auth.uid())
    )
  )
  WITH CHECK (
    public.is_platform_owner(auth.uid())
    OR (
      public.is_super_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND created_by IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
    )
    OR (
      public.is_platform_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND created_by IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = created_by)
    )
    OR (
      created_by = auth.uid()
      AND NOT public.is_user_suspended(auth.uid())
      AND moderation_status IN ('published', 'unpublished')
    )
  );

DROP POLICY IF EXISTS "Creators or admins delete song versions" ON public.song_versions;
CREATE POLICY "Creators or admins delete song versions"
  ON public.song_versions FOR DELETE TO authenticated
  USING (
    public.is_platform_owner(auth.uid())
    OR (
      public.is_super_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND is_default = FALSE
      AND created_by IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
    )
    OR (
      public.is_platform_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND is_default = FALSE
      AND is_public = TRUE
      AND created_by IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = created_by)
    )
    OR (
      created_by = auth.uid()
      AND is_default = FALSE
      AND NOT public.is_user_suspended(auth.uid())
    )
  );

-- 4. Safe Admin RPC to consolidate a separate song row as a Musical Version under a Canonical Song
CREATE OR REPLACE FUNCTION public.admin_consolidate_song_as_version(
  p_canonical_song_id UUID,
  p_variant_song_id UUID,
  p_version_label TEXT DEFAULT '',
  p_reason TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_pri public.songs%ROWTYPE;
  v_sec public.songs%ROWTYPE;
  v_first_id UUID;
  v_second_id UUID;
  v_sec_lyrics TEXT := '';
  v_sec_chords TEXT := '';
  v_sec_key TEXT;
  v_sec_ts TEXT;
  v_sec_lang TEXT;
  v_label TEXT;
  v_version_id UUID;
  v_plan_item_ids UUID[];
  v_pres_ids UUID[];
  v_comment_ids UUID[];
  v_sug_ids UUID[];
  v_sec_fav_users UUID[];
  v_ins_fav_users UUID[];
  v_sec_col_rows JSONB;
  v_sec_like_users UUID[];
  v_ins_like_users UUID[];
  v_sec_votes JSONB;
  v_ins_vote_users UUID[];
  v_merge_id UUID;
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) OR public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Active Owner or Superadmin authorization required to consolidate song versions.';
  END IF;
  IF p_canonical_song_id IS NULL OR p_variant_song_id IS NULL OR p_canonical_song_id = p_variant_song_id THEN
    RAISE EXCEPTION 'Two distinct song IDs are required for version consolidation.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_first_id := LEAST(p_canonical_song_id, p_variant_song_id);
  v_second_id := GREATEST(p_canonical_song_id, p_variant_song_id);
  PERFORM pg_advisory_xact_lock(hashtext('lc_song_merge:' || v_first_id::text || ':' || v_second_id::text));

  PERFORM 1 FROM public.songs WHERE id = v_first_id FOR UPDATE;
  PERFORM 1 FROM public.songs WHERE id = v_second_id FOR UPDATE;

  SELECT * INTO v_pri FROM public.songs WHERE id = p_canonical_song_id;
  SELECT * INTO v_sec FROM public.songs WHERE id = p_variant_song_id;

  IF v_pri.id IS NULL OR v_sec.id IS NULL THEN
    RAISE EXCEPTION 'Canonical or variant song could not be found.';
  END IF;
  IF (v_pri.created_by = v_owner_id OR v_sec.created_by = v_owner_id) AND NOT public.is_platform_owner(v_uid) THEN
    RAISE EXCEPTION 'Only the permanent Owner may consolidate Owner-managed songs.';
  END IF;
  IF v_pri.merged_into_song_id IS NOT NULL OR v_pri.moderation_status = 'removed' THEN
    RAISE EXCEPTION 'Chosen canonical song has already been merged or removed.';
  END IF;
  IF v_sec.merged_into_song_id IS NOT NULL OR v_sec.moderation_status = 'removed' THEN
    RAISE EXCEPTION 'This variant song record was already merged or consolidated earlier.';
  END IF;

  SELECT COALESCE(string_agg('[' || section_label || E']\n' || content, E'\n\n' ORDER BY sort_order ASC), '')
  INTO v_sec_lyrics
  FROM public.lyric_sections
  WHERE song_id = p_variant_song_id;

  SELECT COALESCE((SELECT chord_pro_text FROM public.chords WHERE song_id = p_variant_song_id LIMIT 1), '')
  INTO v_sec_chords;

  v_sec_key := COALESCE(NULLIF(TRIM(v_sec.original_key), ''), 'C');
  v_sec_ts := COALESCE(NULLIF(TRIM(v_sec.time_signature), ''), '4/4');
  v_sec_lang := COALESCE(NULLIF(TRIM(v_sec.language), ''), 'English');
  v_label := COALESCE(
    NULLIF(TRIM(p_version_label), ''),
    'Key ' || v_sec_key || CASE WHEN v_sec.tempo_bpm IS NOT NULL THEN ' • ' || v_sec.tempo_bpm::text || ' BPM' ELSE '' END
  );

  -- Ensure canonical has a default version row before adding consolidated version
  INSERT INTO public.song_versions (
    canonical_song_id, version_label, musical_key, tempo_bpm, time_signature, language,
    arrangement_name, is_default, is_public, moderation_status, created_by
  )
  SELECT
    v_pri.id,
    'Default • Key ' || COALESCE(NULLIF(TRIM(v_pri.original_key), ''), 'C'),
    COALESCE(NULLIF(TRIM(v_pri.original_key), ''), 'C'),
    v_pri.tempo_bpm,
    COALESCE(NULLIF(TRIM(v_pri.time_signature), ''), '4/4'),
    COALESCE(NULLIF(TRIM(v_pri.language), ''), 'English'),
    'Canonical Original',
    TRUE,
    COALESCE(v_pri.is_public, TRUE),
    COALESCE(v_pri.moderation_status, 'published'),
    v_pri.created_by
  WHERE NOT EXISTS (
    SELECT 1 FROM public.song_versions sv
    WHERE sv.canonical_song_id = v_pri.id AND sv.is_default = TRUE AND sv.moderation_status <> 'removed'
  );

  IF EXISTS (
    SELECT 1 FROM public.song_versions sv
    WHERE sv.canonical_song_id = p_canonical_song_id
      AND sv.moderation_status <> 'removed'
      AND LOWER(TRIM(sv.musical_key)) = LOWER(TRIM(v_sec_key))
      AND COALESCE(sv.tempo_bpm, 0) = COALESCE(v_sec.tempo_bpm, 0)
      AND LOWER(TRIM(sv.time_signature)) = LOWER(TRIM(v_sec_ts))
      AND LOWER(TRIM(sv.language)) = LOWER(TRIM(v_sec_lang))
      AND LOWER(TRIM(sv.version_label)) = LOWER(TRIM(v_label))
  ) THEN
    RAISE EXCEPTION 'A musical version with identical Key, BPM, Meter, Language, and Label already exists on this canonical song. Provide a distinct version label or use Exact Duplicate Merge instead.';
  END IF;

  INSERT INTO public.song_versions (
    canonical_song_id, version_label, musical_key, tempo_bpm, time_signature, language,
    arrangement_name, lyrics_text, chord_pro_text, arrangement_order, notes,
    is_default, is_public, moderation_status, source_legacy_song_id, created_by
  ) VALUES (
    p_canonical_song_id,
    v_label,
    v_sec_key,
    v_sec.tempo_bpm,
    v_sec_ts,
    v_sec_lang,
    v_label,
    v_sec_lyrics,
    v_sec_chords,
    COALESCE(v_sec.arrangement_order, '[]'::jsonb),
    COALESCE(NULLIF(TRIM(p_reason), ''), 'Consolidated from separate song record'),
    FALSE,
    COALESCE(v_sec.is_public, TRUE),
    COALESCE(NULLIF(v_sec.moderation_status, ''), 'published'),
    p_variant_song_id,
    COALESCE(v_sec.created_by, v_uid)
  )
  RETURNING id INTO v_version_id;

  -- Capture exact moved references for clean recovery
  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_plan_item_ids FROM public.service_plan_items WHERE song_id = p_variant_song_id;
  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_pres_ids FROM public.presentations WHERE song_id = p_variant_song_id;
  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_comment_ids FROM public.comments WHERE resource_type = 'song' AND resource_id = p_variant_song_id;
  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_sug_ids FROM public.song_edit_suggestions WHERE song_id = p_variant_song_id;

  SELECT COALESCE(array_agg(user_id), '{}'::uuid[]) INTO v_sec_fav_users
  FROM public.song_favourites WHERE song_id = p_variant_song_id;
  SELECT COALESCE(array_agg(sf.user_id), '{}'::uuid[]) INTO v_ins_fav_users
  FROM public.song_favourites sf WHERE sf.song_id = p_variant_song_id
    AND NOT EXISTS (SELECT 1 FROM public.song_favourites pf WHERE pf.song_id = p_canonical_song_id AND pf.user_id = sf.user_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object('collection_id', cs.collection_id, 'sort_order', cs.sort_order, 'chosen_key', cs.chosen_key, 'notes', cs.notes, 'presentation_id', cs.presentation_id, 'added_by', cs.added_by)), '[]'::jsonb)
  INTO v_sec_col_rows
  FROM public.collection_songs cs WHERE cs.song_id = p_variant_song_id;

  SELECT COALESCE(array_agg(user_id), '{}'::uuid[]) INTO v_sec_like_users
  FROM public.content_likes WHERE content_type = 'song' AND content_id = p_variant_song_id;
  SELECT COALESCE(array_agg(sl.user_id), '{}'::uuid[]) INTO v_ins_like_users
  FROM public.content_likes sl WHERE sl.content_type = 'song' AND sl.content_id = p_variant_song_id
    AND NOT EXISTS (SELECT 1 FROM public.content_likes pl WHERE pl.content_type = 'song' AND pl.content_id = p_canonical_song_id AND pl.user_id = sl.user_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', user_id, 'vote_value', vote_value)), '[]'::jsonb) INTO v_sec_votes
  FROM public.content_votes WHERE content_type = 'song' AND content_id = p_variant_song_id;
  SELECT COALESCE(array_agg(sv.user_id), '{}'::uuid[]) INTO v_ins_vote_users
  FROM public.content_votes sv WHERE sv.content_type = 'song' AND sv.content_id = p_variant_song_id
    AND NOT EXISTS (SELECT 1 FROM public.content_votes pv WHERE pv.content_type = 'song' AND pv.content_id = p_canonical_song_id AND pv.user_id = sv.user_id);

  INSERT INTO public.song_favourites (user_id, song_id)
  SELECT user_id, p_canonical_song_id FROM public.song_favourites WHERE song_id = p_variant_song_id
  ON CONFLICT (user_id, song_id) DO NOTHING;
  DELETE FROM public.song_favourites WHERE song_id = p_variant_song_id;

  INSERT INTO public.collection_songs (collection_id, song_id, sort_order, chosen_key, notes, presentation_id, added_by)
  SELECT collection_id, p_canonical_song_id, sort_order, chosen_key, notes, presentation_id, added_by
  FROM public.collection_songs WHERE song_id = p_variant_song_id
  ON CONFLICT (collection_id, song_id) DO NOTHING;
  DELETE FROM public.collection_songs WHERE song_id = p_variant_song_id;

  INSERT INTO public.content_likes (user_id, content_type, content_id)
  SELECT user_id, 'song', p_canonical_song_id FROM public.content_likes
  WHERE content_type = 'song' AND content_id = p_variant_song_id
  ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
  DELETE FROM public.content_likes WHERE content_type = 'song' AND content_id = p_variant_song_id;

  INSERT INTO public.content_votes (user_id, content_type, content_id, vote_value)
  SELECT user_id, 'song', p_canonical_song_id, vote_value FROM public.content_votes
  WHERE content_type = 'song' AND content_id = p_variant_song_id
  ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
  DELETE FROM public.content_votes WHERE content_type = 'song' AND content_id = p_variant_song_id;

  UPDATE public.service_plan_items
  SET song_id = p_canonical_song_id, song_version_id = COALESCE(song_version_id, v_version_id)
  WHERE song_id = p_variant_song_id;

  UPDATE public.presentations
  SET song_id = p_canonical_song_id, song_version_id = COALESCE(song_version_id, v_version_id)
  WHERE song_id = p_variant_song_id;

  UPDATE public.comments SET resource_id = p_canonical_song_id
  WHERE resource_type = 'song' AND resource_id = p_variant_song_id;

  UPDATE public.song_edit_suggestions SET song_id = p_canonical_song_id
  WHERE song_id = p_variant_song_id;

  UPDATE public.songs
  SET is_public = FALSE,
      moderation_status = 'removed',
      merged_into_song_id = p_canonical_song_id,
      moderated_by = v_uid,
      moderated_at = NOW(),
      moderation_note = COALESCE(NULLIF(TRIM(p_reason), ''), 'Consolidated as musical version ' || v_version_id::text || ' of canonical song ' || p_canonical_song_id::text),
      updated_at = NOW()
  WHERE id = p_variant_song_id;

  INSERT INTO public.song_merge_history (
    canonical_song_id, merged_song_id, canonical_song_title, merged_song_title,
    merged_song_snapshot, moved_references, merged_by, merge_reason
  ) VALUES (
    p_canonical_song_id,
    p_variant_song_id,
    v_pri.title,
    v_sec.title,
    to_jsonb(v_sec),
    jsonb_build_object(
      'consolidated_version_id', v_version_id,
      'service_plan_item_ids', to_jsonb(v_plan_item_ids),
      'presentation_ids', to_jsonb(v_pres_ids),
      'comment_ids', to_jsonb(v_comment_ids),
      'suggestion_ids', to_jsonb(v_sug_ids),
      'secondary_favourite_users', to_jsonb(v_sec_fav_users),
      'inserted_favourite_users', to_jsonb(v_ins_fav_users),
      'secondary_collection_rows', v_sec_col_rows,
      'secondary_like_users', to_jsonb(v_sec_like_users),
      'inserted_like_users', to_jsonb(v_ins_like_users),
      'secondary_votes', v_sec_votes,
      'inserted_vote_users', to_jsonb(v_ins_vote_users)
    ),
    v_uid,
    COALESCE(NULLIF(TRIM(p_reason), ''), 'Consolidated as musical version: ' || v_label)
  )
  RETURNING id INTO v_merge_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'song_consolidated_as_version',
    'song',
    p_canonical_song_id,
    format('Consolidated "%s" (%s) as a musical version of "%s".', v_sec.title, v_label, v_pri.title),
    jsonb_build_object('merge_id', v_merge_id, 'version_id', v_version_id, 'variant_song_id', p_variant_song_id)
  );

  RETURN v_version_id;
END;
$$;
ALTER FUNCTION public.admin_consolidate_song_as_version(UUID, UUID, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_consolidate_song_as_version(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_consolidate_song_as_version(UUID, UUID, TEXT, TEXT) TO authenticated;

-- Automatically clean up consolidated song_versions, favourites/likes/votes/collections & song_version_id links on restore
CREATE OR REPLACE FUNCTION public.cleanup_consolidated_version_on_merge_revert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ver_id UUID;
  v_refs JSONB;
  v_sec_fav_users UUID[];
  v_ins_fav_users UUID[];
  v_sec_like_users UUID[];
  v_ins_like_users UUID[];
  v_ins_vote_users UUID[];
BEGIN
  IF NEW.merge_status = 'reverted' AND OLD.merge_status = 'merged' THEN
    v_refs := COALESCE(NEW.moved_references, '{}'::jsonb);
    IF NULLIF(v_refs->>'consolidated_version_id', '') IS NOT NULL THEN
      v_ver_id := (v_refs->>'consolidated_version_id')::uuid;

      UPDATE public.presentations
      SET song_version_id = NULL
      WHERE song_version_id = v_ver_id;

      UPDATE public.service_plan_items
      SET song_version_id = NULL
      WHERE song_version_id = v_ver_id;

      UPDATE public.song_versions
      SET moderation_status = 'removed',
          is_public = FALSE,
          updated_at = NOW()
      WHERE id = v_ver_id;
    END IF;

    -- Restore favourites, likes, votes, and collections if tracked
    SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_sec_fav_users
    FROM jsonb_array_elements_text(COALESCE(v_refs->'secondary_favourite_users', '[]'::jsonb)) AS t(x);
    IF array_length(v_sec_fav_users, 1) > 0 THEN
      INSERT INTO public.song_favourites (user_id, song_id)
      SELECT u_id, NEW.merged_song_id FROM unnest(v_sec_fav_users) AS t(u_id)
      JOIN public.profiles p ON p.id = u_id
      ON CONFLICT (user_id, song_id) DO NOTHING;
    END IF;
    SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_ins_fav_users
    FROM jsonb_array_elements_text(COALESCE(v_refs->'inserted_favourite_users', '[]'::jsonb)) AS t(x);
    IF array_length(v_ins_fav_users, 1) > 0 THEN
      DELETE FROM public.song_favourites WHERE song_id = NEW.canonical_song_id AND user_id = ANY(v_ins_fav_users);
    END IF;

    SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_sec_like_users
    FROM jsonb_array_elements_text(COALESCE(v_refs->'secondary_like_users', '[]'::jsonb)) AS t(x);
    IF array_length(v_sec_like_users, 1) > 0 THEN
      INSERT INTO public.content_likes (user_id, content_type, content_id)
      SELECT u_id, 'song', NEW.merged_song_id FROM unnest(v_sec_like_users) AS t(u_id)
      JOIN public.profiles p ON p.id = u_id
      ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
    END IF;
    SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_ins_like_users
    FROM jsonb_array_elements_text(COALESCE(v_refs->'inserted_like_users', '[]'::jsonb)) AS t(x);
    IF array_length(v_ins_like_users, 1) > 0 THEN
      DELETE FROM public.content_likes WHERE content_type = 'song' AND content_id = NEW.canonical_song_id AND user_id = ANY(v_ins_like_users);
    END IF;

    IF jsonb_typeof(v_refs->'secondary_votes') = 'array' AND jsonb_array_length(v_refs->'secondary_votes') > 0 THEN
      INSERT INTO public.content_votes (user_id, content_type, content_id, vote_value)
      SELECT (item->>'user_id')::uuid, 'song', NEW.merged_song_id, (item->>'vote_value')::smallint
      FROM jsonb_array_elements(v_refs->'secondary_votes') AS t(item)
      JOIN public.profiles p ON p.id = (item->>'user_id')::uuid
      ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
    END IF;
    SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_ins_vote_users
    FROM jsonb_array_elements_text(COALESCE(v_refs->'inserted_vote_users', '[]'::jsonb)) AS t(x);
    IF array_length(v_ins_vote_users, 1) > 0 THEN
      DELETE FROM public.content_votes WHERE content_type = 'song' AND content_id = NEW.canonical_song_id AND user_id = ANY(v_ins_vote_users);
    END IF;

    IF jsonb_typeof(v_refs->'secondary_collection_rows') = 'array' AND jsonb_array_length(v_refs->'secondary_collection_rows') > 0 THEN
      INSERT INTO public.collection_songs (collection_id, song_id, sort_order, chosen_key, notes, presentation_id, added_by)
      SELECT
        (item->>'collection_id')::uuid,
        NEW.merged_song_id,
        COALESCE((item->>'sort_order')::int, 0),
        COALESCE(item->>'chosen_key', ''),
        COALESCE(item->>'notes', ''),
        NULLIF(item->>'presentation_id', '')::uuid,
        NULLIF(item->>'added_by', '')::uuid
      FROM jsonb_array_elements(v_refs->'secondary_collection_rows') AS t(item)
      ON CONFLICT (collection_id, song_id) DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.cleanup_consolidated_version_on_merge_revert() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cleanup_consolidated_version_on_merge_revert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_cleanup_consolidated_version_on_merge_revert ON public.song_merge_history;
CREATE TRIGGER trg_cleanup_consolidated_version_on_merge_revert
  AFTER UPDATE OF merge_status ON public.song_merge_history
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_consolidated_version_on_merge_revert();

-- 5. Idempotent backfill: ensure every active canonical song has its default song_versions row
INSERT INTO public.song_versions (
  canonical_song_id, version_label, musical_key, tempo_bpm, time_signature, language,
  arrangement_name, is_default, is_public, moderation_status, created_by
)
SELECT
  s.id,
  'Default • Key ' || COALESCE(NULLIF(TRIM(s.original_key), ''), 'C'),
  COALESCE(NULLIF(TRIM(s.original_key), ''), 'C'),
  s.tempo_bpm,
  COALESCE(NULLIF(TRIM(s.time_signature), ''), '4/4'),
  COALESCE(NULLIF(TRIM(s.language), ''), 'English'),
  'Canonical Original',
  TRUE,
  COALESCE(s.is_public, TRUE),
  COALESCE(NULLIF(s.moderation_status, ''), 'published'),
  s.created_by
FROM public.songs s
WHERE s.merged_into_song_id IS NULL
  AND NOT ('lc:kind=variant' = ANY(COALESCE(s.occasion_tags, '{}'::text[])))
  AND NOT EXISTS (
    SELECT 1 FROM public.song_versions sv WHERE sv.canonical_song_id = s.id AND sv.is_default = TRUE
  );

COMMIT;
