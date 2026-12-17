-- ============================================================================
-- Migration 016: Fix infinite recursion in public.comments INSERT RLS policy
--
-- Root cause:
--   Migration 014 ("Authenticated users post comments") checked parent-child
--   comment validity via a direct subquery `EXISTS (SELECT 1 FROM public.comments p ...)`
--   inside the `public.comments` INSERT policy WITH CHECK. PostgreSQL detects
--   self-referencing policy recursion on `public.comments` (42P17) whenever a
--   comment is inserted.
--
-- Fix:
--   Replace the direct subquery with a narrowly scoped SECURITY DEFINER helper
--   `public.is_valid_parent_comment(UUID, TEXT, UUID)` returning BOOLEAN only:
--     1. Executes cleanly with `SET search_path = public, pg_temp` without
--        triggering recursive RLS on `public.comments`.
--     2. Verifies caller is active/authenticated and authorized on the target
--        resource before checking parent existence, preventing UUID enumeration
--        via direct RPC calls and exposing zero comment contents.
--     3. Preserves all existing authorization, resource access, thread matching,
--        moderator, suspension, and immutability rules.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.is_valid_parent_comment(
  p_parent_comment_id UUID,
  p_resource_type TEXT,
  p_resource_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL
         OR p_parent_comment_id IS NULL
         OR p_resource_type IS NULL
         OR p_resource_id IS NULL
         OR public.is_user_suspended(auth.uid()) THEN FALSE
    WHEN NOT (
      (p_resource_type = 'song' AND EXISTS (
        SELECT 1 FROM public.songs s
        WHERE s.id = p_resource_id
          AND (
            s.created_by = auth.uid()
            OR (s.is_public = TRUE AND s.moderation_status = 'published')
            OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id))
          )
      ))
      OR (p_resource_type = 'template' AND EXISTS (
        SELECT 1 FROM public.templates t
        WHERE t.id = p_resource_id
          AND (
            t.creator_id = auth.uid()
            OR (t.is_public = TRUE AND t.moderation_status = 'published')
          )
      ))
      OR (p_resource_type = 'quote' AND EXISTS (
        SELECT 1 FROM public.christian_quotes q
        WHERE q.id = p_resource_id
          AND (q.is_public = TRUE OR q.created_by = auth.uid())
      ))
      OR (p_resource_type = 'presentation' AND public.can_access_presentation(p_resource_id, FALSE))
      OR (p_resource_type = 'workspace' AND public.is_workspace_member(p_resource_id))
      OR (p_resource_type = 'collection' AND EXISTS (
        SELECT 1 FROM public.collections c
        WHERE c.id = p_resource_id
          AND (
            c.is_public = TRUE
            OR c.created_by = auth.uid()
            OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id))
          )
      ))
    ) THEN FALSE
    ELSE EXISTS (
      SELECT 1
      FROM public.comments p
      WHERE p.id = p_parent_comment_id
        AND p.resource_type = p_resource_type
        AND p.resource_id = p_resource_id
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_valid_parent_comment(UUID, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_valid_parent_comment(UUID, TEXT, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_valid_parent_comment(UUID, TEXT, UUID) TO authenticated;

DROP POLICY IF EXISTS "Authenticated users post comments" ON public.comments;
CREATE POLICY "Authenticated users post comments" ON public.comments
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND LENGTH(TRIM(body)) BETWEEN 1 AND 2000
    AND (
      parent_comment_id IS NULL
      OR public.is_valid_parent_comment(parent_comment_id, resource_type, resource_id)
    )
    AND (
      (resource_type = 'song' AND EXISTS (
        SELECT 1 FROM public.songs s WHERE s.id = comments.resource_id AND (
          s.created_by = auth.uid() OR (s.is_public = TRUE AND s.moderation_status = 'published')
          OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id))
        )
      ))
      OR (resource_type = 'template' AND EXISTS (
        SELECT 1 FROM public.templates t WHERE t.id = comments.resource_id AND (
          t.creator_id = auth.uid() OR (t.is_public = TRUE AND t.moderation_status = 'published')
        )
      ))
      OR (resource_type = 'quote' AND EXISTS (
        SELECT 1 FROM public.christian_quotes q WHERE q.id = comments.resource_id AND (q.is_public = TRUE OR q.created_by = auth.uid())
      ))
      OR (resource_type = 'presentation' AND public.can_access_presentation(resource_id, FALSE))
      OR (resource_type = 'workspace' AND public.is_workspace_member(resource_id))
      OR (resource_type = 'collection' AND EXISTS (
        SELECT 1 FROM public.collections c WHERE c.id = comments.resource_id AND (
          c.is_public = TRUE OR c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id))
        )
      ))
    )
  );

COMMIT;
