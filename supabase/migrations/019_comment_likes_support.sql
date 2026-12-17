-- ============================================================================
-- Migration 019: Comment Likes Support for Instagram-Style Discussion Threads
-- Execute manually in Supabase Dashboard -> SQL Editor (additive & transactional).
-- Security invariants:
--   - Extends public.content_likes cleanly to support content_type = 'comment'.
--   - Only allows liking comments whose parent resource is accessible/engageable
--     to the caller under existing RLS rules.
--   - Preserves private voter identity (get_content_like_counts returns aggregate
--     counts + caller's own liked_by_me boolean only).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.content_likes'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%content_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.content_likes DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.content_likes
    ADD CONSTRAINT content_likes_content_type_check
    CHECK (content_type IN ('song', 'template', 'quote', 'presentation', 'comment'));
END $$;

-- Extend eligibility validator so comments can be liked only if the parent resource is visible/engageable
CREATE OR REPLACE FUNCTION public.is_content_publicly_engageable(
  p_content_type TEXT,
  p_content_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE p_content_type
    WHEN 'song' THEN EXISTS (
      SELECT 1 FROM public.songs s
      WHERE s.id = p_content_id AND s.is_public = TRUE AND s.moderation_status = 'published'
    )
    WHEN 'template' THEN EXISTS (
      SELECT 1 FROM public.templates t
      WHERE t.id = p_content_id AND t.is_public = TRUE AND t.is_platform_approved = TRUE AND t.moderation_status = 'published'
    )
    WHEN 'quote' THEN EXISTS (
      SELECT 1 FROM public.christian_quotes q
      WHERE q.id = p_content_id AND q.is_public = TRUE
    )
    WHEN 'presentation' THEN EXISTS (
      SELECT 1 FROM public.presentations p
      WHERE p.id = p_content_id AND p.is_public = TRUE
    )
    WHEN 'comment' THEN EXISTS (
      SELECT 1
      FROM public.comments c
      WHERE c.id = p_content_id
        AND (
          (c.resource_type = 'song' AND EXISTS (
            SELECT 1 FROM public.songs s WHERE s.id = c.resource_id AND (
              s.created_by = auth.uid()
              OR (s.is_public = TRUE AND s.moderation_status = 'published')
              OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id))
            )
          ))
          OR (c.resource_type = 'template' AND EXISTS (
            SELECT 1 FROM public.templates t WHERE t.id = c.resource_id AND (
              t.creator_id = auth.uid() OR (t.is_public = TRUE AND t.is_platform_approved = TRUE AND t.moderation_status = 'published')
            )
          ))
          OR (c.resource_type = 'quote' AND EXISTS (
            SELECT 1 FROM public.christian_quotes q WHERE q.id = c.resource_id AND (
              q.is_public = TRUE OR q.created_by = auth.uid()
            )
          ))
          OR (c.resource_type = 'presentation' AND public.can_access_presentation(c.resource_id, FALSE))
          OR (c.resource_type = 'workspace' AND public.is_workspace_member(c.resource_id))
          OR (c.resource_type = 'collection' AND EXISTS (
            SELECT 1 FROM public.collections col WHERE col.id = c.resource_id AND (
              col.is_public = TRUE
              OR col.created_by = auth.uid()
              OR (col.workspace_id IS NOT NULL AND public.is_workspace_member(col.workspace_id))
            )
          ))
        )
    )
    ELSE FALSE
  END;
$$;

REVOKE ALL ON FUNCTION public.is_content_publicly_engageable(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_content_publicly_engageable(TEXT, UUID) TO anon, authenticated;

-- Extend like notification trigger cleanly for comment authors
CREATE OR REPLACE FUNCTION public.trg_notify_on_like()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  owner_uid UUID;
  item_title TEXT;
  item_link TEXT;
  v_comment RECORD;
BEGIN
  IF NEW.content_type = 'song' THEN
    SELECT created_by, title, '/songs/' || COALESCE(NULLIF(slug, ''), id::text)
    INTO owner_uid, item_title, item_link
    FROM public.songs WHERE id = NEW.content_id;
  ELSIF NEW.content_type = 'template' THEN
    SELECT creator_id, title, '/templates'
    INTO owner_uid, item_title, item_link
    FROM public.templates WHERE id = NEW.content_id;
  ELSIF NEW.content_type = 'comment' THEN
    SELECT author_id, resource_type, resource_id, LEFT(body, 60) AS snippet
    INTO v_comment
    FROM public.comments WHERE id = NEW.content_id;
    owner_uid := v_comment.author_id;
    item_title := 'your comment "' || COALESCE(v_comment.snippet, '') || '"';
    item_link := CASE v_comment.resource_type
      WHEN 'song' THEN '/songs/' || v_comment.resource_id::text
      WHEN 'template' THEN '/templates'
      WHEN 'quote' THEN '/quotes'
      WHEN 'presentation' THEN '/studio?deck=' || v_comment.resource_id::text
      ELSE ''
    END;
  END IF;

  IF owner_uid IS NOT NULL AND owner_uid <> NEW.user_id THEN
    PERFORM public.send_user_notification(
      owner_uid,
      'content_likes',
      'content_like',
      'Someone liked ' || COALESCE(item_title, 'your contribution'),
      '',
      COALESCE(item_link, ''),
      jsonb_build_object('content_type', NEW.content_type, 'content_id', NEW.content_id)
    );
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
