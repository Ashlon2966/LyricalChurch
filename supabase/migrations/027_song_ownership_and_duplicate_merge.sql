-- ============================================================================
-- Migration 027 (UNAPPLIED LOCAL DRAFT FOR REVIEW):
-- Song Ownership Backfill (@ashlon-braganca) & Atomic Recoverable Song Merge
-- Preserves all Phase 1-4 migrations (001-026) and legitimate third-party
-- song creators. Never deletes merged rows permanently.
-- ============================================================================

BEGIN;

-- 1. Backfill ONLY unattributed Platform Catalog songs (`created_by IS NULL`)
--    so Owner-stewarded songs resolve to the permanent Owner (@ashlon-braganca),
--    while keeping all existing third-party `created_by` attributions intact.
DO $$
DECLARE
  v_owner_id UUID;
  v_updated_count INT := 0;
BEGIN
  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Migration 027 aborted: platform_owner row not found.';
  END IF;

  UPDATE public.songs
  SET created_by = v_owner_id,
      updated_at = NOW()
  WHERE created_by IS NULL;

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;

  IF v_updated_count > 0 THEN
    INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
    VALUES (
      v_owner_id,
      'owner_catalog_attribution_backfill',
      'song',
      format('Attributed %s previously unowned catalog songs to the permanent platform Owner.', v_updated_count),
      jsonb_build_object('updated_count', v_updated_count, 'owner_user_id', v_owner_id)
    );
  END IF;
END $$;

-- 2. Soft-merge linkage on songs & persistent recoverable Merge History
ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS merged_into_song_id UUID REFERENCES public.songs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_songs_merged_into ON public.songs(merged_into_song_id)
  WHERE merged_into_song_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.song_merge_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  merged_song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  canonical_song_title TEXT NOT NULL,
  merged_song_title TEXT NOT NULL,
  merged_song_snapshot JSONB NOT NULL,
  moved_references JSONB NOT NULL DEFAULT '{}'::jsonb,
  merged_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  merge_reason TEXT NOT NULL DEFAULT '',
  merge_status TEXT NOT NULL DEFAULT 'merged' CHECK (merge_status IN ('merged', 'reverted')),
  reverted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reverted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (canonical_song_id <> merged_song_id)
);

CREATE INDEX IF NOT EXISTS idx_song_merge_history_created
  ON public.song_merge_history(created_at DESC);

ALTER TABLE public.song_merge_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins view song merge history" ON public.song_merge_history;
CREATE POLICY "Admins view song merge history" ON public.song_merge_history
  FOR SELECT TO authenticated
  USING (public.is_platform_admin(auth.uid()));

GRANT SELECT ON public.song_merge_history TO authenticated;

-- 3. Extend reference counter RPC to include linked presentations too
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
    'servicePlans', (SELECT COUNT(*)::INT FROM public.service_plan_items WHERE song_id = p_song_id),
    'presentations', (SELECT COUNT(*)::INT FROM public.presentations WHERE song_id = p_song_id)
  );
END;
$$;
ALTER FUNCTION public.get_song_merge_reference_counts_admin(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_song_merge_reference_counts_admin(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_song_merge_reference_counts_admin(UUID) TO authenticated;

-- 4. Atomic, lock-protected, recoverable duplicate merge RPC
CREATE OR REPLACE FUNCTION public.admin_merge_duplicate_songs(
  p_primary_song_id UUID,
  p_secondary_song_id UUID,
  p_reason TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_pri public.songs%ROWTYPE;
  v_sec public.songs%ROWTYPE;
  v_lock_key TEXT;
  v_first_id UUID;
  v_second_id UUID;
  v_pri_lyrics_count INT := 0;
  v_pri_sections_count INT := 0;
  v_pri_chords_count INT := 0;
  v_plan_item_ids UUID[];
  v_presentation_ids UUID[];
  v_comment_ids UUID[];
  v_suggestion_ids UUID[];
  v_sec_creator_label TEXT := '';
  v_combined_credits TEXT := '';
  v_merge_id UUID;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin(v_uid) OR public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Active platform administrator authorization required to merge songs.';
  END IF;

  IF p_primary_song_id IS NULL OR p_secondary_song_id IS NULL OR p_primary_song_id = p_secondary_song_id THEN
    RAISE EXCEPTION 'Two distinct song IDs are required for a merge.';
  END IF;

  v_first_id := LEAST(p_primary_song_id, p_secondary_song_id);
  v_second_id := GREATEST(p_primary_song_id, p_secondary_song_id);
  v_lock_key := 'lc_song_merge:' || v_first_id::text || ':' || v_second_id::text;
  PERFORM pg_advisory_xact_lock(hashtext(v_lock_key));

  -- Lock rows deterministically to prevent concurrent deadlocks or double-merges
  PERFORM 1 FROM public.songs WHERE id = v_first_id FOR UPDATE;
  PERFORM 1 FROM public.songs WHERE id = v_second_id FOR UPDATE;

  SELECT * INTO v_pri FROM public.songs WHERE id = p_primary_song_id;
  SELECT * INTO v_sec FROM public.songs WHERE id = p_secondary_song_id;

  IF v_pri.id IS NULL OR v_sec.id IS NULL THEN
    RAISE EXCEPTION 'Canonical or duplicate song could not be found.';
  END IF;
  IF v_pri.merged_into_song_id IS NOT NULL THEN
    RAISE EXCEPTION 'Chosen canonical song has already been merged into %.', v_pri.merged_into_song_id;
  END IF;
  IF v_sec.merged_into_song_id IS NOT NULL THEN
    RAISE EXCEPTION 'Duplicate song has already been merged earlier (blocking repeat corruption).';
  END IF;

  -- Preserve original contributor attribution cleanly
  IF v_sec.created_by IS NOT NULL AND v_sec.created_by IS DISTINCT FROM v_pri.created_by THEN
    SELECT COALESCE(NULLIF(username, ''), display_name, 'Contributor')
      INTO v_sec_creator_label
    FROM public.profiles
    WHERE id = v_sec.created_by;
  END IF;

  v_combined_credits := TRIM(BOTH ' ;' FROM concat_ws('; ',
    NULLIF(TRIM(v_pri.credits), ''),
    CASE WHEN COALESCE(TRIM(v_sec.credits), '') <> '' AND POSITION(LOWER(TRIM(v_sec.credits)) IN LOWER(COALESCE(v_pri.credits, ''))) = 0
      THEN TRIM(v_sec.credits) ELSE NULL END,
    CASE WHEN v_sec_creator_label <> ''
      THEN 'Merged contributor: @' || v_sec_creator_label ELSE NULL END
  ));

  -- Preserve lyrics, lyric_sections, chords, arrangements, artwork, YouTube videos & metadata
  SELECT COUNT(*) INTO v_pri_sections_count FROM public.lyric_sections WHERE song_id = p_primary_song_id;
  IF v_pri_sections_count = 0 THEN
    INSERT INTO public.lyric_sections (song_id, section_type, section_label, sort_order, content)
    SELECT p_primary_song_id, section_type, section_label, sort_order, content
    FROM public.lyric_sections
    WHERE song_id = p_secondary_song_id;
  END IF;

  SELECT COUNT(*) INTO v_pri_lyrics_count FROM public.lyrics WHERE song_id = p_primary_song_id;
  IF v_pri_lyrics_count = 0 THEN
    INSERT INTO public.lyrics (song_id, raw_text, notes, arrangement_order, language, created_by)
    SELECT p_primary_song_id, raw_text, notes, arrangement_order, language, created_by
    FROM public.lyrics
    WHERE song_id = p_secondary_song_id;
  END IF;

  SELECT COUNT(*) INTO v_pri_chords_count FROM public.chords WHERE song_id = p_primary_song_id;
  IF v_pri_chords_count = 0 THEN
    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, capo, difficulty, created_by)
    SELECT p_primary_song_id, musical_key, chord_pro_text, capo, difficulty, created_by
    FROM public.chords
    WHERE song_id = p_secondary_song_id;
  END IF;

  UPDATE public.songs
  SET credits = COALESCE(NULLIF(v_combined_credits, ''), credits),
      cover_url = CASE WHEN COALESCE(TRIM(cover_url), '') = '' THEN COALESCE(v_sec.cover_url, '') ELSE cover_url END,
      cover_attribution = CASE WHEN COALESCE(TRIM(cover_url), '') = '' THEN COALESCE(v_sec.cover_attribution, '') ELSE cover_attribution END,
      youtube_url = CASE WHEN COALESCE(TRIM(youtube_url), '') = '' THEN COALESCE(v_sec.youtube_url, '') ELSE youtube_url END,
      bible_references = CASE WHEN COALESCE(TRIM(bible_references), '') = '' THEN v_sec.bible_references ELSE bible_references END,
      has_lyrics = (v_pri.has_lyrics OR v_sec.has_lyrics),
      has_chords = (v_pri.has_chords OR v_sec.has_chords),
      has_presentation = (v_pri.has_presentation OR v_sec.has_presentation),
      arrangement_order = CASE WHEN jsonb_array_length(COALESCE(arrangement_order, '[]'::jsonb)) = 0
        THEN COALESCE(v_sec.arrangement_order, '[]'::jsonb) ELSE arrangement_order END,
      mood_tags = (SELECT ARRAY(SELECT DISTINCT unnest(COALESCE(v_pri.mood_tags, '{}') || COALESCE(v_sec.mood_tags, '{}')))),
      occasion_tags = (SELECT ARRAY(SELECT DISTINCT unnest(COALESCE(v_pri.occasion_tags, '{}') || COALESCE(v_sec.occasion_tags, '{}')))),
      updated_at = NOW()
  WHERE id = p_primary_song_id;

  -- Record exact moved entity IDs so merge is cleanly recoverable
  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_plan_item_ids
  FROM public.service_plan_items WHERE song_id = p_secondary_song_id;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_presentation_ids
  FROM public.presentations WHERE song_id = p_secondary_song_id;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_comment_ids
  FROM public.comments WHERE resource_type = 'song' AND resource_id = p_secondary_song_id;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_suggestion_ids
  FROM public.song_edit_suggestions WHERE song_id = p_secondary_song_id;

  -- Deduplicate and migrate all references
  INSERT INTO public.song_favourites (user_id, song_id)
  SELECT user_id, p_primary_song_id FROM public.song_favourites WHERE song_id = p_secondary_song_id
  ON CONFLICT (user_id, song_id) DO NOTHING;
  DELETE FROM public.song_favourites WHERE song_id = p_secondary_song_id;

  INSERT INTO public.collection_songs (collection_id, song_id, sort_order)
  SELECT collection_id, p_primary_song_id, sort_order FROM public.collection_songs WHERE song_id = p_secondary_song_id
  ON CONFLICT (collection_id, song_id) DO NOTHING;
  DELETE FROM public.collection_songs WHERE song_id = p_secondary_song_id;

  INSERT INTO public.content_likes (user_id, content_type, content_id)
  SELECT user_id, 'song', p_primary_song_id FROM public.content_likes
  WHERE content_type = 'song' AND content_id = p_secondary_song_id
  ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
  DELETE FROM public.content_likes WHERE content_type = 'song' AND content_id = p_secondary_song_id;

  INSERT INTO public.content_votes (user_id, content_type, content_id, vote_value)
  SELECT user_id, 'song', p_primary_song_id, vote_value FROM public.content_votes
  WHERE content_type = 'song' AND content_id = p_secondary_song_id
  ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
  DELETE FROM public.content_votes WHERE content_type = 'song' AND content_id = p_secondary_song_id;

  UPDATE public.service_plan_items SET song_id = p_primary_song_id WHERE song_id = p_secondary_song_id;
  UPDATE public.presentations SET song_id = p_primary_song_id WHERE song_id = p_secondary_song_id;
  UPDATE public.comments SET resource_id = p_primary_song_id WHERE resource_type = 'song' AND resource_id = p_secondary_song_id;
  UPDATE public.song_edit_suggestions SET song_id = p_primary_song_id WHERE song_id = p_secondary_song_id;

  -- Soft-archive duplicate cleanly (keeps row & original created_by intact for recovery)
  UPDATE public.songs
  SET is_public = FALSE,
      moderation_status = 'removed',
      merged_into_song_id = p_primary_song_id,
      moderated_by = v_uid,
      moderated_at = NOW(),
      moderation_note = COALESCE(NULLIF(TRIM(p_reason), ''), 'Merged into canonical song ' || p_primary_song_id::text),
      updated_at = NOW()
  WHERE id = p_secondary_song_id;

  INSERT INTO public.song_merge_history (
    canonical_song_id,
    merged_song_id,
    canonical_song_title,
    merged_song_title,
    merged_song_snapshot,
    moved_references,
    merged_by,
    merge_reason
  ) VALUES (
    p_primary_song_id,
    p_secondary_song_id,
    v_pri.title,
    v_sec.title,
    to_jsonb(v_sec),
    jsonb_build_object(
      'service_plan_item_ids', to_jsonb(v_plan_item_ids),
      'presentation_ids', to_jsonb(v_presentation_ids),
      'comment_ids', to_jsonb(v_comment_ids),
      'suggestion_ids', to_jsonb(v_suggestion_ids)
    ),
    v_uid,
    COALESCE(TRIM(p_reason), '')
  )
  RETURNING id INTO v_merge_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'song_duplicate_merged',
    'song',
    p_primary_song_id,
    format('Merged "%s" into canonical song "%s".', v_sec.title, v_pri.title),
    jsonb_build_object(
      'merge_id', v_merge_id,
      'canonical_song_id', p_primary_song_id,
      'merged_song_id', p_secondary_song_id
    )
  );

  RETURN v_merge_id;
END;
$$;
ALTER FUNCTION public.admin_merge_duplicate_songs(UUID, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_merge_duplicate_songs(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_merge_duplicate_songs(UUID, UUID, TEXT) TO authenticated;

-- 5. Recoverable Restore / Unmerge RPC
CREATE OR REPLACE FUNCTION public.admin_restore_merged_song(p_merge_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_hist public.song_merge_history%ROWTYPE;
  v_snap JSONB;
  v_plan_ids UUID[];
  v_pres_ids UUID[];
  v_comment_ids UUID[];
  v_sug_ids UUID[];
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin(v_uid) OR public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Active platform administrator authorization required.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lc_song_restore:' || p_merge_id::text));
  SELECT * INTO v_hist FROM public.song_merge_history WHERE id = p_merge_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Merge history entry not found.';
  END IF;
  IF v_hist.merge_status <> 'merged' THEN
    RAISE EXCEPTION 'This merge entry has already been reverted.';
  END IF;

  v_snap := v_hist.merged_song_snapshot;

  UPDATE public.songs
  SET is_public = COALESCE((v_snap->>'is_public')::boolean, TRUE),
      moderation_status = COALESCE(NULLIF(v_snap->>'moderation_status', ''), 'published'),
      merged_into_song_id = NULL,
      moderation_note = COALESCE(v_snap->>'moderation_note', ''),
      updated_at = NOW()
  WHERE id = v_hist.merged_song_id;

  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_plan_ids
  FROM jsonb_array_elements_text(COALESCE(v_hist.moved_references->'service_plan_item_ids', '[]'::jsonb)) AS t(x);
  IF array_length(v_plan_ids, 1) > 0 THEN
    UPDATE public.service_plan_items SET song_id = v_hist.merged_song_id WHERE id = ANY(v_plan_ids);
  END IF;

  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_pres_ids
  FROM jsonb_array_elements_text(COALESCE(v_hist.moved_references->'presentation_ids', '[]'::jsonb)) AS t(x);
  IF array_length(v_pres_ids, 1) > 0 THEN
    UPDATE public.presentations SET song_id = v_hist.merged_song_id WHERE id = ANY(v_pres_ids);
  END IF;

  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_comment_ids
  FROM jsonb_array_elements_text(COALESCE(v_hist.moved_references->'comment_ids', '[]'::jsonb)) AS t(x);
  IF array_length(v_comment_ids, 1) > 0 THEN
    UPDATE public.comments SET resource_id = v_hist.merged_song_id WHERE id = ANY(v_comment_ids);
  END IF;

  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_sug_ids
  FROM jsonb_array_elements_text(COALESCE(v_hist.moved_references->'suggestion_ids', '[]'::jsonb)) AS t(x);
  IF array_length(v_sug_ids, 1) > 0 THEN
    UPDATE public.song_edit_suggestions SET song_id = v_hist.merged_song_id WHERE id = ANY(v_sug_ids);
  END IF;

  UPDATE public.song_merge_history
  SET merge_status = 'reverted',
      reverted_by = v_uid,
      reverted_at = NOW()
  WHERE id = p_merge_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'song_duplicate_merge_reverted',
    'song',
    v_hist.merged_song_id,
    format('Restored previously merged song "%s".', v_hist.merged_song_title),
    jsonb_build_object('merge_id', p_merge_id, 'restored_song_id', v_hist.merged_song_id)
  );
END;
$$;
ALTER FUNCTION public.admin_restore_merged_song(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_restore_merged_song(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_restore_merged_song(UUID) TO authenticated;

COMMIT;
