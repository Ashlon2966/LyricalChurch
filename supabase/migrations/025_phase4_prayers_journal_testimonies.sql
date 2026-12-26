-- ============================================================================
-- Migration 025 (UNAPPLIED LOCAL DRAFT FOR REVIEW):
-- Phase 4 — Public Prayers, Prayer Administration, Enhanced Private Bible
-- Journal, and Explicitly Consented Testimonies
-- Preserves all Phase 1-3 tables, RLS isolation, and Owner governance.
-- ============================================================================

BEGIN;

-- 1. PRAYER CATEGORIES (Owner / Superadmin managed, public read)
CREATE TABLE IF NOT EXISTS public.prayer_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon_name TEXT NOT NULL DEFAULT 'sparkles',
  color_hex TEXT NOT NULL DEFAULT '#8B5CF6',
  sort_order INT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_prayer_categories_updated_at ON public.prayer_categories;
CREATE TRIGGER trg_prayer_categories_updated_at
  BEFORE UPDATE ON public.prayer_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.prayer_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public view prayer categories" ON public.prayer_categories;
CREATE POLICY "Public view prayer categories" ON public.prayer_categories
  FOR SELECT TO anon, authenticated USING (TRUE);

DROP POLICY IF EXISTS "Superadmins manage prayer categories" ON public.prayer_categories;
CREATE POLICY "Superadmins manage prayer categories" ON public.prayer_categories
  FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()) AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()) AND NOT public.is_user_suspended(auth.uid()));

GRANT SELECT ON public.prayer_categories TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.prayer_categories TO authenticated;

-- 2. PUBLIC PRAYERS (Owner / Superadmin managed, public read of published rows)
CREATE TABLE IF NOT EXISTS public.public_prayers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID REFERENCES public.prayer_categories(id) ON DELETE SET NULL,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  scripture_ref TEXT NOT NULL DEFAULT '',
  author_attribution TEXT NOT NULL DEFAULT 'Christian Liturgy',
  language TEXT NOT NULL DEFAULT 'English',
  tags TEXT[] NOT NULL DEFAULT '{}',
  sort_order INT NOT NULL DEFAULT 0,
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  estimated_seconds INT NOT NULL DEFAULT 45,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_public_prayers_cat_sort
  ON public.public_prayers(category_id, sort_order, created_at DESC);

DROP TRIGGER IF EXISTS trg_public_prayers_updated_at ON public.public_prayers;
CREATE TRIGGER trg_public_prayers_updated_at
  BEFORE UPDATE ON public.public_prayers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.public_prayers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public view published prayers" ON public.public_prayers;
CREATE POLICY "Public view published prayers" ON public.public_prayers
  FOR SELECT TO anon, authenticated
  USING (is_published = TRUE OR public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Superadmins manage prayers" ON public.public_prayers;
CREATE POLICY "Superadmins manage prayers" ON public.public_prayers
  FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()) AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()) AND NOT public.is_user_suspended(auth.uid()));

GRANT SELECT ON public.public_prayers TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.public_prayers TO authenticated;

-- 3. USER PRAYER SUGGESTIONS (Moderated: never auto-published)
CREATE TABLE IF NOT EXISTS public.prayer_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submitted_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.prayer_categories(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  scripture_ref TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'English',
  tags TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewer_notes TEXT NOT NULL DEFAULT '',
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  published_prayer_id UUID REFERENCES public.public_prayers(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_prayer_suggestions_updated_at ON public.prayer_suggestions;
CREATE TRIGGER trg_prayer_suggestions_updated_at
  BEFORE UPDATE ON public.prayer_suggestions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.prayer_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own prayer suggestions or superadmins" ON public.prayer_suggestions;
CREATE POLICY "Users view own prayer suggestions or superadmins" ON public.prayer_suggestions
  FOR SELECT TO authenticated
  USING (submitted_by = auth.uid() OR public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Active users submit pending prayer suggestions" ON public.prayer_suggestions;
CREATE POLICY "Active users submit pending prayer suggestions" ON public.prayer_suggestions
  FOR INSERT TO authenticated
  WITH CHECK (
    submitted_by = auth.uid()
    AND status = 'pending'
    AND reviewed_by IS NULL
    AND published_prayer_id IS NULL
    AND NOT public.is_user_suspended(auth.uid())
  );

DROP POLICY IF EXISTS "Superadmins manage prayer suggestions" ON public.prayer_suggestions;
CREATE POLICY "Superadmins manage prayer suggestions" ON public.prayer_suggestions
  FOR UPDATE TO authenticated
  USING (public.is_super_admin(auth.uid()) AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()) AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Authors or superadmins delete pending suggestions" ON public.prayer_suggestions;
CREATE POLICY "Authors or superadmins delete pending suggestions" ON public.prayer_suggestions
  FOR DELETE TO authenticated
  USING (
    (submitted_by = auth.uid() AND status = 'pending')
    OR public.is_super_admin(auth.uid())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.prayer_suggestions TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_review_prayer_suggestion(
  p_suggestion_id UUID,
  p_decision TEXT,
  p_category_id UUID DEFAULT NULL,
  p_reviewer_notes TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sug public.prayer_suggestions%ROWTYPE;
  v_new_prayer_id UUID := NULL;
  v_slug TEXT;
BEGIN
  IF NOT public.is_super_admin(auth.uid()) OR public.is_user_suspended(auth.uid()) THEN
    RAISE EXCEPTION 'Only active Owners or Superadmins may review prayer suggestions.';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be approved or rejected.';
  END IF;

  SELECT * INTO v_sug FROM public.prayer_suggestions WHERE id = p_suggestion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Prayer suggestion not found.';
  END IF;

  IF p_decision = 'approved' AND v_sug.published_prayer_id IS NULL THEN
    v_slug := regexp_replace(lower(COALESCE(v_sug.title, 'prayer')), '[^a-z0-9]+', '-', 'g') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
    INSERT INTO public.public_prayers (
      category_id, slug, title, subtitle, body, scripture_ref,
      author_attribution, language, tags, is_featured, is_published,
      created_by, approved_by
    ) VALUES (
      COALESCE(p_category_id, v_sug.category_id),
      v_slug,
      v_sug.title,
      'Community Prayer Submission',
      v_sug.body,
      v_sug.scripture_ref,
      'Community Contributor',
      v_sug.language,
      v_sug.tags,
      FALSE,
      TRUE,
      v_sug.submitted_by,
      auth.uid()
    )
    RETURNING id INTO v_new_prayer_id;
  ELSE
    v_new_prayer_id := v_sug.published_prayer_id;
  END IF;

  UPDATE public.prayer_suggestions
  SET status = p_decision,
      category_id = COALESCE(p_category_id, v_sug.category_id),
      reviewer_notes = COALESCE(p_reviewer_notes, ''),
      reviewed_by = auth.uid(),
      reviewed_at = NOW(),
      published_prayer_id = v_new_prayer_id,
      updated_at = NOW()
  WHERE id = p_suggestion_id;

  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (
    v_sug.submitted_by,
    'moderation',
    CASE WHEN p_decision = 'approved' THEN 'Prayer suggestion approved' ELSE 'Prayer suggestion feedback' END,
    CASE WHEN p_decision = 'approved'
      THEN format('"%s" was approved and added to the Public Prayer library.', v_sug.title)
      ELSE format('"%s" needs revision: %s', v_sug.title, COALESCE(NULLIF(trim(p_reviewer_notes), ''), 'Please review submission guidelines.'))
    END,
    CASE WHEN v_new_prayer_id IS NOT NULL THEN '/prayers/' || v_new_prayer_id::text ELSE '/prayers' END
  );

  RETURN v_new_prayer_id;
END;
$$;
ALTER FUNCTION public.admin_review_prayer_suggestion(UUID, TEXT, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_review_prayer_suggestion(UUID, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_review_prayer_suggestion(UUID, TEXT, UUID, TEXT) TO authenticated;

-- 4. PER-USER PRAYER FAVOURITES
CREATE TABLE IF NOT EXISTS public.prayer_favourites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  prayer_id UUID NOT NULL REFERENCES public.public_prayers(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, prayer_id)
);

ALTER TABLE public.prayer_favourites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own prayer favourites" ON public.prayer_favourites;
CREATE POLICY "Users manage own prayer favourites" ON public.prayer_favourites
  FOR ALL TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

GRANT SELECT, INSERT, DELETE ON public.prayer_favourites TO authenticated;

-- 5. EXTEND PERSONAL BIBLE JOURNAL (STRICTLY PRIVATE BY DEFAULT)
ALTER TABLE public.bible_journal_entries
  ADD COLUMN IF NOT EXISTS content_html TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS notebook_name TEXT NOT NULL DEFAULT 'Personal Devotions',
  ADD COLUMN IF NOT EXISTS folder_name TEXT NOT NULL DEFAULT 'General',
  ADD COLUMN IF NOT EXISTS drawing_data_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS is_favourite BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS linked_passages JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Tighten SELECT policy so private entries are NEVER visible to anyone except author
DROP POLICY IF EXISTS "Users view own or explicitly shared journal entries" ON public.bible_journal_entries;
CREATE POLICY "Users view own journal entries strictly" ON public.bible_journal_entries
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- 6. EXPLICITLY CONSENTED & MODERATED TESTIMONIES (WRITTEN + OPTIONAL GOOGLE DRIVE VIDEO)
CREATE TABLE IF NOT EXISTS public.testimonies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  source_journal_id UUID REFERENCES public.bible_journal_entries(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  scripture_ref TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  video_provider TEXT NOT NULL DEFAULT 'none' CHECK (video_provider IN ('none', 'google_drive', 'external_url')),
  drive_file_id TEXT NOT NULL DEFAULT '',
  drive_file_name TEXT NOT NULL DEFAULT '',
  drive_mime_type TEXT NOT NULL DEFAULT '',
  drive_thumbnail_url TEXT NOT NULL DEFAULT '',
  video_url TEXT NOT NULL DEFAULT '',
  explicit_consent BOOLEAN NOT NULL DEFAULT FALSE,
  consent_at TIMESTAMPTZ,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  moderation_status TEXT NOT NULL DEFAULT 'draft' CHECK (moderation_status IN ('draft', 'pending', 'approved', 'rejected')),
  reviewer_notes TEXT NOT NULL DEFAULT '',
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (is_published = FALSE AND moderation_status IN ('draft', 'pending', 'rejected'))
    OR (is_published = TRUE AND explicit_consent = TRUE AND consent_at IS NOT NULL)
  )
);

DROP TRIGGER IF EXISTS trg_testimonies_updated_at ON public.testimonies;
CREATE TRIGGER trg_testimonies_updated_at
  BEFORE UPDATE ON public.testimonies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.testimonies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public view approved published testimonies" ON public.testimonies;
CREATE POLICY "Public view approved published testimonies" ON public.testimonies
  FOR SELECT TO anon, authenticated
  USING (
    (is_published = TRUE AND moderation_status = 'approved' AND explicit_consent = TRUE)
    OR author_id = auth.uid()
    OR public.is_platform_admin(auth.uid())
  );

DROP POLICY IF EXISTS "Active authors insert own testimonies" ON public.testimonies;
CREATE POLICY "Active authors insert own testimonies" ON public.testimonies
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = auth.uid()
    AND moderation_status IN ('draft', 'pending')
    AND is_published = FALSE
    AND reviewed_by IS NULL
    AND NOT public.is_user_suspended(auth.uid())
  );

DROP POLICY IF EXISTS "Authors update own testimonies before approval or withdraw" ON public.testimonies;
CREATE POLICY "Authors update own testimonies before approval or withdraw" ON public.testimonies
  FOR UPDATE TO authenticated
  USING (
    (author_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
    OR public.is_platform_admin(auth.uid())
  )
  WITH CHECK (
    (
      author_id = auth.uid()
      AND moderation_status IN ('draft', 'pending')
      AND (is_published = FALSE OR (explicit_consent = TRUE AND consent_at IS NOT NULL))
    )
    OR public.is_platform_admin(auth.uid())
  );

DROP POLICY IF EXISTS "Authors or admins delete testimonies" ON public.testimonies;
CREATE POLICY "Authors or admins delete testimonies" ON public.testimonies
  FOR DELETE TO authenticated
  USING (
    (author_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
    OR public.is_platform_admin(auth.uid())
  );

GRANT SELECT ON public.testimonies TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.testimonies TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_moderate_testimony(
  p_testimony_id UUID,
  p_decision TEXT,
  p_reviewer_notes TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.testimonies%ROWTYPE;
BEGIN
  IF NOT public.is_platform_admin(auth.uid()) OR public.is_user_suspended(auth.uid()) THEN
    RAISE EXCEPTION 'Only active platform moderators/superadmins/owner may moderate testimonies.';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be approved or rejected.';
  END IF;

  SELECT * INTO v_row FROM public.testimonies WHERE id = p_testimony_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Testimony not found.';
  END IF;
  IF p_decision = 'approved' AND (v_row.explicit_consent IS NOT TRUE OR v_row.consent_at IS NULL) THEN
    RAISE EXCEPTION 'Testimony cannot be published without explicit author publishing consent.';
  END IF;

  UPDATE public.testimonies
  SET moderation_status = p_decision,
      is_published = CASE WHEN p_decision = 'approved' THEN TRUE ELSE FALSE END,
      reviewer_notes = COALESCE(p_reviewer_notes, ''),
      reviewed_by = auth.uid(),
      reviewed_at = NOW(),
      updated_at = NOW()
  WHERE id = p_testimony_id;

  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (
    v_row.author_id,
    'moderation',
    CASE WHEN p_decision = 'approved' THEN 'Testimony published' ELSE 'Testimony moderation update' END,
    CASE WHEN p_decision = 'approved'
      THEN format('Your testimony "%s" has been approved and is now visible in Public Testimonies.', v_row.title)
      ELSE format('Your testimony "%s" was returned: %s', v_row.title, COALESCE(NULLIF(trim(p_reviewer_notes), ''), 'Please review guidelines.'))
    END,
    '/testimonies'
  );
END;
$$;
ALTER FUNCTION public.admin_moderate_testimony(UUID, TEXT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_moderate_testimony(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_moderate_testimony(UUID, TEXT, TEXT) TO authenticated;

-- 7. Widen content_reports CHECK to support prayer & testimony reporting
DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.content_reports'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%content_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.content_reports DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE public.content_reports
    ADD CONSTRAINT content_reports_content_type_check
    CHECK (content_type IN ('song', 'template', 'user', 'quote', 'comment', 'prayer', 'testimony'));
END $$;

-- 8. PRAYER AUDIO LIBRARY (Owner / Superadmin uploaded MP3/WAV/OGG/M4A recordings + Storage controls)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'prayer-audio',
  'prayer-audio',
  true,
  26214400, -- 25 MB limit
  ARRAY[
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/wave',
    'audio/mp4',
    'audio/x-m4a',
    'audio/aac',
    'audio/ogg',
    'audio/webm'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public stream approved prayer audio folder" ON storage.objects;
CREATE POLICY "Public stream approved prayer audio folder"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (
    bucket_id = 'prayer-audio'
    AND (storage.foldername(name))[1] = 'recordings'
  );

DROP POLICY IF EXISTS "Superadmins upload prayer audio" ON storage.objects;
CREATE POLICY "Superadmins upload prayer audio"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'prayer-audio'
    AND (storage.foldername(name))[1] = 'recordings'
    AND public.is_super_admin(auth.uid())
    AND NOT public.is_user_suspended(auth.uid())
  );

DROP POLICY IF EXISTS "Superadmins update prayer audio" ON storage.objects;
CREATE POLICY "Superadmins update prayer audio"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'prayer-audio'
    AND (storage.foldername(name))[1] = 'recordings'
    AND public.is_super_admin(auth.uid())
    AND NOT public.is_user_suspended(auth.uid())
  );

DROP POLICY IF EXISTS "Superadmins delete prayer audio" ON storage.objects;
CREATE POLICY "Superadmins delete prayer audio"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'prayer-audio'
    AND (storage.foldername(name))[1] = 'recordings'
    AND public.is_super_admin(auth.uid())
    AND NOT public.is_user_suspended(auth.uid())
  );

CREATE TABLE IF NOT EXISTS public.prayer_audio_recordings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prayer_key TEXT NOT NULL,
  prayer_id UUID REFERENCES public.public_prayers(id) ON DELETE CASCADE,
  language TEXT NOT NULL DEFAULT 'English',
  title TEXT NOT NULL DEFAULT '',
  speaker_label TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  duration_seconds INT NOT NULL DEFAULT 0,
  storage_bucket TEXT NOT NULL DEFAULT 'prayer-audio',
  storage_path TEXT NOT NULL DEFAULT '',
  audio_url TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (prayer_key, language)
);

CREATE INDEX IF NOT EXISTS idx_prayer_audio_key
  ON public.prayer_audio_recordings(prayer_key, is_active);

DROP TRIGGER IF EXISTS trg_prayer_audio_updated_at ON public.prayer_audio_recordings;
CREATE TRIGGER trg_prayer_audio_updated_at
  BEFORE UPDATE ON public.prayer_audio_recordings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.prayer_audio_recordings ENABLE ROW LEVEL SECURITY;

-- Restrict direct table read/write strictly to Owner & active Superadmins (hides internal storage_path/file metadata)
DROP POLICY IF EXISTS "Superadmins manage prayer audio recordings" ON public.prayer_audio_recordings;
CREATE POLICY "Superadmins manage prayer audio recordings" ON public.prayer_audio_recordings
  FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()) AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()) AND NOT public.is_user_suspended(auth.uid()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.prayer_audio_recordings TO authenticated;

-- Public playback RPC exposing ONLY safe public playback attributes (no storage_path or uploader ID)
CREATE OR REPLACE FUNCTION public.get_public_prayer_audio(p_prayer_key TEXT DEFAULT NULL)
RETURNS TABLE (
  id UUID,
  prayer_key TEXT,
  language TEXT,
  title TEXT,
  speaker_label TEXT,
  mime_type TEXT,
  duration_seconds INT,
  audio_url TEXT,
  updated_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    par.id,
    par.prayer_key,
    par.language,
    par.title,
    par.speaker_label,
    par.mime_type,
    par.duration_seconds,
    par.audio_url,
    par.updated_at
  FROM public.prayer_audio_recordings par
  WHERE par.is_active = TRUE
    AND (p_prayer_key IS NULL OR par.prayer_key = p_prayer_key)
  ORDER BY par.language ASC, par.updated_at DESC;
$$;
ALTER FUNCTION public.get_public_prayer_audio(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_public_prayer_audio(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_prayer_audio(TEXT) TO anon, authenticated;

COMMIT;
