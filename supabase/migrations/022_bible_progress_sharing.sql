-- ============================================================================
-- Migration 022: Opt-In Bible Reading Progress Sharing on Creator Profiles
-- Execute manually in Supabase Dashboard -> SQL Editor (additive & transactional).
-- Security invariants:
--   - Bible reading progress & history remain strictly private by default
--     (share_bible_progress BOOLEAN NOT NULL DEFAULT FALSE).
--   - Public RPC exposes chapter counts & reading point ONLY when profile is
--     active, is_public = TRUE, AND share_bible_progress = TRUE.
-- ============================================================================

BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS share_bible_progress BOOLEAN NOT NULL DEFAULT FALSE;

-- Preserve Migration 010's least-privilege table & column ACLs on public.profiles:
-- never grant table-wide INSERT/UPDATE to authenticated or any table access to anon,
-- and explicitly grant INSERT/UPDATE on share_bible_progress alongside existing editable columns.
REVOKE ALL ON TABLE public.profiles FROM anon;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT INSERT (
  id,
  email,
  full_name,
  display_name,
  avatar_url,
  church_name,
  role_title,
  bio,
  is_public,
  preferred_theme,
  preferred_language,
  username,
  country_region,
  ministry_interests,
  notification_prefs,
  share_bible_progress
) ON TABLE public.profiles TO authenticated;
GRANT UPDATE (
  full_name,
  display_name,
  avatar_url,
  church_name,
  role_title,
  bio,
  is_public,
  preferred_theme,
  preferred_language,
  username,
  country_region,
  ministry_interests,
  notification_prefs,
  share_bible_progress
) ON TABLE public.profiles TO authenticated;

CREATE OR REPLACE FUNCTION public.get_public_creator_bible_progress(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_allowed BOOLEAN := FALSE;
  v_chapters JSONB := '[]'::jsonb;
  v_recent JSONB := '[]'::jsonb;
  v_latest RECORD;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT (
    p.is_public = TRUE
    AND p.account_status = 'active'
    AND COALESCE(p.share_bible_progress, FALSE) = TRUE
  )
  INTO v_allowed
  FROM public.profiles p
  WHERE p.id = p_user_id;

  IF NOT COALESCE(v_allowed, FALSE) THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(
    jsonb_agg(DISTINCT (brp.book_id::text || ':' || brp.chapter::text)),
    '[]'::jsonb
  )
  INTO v_chapters
  FROM public.bible_reading_progress brp
  WHERE brp.user_id = p_user_id;

  SELECT h.book_id, b.name AS book_name, h.chapter, h.translation_code, h.visited_at
  INTO v_latest
  FROM public.bible_reading_history h
  JOIN public.bible_books b ON b.id = h.book_id
  WHERE h.user_id = p_user_id
  ORDER BY h.visited_at DESC
  LIMIT 1;

  SELECT COALESCE(
    jsonb_agg(sub ORDER BY sub."visitedAt" DESC),
    '[]'::jsonb
  )
  INTO v_recent
  FROM (
    SELECT
      h.book_id AS "bookId",
      b.name AS "bookName",
      h.chapter,
      h.translation_code AS "translation",
      h.visited_at AS "visitedAt"
    FROM public.bible_reading_history h
    JOIN public.bible_books b ON b.id = h.book_id
    WHERE h.user_id = p_user_id
    ORDER BY h.visited_at DESC
    LIMIT 6
  ) sub;

  RETURN jsonb_build_object(
    'shareOnProfile', TRUE,
    'completedChapterKeys', v_chapters,
    'currentPoint', CASE
      WHEN v_latest.book_id IS NOT NULL THEN jsonb_build_object(
        'bookId', v_latest.book_id,
        'bookName', v_latest.book_name,
        'chapter', v_latest.chapter,
        'translation', COALESCE(v_latest.translation_code, 'KJV'),
        'updatedAt', v_latest.visited_at
      )
      ELSE NULL
    END,
    'recentHistory', v_recent
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_creator_bible_progress(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_creator_bible_progress(UUID) TO anon, authenticated;

COMMIT;
