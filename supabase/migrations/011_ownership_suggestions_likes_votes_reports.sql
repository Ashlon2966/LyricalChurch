-- ============================================================================
-- Migration 011: Creator Song Ownership, Suggestion Diffs & Approvals,
-- Likes, Private Votes, Content Reports, Notifications & Admin Console RPCs
-- Safe, additive-only migration (does NOT modify 001-009 or delete data)
-- ============================================================================

-- 1. ADDITIVE MODERATION METADATA ON SONGS & TEMPLATES
ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS moderation_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS moderated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.songs'::regclass AND conname = 'songs_moderation_status_check'
  ) THEN
    ALTER TABLE public.songs
      ADD CONSTRAINT songs_moderation_status_check
      CHECK (moderation_status IN ('published', 'unpublished', 'hidden', 'removed'));
  END IF;
END $$;

ALTER TABLE public.templates
  ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS moderation_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS moderated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.templates'::regclass AND conname = 'templates_moderation_status_check'
  ) THEN
    ALTER TABLE public.templates
      ADD CONSTRAINT templates_moderation_status_check
      CHECK (moderation_status IN ('published', 'unpublished', 'hidden', 'removed'));
  END IF;
END $$;

-- 2. PROTECT songs.created_by + NON-ADMIN MODERATION/FEATURE TAMPERING ON SONGS & TEMPLATES
CREATE OR REPLACE FUNCTION public.preserve_song_creator()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
BEGIN
  IF current_user IN ('postgres', 'supabase_admin') OR jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- Preserve existing creator attribution permanently during normal edits & admin overrides
  IF OLD.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Original creator attribution (songs.created_by) cannot be altered.';
  END IF;

  -- Platform-managed songs (created_by IS NULL) can only be claimed/assigned by platform admins
  IF OLD.created_by IS NULL AND NEW.created_by IS NOT NULL THEN
    IF NOT public.is_platform_admin(auth.uid()) THEN
      RAISE EXCEPTION 'Only an authorized administrator can assign ownership on a platform-managed song.';
    END IF;
    INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
    VALUES (
      auth.uid(),
      'song_ownership_assigned',
      'song',
      OLD.id,
      'Assigned song ownership to creator ' || NEW.created_by::text,
      jsonb_build_object('song_id', OLD.id, 'assigned_to', NEW.created_by)
    );
  END IF;

  -- Non-admins cannot self-feature or override admin hidden/removed moderation states
  IF NOT public.is_platform_admin(auth.uid()) THEN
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

CREATE OR REPLACE FUNCTION public.protect_template_ownership_and_moderation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
BEGIN
  IF current_user IN ('postgres', 'supabase_admin') OR jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF OLD.creator_id IS NOT NULL AND NEW.creator_id IS DISTINCT FROM OLD.creator_id THEN
    RAISE EXCEPTION 'Original template creator attribution (templates.creator_id) cannot be altered.';
  END IF;

  IF OLD.creator_id IS NULL AND NEW.creator_id IS NOT NULL AND NOT public.is_platform_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only an authorized administrator can assign ownership on a platform template.';
  END IF;

  IF NOT public.is_platform_admin(auth.uid()) THEN
    IF NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR NEW.moderation_note IS DISTINCT FROM OLD.moderation_note
       OR NEW.moderated_by IS DISTINCT FROM OLD.moderated_by
       OR NEW.moderated_at IS DISTINCT FROM OLD.moderated_at
       OR NEW.moderation_status IN ('hidden', 'removed')
       OR (OLD.moderation_status IN ('hidden', 'removed') AND NEW.moderation_status IS DISTINCT FROM OLD.moderation_status) THEN
      RAISE EXCEPTION 'Only an authorized administrator can modify template featured or moderated status.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_template_ownership_moderation ON public.templates;
CREATE TRIGGER trg_protect_template_ownership_moderation
  BEFORE UPDATE ON public.templates
  FOR EACH ROW EXECUTE FUNCTION public.protect_template_ownership_and_moderation();

DROP TRIGGER IF EXISTS trg_preserve_song_creator ON public.songs;
CREATE TRIGGER trg_preserve_song_creator
  BEFORE UPDATE ON public.songs
  FOR EACH ROW EXECUTE FUNCTION public.preserve_song_creator();

-- 3. REPAIR RLS ON SONGS, LYRICS, LYRIC_SECTIONS, CHORDS, TEMPLATES, CATEGORIES, LOGS
-- SONGS: strictly owner OR platform admin for edits; suspended users blocked from creating/editing
DROP POLICY IF EXISTS "Public or workspace songs are viewable" ON public.songs;
CREATE POLICY "Public or workspace songs are viewable" ON public.songs FOR SELECT
  USING (
    public.is_platform_admin(auth.uid())
    OR created_by = auth.uid()
    OR (is_public = TRUE AND moderation_status = 'published')
    OR (
      workspace_id IS NOT NULL
      AND public.is_workspace_member(workspace_id)
      AND moderation_status IN ('published', 'unpublished')
    )
  );

DROP POLICY IF EXISTS "Authenticated users can create songs" ON public.songs;
CREATE POLICY "Authenticated users can create songs" ON public.songs FOR INSERT
  TO authenticated
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND (
      (created_by = auth.uid() AND is_featured = FALSE AND moderation_status IN ('published', 'unpublished'))
      OR public.is_platform_admin(auth.uid())
    )
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Owners or workspace editors can update songs" ON public.songs;
CREATE POLICY "Owners or admins can update songs" ON public.songs FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  )
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  );

DROP POLICY IF EXISTS "Owners or workspace admins can delete songs" ON public.songs;
CREATE POLICY "Owners or admins can delete songs" ON public.songs FOR DELETE
  TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  );

-- LYRICS: Remove permissive s.is_public = TRUE write bypass! Strictly creator or admin.
DROP POLICY IF EXISTS "View lyrics if song is accessible" ON public.lyrics;
CREATE POLICY "View lyrics if song is accessible" ON public.lyrics FOR SELECT
  USING (
    public.is_platform_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = lyrics.song_id
        AND (
          s.created_by = auth.uid()
          OR (s.is_public = TRUE AND s.moderation_status = 'published')
          OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id))
        )
    )
  );

DROP POLICY IF EXISTS "Authenticated users manage lyrics on editable songs" ON public.lyrics;
CREATE POLICY "Creators or admins manage lyrics on owned songs" ON public.lyrics FOR ALL
  TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.songs s WHERE s.id = lyrics.song_id AND s.created_by = auth.uid()
      )
    )
  )
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.songs s WHERE s.id = lyrics.song_id AND s.created_by = auth.uid()
      )
    )
  );

-- LYRIC SECTIONS: Strictly creator or admin
DROP POLICY IF EXISTS "View lyric sections if song is accessible" ON public.lyric_sections;
CREATE POLICY "View lyric sections if song is accessible" ON public.lyric_sections FOR SELECT
  USING (
    public.is_platform_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = lyric_sections.song_id
        AND (
          s.created_by = auth.uid()
          OR (s.is_public = TRUE AND s.moderation_status = 'published')
          OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id))
        )
    )
  );

DROP POLICY IF EXISTS "Manage lyric sections on editable songs" ON public.lyric_sections;
CREATE POLICY "Creators or admins manage lyric sections" ON public.lyric_sections FOR ALL
  TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.songs s WHERE s.id = lyric_sections.song_id AND s.created_by = auth.uid()
      )
    )
  )
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.songs s WHERE s.id = lyric_sections.song_id AND s.created_by = auth.uid()
      )
    )
  );

-- CHORDS: Strictly song creator or admin
DROP POLICY IF EXISTS "View chords if song is accessible" ON public.chords;
CREATE POLICY "View chords if song is accessible" ON public.chords FOR SELECT
  USING (
    public.is_platform_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = chords.song_id
        AND (
          s.created_by = auth.uid()
          OR (s.is_public = TRUE AND s.moderation_status = 'published')
          OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id))
        )
    )
  );

DROP POLICY IF EXISTS "Manage chords on editable songs" ON public.chords;
CREATE POLICY "Creators or admins manage chords" ON public.chords FOR ALL
  TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.songs s WHERE s.id = chords.song_id AND s.created_by = auth.uid()
      )
    )
  )
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (
      NOT public.is_user_suspended(auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.songs s WHERE s.id = chords.song_id AND s.created_by = auth.uid()
      )
    )
  );

-- SONG CATEGORIES: Admin management
DROP POLICY IF EXISTS "Platform admins manage song categories" ON public.song_categories;
CREATE POLICY "Platform admins manage song categories" ON public.song_categories FOR ALL
  TO authenticated
  USING (public.is_platform_admin(auth.uid()))
  WITH CHECK (public.is_platform_admin(auth.uid()));

-- TEMPLATES: Respect moderation_status + Admin overrides
DROP POLICY IF EXISTS "Public or own templates viewable" ON public.templates;
CREATE POLICY "Public or own templates viewable" ON public.templates FOR SELECT
  USING (
    public.is_platform_admin(auth.uid())
    OR creator_id = auth.uid()
    OR (is_public = TRUE AND moderation_status = 'published')
  );

DROP POLICY IF EXISTS "Authenticated users create templates" ON public.templates;
CREATE POLICY "Authenticated users create templates" ON public.templates FOR INSERT
  TO authenticated
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND (
      (creator_id = auth.uid() AND is_featured = FALSE AND moderation_status IN ('published', 'unpublished'))
      OR public.is_platform_admin(auth.uid())
    )
  );

DROP POLICY IF EXISTS "Creators manage own templates" ON public.templates;
DROP POLICY IF EXISTS "Creators or admins update templates" ON public.templates;
CREATE POLICY "Creators or admins update templates" ON public.templates FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (creator_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  )
  WITH CHECK (
    public.is_platform_admin(auth.uid())
    OR (
      creator_id = auth.uid()
      AND NOT public.is_user_suspended(auth.uid())
      AND moderation_status IN ('published', 'unpublished')
    )
  );

DROP POLICY IF EXISTS "Creators delete own templates" ON public.templates;
CREATE POLICY "Creators or admins delete templates" ON public.templates FOR DELETE
  TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR (creator_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  );

-- ACTIVITY LOGS: Admins can view platform-wide audit logs
DROP POLICY IF EXISTS "Workspace members view activity logs" ON public.activity_logs;
CREATE POLICY "Workspace members or admins view activity logs" ON public.activity_logs FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin(auth.uid())
    OR actor_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

-- NOTIFICATIONS: Allow platform admins to send notices (triggers run as SECURITY DEFINER)
DROP POLICY IF EXISTS "Users manage own notifications" ON public.notifications;
CREATE POLICY "Users manage own notifications" ON public.notifications FOR ALL
  TO authenticated
  USING (user_id = auth.uid() OR public.is_platform_admin(auth.uid()))
  WITH CHECK (user_id = auth.uid() OR public.is_platform_admin(auth.uid()));

-- 4. EXTEND song_edit_suggestions & TRANSACTIONAL ACCEPT/REJECT WORKFLOW
ALTER TABLE public.song_edit_suggestions
  ADD COLUMN IF NOT EXISTS suggestion_category TEXT NOT NULL DEFAULT 'metadata',
  ADD COLUMN IF NOT EXISTS original_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS proposed_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS explanation TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reference_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS moderation_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reviewer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;

DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.song_edit_suggestions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.song_edit_suggestions DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.song_edit_suggestions
    ADD CONSTRAINT song_edit_suggestions_status_check
    CHECK (status IN ('pending', 'accepted', 'approved', 'rejected'));

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.song_edit_suggestions'::regclass
      AND conname = 'song_edit_suggestions_category_check'
  ) THEN
    ALTER TABLE public.song_edit_suggestions
      ADD CONSTRAINT song_edit_suggestions_category_check
      CHECK (suggestion_category IN ('lyrics', 'chords', 'links', 'artist', 'metadata', 'title', 'category'));
  END IF;
END $$;

DROP POLICY IF EXISTS "Users view own suggestions or submit suggestions" ON public.song_edit_suggestions;
CREATE POLICY "Suggestions viewable by submitter, song creator, or admin" ON public.song_edit_suggestions
  FOR SELECT TO authenticated
  USING (
    suggested_by = auth.uid()
    OR public.is_platform_moderator(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = song_edit_suggestions.song_id AND s.created_by = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Authenticated users submit edit suggestions" ON public.song_edit_suggestions;
CREATE POLICY "Active authenticated users submit suggestions" ON public.song_edit_suggestions
  FOR INSERT TO authenticated
  WITH CHECK (
    suggested_by = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND status = 'pending'
    AND reviewer_id IS NULL
    AND decided_at IS NULL
  );

-- Direct status tampering blocked; decisions go through transactional RPC review_song_suggestion
DROP POLICY IF EXISTS "Admins manage suggestions directly" ON public.song_edit_suggestions;
CREATE POLICY "Admins manage suggestions directly" ON public.song_edit_suggestions
  FOR UPDATE TO authenticated
  USING (public.is_platform_admin(auth.uid()))
  WITH CHECK (public.is_platform_admin(auth.uid()));

-- Notification helper honoring user notification_prefs
CREATE OR REPLACE FUNCTION public.send_user_notification(
  p_target_user_id UUID,
  p_pref_key TEXT,
  p_type TEXT,
  p_title TEXT,
  p_body TEXT,
  p_link_url TEXT DEFAULT '',
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  allow_notif BOOLEAN := TRUE;
BEGIN
  IF p_target_user_id IS NULL THEN
    RETURN;
  END IF;

  IF p_pref_key IS NOT NULL AND p_pref_key <> '' THEN
    SELECT COALESCE((p.notification_prefs->>p_pref_key)::boolean, TRUE)
    INTO allow_notif
    FROM public.profiles p
    WHERE p.id = p_target_user_id;
  END IF;

  IF allow_notif THEN
    INSERT INTO public.notifications (user_id, type, title, body, link_url, metadata)
    VALUES (p_target_user_id, p_type, p_title, COALESCE(p_body, ''), COALESCE(p_link_url, ''), COALESCE(p_metadata, '{}'::jsonb));
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.send_user_notification(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;

-- Notify song creator automatically when a new suggestion arrives
CREATE OR REPLACE FUNCTION public.trg_notify_on_new_suggestion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_song RECORD;
BEGIN
  SELECT id, title, slug, created_by INTO v_song
  FROM public.songs WHERE id = NEW.song_id;

  IF v_song.created_by IS NOT NULL AND v_song.created_by <> NEW.suggested_by THEN
    PERFORM public.send_user_notification(
      v_song.created_by,
      'song_suggestions',
      'song_suggestion',
      'New suggestion on "' || v_song.title || '"',
      NEW.summary,
      '/songs/' || COALESCE(NULLIF(v_song.slug, ''), v_song.id::text),
      jsonb_build_object('suggestion_id', NEW.id, 'song_id', NEW.song_id, 'category', NEW.suggestion_category)
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_after_insert_song_suggestion ON public.song_edit_suggestions;
CREATE TRIGGER trg_after_insert_song_suggestion
  AFTER INSERT ON public.song_edit_suggestions
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_on_new_suggestion();

-- Transactional suggestion review (Creator OR Platform Admin/Moderator override) preserving songs.created_by
CREATE OR REPLACE FUNCTION public.review_song_suggestion(
  p_suggestion_id UUID,
  p_decision TEXT, -- 'accepted' | 'rejected'
  p_moderation_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sug RECORD;
  v_song RECORD;
  v_prop JSONB;
  v_lyrics_id UUID;
  v_idx INT := 0;
  v_sec JSONB;
  v_is_admin BOOLEAN;
  v_prev_lyrics TEXT := '';
  v_prev_chords TEXT := '';
  v_existing_chord_id UUID;
BEGIN
  IF auth.uid() IS NULL OR public.is_user_suspended(auth.uid()) THEN
    RAISE EXCEPTION 'Authenticated active account required.';
  END IF;

  IF p_decision NOT IN ('accepted', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be accepted or rejected.';
  END IF;

  SELECT * INTO v_sug FROM public.song_edit_suggestions WHERE id = p_suggestion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Suggestion not found.';
  END IF;

  IF v_sug.status <> 'pending' THEN
    RAISE EXCEPTION 'Suggestion has already been decided (%).', v_sug.status;
  END IF;

  SELECT * INTO v_song FROM public.songs WHERE id = v_sug.song_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target song not found.';
  END IF;

  v_is_admin := public.is_platform_admin(auth.uid());
  IF NOT v_is_admin AND (v_song.created_by IS NULL OR v_song.created_by <> auth.uid()) THEN
    RAISE EXCEPTION 'Only the original creator or an authorized administrator can review this suggestion.';
  END IF;

  -- Snapshot full before-values (metadata + current lyrics + chords) into original_value
  IF v_sug.original_value = '{}'::jsonb THEN
    SELECT COALESCE(STRING_AGG('[' || ls.section_label || ']' || E'\n' || ls.content, E'\n\n' ORDER BY ls.sort_order), '')
    INTO v_prev_lyrics
    FROM public.lyric_sections ls
    WHERE ls.song_id = v_song.id;

    SELECT COALESCE(c.chord_pro_text, '')
    INTO v_prev_chords
    FROM public.chords c
    WHERE c.song_id = v_song.id
    ORDER BY c.updated_at DESC
    LIMIT 1;

    UPDATE public.song_edit_suggestions
    SET original_value = jsonb_build_object(
      'title', v_song.title,
      'artist_name', v_song.artist_name,
      'worship_band', v_song.worship_band,
      'original_key', v_song.original_key,
      'tempo_bpm', v_song.tempo_bpm,
      'time_signature', v_song.time_signature,
      'language', v_song.language,
      'category_name', v_song.category_name,
      'bible_references', v_song.bible_references,
      'youtube_url', v_song.youtube_url,
      'lyrics_text', v_prev_lyrics,
      'chord_pro_text', v_prev_chords
    )
    WHERE id = p_suggestion_id;
  END IF;

  v_prop := COALESCE(NULLIF(v_sug.proposed_value, '{}'::jsonb), v_sug.proposed_payload, '{}'::jsonb);

  IF p_decision = 'accepted' THEN
    -- Update supported metadata columns safely; songs.created_by is NEVER altered
    UPDATE public.songs
    SET
      title = COALESCE(NULLIF(TRIM(v_prop->>'title'), ''), title),
      artist_name = COALESCE(NULLIF(TRIM(v_prop->>'artist_name'), ''), artist_name),
      worship_band = COALESCE(v_prop->>'worship_band', worship_band),
      original_key = COALESCE(NULLIF(TRIM(v_prop->>'original_key'), ''), original_key),
      tempo_bpm = CASE
        WHEN (v_prop->>'tempo_bpm') ~ '^[0-9]+$'
             AND LENGTH(v_prop->>'tempo_bpm') <= 3
             AND (v_prop->>'tempo_bpm')::int BETWEEN 21 AND 299
          THEN (v_prop->>'tempo_bpm')::int
        ELSE tempo_bpm
      END,
      time_signature = COALESCE(NULLIF(TRIM(v_prop->>'time_signature'), ''), time_signature),
      language = COALESCE(NULLIF(TRIM(v_prop->>'language'), ''), language),
      category_name = COALESCE(NULLIF(TRIM(v_prop->>'category_name'), ''), category_name),
      bible_references = COALESCE(v_prop->>'bible_references', bible_references),
      description = COALESCE(v_prop->>'description', description),
      youtube_url = COALESCE(NULLIF(TRIM(v_prop->>'youtube_url'), ''), youtube_url),
      credits = COALESCE(v_prop->>'credits', credits),
      copyright_info = COALESCE(v_prop->>'copyright_info', copyright_info)
    WHERE id = v_song.id;

    -- Optional chord sheet update: update latest song-level chord row if present, else insert
    IF COALESCE(TRIM(v_prop->>'chord_pro_text'), '') <> '' THEN
      SELECT id INTO v_existing_chord_id
      FROM public.chords
      WHERE song_id = v_song.id AND lyric_section_id IS NULL
      ORDER BY updated_at DESC
      LIMIT 1;

      IF v_existing_chord_id IS NOT NULL THEN
        UPDATE public.chords
        SET
          musical_key = COALESCE(NULLIF(TRIM(v_prop->>'original_key'), ''), v_song.original_key, musical_key),
          chord_pro_text = v_prop->>'chord_pro_text'
        WHERE id = v_existing_chord_id;
      ELSE
        INSERT INTO public.chords (song_id, musical_key, chord_pro_text, created_by)
        VALUES (
          v_song.id,
          COALESCE(NULLIF(TRIM(v_prop->>'original_key'), ''), v_song.original_key, 'C'),
          v_prop->>'chord_pro_text',
          COALESCE(v_song.created_by, v_sug.suggested_by)
        );
      END IF;
      UPDATE public.songs SET has_chords = TRUE WHERE id = v_song.id;
    END IF;

    -- Optional structured lyric section update with strict section_type validation
    IF COALESCE(TRIM(v_prop->>'lyrics_text'), '') <> '' THEN
      SELECT id INTO v_lyrics_id FROM public.lyrics WHERE song_id = v_song.id LIMIT 1;
      IF v_lyrics_id IS NULL THEN
        INSERT INTO public.lyrics (song_id, language, version_name, created_by, updated_by)
        VALUES (v_song.id, v_song.language, 'Community Verified', COALESCE(v_song.created_by, auth.uid()), auth.uid())
        RETURNING id INTO v_lyrics_id;
      END IF;
      IF jsonb_typeof(v_prop->'sections') = 'array' THEN
        DELETE FROM public.lyric_sections WHERE lyrics_id = v_lyrics_id;
        FOR v_sec IN SELECT * FROM jsonb_array_elements(v_prop->'sections') LOOP
          v_idx := v_idx + 1;
          INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content)
          VALUES (
            v_lyrics_id,
            v_song.id,
            CASE
              WHEN (v_sec->>'section_type') IN ('verse','chorus','pre_chorus','bridge','intro','outro','tag','ending','interlude')
                THEN v_sec->>'section_type'
              ELSE 'verse'
            END,
            COALESCE(NULLIF(v_sec->>'section_label', ''), 'Section ' || v_idx),
            v_idx,
            COALESCE(v_sec->>'content', '')
          );
        END LOOP;
      ELSE
        INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content)
        VALUES (
          v_lyrics_id,
          v_song.id,
          'verse',
          'Suggested Lyrics',
          COALESCE((SELECT MAX(sort_order) FROM public.lyric_sections WHERE song_id = v_song.id), 0) + 1,
          v_prop->>'lyrics_text'
        );
      END IF;
      UPDATE public.songs SET has_lyrics = TRUE WHERE id = v_song.id;
    END IF;
  END IF;

  UPDATE public.song_edit_suggestions
  SET
    status = p_decision,
    reviewer_id = auth.uid(),
    decided_at = NOW(),
    moderation_note = COALESCE(p_moderation_note, '')
  WHERE id = p_suggestion_id;

  -- Notify submitter (and notify original creator if an admin decided on their behalf)
  PERFORM public.send_user_notification(
    v_sug.suggested_by,
    'suggestion_decisions',
    'suggestion_' || p_decision,
    'Your edit suggestion on "' || v_song.title || '" was ' || p_decision,
    COALESCE(NULLIF(p_moderation_note, ''), v_sug.summary),
    '/songs/' || COALESCE(NULLIF(v_song.slug, ''), v_song.id::text),
    jsonb_build_object('suggestion_id', p_suggestion_id, 'decision', p_decision, 'song_id', v_song.id)
  );

  IF v_is_admin AND v_song.created_by IS NOT NULL AND v_song.created_by <> auth.uid() THEN
    PERFORM public.send_user_notification(
      v_song.created_by,
      'moderation_alerts',
      'admin_suggestion_override',
      'Administrator ' || p_decision || ' a suggestion on "' || v_song.title || '"',
      COALESCE(NULLIF(p_moderation_note, ''), v_sug.summary),
      '/songs/' || COALESCE(NULLIF(v_song.slug, ''), v_song.id::text),
      jsonb_build_object('suggestion_id', p_suggestion_id, 'decision', p_decision)
    );
  END IF;

  IF v_is_admin THEN
    INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
    VALUES (
      auth.uid(),
      'suggestion_' || p_decision,
      'song_edit_suggestion',
      p_suggestion_id,
      'Reviewed suggestion on ' || v_song.title || ': ' || p_decision,
      jsonb_build_object('song_id', v_song.id, 'note', COALESCE(p_moderation_note, ''))
    );
  END IF;

  RETURN jsonb_build_object('status', p_decision, 'suggestion_id', p_suggestion_id, 'song_id', v_song.id);
END;
$$;

REVOKE ALL ON FUNCTION public.review_song_suggestion(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_song_suggestion(UUID, TEXT, TEXT) TO authenticated;

-- 5. SHARED ELIGIBILITY VALIDATOR + SEPARATE CONTENT LIKES TABLE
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
      WHERE t.id = p_content_id AND t.is_public = TRUE AND t.moderation_status = 'published'
    )
    WHEN 'quote' THEN EXISTS (
      SELECT 1 FROM public.christian_quotes q
      WHERE q.id = p_content_id AND q.is_public = TRUE
    )
    WHEN 'presentation' THEN EXISTS (
      SELECT 1 FROM public.presentations p
      WHERE p.id = p_content_id AND p.is_public = TRUE
    )
    ELSE FALSE
  END;
$$;

REVOKE ALL ON FUNCTION public.is_content_publicly_engageable(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_content_publicly_engageable(TEXT, UUID) TO anon, authenticated;

CREATE TABLE IF NOT EXISTS public.content_likes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL CHECK (content_type IN ('song', 'template', 'quote', 'presentation')),
  content_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, content_type, content_id)
);

CREATE INDEX IF NOT EXISTS idx_content_likes_target ON public.content_likes(content_type, content_id);

ALTER TABLE public.content_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own likes or admins view all likes" ON public.content_likes;
CREATE POLICY "Users view own likes or admins view all likes"
  ON public.content_likes FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "Active authenticated users insert likes" ON public.content_likes;
CREATE POLICY "Active authenticated users insert likes"
  ON public.content_likes FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND public.is_content_publicly_engageable(content_type, content_id)
  );

DROP POLICY IF EXISTS "Users remove own likes" ON public.content_likes;
CREATE POLICY "Users remove own likes"
  ON public.content_likes FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

-- Safe aggregate like counts RPC (public counts ONLY on engageable public content + my_liked boolean)
CREATE OR REPLACE FUNCTION public.get_content_like_counts(
  p_content_type TEXT,
  p_content_ids UUID[]
)
RETURNS TABLE (
  content_id UUID,
  like_count BIGINT,
  liked_by_me BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    ids.cid AS content_id,
    COALESCE(COUNT(cl.id), 0) AS like_count,
    COALESCE(BOOL_OR(cl.user_id = auth.uid()), FALSE) AS liked_by_me
  FROM UNNEST(COALESCE(p_content_ids, ARRAY[]::UUID[])) AS ids(cid)
  LEFT JOIN public.content_likes cl
    ON cl.content_type = p_content_type AND cl.content_id = ids.cid
  WHERE public.is_content_publicly_engageable(p_content_type, ids.cid)
  GROUP BY ids.cid;
$$;

REVOKE ALL ON FUNCTION public.get_content_like_counts(TEXT, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_content_like_counts(TEXT, UUID[]) TO anon, authenticated;

-- Notify creator when content is liked (respects notification_prefs.content_likes)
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
BEGIN
  IF NEW.content_type = 'song' THEN
    SELECT created_by, title, '/songs/' || COALESCE(NULLIF(slug, ''), id::text)
    INTO owner_uid, item_title, item_link
    FROM public.songs WHERE id = NEW.content_id;
  ELSIF NEW.content_type = 'template' THEN
    SELECT creator_id, title, '/templates'
    INTO owner_uid, item_title, item_link
    FROM public.templates WHERE id = NEW.content_id;
  END IF;

  IF owner_uid IS NOT NULL AND owner_uid <> NEW.user_id THEN
    PERFORM public.send_user_notification(
      owner_uid,
      'content_likes',
      'content_like',
      'Someone liked "' || COALESCE(item_title, 'your contribution') || '"',
      '',
      COALESCE(item_link, ''),
      jsonb_build_object('content_type', NEW.content_type, 'content_id', NEW.content_id)
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_after_insert_content_like ON public.content_likes;
CREATE TRIGGER trg_after_insert_content_like
  AFTER INSERT ON public.content_likes
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_on_like();

-- 6. SEPARATE CONTENT VOTES TABLE (STRICTLY PRIVATE VOTER IDENTITY & PRIVATE DOWNVOTE COUNTS)
CREATE TABLE IF NOT EXISTS public.content_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL CHECK (content_type IN ('song', 'template', 'quote', 'presentation')),
  content_id UUID NOT NULL,
  vote_value SMALLINT NOT NULL CHECK (vote_value IN (-1, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, content_type, content_id)
);

CREATE INDEX IF NOT EXISTS idx_content_votes_target ON public.content_votes(content_type, content_id);

DROP TRIGGER IF EXISTS trg_content_votes_updated_at ON public.content_votes;
CREATE TRIGGER trg_content_votes_updated_at BEFORE UPDATE ON public.content_votes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.content_votes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own vote or admins inspect votes" ON public.content_votes;
CREATE POLICY "Users read own vote or admins inspect votes"
  ON public.content_votes FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_platform_admin(auth.uid()));

DROP POLICY IF EXISTS "Active users insert own votes" ON public.content_votes;
CREATE POLICY "Active users insert own votes"
  ON public.content_votes FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND public.is_content_publicly_engageable(content_type, content_id)
  );

DROP POLICY IF EXISTS "Active users change own votes" ON public.content_votes;
CREATE POLICY "Active users change own votes"
  ON public.content_votes FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (
    user_id = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND public.is_content_publicly_engageable(content_type, content_id)
  );

DROP POLICY IF EXISTS "Active users clear own votes" ON public.content_votes;
CREATE POLICY "Active users clear own votes"
  ON public.content_votes FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

-- Atomic upvote/downvote/clear RPC validating content existence, visibility & moderation status
CREATE OR REPLACE FUNCTION public.cast_content_vote(
  p_content_type TEXT,
  p_content_id UUID,
  p_vote SMALLINT -- 1, -1, or 0 (remove vote)
)
RETURNS SMALLINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_user_suspended(auth.uid()) THEN
    RAISE EXCEPTION 'Authenticated active account required to vote.';
  END IF;

  IF p_vote NOT IN (-1, 0, 1) THEN
    RAISE EXCEPTION 'Vote must be 1, -1, or 0.';
  END IF;

  IF p_vote = 0 THEN
    DELETE FROM public.content_votes
    WHERE user_id = auth.uid() AND content_type = p_content_type AND content_id = p_content_id;
    RETURN 0;
  END IF;

  IF NOT public.is_content_publicly_engageable(p_content_type, p_content_id) THEN
    RAISE EXCEPTION 'Target content is unavailable, unpublished, or restricted from voting.';
  END IF;

  INSERT INTO public.content_votes (user_id, content_type, content_id, vote_value)
  VALUES (auth.uid(), p_content_type, p_content_id, p_vote)
  ON CONFLICT (user_id, content_type, content_id) DO UPDATE SET
    vote_value = EXCLUDED.vote_value,
    updated_at = NOW();

  RETURN p_vote;
END;
$$;

-- Public vote summary RPC: ONLY returns upvote_count and caller's own my_vote on publicly engageable content (downvote_count HIDDEN)
CREATE OR REPLACE FUNCTION public.get_content_vote_summary(
  p_content_type TEXT,
  p_content_ids UUID[]
)
RETURNS TABLE (
  content_id UUID,
  upvote_count BIGINT,
  my_vote SMALLINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    ids.cid AS content_id,
    COALESCE(COUNT(*) FILTER (WHERE cv.vote_value = 1), 0) AS upvote_count,
    COALESCE(MAX(cv.vote_value) FILTER (WHERE cv.user_id = auth.uid()), 0)::smallint AS my_vote
  FROM UNNEST(COALESCE(p_content_ids, ARRAY[]::UUID[])) AS ids(cid)
  LEFT JOIN public.content_votes cv
    ON cv.content_type = p_content_type AND cv.content_id = ids.cid
  WHERE public.is_content_publicly_engageable(p_content_type, ids.cid)
  GROUP BY ids.cid;
$$;

-- Admin-only moderation vote breakdown RPC (includes downvote_count)
CREATE OR REPLACE FUNCTION public.admin_get_vote_stats(
  p_content_type TEXT,
  p_content_ids UUID[]
)
RETURNS TABLE (
  content_id UUID,
  upvote_count BIGINT,
  downvote_count BIGINT,
  total_votes BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_platform_moderator(auth.uid()) THEN
    RAISE EXCEPTION 'Moderator or administrator privileges required.';
  END IF;

  RETURN QUERY
  SELECT
    ids.cid AS content_id,
    COALESCE(COUNT(*) FILTER (WHERE cv.vote_value = 1), 0) AS upvote_count,
    COALESCE(COUNT(*) FILTER (WHERE cv.vote_value = -1), 0) AS downvote_count,
    COALESCE(COUNT(cv.id), 0) AS total_votes
  FROM UNNEST(COALESCE(p_content_ids, ARRAY[]::UUID[])) AS ids(cid)
  LEFT JOIN public.content_votes cv
    ON cv.content_type = p_content_type AND cv.content_id = ids.cid
  GROUP BY ids.cid;
END;
$$;

REVOKE ALL ON FUNCTION public.cast_content_vote(TEXT, UUID, SMALLINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cast_content_vote(TEXT, UUID, SMALLINT) TO authenticated;
REVOKE ALL ON FUNCTION public.get_content_vote_summary(TEXT, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_content_vote_summary(TEXT, UUID[]) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_get_vote_stats(TEXT, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_vote_stats(TEXT, UUID[]) TO authenticated;

-- 7. CONTENT REPORTS & MODERATION
CREATE TABLE IF NOT EXISTS public.content_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL CHECK (content_type IN ('song', 'template', 'user', 'quote', 'comment')),
  content_id UUID NOT NULL,
  reported_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'investigating', 'resolved', 'rejected')),
  moderation_note TEXT NOT NULL DEFAULT '',
  action_taken TEXT NOT NULL DEFAULT '',
  resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_content_reports_status ON public.content_reports(status, created_at DESC);

ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Reporters view own reports or admins view all" ON public.content_reports;
CREATE POLICY "Reporters view own reports or admins view all"
  ON public.content_reports FOR SELECT TO authenticated
  USING (reporter_id = auth.uid() OR public.is_platform_moderator(auth.uid()));

DROP POLICY IF EXISTS "Active users file content reports" ON public.content_reports;
CREATE POLICY "Active users file content reports"
  ON public.content_reports FOR INSERT TO authenticated
  WITH CHECK (
    reporter_id = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND status = 'pending'
    AND resolved_by IS NULL
    AND resolved_at IS NULL
  );

DROP POLICY IF EXISTS "Moderators and admins resolve reports" ON public.content_reports;
CREATE POLICY "Moderators and admins resolve reports"
  ON public.content_reports FOR UPDATE TO authenticated
  USING (public.is_platform_moderator(auth.uid()))
  WITH CHECK (public.is_platform_moderator(auth.uid()));

CREATE OR REPLACE FUNCTION public.admin_resolve_report(
  p_report_id UUID,
  p_status TEXT, -- 'investigating' | 'resolved' | 'rejected'
  p_action_taken TEXT DEFAULT '',
  p_moderation_note TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rep RECORD;
BEGIN
  IF NOT public.is_platform_moderator(auth.uid()) THEN
    RAISE EXCEPTION 'Moderator or administrator privileges required.';
  END IF;

  IF p_status NOT IN ('investigating', 'resolved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid report status.';
  END IF;

  SELECT * INTO v_rep FROM public.content_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report not found.';
  END IF;

  UPDATE public.content_reports
  SET
    status = p_status,
    action_taken = COALESCE(p_action_taken, ''),
    moderation_note = COALESCE(p_moderation_note, ''),
    resolved_by = CASE WHEN p_status IN ('resolved', 'rejected') THEN auth.uid() ELSE NULL END,
    resolved_at = CASE WHEN p_status IN ('resolved', 'rejected') THEN NOW() ELSE NULL END
  WHERE id = p_report_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    auth.uid(),
    'report_' || p_status,
    'content_report',
    p_report_id,
    'Report marked ' || p_status || ': ' || COALESCE(NULLIF(p_action_taken, ''), v_rep.reason),
    jsonb_build_object('report_id', p_report_id, 'content_type', v_rep.content_type, 'content_id', v_rep.content_id)
  );

  IF v_rep.reported_user_id IS NOT NULL AND p_status = 'resolved' AND p_action_taken <> '' THEN
    PERFORM public.send_user_notification(
      v_rep.reported_user_id,
      'moderation_alerts',
      'content_moderated',
      'Moderation Notice Regarding Your Content',
      COALESCE(NULLIF(p_moderation_note, ''), p_action_taken),
      '/account',
      jsonb_build_object('report_id', p_report_id, 'action_taken', p_action_taken)
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_resolve_report(UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_resolve_report(UUID, TEXT, TEXT, TEXT) TO authenticated;

-- 8. CREATOR PROFILE STATS & ADMIN OVERVIEW RPCS (RESTRICTED & AUDITED)
CREATE OR REPLACE FUNCTION public.get_creator_profile_stats(target_user_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'total_songs', (
      SELECT COUNT(*) FROM public.songs s
      WHERE s.created_by = target_user_id AND s.is_public = TRUE AND s.moderation_status = 'published'
    ),
    'total_templates', (
      SELECT COUNT(*) FROM public.templates t
      WHERE t.creator_id = target_user_id AND t.is_public = TRUE AND t.moderation_status = 'published'
    ),
    'total_quotes', (
      SELECT COUNT(*) FROM public.christian_quotes q
      WHERE q.created_by = target_user_id AND q.is_public = TRUE
    ),
    'total_likes_received', (
      SELECT COUNT(*) FROM public.content_likes cl
      WHERE (
        cl.content_type = 'song' AND EXISTS (
          SELECT 1 FROM public.songs s WHERE s.id = cl.content_id AND s.created_by = target_user_id
        )
      ) OR (
        cl.content_type = 'template' AND EXISTS (
          SELECT 1 FROM public.templates t WHERE t.id = cl.content_id AND t.creator_id = target_user_id
        )
      ) OR (
        cl.content_type = 'quote' AND EXISTS (
          SELECT 1 FROM public.christian_quotes q WHERE q.id = cl.content_id AND q.created_by = target_user_id
        )
      )
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_get_platform_overview()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_platform_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  RETURN jsonb_build_object(
    'total_users', (SELECT COUNT(*) FROM public.profiles),
    'active_users', (SELECT COUNT(*) FROM public.profiles WHERE account_status = 'active'),
    'suspended_users', (SELECT COUNT(*) FROM public.profiles WHERE account_status = 'suspended'),
    'total_songs', (SELECT COUNT(*) FROM public.songs),
    'total_templates', (SELECT COUNT(*) FROM public.templates),
    'total_contributions', (
      (SELECT COUNT(*) FROM public.songs WHERE created_by IS NOT NULL)
      + (SELECT COUNT(*) FROM public.templates WHERE creator_id IS NOT NULL)
      + (SELECT COUNT(*) FROM public.christian_quotes WHERE created_by IS NOT NULL)
    ),
    'total_likes', (SELECT COUNT(*) FROM public.content_likes),
    'pending_suggestions', (SELECT COUNT(*) FROM public.song_edit_suggestions WHERE status = 'pending'),
    'pending_reports', (SELECT COUNT(*) FROM public.content_reports WHERE status IN ('pending', 'investigating'))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_creator_profile_stats(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_creator_profile_stats(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_get_platform_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_platform_overview() TO authenticated;

-- Re-assert explicit least-privilege grants for new tables & functions
REVOKE ALL ON TABLE public.content_likes, public.content_votes, public.content_reports FROM anon;
GRANT SELECT, INSERT, DELETE ON TABLE public.content_likes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.content_votes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.content_reports TO authenticated;
