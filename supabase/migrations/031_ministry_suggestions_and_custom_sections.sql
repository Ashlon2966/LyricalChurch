-- ============================================================================
-- Migration 031 (REPAIRED LOCAL DRAFT — AWAITING APPROVAL BEFORE EXECUTION):
-- 1. Ministry Suggestion Workflow (Ordinary Users Suggest -> Authorized Review & Apply)
-- 2. Custom Lyric Section Presets Governance (`manage_song_section_presets`)
-- 3. platform_settings Trigger Compatibility for Authorized Admin RPCs (`_internal_tx_locks`)
-- 4. Default-Ministry Delete & Tamper Protection on `public.ministries`
-- 5. Anon-Safe Public Directory & Custom Section Preset Readers
-- Preserves migrations 001-030 without altering prior SQL files.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Helper: Strictly Validate Custom Song Section Presets Array Schema
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_song_section_presets_config(p_presets JSONB)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_elem JSONB;
  v_label TEXT;
  v_type TEXT;
  v_id TEXT;
  v_default_content TEXT;
  v_idx INT := 0;
  v_seen_ids TEXT[] := ARRAY[]::TEXT[];
  v_seen_labels TEXT[] := ARRAY[]::TEXT[];
  v_out JSONB := '[]'::jsonb;
BEGIN
  IF p_presets IS NULL OR jsonb_typeof(p_presets) <> 'array' THEN
    RAISE EXCEPTION 'Song section presets must be a JSON array.';
  END IF;
  IF jsonb_array_length(p_presets) < 1 OR jsonb_array_length(p_presets) > 40 THEN
    RAISE EXCEPTION 'Song section presets must contain between 1 and 40 entries.';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_presets) LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'Each song section preset must be a JSON object.';
    END IF;

    v_idx := v_idx + 1;
    v_label := LEFT(REGEXP_REPLACE(TRIM(COALESCE(v_elem->>'label', '')), '[<>]', '', 'g'), 48);
    IF char_length(v_label) < 1 THEN
      RAISE EXCEPTION 'Song section preset #% requires a non-empty label (1-48 chars).', v_idx;
    END IF;

    v_type := LOWER(TRIM(COALESCE(v_elem->>'sectionType', 'verse')));
    IF v_type NOT IN ('verse', 'chorus', 'pre_chorus', 'bridge', 'intro', 'outro', 'tag', 'ending', 'interlude') THEN
      RAISE EXCEPTION 'Invalid database sectionType "%" on preset "%".', v_type, v_label;
    END IF;

    v_id := LOWER(TRIM(BOTH '-' FROM REGEXP_REPLACE(COALESCE(NULLIF(TRIM(v_elem->>'id'), ''), v_label), '[^a-zA-Z0-9_-]+', '-', 'g')));
    IF v_id = '' THEN
      v_id := 'section-' || v_idx::text;
    END IF;

    IF v_id = ANY(v_seen_ids) OR LOWER(v_label) = ANY(v_seen_labels) THEN
      RAISE EXCEPTION 'Duplicate song section preset id or label "%".', v_label;
    END IF;
    v_seen_ids := v_seen_ids || v_id;
    v_seen_labels := v_seen_labels || LOWER(v_label);

    v_default_content := LEFT(COALESCE(v_elem->>'defaultContent', ''), 500);
    v_out := v_out || jsonb_build_array(
      jsonb_build_object(
        'id', v_id,
        'label', v_label,
        'sectionType', v_type,
        'defaultContent', v_default_content,
        'order', v_idx
      )
    );
  END LOOP;

  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_song_section_presets_config(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_song_section_presets_config(JSONB) TO authenticated;
ALTER FUNCTION public.validate_song_section_presets_config(JSONB) OWNER TO postgres;

-- ----------------------------------------------------------------------------
-- 2. Update protect_platform_settings_write() Safely for Scoped Admin RPCs
--    Direct client writes to platform_settings remain Owner/Superadmin ONLY.
--    Ordinary Admins may only write 'platform_ministries' or 'song_section_presets'
--    through verified SECURITY DEFINER RPCs locked via public._internal_tx_locks.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_platform_settings_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_trusted_service BOOLEAN := FALSE;
  v_has_scoped_admin_lock BOOLEAN := FALSE;
BEGIN
  v_is_trusted_service := (current_user = 'service_role')
    OR (
      current_user IN ('postgres', 'supabase_admin')
      AND session_user IN ('postgres', 'supabase_admin')
      AND v_uid IS NULL
    );

  IF NOT v_is_trusted_service THEN
    IF v_uid IS NULL OR public.is_user_suspended(v_uid) THEN
      RAISE EXCEPTION 'Active authenticated account required to modify platform settings.';
    END IF;

    IF NOT public.is_super_admin(v_uid) THEN
      IF public.is_platform_admin(v_uid)
         AND NEW.key IN ('platform_ministries', 'song_section_presets') THEN
        SELECT EXISTS (
          SELECT 1 FROM public._internal_tx_locks l
          WHERE l.txid = txid_current()
            AND l.action = 'platform_settings_admin_rpc'
            AND l.target_id = '00000000-0000-4000-8000-000000000031'::uuid
            AND l.actor_id = v_uid
        ) INTO v_has_scoped_admin_lock;
      END IF;

      IF NOT v_has_scoped_admin_lock THEN
        RAISE EXCEPTION 'Only the permanent Owner or an active Superadmin may modify platform settings.';
      END IF;
    END IF;
    NEW.updated_by := v_uid;
  END IF;

  IF NEW.key = 'homepage_hero' THEN
    NEW.value := public.validate_homepage_hero_config(NEW.value);
    NEW.is_public := TRUE;
  ELSIF NEW.key = 'homepage_content' THEN
    NEW.value := public.validate_homepage_content_config(NEW.value);
    NEW.is_public := TRUE;
  ELSIF NEW.key = 'song_section_presets' THEN
    NEW.value := public.validate_song_section_presets_config(NEW.value);
    NEW.is_public := TRUE;
  ELSIF NEW.key = 'platform_ministries' THEN
    IF NEW.value IS NULL OR jsonb_typeof(NEW.value) <> 'array' THEN
      RAISE EXCEPTION 'platform_ministries must be a JSON array.';
    END IF;
    NEW.is_public := TRUE;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_platform_settings_write() FROM PUBLIC;
ALTER FUNCTION public.protect_platform_settings_write() OWNER TO postgres;

-- ----------------------------------------------------------------------------
-- 3. Ministry Suggestions Table + Complete Constraints, RLS & Audit Trigger
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ministry_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  suggestion_type TEXT NOT NULL CHECK (suggestion_type IN ('new', 'edit')),
  target_ministry_id TEXT DEFAULT NULL,
  target_ministry_name TEXT NOT NULL DEFAULT '',
  proposed_name TEXT NOT NULL CHECK (char_length(trim(proposed_name)) BETWEEN 2 AND 80),
  proposed_description TEXT NOT NULL DEFAULT '',
  proposed_color TEXT NOT NULL DEFAULT '#8B5CF6' CHECK (proposed_color ~ '^#[0-9a-fA-F]{6}$'),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 5),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  submitted_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (suggestion_type <> 'edit' OR COALESCE(TRIM(target_ministry_id), '') <> '')
);

DO $$
DECLARE
  c_name TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.ministry_suggestions'::regclass
      AND conname = 'ministry_suggestions_edit_target_check'
  ) THEN
    -- Ensure edit suggestions always carry a target_ministry_id even if table pre-existed
    FOR c_name IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.ministry_suggestions'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%target_ministry_id%'
    LOOP
      EXECUTE format('ALTER TABLE public.ministry_suggestions DROP CONSTRAINT IF EXISTS %I', c_name);
    END LOOP;
    ALTER TABLE public.ministry_suggestions
      ADD CONSTRAINT ministry_suggestions_edit_target_check
      CHECK (suggestion_type <> 'edit' OR COALESCE(TRIM(target_ministry_id), '') <> '');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ministry_suggestions_status_created
  ON public.ministry_suggestions (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ministry_suggestions_submitter
  ON public.ministry_suggestions (submitted_by, created_at DESC);

DROP TRIGGER IF EXISTS trg_ministry_suggestions_updated_at ON public.ministry_suggestions;
CREATE TRIGGER trg_ministry_suggestions_updated_at BEFORE UPDATE ON public.ministry_suggestions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_audit_ministry_suggestions ON public.ministry_suggestions;
CREATE TRIGGER trg_audit_ministry_suggestions
  AFTER INSERT OR UPDATE OR DELETE ON public.ministry_suggestions
  FOR EACH ROW EXECUTE FUNCTION public.trg_capture_platform_audit();

ALTER TABLE public.ministry_suggestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ministry_suggestions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.ministry_suggestions TO authenticated;

DROP POLICY IF EXISTS "Users view own ministry suggestions" ON public.ministry_suggestions;
CREATE POLICY "Users view own ministry suggestions"
  ON public.ministry_suggestions FOR SELECT TO authenticated
  USING (submitted_by = auth.uid());

DROP POLICY IF EXISTS "Admins view all ministry suggestions" ON public.ministry_suggestions;
CREATE POLICY "Admins view all ministry suggestions"
  ON public.ministry_suggestions FOR SELECT TO authenticated
  USING (public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "Active users submit ministry suggestions" ON public.ministry_suggestions;
CREATE POLICY "Active users submit ministry suggestions"
  ON public.ministry_suggestions FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND NOT public.is_user_suspended(auth.uid())
    AND submitted_by = auth.uid()
    AND status = 'pending'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND COALESCE(review_note, '') = ''
    AND (suggestion_type <> 'edit' OR COALESCE(TRIM(target_ministry_id), '') <> '')
    AND char_length(trim(proposed_name)) BETWEEN 2 AND 80
    AND char_length(trim(reason)) >= 5
  );

CREATE OR REPLACE FUNCTION public.protect_ministry_suggestion_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public._internal_tx_locks l
      WHERE l.txid = txid_current()
        AND l.action = 'review_ministry_suggestion'
        AND l.target_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'Ministry suggestions can only be reviewed through authorized administrative moderation.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT (
      public.is_platform_owner(auth.uid())
      OR (OLD.submitted_by = auth.uid() AND OLD.status = 'pending' AND NOT public.is_user_suspended(auth.uid()))
    ) THEN
      RAISE EXCEPTION 'Only the permanent Owner or submitter (while pending) may remove ministry suggestions.';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.protect_ministry_suggestion_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_ministry_suggestion_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_ministry_suggestion_mutation ON public.ministry_suggestions;
CREATE TRIGGER trg_protect_ministry_suggestion_mutation
  BEFORE UPDATE OR DELETE ON public.ministry_suggestions
  FOR EACH ROW EXECUTE FUNCTION public.protect_ministry_suggestion_mutation();

-- ----------------------------------------------------------------------------
-- 4. RPC: Review & Atomically Apply Approved Ministry Suggestions
--    Fixes: checks v_found on edit, blocks missing edit target ID, prevents
--    case-insensitive duplicate name/slug creation, uses _internal_tx_locks cleanly.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.review_ministry_suggestion(
  p_suggestion_id UUID,
  p_decision TEXT,
  p_review_note TEXT DEFAULT '',
  p_apply_changes BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_sug public.ministry_suggestions%ROWTYPE;
  v_existing JSONB := '[]'::jsonb;
  v_next JSONB := '[]'::jsonb;
  v_found BOOLEAN := FALSE;
  v_new_id TEXT;
  v_new_slug TEXT;
  v_elem JSONB;
  v_out JSONB := '[]'::jsonb;
  v_color TEXT;
  v_clean_name TEXT;
  v_elem_id TEXT;
  v_elem_slug TEXT;
  v_elem_name TEXT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin(v_uid) THEN
    RAISE EXCEPTION 'Only authorized administrators can review ministry suggestions.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot review ministry suggestions.';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be approved or rejected.';
  END IF;

  SELECT * INTO v_sug FROM public.ministry_suggestions WHERE id = p_suggestion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ministry suggestion not found.';
  END IF;
  IF v_sug.status <> 'pending' THEN
    RAISE EXCEPTION 'This ministry suggestion has already been reviewed.';
  END IF;

  v_clean_name := TRIM(v_sug.proposed_name);
  v_new_slug := TRIM(BOTH '-' FROM REGEXP_REPLACE(LOWER(v_clean_name), '[^a-z0-9]+', '-', 'g'));
  IF v_new_slug = '' THEN
    v_new_slug := 'ministry';
  END IF;

  IF p_decision = 'approved' AND p_apply_changes THEN
    v_color := CASE
      WHEN v_sug.proposed_color ~ '^#[0-9a-fA-F]{6}$' THEN v_sug.proposed_color
      ELSE '#8B5CF6'
    END;

    PERFORM pg_advisory_xact_lock(hashtext('lc_platform_ministries'));
    SELECT COALESCE(ps.value, '[]'::jsonb) INTO v_existing
    FROM public.platform_settings ps
    WHERE ps.key = 'platform_ministries';

    IF jsonb_typeof(v_existing) <> 'array' OR jsonb_array_length(v_existing) = 0 THEN
      v_existing := jsonb_build_array(
        jsonb_build_object('id', 'song', 'slug', 'song', 'name', 'Song Ministry', 'ministryType', 'song', 'description', 'Congregational worship, hymns, lyric curation, and lead vocals.', 'color', '#7041A5', 'isActive', TRUE, 'isDefault', TRUE, 'order', 1),
        jsonb_build_object('id', 'dance', 'slug', 'dance', 'name', 'Dance Ministry', 'ministryType', 'dance', 'description', 'Liturgical dance teams, choreography cue sheets, and praise rehearsals.', 'color', '#9333EA', 'isActive', TRUE, 'isDefault', TRUE, 'order', 2),
        jsonb_build_object('id', 'media', 'slug', 'media', 'name', 'Media Ministry', 'ministryType', 'media', 'description', 'Sanctuary projection, lower-thirds live streaming, and presentation slides.', 'color', '#8B5CF6', 'isActive', TRUE, 'isDefault', TRUE, 'order', 3),
        jsonb_build_object('id', 'music', 'slug', 'music', 'name', 'Music Ministry', 'ministryType', 'music', 'description', 'Instrumentalists, choir arrangements, chord charts, and key transposition.', 'color', '#A855F7', 'isActive', TRUE, 'isDefault', TRUE, 'order', 4),
        jsonb_build_object('id', 'youth', 'slug', 'youth', 'name', 'Youth Ministry', 'ministryType', 'youth', 'description', 'Youth fellowships, camp worship nights, and scripture devotions.', 'color', '#EC4899', 'isActive', TRUE, 'isDefault', TRUE, 'order', 5),
        jsonb_build_object('id', 'prayer_adoration', 'slug', 'prayer-adoration', 'name', 'Prayer & Adoration', 'ministryType', 'prayer_adoration', 'description', 'Intercessory prayer meetings, adoration nights, and scripture meditation.', 'color', '#6366F1', 'isActive', TRUE, 'isDefault', TRUE, 'order', 6),
        jsonb_build_object('id', 'liturgy_service', 'slug', 'liturgy-service', 'name', 'Liturgy & Service', 'ministryType', 'liturgy_service', 'description', 'Sunday liturgy, readings, service order planning, and sacred seasons.', 'color', '#0EA5E9', 'isActive', TRUE, 'isDefault', TRUE, 'order', 7),
        jsonb_build_object('id', 'event_management', 'slug', 'event-management', 'name', 'Event Management', 'ministryType', 'event_management', 'description', 'Retreats, conventions, stage logistics, and rehearsal coordination.', 'color', '#10B981', 'isActive', TRUE, 'isDefault', TRUE, 'order', 8)
      );
    END IF;

    IF v_sug.suggestion_type = 'edit' THEN
      IF COALESCE(TRIM(v_sug.target_ministry_id), '') = '' THEN
        RAISE EXCEPTION 'Target ministry ID is required when approving an edit suggestion.';
      END IF;

      -- Check duplicate name/slug against other ministries first
      FOR v_elem IN SELECT * FROM jsonb_array_elements(v_existing) LOOP
        v_elem_id := COALESCE(v_elem->>'id', '');
        v_elem_slug := COALESCE(v_elem->>'slug', '');
        v_elem_name := COALESCE(v_elem->>'name', '');
        IF v_elem_id <> TRIM(v_sug.target_ministry_id) AND v_elem_slug <> TRIM(v_sug.target_ministry_id) THEN
          IF LOWER(TRIM(v_elem_name)) = LOWER(v_clean_name) OR LOWER(TRIM(v_elem_slug)) = v_new_slug THEN
            RAISE EXCEPTION 'Another ministry named "%" already exists. Reject or rename this edit.', v_clean_name;
          END IF;
        END IF;
      END LOOP;

      v_out := '[]'::jsonb;
      FOR v_elem IN SELECT * FROM jsonb_array_elements(v_existing) LOOP
        IF (v_elem->>'id' = TRIM(v_sug.target_ministry_id) OR v_elem->>'slug' = TRIM(v_sug.target_ministry_id)) THEN
          v_found := TRUE;
          v_out := v_out || jsonb_build_array(
            v_elem || jsonb_build_object(
              'name', v_clean_name,
              'description', COALESCE(NULLIF(TRIM(v_sug.proposed_description), ''), v_elem->>'description'),
              'color', v_color
            )
          );
        ELSE
          v_out := v_out || jsonb_build_array(v_elem);
        END IF;
      END LOOP;

      IF NOT v_found THEN
        RAISE EXCEPTION 'Target ministry "%" was not found in the active directory. Reject this suggestion instead.', v_sug.target_ministry_id;
      END IF;
      v_next := v_out;
    ELSE
      -- Check case-insensitive duplicate name or slug on new ministry
      FOR v_elem IN SELECT * FROM jsonb_array_elements(v_existing) LOOP
        IF LOWER(TRIM(COALESCE(v_elem->>'name', ''))) = LOWER(v_clean_name)
           OR LOWER(TRIM(COALESCE(v_elem->>'slug', ''))) = v_new_slug THEN
          RAISE EXCEPTION 'A ministry named "%" already exists in the directory.', v_clean_name;
        END IF;
      END LOOP;

      v_new_id := 'min-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
      v_next := v_existing || jsonb_build_array(
        jsonb_build_object(
          'id', v_new_id,
          'slug', v_new_slug,
          'name', v_clean_name,
          'ministryType', 'custom',
          'description', COALESCE(NULLIF(TRIM(v_sug.proposed_description), ''), 'Church ministry workspace & team.'),
          'color', v_color,
          'isActive', TRUE,
          'isDefault', FALSE,
          'order', jsonb_array_length(v_existing) + 1
        )
      );
    END IF;
  END IF;

  INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
  VALUES (txid_current(), 'review_ministry_suggestion', p_suggestion_id, v_uid)
  ON CONFLICT (txid, action, target_id) DO NOTHING;

  INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
  VALUES (txid_current(), 'platform_settings_admin_rpc', '00000000-0000-4000-8000-000000000031'::uuid, v_uid)
  ON CONFLICT (txid, action, target_id) DO NOTHING;

  BEGIN
    UPDATE public.ministry_suggestions
    SET status = p_decision,
        reviewed_by = v_uid,
        review_note = LEFT(TRIM(COALESCE(p_review_note, '')), 500),
        reviewed_at = NOW(),
        updated_at = NOW()
    WHERE id = p_suggestion_id;

    IF p_decision = 'approved' AND p_apply_changes THEN
      INSERT INTO public.platform_settings (key, value, description, is_public, updated_by)
      VALUES (
        'platform_ministries',
        v_next,
        'Platform-wide ministry directory & archival statuses',
        TRUE,
        v_uid
      )
      ON CONFLICT (key) DO UPDATE
      SET value = EXCLUDED.value,
          is_public = TRUE,
          updated_by = v_uid,
          updated_at = NOW();
    END IF;

    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current()
      AND (
        (action = 'review_ministry_suggestion' AND target_id = p_suggestion_id)
        OR (action = 'platform_settings_admin_rpc' AND target_id = '00000000-0000-4000-8000-000000000031'::uuid)
      );
  EXCEPTION WHEN OTHERS THEN
    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current()
      AND (
        (action = 'review_ministry_suggestion' AND target_id = p_suggestion_id)
        OR (action = 'platform_settings_admin_rpc' AND target_id = '00000000-0000-4000-8000-000000000031'::uuid)
      );
    RAISE;
  END;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'review_ministry_suggestion',
    'ministry_suggestion',
    p_suggestion_id,
    format('%s ministry suggestion "%s"', INITCAP(p_decision), v_sug.proposed_name),
    jsonb_build_object('decision', p_decision, 'applied', (p_decision = 'approved' AND p_apply_changes), 'submitted_by', v_sug.submitted_by)
  );

  IF v_sug.submitted_by IS NOT NULL THEN
    PERFORM public.send_user_notification(
      v_sug.submitted_by,
      'moderation_alerts',
      'ministry_suggestion_reviewed',
      format('Ministry Suggestion %s: %s', INITCAP(p_decision), v_sug.proposed_name),
      COALESCE(NULLIF(TRIM(p_review_note), ''), format('Your ministry suggestion was %s by platform reviewers.', p_decision)),
      '/ministries',
      jsonb_build_object('suggestion_id', p_suggestion_id, 'status', p_decision)
    );
  END IF;

  RETURN jsonb_build_object('id', p_suggestion_id, 'status', p_decision, 'applied', (p_decision = 'approved' AND p_apply_changes));
END;
$$;

ALTER FUNCTION public.review_ministry_suggestion(UUID, TEXT, TEXT, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.review_ministry_suggestion(UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_ministry_suggestion(UUID, TEXT, TEXT, BOOLEAN) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Extensible Custom Song Section Presets RPC (Owner/Superadmin/Admin)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.manage_song_section_presets(p_presets JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean JSONB;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin(v_uid) THEN
    RAISE EXCEPTION 'Only authorized administrators, Superadmins, or the Owner can update custom song sections.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot modify platform section presets.';
  END IF;

  v_clean := public.validate_song_section_presets_config(p_presets);

  INSERT INTO public._internal_tx_locks (txid, action, target_id, actor_id)
  VALUES (txid_current(), 'platform_settings_admin_rpc', '00000000-0000-4000-8000-000000000031'::uuid, v_uid)
  ON CONFLICT (txid, action, target_id) DO NOTHING;

  BEGIN
    INSERT INTO public.platform_settings (key, value, description, is_public, updated_by)
    VALUES (
      'song_section_presets',
      v_clean,
      'Configurable song lyric section presets synchronized globally across editors.',
      TRUE,
      v_uid
    )
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        is_public = TRUE,
        updated_by = v_uid,
        updated_at = NOW();

    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current()
      AND action = 'platform_settings_admin_rpc'
      AND target_id = '00000000-0000-4000-8000-000000000031'::uuid;
  EXCEPTION WHEN OTHERS THEN
    DELETE FROM public._internal_tx_locks
    WHERE txid = txid_current()
      AND action = 'platform_settings_admin_rpc'
      AND target_id = '00000000-0000-4000-8000-000000000031'::uuid;
    RAISE;
  END;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
  VALUES (
    v_uid,
    'song_section_presets_updated',
    'platform_setting',
    'Updated global extensible song section presets',
    jsonb_build_object('count', jsonb_array_length(v_clean))
  );

  RETURN v_clean;
END;
$$;

ALTER FUNCTION public.manage_song_section_presets(JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.manage_song_section_presets(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_song_section_presets(JSONB) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Default-Ministry Delete & Suspension Hardening on public.ministries
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_default_ministries_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_trusted_service BOOLEAN := (current_user = 'service_role')
    OR (current_user IN ('postgres', 'supabase_admin') AND session_user IN ('postgres', 'supabase_admin') AND v_uid IS NULL);
BEGIN
  IF v_is_trusted_service THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' AND COALESCE(OLD.is_default, FALSE) = TRUE THEN
    IF NOT public.is_platform_owner(v_uid) THEN
      RAISE EXCEPTION 'Built-in default workspace ministries cannot be deleted.';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND COALESCE(OLD.is_default, FALSE) = TRUE AND NEW.is_default IS DISTINCT FROM OLD.is_default THEN
    IF NOT public.is_platform_owner(v_uid) THEN
      RAISE EXCEPTION 'Built-in default ministry status cannot be cleared.';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.protect_default_ministries_row() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_default_ministries_row() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_protect_default_ministries_row ON public.ministries;
CREATE TRIGGER trg_protect_default_ministries_row
  BEFORE UPDATE OR DELETE ON public.ministries
  FOR EACH ROW EXECUTE FUNCTION public.protect_default_ministries_row();

DROP POLICY IF EXISTS "Workspace editors manage ministries" ON public.ministries;
DROP POLICY IF EXISTS "Workspace admins manage ministries" ON public.ministries;
DROP POLICY IF EXISTS "Workspace admins delete non-default ministries" ON public.ministries;

CREATE POLICY "Workspace admins manage ministries" ON public.ministries
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND public.is_workspace_member(workspace_id, ARRAY['owner','admin'])
  );

CREATE POLICY "Workspace admins update ministries" ON public.ministries
  FOR UPDATE TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND public.is_workspace_member(workspace_id, ARRAY['owner','admin'])
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND public.is_workspace_member(workspace_id, ARRAY['owner','admin'])
  );

CREATE POLICY "Workspace admins delete non-default ministries" ON public.ministries
  FOR DELETE TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND COALESCE(is_default, FALSE) = FALSE
    AND (
      public.is_super_admin(auth.uid())
      OR public.is_workspace_member(workspace_id, ARRAY['owner','admin'])
    )
  );

-- ----------------------------------------------------------------------------
-- 7. Anon-Safe Public Readers for Platform Ministries & Song Section Presets
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_platform_ministries()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT ps.value FROM public.platform_settings ps WHERE ps.key = 'platform_ministries' AND ps.is_public = TRUE LIMIT 1),
    '[]'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_platform_ministries() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_platform_ministries() TO anon, authenticated;
ALTER FUNCTION public.get_public_platform_ministries() OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.get_public_song_section_presets()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT ps.value FROM public.platform_settings ps WHERE ps.key = 'song_section_presets' AND ps.is_public = TRUE LIMIT 1),
    '[]'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_song_section_presets() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_song_section_presets() TO anon, authenticated;
ALTER FUNCTION public.get_public_song_section_presets() OWNER TO postgres;

COMMIT;
