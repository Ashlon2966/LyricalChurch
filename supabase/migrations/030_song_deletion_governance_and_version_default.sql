-- ============================================================================
-- Migration 030 (UNAPPLIED LOCAL DRAFT FOR REVIEW):
-- 1. Unforgeable Transaction-Scoped Lock & Recoverable Song Archive Snapshots
-- 2. Owner > Superadmin Song Deletion, Archive/Restore & Polymorphic Cleanup
-- 3. Built-In Seed Song Suppression Governance (`suppressed_seed_songs`)
-- 4. Narrow Presentation Publication Lifecycle Exception for Song/Version Deletion
-- 5. Full Migration 029 `protect_song_version_governance()` Parity +
--    Scoped `set_default_song_version()` RPC
-- Preserves migrations 001-029 without altering prior SQL files.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Private internal transaction-context table (unforgeable by clients/GUCs)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public._internal_tx_locks (
  txid BIGINT NOT NULL DEFAULT txid_current(),
  action TEXT NOT NULL,
  target_id UUID NOT NULL,
  actor_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (txid, action, target_id)
);

ALTER TABLE public._internal_tx_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public._internal_tx_locks FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Recoverable Archive Snapshot Store (Admin/Owner readable, RPC written)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.song_archive_snapshots (
  song_id UUID PRIMARY KEY REFERENCES public.songs(id) ON DELETE CASCADE,
  prev_is_public BOOLEAN NOT NULL DEFAULT TRUE,
  prev_moderation_status TEXT NOT NULL DEFAULT 'published',
  prev_is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  version_states JSONB NOT NULL DEFAULT '[]'::jsonb,
  archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.song_archive_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.song_archive_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.song_archive_snapshots TO authenticated;

DROP POLICY IF EXISTS "Admins view song archive snapshots" ON public.song_archive_snapshots;
CREATE POLICY "Admins view song archive snapshots"
  ON public.song_archive_snapshots FOR SELECT TO authenticated
  USING (public.is_platform_admin(auth.uid()));

-- ----------------------------------------------------------------------------
-- 3. Built-in Seed Song Identification & Suppression Governance
-- ----------------------------------------------------------------------------
INSERT INTO public.platform_settings (key, value, description, is_public)
VALUES (
  'suppressed_seed_songs',
  '{"ids":[]}'::jsonb,
  'Public list of deleted/archived built-in seed song IDs and slugs so client seeds never resurrect them.',
  TRUE
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_builtin_seed_song_identifier(
  p_song_id UUID,
  p_slug TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(p_song_id::text LIKE '00000000-0000-4000-8000-%', FALSE)
    OR LOWER(TRIM(COALESCE(p_slug, ''))) = ANY (ARRAY[
      'amazing-grace-traditional', 'how-great-thou-art', 'it-is-well-with-my-soul',
      'holy-holy-holy-lord-god-almighty', 'great-is-thy-faithfulness', 'blessed-assurance',
      'to-god-be-the-glory', 'what-a-beautiful-name', '10000-reasons-bless-the-lord',
      'way-maker', 'oceans-where-feet-may-fail', 'goodness-of-god', 'in-christ-alone',
      'how-great-is-our-god', 'come-thou-fount-of-every-blessing', 'be-thou-my-vision',
      'amazing-grace-my-chains-are-gone', 'this-is-amazing-grace', 'crown-him-with-many-crowns',
      'here-i-am-to-worship', 'shout-to-the-lord', 'build-my-life', 'king-of-kings',
      'living-hope', 'great-are-you-lord', 'cornerstone', 'revelation-song',
      'reckless-love', 'forever-chris-tomlin', 'the-blessing', 'gratitude-brandon-lake',
      'firm-foundation-he-wont', 'yet-not-i-but-through-christ-in-me',
      'what-a-friend-we-have-in-jesus', 'i-surrender-all', 'victory-in-jesus',
      'nothing-but-the-blood', 'jesus-paid-it-all', 'praise-elevation-worship',
      'aashish-de-tu-prabhu', 'dhanyavad-ke-saath', 'yeshu-tere-kareeb',
      'prabhu-ji-teri-mahima', 'aao-hum-stuti-karen', 'tera-lahu-bada-keemti-hai',
      'pavitra-atma-aa', 'stuti-ho-yeshu-ki', 'silent-night-holy-night',
      'o-holy-night', 'christ-the-lord-is-risen-today'
    ]);
$$;

ALTER FUNCTION public.is_builtin_seed_song_identifier(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_builtin_seed_song_identifier(UUID, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_public_suppressed_seed_songs()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (
      SELECT ps.value -> 'ids'
      FROM public.platform_settings ps
      WHERE ps.key = 'suppressed_seed_songs'
      LIMIT 1
    ),
    '[]'::jsonb
  );
$$;

ALTER FUNCTION public.get_public_suppressed_seed_songs() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_public_suppressed_seed_songs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_suppressed_seed_songs() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.superadmin_suppress_seed_song(
  p_song_keys TEXT[],
  p_suppress BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_existing JSONB := '[]'::jsonb;
  v_updated JSONB := '[]'::jsonb;
  v_clean TEXT[];
BEGIN
  IF v_uid IS NULL OR NOT (public.is_platform_owner(v_uid) OR public.is_super_admin(v_uid)) THEN
    RAISE EXCEPTION 'Only the permanent Owner or an authorized Superadmin can manage seed song suppression.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot modify song governance.';
  END IF;

  SELECT ARRAY_AGG(DISTINCT LOWER(TRIM(x)))
  INTO v_clean
  FROM unnest(COALESCE(p_song_keys, ARRAY[]::TEXT[])) AS x
  WHERE TRIM(COALESCE(x, '')) <> '';

  IF COALESCE(ARRAY_LENGTH(v_clean, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Seed song key or identifier is required.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lc_suppressed_seed_songs'));

  SELECT COALESCE(ps.value -> 'ids', '[]'::jsonb)
  INTO v_existing
  FROM public.platform_settings ps
  WHERE ps.key = 'suppressed_seed_songs';

  IF p_suppress THEN
    SELECT COALESCE(jsonb_agg(DISTINCT val ORDER BY val), '[]'::jsonb)
    INTO v_updated
    FROM (
      SELECT jsonb_array_elements_text(v_existing) AS val
      UNION
      SELECT unnest(v_clean) AS val
    ) t;
  ELSE
    SELECT COALESCE(jsonb_agg(val ORDER BY val), '[]'::jsonb)
    INTO v_updated
    FROM jsonb_array_elements_text(v_existing) AS val
    WHERE NOT (LOWER(TRIM(val)) = ANY(v_clean));
  END IF;

  INSERT INTO public.platform_settings (key, value, description, is_public, updated_by)
  VALUES (
    'suppressed_seed_songs',
    jsonb_build_object('ids', v_updated),
    'Public list of deleted/archived built-in seed song IDs and slugs so client seeds never resurrect them.',
    TRUE,
    v_uid
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      is_public = TRUE,
      updated_by = v_uid,
      updated_at = NOW();

  INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
  VALUES (
    v_uid,
    CASE WHEN p_suppress THEN 'seed_song_suppressed' ELSE 'seed_song_restored' END,
    'song',
    format('Updated built-in seed song suppression (%s).', array_to_string(v_clean, ', ')),
    jsonb_build_object('keys', v_clean, 'suppress', p_suppress)
  );

  RETURN v_updated;
END;
$$;

ALTER FUNCTION public.superadmin_suppress_seed_song(TEXT[], BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.superadmin_suppress_seed_song(TEXT[], BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.superadmin_suppress_seed_song(TEXT[], BOOLEAN) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Unified Owner > Superadmin > Draft-Creator Authorization Helper
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_actor_delete_or_archive_song(
  p_actor_id UUID,
  p_song_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
  v_song public.songs%ROWTYPE;
  v_is_owner BOOLEAN := FALSE;
  v_is_super BOOLEAN := FALSE;
  v_caller_slot INT;
  v_target_slot INT;
BEGIN
  IF p_actor_id IS NULL OR p_song_id IS NULL THEN
    RETURN FALSE;
  END IF;
  IF public.is_user_suspended(p_actor_id) THEN
    RETURN FALSE;
  END IF;

  SELECT * INTO v_song FROM public.songs WHERE id = p_song_id;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(p_actor_id);
  IF v_is_owner THEN
    RETURN TRUE;
  END IF;

  -- Owner-created and unattributed (created_by IS NULL) platform songs require permanent Owner
  IF v_song.created_by IS NULL OR (v_owner_id IS NOT NULL AND v_song.created_by = v_owner_id) THEN
    RETURN FALSE;
  END IF;

  v_is_super := public.is_super_admin(p_actor_id);
  IF v_is_super THEN
    SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = p_actor_id;
    SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_song.created_by;
    IF v_target_slot IS NOT NULL
       AND v_song.created_by IS DISTINCT FROM p_actor_id
       AND (v_caller_slot IS NULL OR v_caller_slot >= v_target_slot) THEN
      RETURN FALSE;
    END IF;
    RETURN TRUE;
  END IF;

  -- Ordinary admins, moderators and creators may ONLY delete their own private/unpublished unmerged drafts
  RETURN (
    v_song.created_by = p_actor_id
    AND v_song.is_public = FALSE
    AND v_song.moderation_status = 'unpublished'
    AND v_song.merged_into_song_id IS NULL
  );
END;
$$;

ALTER FUNCTION public.can_actor_delete_or_archive_song(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_actor_delete_or_archive_song(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_actor_delete_or_archive_song(UUID, UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Narrow FK-Cleanup Exception in protect_presentation_publication_lifecycle
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_presentation_publication_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_trusted_service BOOLEAN := FALSE;
  v_is_admin BOOLEAN := FALSE;
  v_gov_changed BOOLEAN := FALSE;
  v_content_changed BOOLEAN := FALSE;
  v_other_content_changed BOOLEAN := FALSE;
  v_is_song_cleanup_only BOOLEAN := FALSE;
  v_has_valid_cleanup_auth BOOLEAN := FALSE;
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

  v_other_content_changed := (
    NEW.title IS DISTINCT FROM OLD.title
    OR COALESCE(NEW.description, '') IS DISTINCT FROM COALESCE(OLD.description, '')
    OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.ministry_id IS DISTINCT FROM OLD.ministry_id
    OR NEW.folder_id IS DISTINCT FROM OLD.folder_id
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
    OR NEW.updated_by IS DISTINCT FROM OLD.updated_by
  );

  v_content_changed := (
    v_other_content_changed
    OR NEW.song_id IS DISTINCT FROM OLD.song_id
    OR NEW.song_version_id IS DISTINCT FROM OLD.song_version_id
  );

  -- Narrow FK-cleanup exception: allow ONLY song_id / song_version_id transition to NULL
  -- during verified song deletion or PostgreSQL ON DELETE SET NULL RI cascade.
  v_is_song_cleanup_only := (
    NOT v_gov_changed
    AND NOT v_other_content_changed
    AND (NEW.song_id IS NULL OR NEW.song_id IS NOT DISTINCT FROM OLD.song_id)
    AND (NEW.song_version_id IS NULL OR NEW.song_version_id IS NOT DISTINCT FROM OLD.song_version_id)
    AND (
      (OLD.song_id IS NOT NULL AND NEW.song_id IS NULL)
      OR (OLD.song_version_id IS NOT NULL AND NEW.song_version_id IS NULL)
    )
  );

  IF v_is_song_cleanup_only THEN
    v_has_valid_cleanup_auth := (
      -- Path A: explicit cleanup inside verified delete_song_safe() transaction
      EXISTS (
        SELECT 1
        FROM public._internal_tx_locks l
        WHERE l.txid = txid_current()
          AND l.action = 'song_delete_cleanup'
          AND (
            (OLD.song_id IS NOT NULL AND l.target_id = OLD.song_id)
            OR (
              OLD.song_version_id IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM public.song_versions sv
                WHERE sv.id = OLD.song_version_id
                  AND sv.canonical_song_id = l.target_id
              )
            )
          )
      )
      -- Path B: direct PostgreSQL ON DELETE SET NULL after referenced song/version is already deleted
      OR (
        (OLD.song_id IS NOT NULL AND NEW.song_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.songs s WHERE s.id = OLD.song_id))
        AND (
          OLD.song_version_id IS NULL
          OR NEW.song_version_id IS DISTINCT FROM OLD.song_version_id
          OR NOT EXISTS (SELECT 1 FROM public.song_versions sv WHERE sv.id = OLD.song_version_id)
        )
      )
      OR (
        OLD.song_version_id IS NOT NULL
        AND NEW.song_version_id IS NULL
        AND NEW.song_id IS NOT DISTINCT FROM OLD.song_id
        AND NOT EXISTS (SELECT 1 FROM public.song_versions sv WHERE sv.id = OLD.song_version_id)
      )
    );

    IF v_has_valid_cleanup_auth THEN
      NEW.updated_by := OLD.updated_by;
      RETURN NEW;
    END IF;
  END IF;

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

ALTER FUNCTION public.protect_presentation_publication_lifecycle() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_presentation_publication_lifecycle() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Song Governance Trigger & Moderation Parity (Blocks REST/Admin bypasses)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_song_governance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_is_trusted_service BOOLEAN := FALSE;
  v_is_owner BOOLEAN := FALSE;
  v_is_super BOOLEAN := FALSE;
  v_caller_slot INT;
  v_target_slot INT;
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

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authenticated session required to modify songs.';
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot modify songs.';
  END IF;

  -- Skip direct-client restriction when inside verified governance RPC
  IF EXISTS (
    SELECT 1 FROM public._internal_tx_locks l
    WHERE l.txid = txid_current()
      AND l.target_id = OLD.id
      AND l.action IN ('archive_song', 'restore_song', 'set_default_song_version')
  ) THEN
    RETURN NEW;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(v_uid);
  IF v_is_owner THEN
    RETURN NEW;
  END IF;

  v_is_super := public.is_super_admin(v_uid);

  -- Owner-owned and unattributed (NULL created_by) songs cannot be hidden, removed, unpublished, or overwritten by lower roles
  IF OLD.created_by IS NULL OR (v_owner_id IS NOT NULL AND OLD.created_by = v_owner_id) THEN
    RAISE EXCEPTION 'Songs stewarded by the permanent Owner cannot be modified, hidden, or removed by other accounts.';
  END IF;

  -- Higher/equal-ranked Superadmin songs cannot be hidden, removed, or modified by lower/equal Superadmins or ordinary Admins
  SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = OLD.created_by;
  IF v_target_slot IS NOT NULL AND OLD.created_by IS DISTINCT FROM v_uid THEN
    IF NOT v_is_super THEN
      RAISE EXCEPTION 'Superadmin-created songs cannot be moderated or modified by lower-ranked roles.';
    END IF;
    SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
    IF v_caller_slot IS NULL OR v_caller_slot >= v_target_slot THEN
      RAISE EXCEPTION 'Cannot moderate or modify songs owned by a higher- or equal-ranked Superadmin.';
    END IF;
  END IF;

  -- Archiving to 'removed' or restoring from 'removed' on published/foreign songs requires Owner or Superadmin
  IF NOT v_is_super AND (
    (NEW.moderation_status = 'removed' AND OLD.moderation_status IS DISTINCT FROM 'removed')
    OR (OLD.moderation_status = 'removed' AND NEW.moderation_status IS DISTINCT FROM 'removed')
  ) THEN
    IF NOT (OLD.created_by = v_uid AND OLD.is_public = FALSE AND OLD.moderation_status = 'unpublished') THEN
      RAISE EXCEPTION 'Only the permanent Owner or an authorized Superadmin can archive or restore removed songs.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.protect_song_governance() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_song_governance() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_song_governance ON public.songs;
CREATE TRIGGER trg_protect_song_governance
  BEFORE UPDATE ON public.songs
  FOR EACH ROW EXECUTE FUNCTION public.protect_song_governance();

-- Harden direct DELETE RLS policy on public.songs to mirror hierarchy cleanly
DROP POLICY IF EXISTS "Owners or admins can delete songs" ON public.songs;
DROP POLICY IF EXISTS "Owners or superadmins or draft creators can delete songs" ON public.songs;
CREATE POLICY "Owners or superadmins or draft creators can delete songs" ON public.songs FOR DELETE
  TO authenticated
  USING (public.can_actor_delete_or_archive_song(auth.uid(), id));

-- ----------------------------------------------------------------------------
-- 7. Governance-Enforced Permanent Deletion, Archive & Restore RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_song_safe(
  p_song_id UUID,
  p_permanent BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_song public.songs%ROWTYPE;
  v_version_ids UUID[] := ARRAY[]::UUID[];
  v_version_states JSONB := '[]'::jsonb;
  v_suppress_keys TEXT[] := ARRAY[]::TEXT[];
  v_existing JSONB := '[]'::jsonb;
  v_updated JSONB := '[]'::jsonb;
  v_is_seed BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to delete or archive songs.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot delete or archive songs.';
  END IF;

  SELECT * INTO v_song FROM public.songs WHERE id = p_song_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Song no longer exists or has already been deleted.';
  END IF;

  IF NOT public.can_actor_delete_or_archive_song(v_uid, p_song_id) THEN
    RAISE EXCEPTION 'Insufficient governance authority to delete or archive this song.';
  END IF;

  DELETE FROM public._internal_tx_locks WHERE created_at < NOW() - INTERVAL '1 hour';

  v_is_seed := public.is_builtin_seed_song_identifier(v_song.id, v_song.slug);
  IF v_is_seed THEN
    v_suppress_keys := ARRAY[LOWER(v_song.id::text)];
    IF COALESCE(TRIM(v_song.slug), '') <> '' THEN
      v_suppress_keys := v_suppress_keys || LOWER(TRIM(v_song.slug));
    END IF;
  END IF;

  IF p_permanent THEN
    SELECT COALESCE(array_agg(id), '{}'::uuid[])
    INTO v_version_ids
    FROM public.song_versions
    WHERE canonical_song_id = p_song_id;

    INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
    VALUES (txid_current(), 'song_delete_cleanup', p_song_id, v_uid)
    ON CONFLICT (txid, action, target_id) DO NOTHING;

    BEGIN
      UPDATE public.presentations
      SET song_id = NULL, song_version_id = NULL
      WHERE song_id = p_song_id
         OR (COALESCE(array_length(v_version_ids, 1), 0) > 0 AND song_version_id = ANY(v_version_ids));

      UPDATE public.service_plan_items
      SET song_id = NULL, song_version_id = NULL
      WHERE song_id = p_song_id
         OR (COALESCE(array_length(v_version_ids, 1), 0) > 0 AND song_version_id = ANY(v_version_ids));

      -- Clean polymorphic references on comments, likes, votes, reports so no orphaned links remain
      DELETE FROM public.comments
      WHERE resource_type = 'song' AND resource_id = p_song_id;

      DELETE FROM public.content_likes
      WHERE content_type = 'song' AND content_id = p_song_id;

      DELETE FROM public.content_votes
      WHERE content_type = 'song' AND content_id = p_song_id;

      DELETE FROM public.content_reports
      WHERE content_type = 'song' AND content_id = p_song_id;

      DELETE FROM public.song_versions WHERE canonical_song_id = p_song_id;
      DELETE FROM public.songs WHERE id = p_song_id;

      DELETE FROM public._internal_tx_locks
      WHERE txid = txid_current() AND action = 'song_delete_cleanup' AND target_id = p_song_id;
    EXCEPTION WHEN OTHERS THEN
      DELETE FROM public._internal_tx_locks
      WHERE txid = txid_current() AND action = 'song_delete_cleanup' AND target_id = p_song_id;
      RAISE;
    END;
  ELSE
    -- Reversible Archive: snapshot previous state of canonical song + every musical version
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', sv.id,
          'is_default', sv.is_default,
          'is_public', sv.is_public,
          'moderation_status', sv.moderation_status
        )
        ORDER BY sv.is_default DESC, sv.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_version_states
    FROM public.song_versions sv
    WHERE sv.canonical_song_id = p_song_id
      AND sv.moderation_status <> 'removed';

    INSERT INTO public.song_archive_snapshots (
      song_id, prev_is_public, prev_moderation_status, prev_is_featured, version_states, archived_by, archived_at
    )
    VALUES (
      p_song_id,
      COALESCE(v_song.is_public, TRUE),
      COALESCE(NULLIF(v_song.moderation_status, ''), 'published'),
      COALESCE(v_song.is_featured, FALSE),
      v_version_states,
      v_uid,
      NOW()
    )
    ON CONFLICT (song_id) DO NOTHING;

    INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
    VALUES (txid_current(), 'archive_song', p_song_id, v_uid)
    ON CONFLICT (txid, action, target_id) DO NOTHING;

    BEGIN
      UPDATE public.songs
      SET moderation_status = 'removed',
          is_public = FALSE,
          is_featured = FALSE,
          updated_at = NOW()
      WHERE id = p_song_id;

      UPDATE public.song_versions
      SET moderation_status = 'removed',
          is_public = FALSE,
          is_default = FALSE,
          updated_at = NOW()
      WHERE canonical_song_id = p_song_id
        AND moderation_status <> 'removed';

      DELETE FROM public._internal_tx_locks
      WHERE txid = txid_current() AND action = 'archive_song' AND target_id = p_song_id;
    EXCEPTION WHEN OTHERS THEN
      DELETE FROM public._internal_tx_locks
      WHERE txid = txid_current() AND action = 'archive_song' AND target_id = p_song_id;
      RAISE;
    END;
  END IF;

  IF v_is_seed AND COALESCE(ARRAY_LENGTH(v_suppress_keys, 1), 0) > 0 THEN
    PERFORM pg_advisory_xact_lock(hashtext('lc_suppressed_seed_songs'));
    SELECT COALESCE(ps.value -> 'ids', '[]'::jsonb) INTO v_existing
    FROM public.platform_settings ps WHERE ps.key = 'suppressed_seed_songs';

    SELECT COALESCE(jsonb_agg(DISTINCT val ORDER BY val), '[]'::jsonb)
    INTO v_updated
    FROM (
      SELECT jsonb_array_elements_text(v_existing) AS val
      UNION
      SELECT unnest(v_suppress_keys) AS val
    ) t;

    INSERT INTO public.platform_settings (key, value, description, is_public, updated_by)
    VALUES (
      'suppressed_seed_songs',
      jsonb_build_object('ids', v_updated),
      'Public list of deleted/archived built-in seed song IDs and slugs so client seeds never resurrect them.',
      TRUE,
      v_uid
    )
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        is_public = TRUE,
        updated_by = v_uid,
        updated_at = NOW();
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    CASE WHEN p_permanent THEN 'song_permanently_deleted' ELSE 'song_archived_removed' END,
    'song',
    CASE WHEN p_permanent THEN NULL ELSE p_song_id END,
    format('%s "%s"', CASE WHEN p_permanent THEN 'Permanently deleted song' ELSE 'Archived song' END, v_song.title),
    jsonb_build_object(
      'song_id', p_song_id,
      'slug', v_song.slug,
      'permanent', p_permanent,
      'version_ids', v_version_ids
    )
  );

  RETURN jsonb_build_object(
    'deleted', TRUE,
    'permanent', p_permanent,
    'song_id', p_song_id,
    'slug', v_song.slug,
    'version_ids', to_jsonb(v_version_ids)
  );
END;
$$;

ALTER FUNCTION public.delete_song_safe(UUID, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_song_safe(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_song_safe(UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.restore_archived_song_safe(p_song_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_song public.songs%ROWTYPE;
  v_snap public.song_archive_snapshots%ROWTYPE;
  v_has_snap BOOLEAN := FALSE;
  v_restored_pub BOOLEAN := TRUE;
  v_restored_mod TEXT := 'published';
  v_restored_feat BOOLEAN := FALSE;
  v_item JSONB;
  v_default_ver_id UUID;
  v_suppress_keys TEXT[] := ARRAY[]::TEXT[];
  v_existing JSONB := '[]'::jsonb;
  v_updated JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to restore archived songs.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot restore archived songs.';
  END IF;

  SELECT * INTO v_song FROM public.songs WHERE id = p_song_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target song does not exist.';
  END IF;
  IF v_song.moderation_status <> 'removed' THEN
    RAISE EXCEPTION 'Song is not currently archived as removed.';
  END IF;

  IF NOT public.can_actor_delete_or_archive_song(v_uid, p_song_id) THEN
    RAISE EXCEPTION 'Insufficient governance authority to restore this archived song.';
  END IF;

  SELECT * INTO v_snap FROM public.song_archive_snapshots WHERE song_id = p_song_id FOR UPDATE;
  v_has_snap := FOUND;

  IF v_has_snap THEN
    v_restored_pub := COALESCE(v_snap.prev_is_public, TRUE);
    v_restored_mod := CASE
      WHEN v_snap.prev_moderation_status IN ('published', 'unpublished', 'hidden') THEN v_snap.prev_moderation_status
      ELSE 'published'
    END;
    v_restored_feat := COALESCE(v_snap.prev_is_featured, FALSE);
  END IF;

  INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
  VALUES (txid_current(), 'restore_song', p_song_id, v_uid)
  ON CONFLICT (txid, action, target_id) DO NOTHING;

  BEGIN
    UPDATE public.songs
    SET is_public = v_restored_pub,
        moderation_status = v_restored_mod,
        is_featured = v_restored_feat,
        updated_at = NOW()
    WHERE id = p_song_id;

    -- Restore every snapshotted musical version preserving private/unpublished status and previous is_default
    IF v_has_snap AND jsonb_array_length(COALESCE(v_snap.version_states, '[]'::jsonb)) > 0 THEN
      FOR v_item IN SELECT jsonb_array_elements(v_snap.version_states) LOOP
        UPDATE public.song_versions
        SET is_public = COALESCE((v_item->>'is_public')::boolean, FALSE),
            moderation_status = CASE
              WHEN (v_item->>'moderation_status') IN ('published', 'unpublished', 'hidden')
                THEN v_item->>'moderation_status'
              ELSE 'unpublished'
            END,
            is_default = FALSE,
            updated_at = NOW()
        WHERE id = (v_item->>'id')::uuid
          AND canonical_song_id = p_song_id
          AND moderation_status = 'removed';

        IF COALESCE((v_item->>'is_default')::boolean, FALSE) = TRUE AND v_default_ver_id IS NULL THEN
          v_default_ver_id := (v_item->>'id')::uuid;
        END IF;
      END LOOP;
    END IF;

    -- Ensure at most / exactly one active default version if any versions belong to the song
    IF v_default_ver_id IS NULL THEN
      SELECT sv.id INTO v_default_ver_id
      FROM public.song_versions sv
      WHERE sv.canonical_song_id = p_song_id
        AND sv.moderation_status <> 'removed'
      ORDER BY sv.is_public DESC, sv.created_at ASC
      LIMIT 1;
    END IF;

    IF v_default_ver_id IS NOT NULL THEN
      UPDATE public.song_versions
      SET is_default = TRUE,
          updated_at = NOW()
      WHERE id = v_default_ver_id AND canonical_song_id = p_song_id;
    END IF;

    DELETE FROM public.song_archive_snapshots WHERE song_id = p_song_id;
    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current() AND action = 'restore_song' AND target_id = p_song_id;
  EXCEPTION WHEN OTHERS THEN
    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current() AND action = 'restore_song' AND target_id = p_song_id;
    RAISE;
  END;

  IF public.is_builtin_seed_song_identifier(v_song.id, v_song.slug) THEN
    v_suppress_keys := ARRAY[LOWER(v_song.id::text)];
    IF COALESCE(TRIM(v_song.slug), '') <> '' THEN
      v_suppress_keys := v_suppress_keys || LOWER(TRIM(v_song.slug));
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('lc_suppressed_seed_songs'));
    SELECT COALESCE(ps.value -> 'ids', '[]'::jsonb) INTO v_existing
    FROM public.platform_settings ps WHERE ps.key = 'suppressed_seed_songs';

    SELECT COALESCE(jsonb_agg(val ORDER BY val), '[]'::jsonb)
    INTO v_updated
    FROM jsonb_array_elements_text(v_existing) AS val
    WHERE NOT (LOWER(TRIM(val)) = ANY(v_suppress_keys));

    UPDATE public.platform_settings
    SET value = jsonb_build_object('ids', v_updated),
        updated_by = v_uid,
        updated_at = NOW()
    WHERE key = 'suppressed_seed_songs';
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'song_archive_restored',
    'song',
    p_song_id,
    format('Restored archived song "%s"', v_song.title),
    jsonb_build_object('song_id', p_song_id, 'restored_default_version_id', v_default_ver_id)
  );

  RETURN jsonb_build_object(
    'restored', TRUE,
    'song_id', p_song_id,
    'moderation_status', v_restored_mod,
    'is_public', v_restored_pub,
    'default_version_id', v_default_ver_id
  );
END;
$$;

ALTER FUNCTION public.restore_archived_song_safe(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.restore_archived_song_safe(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_archived_song_safe(UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Harden admin_moderate_content() for Owner/Superadmin & Archive Parity
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_moderate_content(
  p_content_type TEXT, -- 'song' | 'template'
  p_content_id UUID,
  p_moderation_status TEXT, -- 'published' | 'unpublished' | 'hidden' | 'removed'
  p_is_featured BOOLEAN DEFAULT NULL,
  p_moderation_note TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_owner UUID;
  v_title TEXT;
  v_old_mod TEXT;
  v_caller_slot INT;
  v_target_slot INT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin(v_uid) THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot moderate content.';
  END IF;
  IF p_moderation_status NOT IN ('published', 'unpublished', 'hidden', 'removed') THEN
    RAISE EXCEPTION 'Invalid moderation status.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;

  IF p_content_type = 'song' THEN
    SELECT created_by, title, moderation_status INTO v_owner, v_title, v_old_mod
    FROM public.songs WHERE id = p_content_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target song not found.';
    END IF;

    IF NOT public.is_platform_owner(v_uid) THEN
      IF v_owner IS NULL OR (v_owner_id IS NOT NULL AND v_owner = v_owner_id) THEN
        RAISE EXCEPTION 'Songs stewarded by the permanent Owner cannot be moderated by other accounts.';
      END IF;
      SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_owner;
      IF v_target_slot IS NOT NULL AND v_owner IS DISTINCT FROM v_uid THEN
        SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
        IF NOT public.is_super_admin(v_uid) OR v_caller_slot IS NULL OR v_caller_slot >= v_target_slot THEN
          RAISE EXCEPTION 'Cannot moderate songs owned by a higher- or equal-ranked Superadmin.';
        END IF;
      END IF;
      IF NOT public.is_super_admin(v_uid) AND (p_moderation_status = 'removed' OR v_old_mod = 'removed') THEN
        RAISE EXCEPTION 'Only the permanent Owner or an authorized Superadmin can archive or restore removed songs.';
      END IF;
    END IF;

    IF p_moderation_status = 'removed' AND v_old_mod IS DISTINCT FROM 'removed' THEN
      PERFORM public.delete_song_safe(p_content_id, FALSE);
      RETURN;
    ELSIF v_old_mod = 'removed' AND p_moderation_status <> 'removed' THEN
      PERFORM public.restore_archived_song_safe(p_content_id);
      IF p_moderation_status IN ('published', 'unpublished', 'hidden') THEN
        UPDATE public.songs
        SET moderation_status = p_moderation_status,
            is_public = (p_moderation_status = 'published'),
            moderation_note = COALESCE(p_moderation_note, ''),
            moderated_by = v_uid,
            moderated_at = NOW(),
            is_featured = COALESCE(p_is_featured, is_featured)
        WHERE id = p_content_id;
      END IF;
      RETURN;
    END IF;

    UPDATE public.songs
    SET
      moderation_status = p_moderation_status,
      is_public = CASE WHEN p_moderation_status = 'hidden' THEN FALSE WHEN p_moderation_status = 'published' THEN TRUE ELSE is_public END,
      moderation_note = COALESCE(p_moderation_note, ''),
      moderated_by = v_uid,
      moderated_at = NOW(),
      is_featured = COALESCE(p_is_featured, is_featured)
    WHERE id = p_content_id;
  ELSIF p_content_type = 'template' THEN
    SELECT creator_id, title INTO v_owner, v_title FROM public.templates WHERE id = p_content_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target template not found.';
    END IF;

    IF NOT public.is_platform_owner(v_uid) THEN
      IF v_owner_id IS NOT NULL AND v_owner = v_owner_id THEN
        RAISE EXCEPTION 'Templates owned by the permanent Owner cannot be moderated by other accounts.';
      END IF;
      SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_owner;
      IF v_target_slot IS NOT NULL AND v_owner IS DISTINCT FROM v_uid THEN
        SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
        IF NOT public.is_super_admin(v_uid) OR v_caller_slot IS NULL OR v_caller_slot >= v_target_slot THEN
          RAISE EXCEPTION 'Cannot moderate templates owned by a higher- or equal-ranked Superadmin.';
        END IF;
      END IF;
    END IF;

    UPDATE public.templates
    SET
      moderation_status = p_moderation_status,
      moderation_note = COALESCE(p_moderation_note, ''),
      moderated_by = v_uid,
      moderated_at = NOW(),
      is_featured = COALESCE(p_is_featured, is_featured)
    WHERE id = p_content_id;
  ELSE
    RAISE EXCEPTION 'Unsupported content_type: %', p_content_type;
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'admin_moderate_' || p_content_type,
    p_content_type,
    p_content_id,
    'Set ' || p_content_type || ' "' || COALESCE(v_title, p_content_id::text) || '" status=' || p_moderation_status,
    jsonb_build_object('moderation_status', p_moderation_status, 'is_featured', p_is_featured, 'note', COALESCE(p_moderation_note, ''))
  );

  IF v_owner IS NOT NULL AND p_moderation_status IN ('hidden', 'removed') THEN
    PERFORM public.send_user_notification(
      v_owner,
      'moderation_alerts',
      'content_moderated',
      'Moderation Notice: "' || COALESCE(v_title, p_content_type) || '"',
      COALESCE(NULLIF(p_moderation_note, ''), 'Status changed to ' || p_moderation_status || ' by an administrator.'),
      '/account',
      jsonb_build_object('content_type', p_content_type, 'content_id', p_content_id, 'moderation_status', p_moderation_status)
    );
  END IF;
END;
$$;

ALTER FUNCTION public.admin_moderate_content(TEXT, UUID, TEXT, BOOLEAN, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_moderate_content(TEXT, UUID, TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_moderate_content(TEXT, UUID, TEXT, BOOLEAN, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Restore FULL Migration 029 Song-Version Governance + Narrow TX Exception
-- ----------------------------------------------------------------------------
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
  v_only_default_or_archive_fields BOOLEAN := FALSE;
  v_tx_action TEXT;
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

  -- Preserve all Migration 029 DELETE protections verbatim
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_default = TRUE AND NOT v_is_owner THEN
      RAISE EXCEPTION 'Default canonical musical version cannot be deleted directly.';
    END IF;
    IF (OLD.created_by = v_owner_id OR OLD.created_by IS NULL) AND NOT v_is_owner THEN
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
    -- Allow archive/restore RPC transitions on removed canonical songs ONLY when locked via _internal_tx_locks
    IF NOT (
      TG_OP = 'UPDATE'
      AND FOUND
      AND v_canon.merged_into_song_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public._internal_tx_locks l
        WHERE l.txid = txid_current()
          AND l.target_id = NEW.canonical_song_id
          AND l.action IN ('archive_song', 'restore_song')
      )
    ) THEN
      RAISE EXCEPTION 'Target canonical song does not exist or has been merged/removed.';
    END IF;
  END IF;

  -- Preserve all Migration 029 INSERT protections verbatim
  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_owner AND v_canon.created_by IS DISTINCT FROM v_uid THEN
      IF v_canon.is_public IS DISTINCT FROM TRUE
         OR COALESCE(v_canon.moderation_status, 'published') <> 'published' THEN
        IF NOT (v_is_super AND v_canon.created_by IS DISTINCT FROM v_owner_id AND v_canon.created_by IS NOT NULL) THEN
          RAISE EXCEPTION 'Cannot add musical versions to another user''s private or unpublished song.';
        END IF;
      END IF;
    END IF;

    IF NEW.created_by IS DISTINCT FROM v_uid AND NOT v_is_admin THEN
      RAISE EXCEPTION 'Song version created_by must match authenticated user.';
    END IF;
    NEW.created_by := COALESCE(NEW.created_by, v_uid);

    IF NOT v_is_super THEN
      NEW.source_legacy_song_id := NULL;
    END IF;

    IF (v_canon.created_by = v_owner_id OR v_canon.created_by IS NULL) AND NOT v_is_owner THEN
      IF NEW.is_default = TRUE THEN
        RAISE EXCEPTION 'Only the permanent Owner may set a default version on Owner-managed songs.';
      END IF;
      NEW.is_public := FALSE;
      NEW.moderation_status := 'unpublished';
    ELSIF NOT v_is_admin AND v_canon.created_by IS DISTINCT FROM v_uid THEN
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

  -- UPDATE guards: immutable columns unconditionally locked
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

  -- Narrowly scoped transaction-verified governance RPC exception:
  -- Only allow field-locked is_default switch (`set_default_song_version`)
  -- or Archive/Restore visibility transitions (`delete_song_safe` / `restore_archived_song_safe`).
  SELECT l.action INTO v_tx_action
  FROM public._internal_tx_locks l
  WHERE l.txid = txid_current()
    AND l.target_id = NEW.canonical_song_id
    AND l.action IN ('set_default_song_version', 'archive_song', 'restore_song')
  LIMIT 1;

  IF v_tx_action IS NOT NULL THEN
    v_only_default_or_archive_fields := (
      NEW.version_label IS NOT DISTINCT FROM OLD.version_label
      AND NEW.musical_key IS NOT DISTINCT FROM OLD.musical_key
      AND NEW.tempo_bpm IS NOT DISTINCT FROM OLD.tempo_bpm
      AND NEW.time_signature IS NOT DISTINCT FROM OLD.time_signature
      AND NEW.language IS NOT DISTINCT FROM OLD.language
      AND NEW.arrangement_name IS NOT DISTINCT FROM OLD.arrangement_name
      AND NEW.lyrics_text IS NOT DISTINCT FROM OLD.lyrics_text
      AND NEW.chord_pro_text IS NOT DISTINCT FROM OLD.chord_pro_text
      AND NEW.arrangement_order IS NOT DISTINCT FROM OLD.arrangement_order
      AND NEW.notes IS NOT DISTINCT FROM OLD.notes
      AND NEW.source_legacy_song_id IS NOT DISTINCT FROM OLD.source_legacy_song_id
      AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
    );

    IF NOT v_only_default_or_archive_fields THEN
      RAISE EXCEPTION 'Governance transition cannot alter version lyrics, chords, metadata, or creator attribution.';
    END IF;

    IF v_tx_action = 'set_default_song_version' THEN
      -- Demotion may alter only is_default + updated_at; promotion may publish only to match public canonical song
      IF NEW.is_default = FALSE AND (
        NEW.is_public IS DISTINCT FROM OLD.is_public
        OR NEW.moderation_status IS DISTINCT FROM OLD.moderation_status
      ) THEN
        RAISE EXCEPTION 'Demoting previous default version cannot alter visibility or moderation status.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- Preserve all Migration 029 direct-UPDATE guards verbatim
  IF (OLD.created_by = v_owner_id OR v_canon.created_by = v_owner_id OR OLD.created_by IS NULL OR v_canon.created_by IS NULL)
     AND NOT v_is_owner THEN
    IF OLD.created_by = v_owner_id OR OLD.created_by IS NULL THEN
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
    IF v_canon.created_by = v_owner_id
       OR v_canon.created_by IS NULL
       OR (NOT v_is_super AND v_canon.created_by IS DISTINCT FROM v_uid) THEN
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

-- ----------------------------------------------------------------------------
-- 10. Canonical Default Song Version Promotion RPC (uses _internal_tx_locks)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_default_song_version(
  p_canonical_song_id UUID,
  p_version_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_canon public.songs%ROWTYPE;
  v_ver public.song_versions%ROWTYPE;
  v_is_owner BOOLEAN := FALSE;
  v_is_super BOOLEAN := FALSE;
  v_caller_slot INT;
  v_target_slot INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to change the canonical default musical version.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot modify default musical versions.';
  END IF;

  SELECT * INTO v_canon FROM public.songs WHERE id = p_canonical_song_id FOR UPDATE;
  IF NOT FOUND OR v_canon.moderation_status = 'removed' OR v_canon.merged_into_song_id IS NOT NULL THEN
    RAISE EXCEPTION 'Canonical song not found, archived, or merged.';
  END IF;

  SELECT * INTO v_ver
  FROM public.song_versions
  WHERE id = p_version_id AND canonical_song_id = p_canonical_song_id
  FOR UPDATE;
  IF NOT FOUND OR v_ver.moderation_status IN ('removed', 'hidden') THEN
    RAISE EXCEPTION 'Target musical version not found or unavailable.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(v_uid);
  v_is_super := public.is_super_admin(v_uid);

  IF NOT v_is_owner THEN
    IF v_canon.created_by IS NULL OR (v_owner_id IS NOT NULL AND v_canon.created_by = v_owner_id) THEN
      RAISE EXCEPTION 'Only the permanent Owner can change the canonical default version on an Owner-stewarded song.';
    END IF;

    IF v_is_super THEN
      SELECT slot_number INTO v_caller_slot FROM public.superadmin_slots WHERE user_id = v_uid;
      SELECT slot_number INTO v_target_slot FROM public.superadmin_slots WHERE user_id = v_canon.created_by;
      IF v_target_slot IS NOT NULL AND v_canon.created_by IS DISTINCT FROM v_uid
         AND (v_caller_slot IS NULL OR v_caller_slot >= v_target_slot) THEN
        RAISE EXCEPTION 'Cannot override the default musical version on a higher- or equal-ranked Superadmin song.';
      END IF;
    ELSIF v_canon.created_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Only the song creator, an authorized Superadmin, or the Owner can change the canonical default version.';
    END IF;
  END IF;

  INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
  VALUES (txid_current(), 'set_default_song_version', p_canonical_song_id, v_uid)
  ON CONFLICT (txid, action, target_id) DO NOTHING;

  BEGIN
    UPDATE public.song_versions
    SET is_default = FALSE, updated_at = NOW()
    WHERE canonical_song_id = p_canonical_song_id AND id <> p_version_id AND is_default = TRUE;

    UPDATE public.song_versions
    SET is_default = TRUE,
        is_public = CASE WHEN v_canon.is_public THEN TRUE ELSE is_public END,
        moderation_status = CASE WHEN v_canon.is_public AND moderation_status = 'unpublished' THEN 'published' ELSE moderation_status END,
        updated_at = NOW()
    WHERE id = p_version_id;

    UPDATE public.songs
    SET original_key = COALESCE(NULLIF(TRIM(v_ver.musical_key), ''), original_key),
        tempo_bpm = COALESCE(v_ver.tempo_bpm, tempo_bpm),
        time_signature = COALESCE(NULLIF(TRIM(v_ver.time_signature), ''), time_signature),
        language = COALESCE(NULLIF(TRIM(v_ver.language), ''), language),
        updated_at = NOW()
    WHERE id = p_canonical_song_id;

    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current() AND action = 'set_default_song_version' AND target_id = p_canonical_song_id;
  EXCEPTION WHEN OTHERS THEN
    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current() AND action = 'set_default_song_version' AND target_id = p_canonical_song_id;
    RAISE;
  END;

  RETURN jsonb_build_object(
    'canonical_song_id', p_canonical_song_id,
    'default_version_id', p_version_id,
    'musical_key', v_ver.musical_key,
    'tempo_bpm', v_ver.tempo_bpm
  );
END;
$$;

ALTER FUNCTION public.set_default_song_version(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_default_song_version(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_default_song_version(UUID, UUID) TO authenticated;

COMMIT;
