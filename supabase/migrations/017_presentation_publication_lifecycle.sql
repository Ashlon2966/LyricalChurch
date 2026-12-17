-- ============================================================================
-- Migration 017: Presentation Publication & Admin Review Lifecycle
-- Execute manually in Supabase Dashboard -> SQL Editor (additive & transactional).
-- Security invariants:
--   - Zero caller-settable session GUCs; zero JWT claim trust shortcuts.
--   - SECURITY INVOKER BEFORE trigger enforces state machine, locks id/created_at,
--     stamps updated_by, and locks content during under_review & published.
--   - Supports creator withdrawal while under_review, published, or rejected.
--   - can_access_presentation(..., TRUE) locks all 5 child presentation tables.
--   - Append-only presentation_review_history + existing audit/notification hooks.
-- ============================================================================

BEGIN;

-- 1. ADDITIVE PUBLICATION LIFECYCLE COLUMNS ON public.presentations
ALTER TABLE public.presentations
  ADD COLUMN IF NOT EXISTS publication_status TEXT NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_note TEXT NOT NULL DEFAULT '';

-- Synchronize pre-existing rows atomically before applying CHECK constraints.
UPDATE public.presentations
SET
  publication_status = CASE WHEN is_public = TRUE THEN 'published' ELSE 'draft' END,
  published_at = CASE
    WHEN is_public = TRUE THEN COALESCE(published_at, updated_at, created_at, NOW())
    ELSE NULL
  END,
  submitted_at = CASE
    WHEN is_public = TRUE THEN COALESCE(submitted_at, created_at, NOW())
    ELSE NULL
  END
WHERE publication_status NOT IN ('draft', 'under_review', 'published', 'rejected')
   OR is_public IS DISTINCT FROM (publication_status = 'published');

DO $$
BEGIN
  ALTER TABLE public.presentations
    DROP CONSTRAINT IF EXISTS presentations_publication_status_check;
  ALTER TABLE public.presentations
    ADD CONSTRAINT presentations_publication_status_check
    CHECK (publication_status IN ('draft', 'under_review', 'published', 'rejected'));

  ALTER TABLE public.presentations
    DROP CONSTRAINT IF EXISTS presentations_public_status_sync_check;
  ALTER TABLE public.presentations
    ADD CONSTRAINT presentations_public_status_sync_check
    CHECK (is_public = (publication_status = 'published'));
END $$;

CREATE INDEX IF NOT EXISTS idx_presentations_publication_status
  ON public.presentations(publication_status, updated_at DESC);

-- 2. APPEND-ONLY REVIEW HISTORY TABLE
CREATE TABLE IF NOT EXISTS public.presentation_review_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  presentation_id UUID NOT NULL REFERENCES public.presentations(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  previous_status TEXT NOT NULL CHECK (previous_status IN ('draft', 'under_review', 'published', 'rejected', 'none')),
  new_status TEXT NOT NULL CHECK (new_status IN ('draft', 'under_review', 'published', 'rejected')),
  action TEXT NOT NULL CHECK (
    action IN (
      'submitted',
      'resubmitted',
      'approved',
      'rejected',
      'withdrawn',
      'cancelled_submission',
      'returned_to_draft',
      'service_sync'
    )
  ),
  note TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pres_review_history_pres
  ON public.presentation_review_history(presentation_id, created_at DESC);

ALTER TABLE public.presentation_review_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.presentation_review_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.presentation_review_history TO authenticated;

-- Creator, platform reviewers, and team/edit collaborators may inspect history;
-- public readers, anon users, and read-only workspace viewers cannot.
DROP POLICY IF EXISTS "Creators and reviewers view presentation review history" ON public.presentation_review_history;
CREATE POLICY "Creators and reviewers view presentation review history"
  ON public.presentation_review_history FOR SELECT TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.presentations p
      WHERE p.id = presentation_review_history.presentation_id
        AND (
          p.created_by = auth.uid()
          OR (
            p.workspace_id IS NOT NULL
            AND public.is_workspace_member(p.workspace_id, ARRAY['owner','admin','editor'])
          )
          OR EXISTS (
            SELECT 1 FROM public.invitations inv
            WHERE inv.presentation_id = p.id
              AND inv.accepted_by = auth.uid()
              AND inv.status = 'accepted'
              AND inv.role IN ('edit', 'manage')
          )
        )
    )
  );

CREATE OR REPLACE FUNCTION public.prevent_presentation_review_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'presentation_review_history is append-only and cannot be modified or deleted.';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_presentation_review_history_mutation() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_immutable_presentation_review_history ON public.presentation_review_history;
CREATE TRIGGER trg_immutable_presentation_review_history
  BEFORE UPDATE OR DELETE ON public.presentation_review_history
  FOR EACH ROW EXECUTE FUNCTION public.prevent_presentation_review_history_mutation();

DROP TRIGGER IF EXISTS trg_audit_presentation_review_history ON public.presentation_review_history;
CREATE TRIGGER trg_audit_presentation_review_history
  AFTER INSERT OR UPDATE OR DELETE ON public.presentation_review_history
  FOR EACH ROW EXECUTE FUNCTION public.trg_capture_platform_audit();

-- 3. SECURITY INVOKER STATE-MACHINE & CONTENT-LOCK TRIGGER ON public.presentations
--    Note: trg_presentations_updated_at runs BEFORE this trigger alphabetically,
--    so updated_at is already stamped and intentionally excluded from v_content_changed.
CREATE OR REPLACE FUNCTION public.protect_presentation_publication_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_trusted_service BOOLEAN := FALSE;
  v_is_admin BOOLEAN := FALSE;
  v_gov_changed BOOLEAN := FALSE;
  v_content_changed BOOLEAN := FALSE;
BEGIN
  v_is_trusted_service := (current_user = 'service_role')
    OR (
      current_user IN ('postgres', 'supabase_admin')
      AND session_user IN ('postgres', 'supabase_admin')
      AND v_uid IS NULL
    );

  IF v_is_trusted_service THEN
    NEW.is_public := (NEW.publication_status = 'published');
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authenticated session required to create or update presentations.';
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot create or modify presentations.';
  END IF;

  -- INSERT: every user presentation starts strictly as a private draft
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Presentations must be created with created_by equal to the authenticated caller.';
    END IF;
    IF NEW.publication_status IS DISTINCT FROM 'draft'
       OR NEW.is_public IS DISTINCT FROM FALSE
       OR NEW.submitted_at IS NOT NULL
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.published_at IS NOT NULL
       OR COALESCE(NEW.review_note, '') <> '' THEN
      RAISE EXCEPTION 'New presentations must start as draft with empty publication metadata.';
    END IF;
    NEW.publication_status := 'draft';
    NEW.is_public := FALSE;
    NEW.review_note := '';
    NEW.updated_by := v_uid;
    NEW.created_at := COALESCE(NEW.created_at, NOW());
    RETURN NEW;
  END IF;

  -- UPDATE: lock immutable identity columns unconditionally
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Presentation primary key (id) cannot be altered.';
  END IF;

  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Presentation creator attribution (created_by) cannot be altered.';
  END IF;

  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Presentation creation timestamp (created_at) cannot be altered.';
  END IF;

  v_gov_changed := (
    NEW.publication_status IS DISTINCT FROM OLD.publication_status
    OR NEW.is_public IS DISTINCT FROM OLD.is_public
    OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
    OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
    OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
    OR NEW.published_at IS DISTINCT FROM OLD.published_at
    OR COALESCE(NEW.review_note, '') IS DISTINCT FROM COALESCE(OLD.review_note, '')
  );

  v_content_changed := (
    NEW.title IS DISTINCT FROM OLD.title
    OR COALESCE(NEW.description, '') IS DISTINCT FROM COALESCE(OLD.description, '')
    OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.ministry_id IS DISTINCT FROM OLD.ministry_id
    OR NEW.folder_id IS DISTINCT FROM OLD.folder_id
    OR NEW.song_id IS DISTINCT FROM OLD.song_id
    OR NEW.aspect_ratio IS DISTINCT FROM OLD.aspect_ratio
    OR NEW.canvas_width IS DISTINCT FROM OLD.canvas_width
    OR NEW.canvas_height IS DISTINCT FROM OLD.canvas_height
    OR NEW.dimension_unit IS DISTINCT FROM OLD.dimension_unit
    OR NEW.content_category IS DISTINCT FROM OLD.content_category
    OR NEW.default_transition IS DISTINCT FROM OLD.default_transition
    OR NEW.header_footer_config IS DISTINCT FROM OLD.header_footer_config
    OR NEW.theme_config IS DISTINCT FROM OLD.theme_config
    OR COALESCE(NEW.thumbnail_url, '') IS DISTINCT FROM COALESCE(OLD.thumbnail_url, '')
    OR NEW.is_favourite IS DISTINCT FROM OLD.is_favourite
  );

  -- A. Content-only updates (no lifecycle/governance field changes)
  IF NOT v_gov_changed THEN
    IF OLD.publication_status = 'under_review' THEN
      RAISE EXCEPTION 'Presentation content is locked while awaiting publication review.';
    END IF;
    IF OLD.publication_status = 'published' THEN
      RAISE EXCEPTION 'Published presentations must be withdrawn to draft before editing content.';
    END IF;
    IF OLD.publication_status = 'rejected' AND v_uid IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'Only the original creator may edit a rejected presentation.';
    END IF;

    NEW.updated_by := v_uid;
    RETURN NEW;
  END IF;

  -- B. Any governance change MUST be an authorized publication_status transition
  IF NEW.publication_status IS NOT DISTINCT FROM OLD.publication_status THEN
    RAISE EXCEPTION 'Publication metadata and is_public cannot be edited without an authorized lifecycle transition.';
  END IF;

  IF v_content_changed THEN
    RAISE EXCEPTION 'Presentation content cannot be modified simultaneously with a publication status transition.';
  END IF;

  v_is_admin := public.is_platform_admin(v_uid);

  -- Transition 1: draft -> under_review OR rejected -> under_review (original creator only)
  IF OLD.publication_status IN ('draft', 'rejected') AND NEW.publication_status = 'under_review' THEN
    IF v_uid IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'Only the original presentation creator may submit this presentation for review.';
    END IF;
    IF NEW.is_public IS TRUE THEN
      RAISE EXCEPTION 'Submitted presentations remain private until approved.';
    END IF;
    IF (NEW.reviewed_by IS NOT NULL AND NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by)
       OR (NEW.reviewed_at IS NOT NULL AND NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at)
       OR (NEW.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at)
       OR (COALESCE(NEW.review_note, '') <> '' AND COALESCE(NEW.review_note, '') IS DISTINCT FROM COALESCE(OLD.review_note, '')) THEN
      RAISE EXCEPTION 'Creators cannot supply review metadata during submission.';
    END IF;

    NEW.is_public := FALSE;
    NEW.submitted_at := NOW();
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.published_at := NULL;
    NEW.review_note := '';
    NEW.updated_by := v_uid;
    RETURN NEW;
  END IF;

  -- Transition 2: under_review -> published (authorized platform reviewer only)
  IF OLD.publication_status = 'under_review' AND NEW.publication_status = 'published' THEN
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'Only an authorized platform reviewer may publish a presentation.';
    END IF;

    NEW.is_public := TRUE;
    NEW.reviewed_by := v_uid;
    NEW.reviewed_at := NOW();
    NEW.published_at := NOW();
    NEW.review_note := LEFT(TRIM(COALESCE(NEW.review_note, '')), 1000);
    NEW.updated_by := v_uid;
    RETURN NEW;
  END IF;

  -- Transition 3: under_review -> rejected (authorized platform reviewer only)
  IF OLD.publication_status = 'under_review' AND NEW.publication_status = 'rejected' THEN
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'Only an authorized platform reviewer may reject a submission.';
    END IF;
    IF TRIM(COALESCE(NEW.review_note, '')) = '' THEN
      RAISE EXCEPTION 'A non-empty review note is required when rejecting a presentation.';
    END IF;

    NEW.is_public := FALSE;
    NEW.reviewed_by := v_uid;
    NEW.reviewed_at := NOW();
    NEW.published_at := NULL;
    NEW.review_note := LEFT(TRIM(NEW.review_note), 1000);
    NEW.updated_by := v_uid;
    RETURN NEW;
  END IF;

  -- Transition 4: under_review | published | rejected -> draft (original creator only)
  IF OLD.publication_status IN ('under_review', 'published', 'rejected') AND NEW.publication_status = 'draft' THEN
    IF v_uid IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'Only the original creator may withdraw or return this presentation to draft.';
    END IF;
    IF NEW.is_public IS TRUE THEN
      RAISE EXCEPTION 'Withdrawn or draft presentations cannot remain public.';
    END IF;
    IF (NEW.reviewed_by IS NOT NULL AND NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by)
       OR (NEW.reviewed_at IS NOT NULL AND NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at)
       OR (NEW.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at)
       OR (NEW.submitted_at IS NOT NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at) THEN
      RAISE EXCEPTION 'Creators cannot forge review timestamps when returning to draft.';
    END IF;

    NEW.is_public := FALSE;
    NEW.submitted_at := NULL;
    NEW.published_at := NULL;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.review_note := '';
    NEW.updated_by := v_uid;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Unauthorized or invalid presentation publication transition: % -> %.',
    OLD.publication_status, NEW.publication_status;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_presentation_publication_lifecycle() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_protect_presentation_publication_lifecycle ON public.presentations;
CREATE TRIGGER trg_protect_presentation_publication_lifecycle
  BEFORE INSERT OR UPDATE ON public.presentations
  FOR EACH ROW EXECUTE FUNCTION public.protect_presentation_publication_lifecycle();

-- Append-only review history logger
CREATE OR REPLACE FUNCTION public.log_presentation_publication_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_action TEXT;
  v_actor_context TEXT;
BEGIN
  IF OLD.publication_status IS NOT DISTINCT FROM NEW.publication_status THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NOT NULL THEN
    v_actor_context := 'authenticated';
  ELSIF session_user = 'authenticator' THEN
    v_actor_context := 'service_role';
  ELSE
    v_actor_context := 'dba_sql';
  END IF;

  v_action := CASE
    WHEN v_uid IS NULL THEN 'service_sync'
    WHEN OLD.publication_status = 'draft' AND NEW.publication_status = 'under_review' THEN 'submitted'
    WHEN OLD.publication_status = 'rejected' AND NEW.publication_status = 'under_review' THEN 'resubmitted'
    WHEN OLD.publication_status = 'under_review' AND NEW.publication_status = 'published' THEN 'approved'
    WHEN OLD.publication_status = 'under_review' AND NEW.publication_status = 'rejected' THEN 'rejected'
    WHEN OLD.publication_status = 'under_review' AND NEW.publication_status = 'draft' THEN 'cancelled_submission'
    WHEN OLD.publication_status = 'published' AND NEW.publication_status = 'draft' THEN 'withdrawn'
    WHEN OLD.publication_status = 'rejected' AND NEW.publication_status = 'draft' THEN 'returned_to_draft'
    ELSE 'service_sync'
  END;

  INSERT INTO public.presentation_review_history (
    presentation_id, actor_id, previous_status, new_status, action, note, metadata
  )
  VALUES (
    NEW.id,
    v_uid,
    OLD.publication_status,
    NEW.publication_status,
    v_action,
    COALESCE(NEW.review_note, ''),
    jsonb_build_object(
      'title', COALESCE(NEW.title, ''),
      'is_public', NEW.is_public,
      'created_by', NEW.created_by,
      'actor_context', v_actor_context
    )
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.log_presentation_publication_transition() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_log_presentation_publication_transition ON public.presentations;
CREATE TRIGGER trg_log_presentation_publication_transition
  AFTER UPDATE OF publication_status ON public.presentations
  FOR EACH ROW EXECUTE FUNCTION public.log_presentation_publication_transition();

-- 4. HARDENED can_access_presentation() (PRESERVES COLLABORATION & ENFORCES EDIT LOCKS)
CREATE OR REPLACE FUNCTION public.can_access_presentation(pres_id UUID, require_edit BOOLEAN DEFAULT FALSE)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.presentations p
    WHERE p.id = pres_id
      AND (
        -- READ BRANCHES (require_edit = FALSE)
        (
          NOT require_edit
          AND (
            p.created_by = auth.uid()
            OR (p.publication_status = 'published' AND p.is_public = TRUE)
            OR (
              auth.uid() IS NOT NULL
              AND p.publication_status IN ('under_review', 'published', 'rejected')
              AND public.is_platform_admin(auth.uid())
            )
            OR (
              p.workspace_id IS NOT NULL
              AND public.is_workspace_member(p.workspace_id, ARRAY['owner','admin','editor','viewer'])
            )
            OR EXISTS (
              SELECT 1 FROM public.invitations inv
              WHERE inv.presentation_id = p.id
                AND inv.accepted_by = auth.uid()
                AND inv.status = 'accepted'
            )
          )
        )
        OR
        -- EDIT BRANCHES (require_edit = TRUE)
        (
          require_edit
          AND (
            (
              p.publication_status = 'draft'
              AND (
                p.created_by = auth.uid()
                OR (
                  p.workspace_id IS NOT NULL
                  AND public.is_workspace_member(p.workspace_id, ARRAY['owner','admin','editor'])
                )
                OR EXISTS (
                  SELECT 1 FROM public.invitations inv
                  WHERE inv.presentation_id = p.id
                    AND inv.accepted_by = auth.uid()
                    AND inv.status = 'accepted'
                    AND inv.role IN ('edit', 'manage')
                )
              )
            )
            OR (
              p.publication_status = 'rejected'
              AND p.created_by = auth.uid()
            )
          )
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_presentation(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_presentation(UUID, BOOLEAN) TO anon, authenticated;

-- 5. HARDEN INSERT & DELETE POLICIES ON public.presentations
DROP POLICY IF EXISTS "Authenticated users create presentations" ON public.presentations;
CREATE POLICY "Authenticated users create presentations"
  ON public.presentations FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND publication_status = 'draft'
    AND is_public = FALSE
    AND submitted_at IS NULL
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND published_at IS NULL
    AND review_note = ''
    AND (
      workspace_id IS NULL
      OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])
    )
  );

DROP POLICY IF EXISTS "Owners delete presentations" ON public.presentations;
CREATE POLICY "Owners delete presentations"
  ON public.presentations FOR DELETE TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND publication_status IN ('draft', 'rejected')
    AND (
      created_by = auth.uid()
      OR (
        publication_status = 'draft'
        AND workspace_id IS NOT NULL
        AND public.is_workspace_member(workspace_id, ARRAY['owner','admin'])
      )
    )
  );

-- 6. TRANSACTIONAL LIFECYCLE RPCS
CREATE OR REPLACE FUNCTION public.submit_presentation_for_review(p_presentation_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_pres RECORD;
BEGIN
  IF v_uid IS NULL OR public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Active authenticated account required.';
  END IF;

  SELECT * INTO v_pres
  FROM public.presentations
  WHERE id = p_presentation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Presentation not found.';
  END IF;

  IF v_pres.created_by IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Only the original creator may submit this presentation for review.';
  END IF;

  IF v_pres.publication_status NOT IN ('draft', 'rejected') THEN
    RAISE EXCEPTION 'Only draft or rejected presentations may be submitted for review.';
  END IF;

  UPDATE public.presentations
  SET
    publication_status = 'under_review',
    is_public = FALSE,
    submitted_at = NOW(),
    reviewed_by = NULL,
    reviewed_at = NULL,
    published_at = NULL,
    review_note = '',
    updated_by = v_uid
  WHERE id = p_presentation_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'presentation_submitted_for_review',
    'presentation',
    p_presentation_id,
    'Submitted presentation "' || COALESCE(v_pres.title, p_presentation_id::text) || '" for publication review',
    jsonb_build_object('previous_status', v_pres.publication_status)
  );

  RETURN jsonb_build_object(
    'presentation_id', p_presentation_id,
    'publication_status', 'under_review',
    'is_public', FALSE
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_presentation_for_review(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_presentation_for_review(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.withdraw_presentation_publication(p_presentation_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_pres RECORD;
  v_log_action TEXT;
BEGIN
  IF v_uid IS NULL OR public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Active authenticated account required.';
  END IF;

  SELECT * INTO v_pres
  FROM public.presentations
  WHERE id = p_presentation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Presentation not found.';
  END IF;

  IF v_pres.created_by IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Only the original creator may withdraw this presentation.';
  END IF;

  IF v_pres.publication_status NOT IN ('under_review', 'published', 'rejected') THEN
    RAISE EXCEPTION 'Presentation is already in draft status.';
  END IF;

  v_log_action := CASE
    WHEN v_pres.publication_status = 'under_review' THEN 'presentation_submission_cancelled'
    ELSE 'presentation_withdrawn_to_draft'
  END;

  UPDATE public.presentations
  SET
    publication_status = 'draft',
    is_public = FALSE,
    submitted_at = NULL,
    published_at = NULL,
    reviewed_by = NULL,
    reviewed_at = NULL,
    review_note = '',
    updated_by = v_uid
  WHERE id = p_presentation_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    v_log_action,
    'presentation',
    p_presentation_id,
    'Returned presentation "' || COALESCE(v_pres.title, p_presentation_id::text) || '" to draft',
    jsonb_build_object('previous_status', v_pres.publication_status)
  );

  RETURN jsonb_build_object(
    'presentation_id', p_presentation_id,
    'publication_status', 'draft',
    'is_public', FALSE
  );
END;
$$;

REVOKE ALL ON FUNCTION public.withdraw_presentation_publication(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.withdraw_presentation_publication(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_presentation_publication(
  p_presentation_id UUID,
  p_decision TEXT,
  p_review_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_pres RECORD;
  v_clean_note TEXT := LEFT(TRIM(COALESCE(p_review_note, '')), 1000);
BEGIN
  IF v_uid IS NULL OR public.is_user_suspended(v_uid) OR NOT public.is_platform_admin(v_uid) THEN
    RAISE EXCEPTION 'Authorized platform administrator required to review presentations.';
  END IF;

  IF p_decision NOT IN ('published', 'rejected') THEN
    RAISE EXCEPTION 'Invalid review decision: %. Expected published or rejected.', p_decision;
  END IF;

  IF p_decision = 'rejected' AND v_clean_note = '' THEN
    RAISE EXCEPTION 'A non-empty review note is required when rejecting a presentation.';
  END IF;

  SELECT * INTO v_pres
  FROM public.presentations
  WHERE id = p_presentation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Presentation not found.';
  END IF;

  IF v_pres.publication_status IS DISTINCT FROM 'under_review' THEN
    RAISE EXCEPTION 'Only presentations in under_review status can be reviewed (current: %).',
      v_pres.publication_status;
  END IF;

  UPDATE public.presentations
  SET
    publication_status = p_decision,
    is_public = (p_decision = 'published'),
    reviewed_by = v_uid,
    reviewed_at = NOW(),
    published_at = CASE WHEN p_decision = 'published' THEN NOW() ELSE NULL END,
    review_note = v_clean_note,
    updated_by = v_uid
  WHERE id = p_presentation_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'presentation_' || p_decision,
    'presentation',
    p_presentation_id,
    'Set presentation "' || COALESCE(v_pres.title, p_presentation_id::text) || '" status=' || p_decision,
    jsonb_build_object('decision', p_decision, 'note', v_clean_note, 'created_by', v_pres.created_by)
  );

  IF v_pres.created_by IS NOT NULL THEN
    PERFORM public.send_user_notification(
      v_pres.created_by,
      'moderation_alerts',
      'presentation_' || p_decision,
      CASE
        WHEN p_decision = 'published'
          THEN 'Your presentation "' || COALESCE(v_pres.title, 'Untitled') || '" is now published'
        ELSE 'Changes requested on presentation "' || COALESCE(v_pres.title, 'Untitled') || '"'
      END,
      COALESCE(
        NULLIF(v_clean_note, ''),
        CASE
          WHEN p_decision = 'published' THEN 'Approved for community presentation discovery.'
          ELSE 'Please review administrator feedback and resubmit.'
        END
      ),
      '/studio?deck=' || p_presentation_id::text,
      jsonb_build_object('presentation_id', p_presentation_id, 'decision', p_decision)
    );
  END IF;

  RETURN jsonb_build_object(
    'presentation_id', p_presentation_id,
    'publication_status', p_decision,
    'is_public', (p_decision = 'published')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_presentation_publication(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_presentation_publication(UUID, TEXT, TEXT) TO authenticated;

COMMIT;
