-- ============================================================================
-- Migration 020: Phase 2 Song Creator Governance, Arrangements & Collab RPCs
-- Execute manually in Supabase Dashboard -> SQL Editor (additive & transactional).
-- Security invariants:
--   - Replaces Migration 011's SECURITY DEFINER preserve_song_creator() (which
--     relied on current_user IN ('postgres', 'supabase_admin') inside a definer
--     function) with SECURITY INVOKER and unforgeable role/session checks.
--   - Adds JSONB array-validated arrangement_order columns on songs & lyrics.
--   - Adds safe token-based invitation acceptance only when link invites have
--     no email restriction (email-targeted invites remain email-enforced).
-- ============================================================================

BEGIN;

-- 1. ADDITIVE SONG ARRANGEMENT ORDER STORAGE (SONGS & LYRICS)
ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS arrangement_order JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.lyrics
  ADD COLUMN IF NOT EXISTS arrangement_order JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.songs'::regclass AND conname = 'songs_arrangement_order_is_array'
  ) THEN
    ALTER TABLE public.songs
      ADD CONSTRAINT songs_arrangement_order_is_array
      CHECK (jsonb_typeof(arrangement_order) = 'array');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.lyrics'::regclass AND conname = 'lyrics_arrangement_order_is_array'
  ) THEN
    ALTER TABLE public.lyrics
      ADD CONSTRAINT lyrics_arrangement_order_is_array
      CHECK (jsonb_typeof(arrangement_order) = 'array');
  END IF;
END $$;

-- 2. HARDEN public.preserve_song_creator() (SECURITY INVOKER; FIXES 011 BYPASS)
CREATE OR REPLACE FUNCTION public.preserve_song_creator()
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

  IF v_is_trusted_service THEN
    RETURN NEW;
  END IF;

  -- Preserve existing creator attribution permanently during normal edits & admin updates
  IF OLD.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Original creator attribution (songs.created_by) cannot be altered.';
  END IF;

  -- Platform-managed songs (created_by IS NULL) can only be claimed/assigned by platform admins
  IF OLD.created_by IS NULL AND NEW.created_by IS NOT NULL THEN
    IF v_uid IS NULL OR NOT public.is_platform_admin(v_uid) THEN
      RAISE EXCEPTION 'Only an authorized administrator can assign ownership on a platform-managed song.';
    END IF;
    INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
    VALUES (
      v_uid,
      'song_ownership_assigned',
      'song',
      OLD.id,
      'Assigned song ownership to creator ' || NEW.created_by::text,
      jsonb_build_object('song_id', OLD.id, 'assigned_to', NEW.created_by)
    );
  END IF;

  -- Non-admins cannot self-feature or override admin hidden/removed moderation states
  IF v_uid IS NULL OR NOT public.is_platform_admin(v_uid) THEN
    IF NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR NEW.moderation_note IS DISTINCT FROM OLD.moderation_note
       OR NEW.moderated_by IS DISTINCT FROM OLD.moderated_by
       OR NEW.moderated_at IS DISTINCT FROM OLD.moderated_at
       OR NEW.moderation_status IN ('hidden', 'removed')
       OR (OLD.moderation_status IN ('hidden', 'removed') AND NEW.moderation_status IS DISTINCT FROM OLD.moderation_status) THEN
      RAISE EXCEPTION 'Only an authorized administrator can modify featured or moderated status.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.preserve_song_creator() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_preserve_song_creator ON public.songs;
CREATE TRIGGER trg_preserve_song_creator
  BEFORE UPDATE ON public.songs
  FOR EACH ROW EXECUTE FUNCTION public.preserve_song_creator();

-- 3. FAST PARTIAL INDEX FOR MOBILE REMOTE PAIRING CODE LOOKUPS
CREATE INDEX IF NOT EXISTS idx_live_sessions_active_remote_code
  ON public.live_presentation_sessions (remote_code)
  WHERE is_active = TRUE;

-- 4. SAFE COLLABORATION INVITATION ACCEPTANCE BY TOKEN
CREATE OR REPLACE FUNCTION public.accept_collaboration_invitation_by_token(p_token TEXT)
RETURNS TABLE (
  invitation_id UUID,
  presentation_id UUID,
  workspace_id UUID,
  role TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_user_email TEXT;
  v_inv RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to accept collaboration invitations.';
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot join collaboration sessions.';
  END IF;

  SELECT email INTO v_user_email FROM public.profiles WHERE id = v_uid;

  SELECT i.* INTO v_inv
  FROM public.invitations i
  WHERE i.token = TRIM(COALESCE(p_token, ''))
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration invitation token not found.';
  END IF;

  IF v_inv.status IN ('revoked', 'declined') THEN
    RAISE EXCEPTION 'This collaboration invitation is no longer active.';
  END IF;

  IF COALESCE(TRIM(v_inv.invited_email), '') <> ''
     AND LOWER(TRIM(v_inv.invited_email)) <> LOWER(TRIM(COALESCE(v_user_email, ''))) THEN
    RAISE EXCEPTION 'This invitation was issued to a different teammate email address.';
  END IF;

  IF v_inv.status = 'pending' THEN
    UPDATE public.invitations
    SET status = 'accepted',
        accepted_by = v_uid,
        updated_at = NOW()
    WHERE id = v_inv.id;
  END IF;

  IF v_inv.workspace_id IS NOT NULL THEN
    INSERT INTO public.workspace_members (workspace_id, user_id, role)
    VALUES (
      v_inv.workspace_id,
      v_uid,
      CASE
        WHEN v_inv.role = 'manage' THEN 'admin'
        WHEN v_inv.role = 'edit' THEN 'editor'
        ELSE 'viewer'
      END
    )
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
  END IF;

  RETURN QUERY SELECT v_inv.id, v_inv.presentation_id, v_inv.workspace_id, v_inv.role;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_collaboration_invitation_by_token(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_collaboration_invitation_by_token(TEXT) TO authenticated;

COMMIT;
