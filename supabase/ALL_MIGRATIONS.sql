-- ============================================================================
-- LYRICALCHURCH — CONSOLIDATED MIGRATION SCRIPT (001 through 009)
-- Run in Supabase Dashboard -> SQL Editor (for fresh/empty database)
-- ============================================================================

-- >>> SOURCE: 001_initial_schema.sql
-- LyricalChurch Initial Relational Schema
-- Covers users/profiles, songs, lyrics, chords, workspaces, ministries,
-- presentations, slides, elements, templates, collections, sharing,
-- real-time collaboration, comments, activity logs, media assets, fonts, notifications.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper function for updated_at timestamps
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 1. PROFILES (1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT DEFAULT '',
  display_name TEXT DEFAULT '',
  avatar_url TEXT DEFAULT '',
  church_name TEXT DEFAULT '',
  role_title TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  preferred_theme TEXT NOT NULL DEFAULT 'dark' CHECK (preferred_theme IN ('dark', 'light', 'system')),
  preferred_language TEXT NOT NULL DEFAULT 'English',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Auto-create profile when a user signs up
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, display_name, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.raw_user_meta_data->>'display_name', NEW.raw_user_meta_data->>'full_name', split_part(COALESCE(NEW.email, 'Member'), '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'avatar_url', '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 2. SONG CATEGORIES & ARTISTS
CREATE TABLE IF NOT EXISTS public.song_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.song_artists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  bio TEXT DEFAULT '',
  website_url TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. WORKSPACES & MINISTRIES (declared before songs so songs can optionally reference workspace_id)
CREATE TABLE IF NOT EXISTS public.workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  description TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  church_name TEXT DEFAULT '',
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspaces_owner ON public.workspaces(owner_id);

DROP TRIGGER IF EXISTS trg_workspaces_updated_at ON public.workspaces;
CREATE TRIGGER trg_workspaces_updated_at BEFORE UPDATE ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON public.workspace_members(user_id);

-- Auto-insert workspace owner as member
CREATE OR REPLACE FUNCTION public.handle_new_workspace()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (NEW.id, NEW.owner_id, 'owner')
  ON CONFLICT (workspace_id, user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_workspace_created ON public.workspaces;
CREATE TRIGGER on_workspace_created
  AFTER INSERT ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_workspace();

CREATE TABLE IF NOT EXISTS public.ministries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  ministry_type TEXT NOT NULL DEFAULT 'custom' CHECK (
    ministry_type IN (
      'song', 'dance', 'media', 'music', 'youth',
      'prayer_adoration', 'liturgy_service', 'event_management', 'custom'
    )
  ),
  description TEXT DEFAULT '',
  icon TEXT DEFAULT 'sparkles',
  color TEXT DEFAULT '#7041A5',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, slug)
);

DROP TRIGGER IF EXISTS trg_ministries_updated_at ON public.ministries;
CREATE TRIGGER trg_ministries_updated_at BEFORE UPDATE ON public.ministries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.ministry_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ministry_id UUID NOT NULL REFERENCES public.ministries(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('lead', 'editor', 'member', 'viewer')),
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (ministry_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.workspace_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  ministry_id UUID REFERENCES public.ministries(id) ON DELETE SET NULL,
  parent_folder_id UUID REFERENCES public.workspace_folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_workspace_folders_updated_at ON public.workspace_folders;
CREATE TRIGGER trg_workspace_folders_updated_at BEFORE UPDATE ON public.workspace_folders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. SONGS, LYRICS, SECTIONS, CHORDS, FAVOURITES
CREATE TABLE IF NOT EXISTS public.songs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  artist_id UUID REFERENCES public.song_artists(id) ON DELETE SET NULL,
  artist_name TEXT NOT NULL,
  worship_band TEXT DEFAULT '',
  original_key TEXT DEFAULT 'C',
  tempo_bpm INT CHECK (tempo_bpm IS NULL OR (tempo_bpm > 20 AND tempo_bpm < 300)),
  time_signature TEXT DEFAULT '4/4',
  language TEXT NOT NULL DEFAULT 'English',
  category_id UUID REFERENCES public.song_categories(id) ON DELETE SET NULL,
  category_name TEXT DEFAULT 'Contemporary Worship',
  mood_tags TEXT[] NOT NULL DEFAULT '{}',
  occasion_tags TEXT[] NOT NULL DEFAULT '{}',
  bible_references TEXT DEFAULT '',
  description TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  youtube_url TEXT DEFAULT '',
  youtube_videos JSONB NOT NULL DEFAULT '[]'::jsonb,
  credits TEXT DEFAULT '',
  copyright_info TEXT DEFAULT '',
  license_type TEXT DEFAULT 'User Contributed / CCLI',
  is_public_domain BOOLEAN NOT NULL DEFAULT FALSE,
  has_lyrics BOOLEAN NOT NULL DEFAULT FALSE,
  has_chords BOOLEAN NOT NULL DEFAULT FALSE,
  has_presentation BOOLEAN NOT NULL DEFAULT FALSE,
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  popularity_score INT NOT NULL DEFAULT 0,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_songs_language ON public.songs(language);
CREATE INDEX IF NOT EXISTS idx_songs_category ON public.songs(category_name);
CREATE INDEX IF NOT EXISTS idx_songs_popularity ON public.songs(popularity_score DESC);
CREATE INDEX IF NOT EXISTS idx_songs_created ON public.songs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_songs_workspace ON public.songs(workspace_id);

DROP TRIGGER IF EXISTS trg_songs_updated_at ON public.songs;
CREATE TRIGGER trg_songs_updated_at BEFORE UPDATE ON public.songs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.lyrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  language TEXT NOT NULL DEFAULT 'English',
  version_name TEXT NOT NULL DEFAULT 'Standard',
  notes TEXT DEFAULT '',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lyrics_song ON public.lyrics(song_id);

DROP TRIGGER IF EXISTS trg_lyrics_updated_at ON public.lyrics;
CREATE TRIGGER trg_lyrics_updated_at BEFORE UPDATE ON public.lyrics
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.lyric_sections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lyrics_id UUID NOT NULL REFERENCES public.lyrics(id) ON DELETE CASCADE,
  song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  section_type TEXT NOT NULL DEFAULT 'verse' CHECK (
    section_type IN ('verse', 'chorus', 'pre_chorus', 'bridge', 'intro', 'outro', 'tag', 'ending', 'interlude')
  ),
  section_label TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  content TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lyric_sections_lyrics ON public.lyric_sections(lyrics_id, sort_order);

DROP TRIGGER IF EXISTS trg_lyric_sections_updated_at ON public.lyric_sections;
CREATE TRIGGER trg_lyric_sections_updated_at BEFORE UPDATE ON public.lyric_sections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.chords (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  lyric_section_id UUID REFERENCES public.lyric_sections(id) ON DELETE CASCADE,
  musical_key TEXT NOT NULL DEFAULT 'C',
  chord_pro_text TEXT NOT NULL DEFAULT '',
  chord_positions JSONB NOT NULL DEFAULT '[]'::jsonb,
  instrument TEXT NOT NULL DEFAULT 'Guitar / Piano',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chords_song ON public.chords(song_id);

DROP TRIGGER IF EXISTS trg_chords_updated_at ON public.chords;
CREATE TRIGGER trg_chords_updated_at BEFORE UPDATE ON public.chords
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.song_favourites (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, song_id)
);

CREATE TABLE IF NOT EXISTS public.song_edit_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  suggested_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  proposed_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. MEDIA ASSETS & USER FONTS
CREATE TABLE IF NOT EXISTS public.media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  asset_type TEXT NOT NULL DEFAULT 'image' CHECK (asset_type IN ('image', 'video', 'logo', 'background', 'audio_ref')),
  category TEXT DEFAULT 'Worship',
  storage_path TEXT DEFAULT '',
  public_url TEXT NOT NULL,
  mime_type TEXT DEFAULT '',
  file_size_bytes BIGINT DEFAULT 0,
  is_builtin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_fonts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  font_family TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Sans Serif',
  scripts TEXT[] NOT NULL DEFAULT ARRAY['Latin'],
  file_format TEXT DEFAULT 'ttf' CHECK (file_format IN ('ttf', 'otf', 'woff2', 'google')),
  storage_path TEXT DEFAULT '',
  font_url TEXT DEFAULT '',
  is_favourite BOOLEAN NOT NULL DEFAULT FALSE,
  license_note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. PRESENTATIONS, SLIDES, ELEMENTS, VERSIONS
CREATE TABLE IF NOT EXISTS public.presentations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  ministry_id UUID REFERENCES public.ministries(id) ON DELETE SET NULL,
  folder_id UUID REFERENCES public.workspace_folders(id) ON DELETE SET NULL,
  song_id UUID REFERENCES public.songs(id) ON DELETE SET NULL,
  aspect_ratio TEXT NOT NULL DEFAULT '16:9' CHECK (
    aspect_ratio IN ('16:9', '4:3', '1:1', '9:16', '3:2', 'a4_landscape', 'a4_portrait', 'custom')
  ),
  canvas_width INT NOT NULL DEFAULT 1920,
  canvas_height INT NOT NULL DEFAULT 1080,
  dimension_unit TEXT NOT NULL DEFAULT 'px' CHECK (dimension_unit IN ('px', 'mm', 'in')),
  default_transition JSONB NOT NULL DEFAULT '{"type":"crossfade","duration":0.5,"easing":"ease-in-out"}'::jsonb,
  header_footer_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  theme_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  thumbnail_url TEXT DEFAULT '',
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  is_favourite BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_presentations_workspace ON public.presentations(workspace_id);
CREATE INDEX IF NOT EXISTS idx_presentations_creator ON public.presentations(created_by);

DROP TRIGGER IF EXISTS trg_presentations_updated_at ON public.presentations;
CREATE TRIGGER trg_presentations_updated_at BEFORE UPDATE ON public.presentations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.presentation_slides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  presentation_id UUID NOT NULL REFERENCES public.presentations(id) ON DELETE CASCADE,
  group_name TEXT DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0,
  label TEXT DEFAULT '',
  background_config JSONB NOT NULL DEFAULT '{"type":"gradient","value":"linear-gradient(135deg,#101014 0%,#26183b 100%)","opacity":1,"blur":0,"brightness":100,"contrast":100,"saturation":100}'::jsonb,
  transition_config JSONB NOT NULL DEFAULT '{"type":"inherit","duration":0.5,"delay":0,"easing":"ease-in-out"}'::jsonb,
  speaker_notes TEXT DEFAULT '',
  duration_seconds INT DEFAULT 6,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_slides_presentation ON public.presentation_slides(presentation_id, sort_order);

DROP TRIGGER IF EXISTS trg_presentation_slides_updated_at ON public.presentation_slides;
CREATE TRIGGER trg_presentation_slides_updated_at BEFORE UPDATE ON public.presentation_slides
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.slide_elements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slide_id UUID NOT NULL REFERENCES public.presentation_slides(id) ON DELETE CASCADE,
  element_type TEXT NOT NULL DEFAULT 'text' CHECK (element_type IN ('text', 'image', 'shape', 'metadata_tag')),
  layer_name TEXT DEFAULT 'Layer',
  z_index INT NOT NULL DEFAULT 1,
  x NUMERIC NOT NULL DEFAULT 160,
  y NUMERIC NOT NULL DEFAULT 300,
  width NUMERIC NOT NULL DEFAULT 1600,
  height NUMERIC NOT NULL DEFAULT 480,
  rotation NUMERIC NOT NULL DEFAULT 0,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  content TEXT NOT NULL DEFAULT '',
  style_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  animation_config JSONB NOT NULL DEFAULT '{"type":"fade_in","duration":0.4,"delay":0,"easing":"ease-out","order":1}'::jsonb,
  metadata_binding TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_elements_slide ON public.slide_elements(slide_id, z_index);

DROP TRIGGER IF EXISTS trg_slide_elements_updated_at ON public.slide_elements;
CREATE TRIGGER trg_slide_elements_updated_at BEFORE UPDATE ON public.slide_elements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.presentation_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  presentation_id UUID NOT NULL REFERENCES public.presentations(id) ON DELETE CASCADE,
  media_asset_id UUID NOT NULL REFERENCES public.media_assets(id) ON DELETE CASCADE,
  role TEXT DEFAULT 'background',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.presentation_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  presentation_id UUID NOT NULL REFERENCES public.presentations(id) ON DELETE CASCADE,
  version_number INT NOT NULL,
  label TEXT DEFAULT '',
  snapshot JSONB NOT NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. TEMPLATES & COLLECTIONS
CREATE TABLE IF NOT EXISTS public.templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Sunday Worship',
  preview_url TEXT DEFAULT '',
  slide_count INT NOT NULL DEFAULT 1,
  tags TEXT[] NOT NULL DEFAULT '{}',
  included_song_ids UUID[] NOT NULL DEFAULT '{}',
  template_type TEXT NOT NULL DEFAULT 'presentation' CHECK (
    template_type IN ('presentation', 'slide_layout', 'collection', 'setlist', 'workspace', 'event')
  ),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_presentation_id UUID REFERENCES public.presentations(id) ON DELETE SET NULL,
  creator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  use_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_templates_updated_at ON public.templates;
CREATE TRIGGER trg_templates_updated_at BEFORE UPDATE ON public.templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.template_favourites (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  template_id UUID NOT NULL REFERENCES public.templates(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, template_id)
);

CREATE TABLE IF NOT EXISTS public.template_copies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id UUID NOT NULL REFERENCES public.templates(id) ON DELETE CASCADE,
  copied_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  target_workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  created_presentation_id UUID REFERENCES public.presentations(id) ON DELETE SET NULL,
  created_collection_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  occasion TEXT NOT NULL DEFAULT 'Sunday Worship',
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  ministry_id UUID REFERENCES public.ministries(id) ON DELETE SET NULL,
  folder_id UUID REFERENCES public.workspace_folders(id) ON DELETE SET NULL,
  event_date DATE,
  cover_url TEXT DEFAULT '',
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_collections_updated_at ON public.collections;
CREATE TRIGGER trg_collections_updated_at BEFORE UPDATE ON public.collections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.collection_songs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id UUID NOT NULL REFERENCES public.collections(id) ON DELETE CASCADE,
  song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  sort_order INT NOT NULL DEFAULT 0,
  chosen_key TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  presentation_id UUID REFERENCES public.presentations(id) ON DELETE SET NULL,
  added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. SHARING, INVITATIONS, COLLABORATION, COMMENTS, LOGS, NOTIFICATIONS
CREATE TABLE IF NOT EXISTS public.shared_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(18), 'hex'),
  resource_type TEXT NOT NULL CHECK (
    resource_type IN ('song', 'lyrics', 'chords', 'presentation', 'template', 'collection', 'workspace_resource')
  ),
  resource_id UUID NOT NULL,
  permission TEXT NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'download', 'duplicate', 'edit')),
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  access_count INT NOT NULL DEFAULT 0,
  last_accessed_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shared_links_token ON public.shared_links(token);

DROP TRIGGER IF EXISTS trg_shared_links_updated_at ON public.shared_links;
CREATE TRIGGER trg_shared_links_updated_at BEFORE UPDATE ON public.shared_links
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  presentation_id UUID REFERENCES public.presentations(id) ON DELETE CASCADE,
  invited_email TEXT DEFAULT '',
  token TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(18), 'hex'),
  role TEXT NOT NULL DEFAULT 'edit' CHECK (role IN ('view', 'edit', 'manage')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'declined')),
  invited_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  accepted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_invitations_updated_at ON public.invitations;
CREATE TRIGGER trg_invitations_updated_at BEFORE UPDATE ON public.invitations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.collaboration_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_type TEXT NOT NULL CHECK (resource_type IN ('presentation', 'song', 'workspace')),
  resource_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  cursor_color TEXT NOT NULL DEFAULT '#8B5CF6',
  active_slide_id UUID REFERENCES public.presentation_slides(id) ON DELETE SET NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (resource_type, resource_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_type TEXT NOT NULL CHECK (resource_type IN ('presentation', 'song', 'collection', 'workspace')),
  resource_id UUID NOT NULL,
  slide_id UUID REFERENCES public.presentation_slides(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
  parent_comment_id UUID REFERENCES public.comments(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_comments_updated_at ON public.comments;
CREATE TRIGGER trg_comments_updated_at BEFORE UPDATE ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id UUID,
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_workspace ON public.activity_logs(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT DEFAULT '',
  link_url TEXT DEFAULT '',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, is_read, created_at DESC);


-- >>> SOURCE: 002_rls_policies.sql
-- LyricalChurch Row Level Security (RLS) Policies & Helper Functions
-- Uses SECURITY DEFINER helpers to prevent recursive RLS checks on workspace_members.

CREATE OR REPLACE FUNCTION public.is_workspace_member(ws_id UUID, allowed_roles TEXT[] DEFAULT ARRAY['owner','admin','editor','viewer'])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members wm
    WHERE wm.workspace_id = ws_id
      AND wm.user_id = auth.uid()
      AND wm.role = ANY(allowed_roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_presentation(pres_id UUID, require_edit BOOLEAN DEFAULT FALSE)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.presentations p
    WHERE p.id = pres_id
      AND (
        p.created_by = auth.uid()
        OR (NOT require_edit AND p.is_public = TRUE)
        OR (
          p.workspace_id IS NOT NULL
          AND public.is_workspace_member(
            p.workspace_id,
            CASE WHEN require_edit THEN ARRAY['owner','admin','editor'] ELSE ARRAY['owner','admin','editor','viewer'] END
          )
        )
        OR EXISTS (
          SELECT 1 FROM public.invitations inv
          WHERE inv.presentation_id = p.id
            AND inv.accepted_by = auth.uid()
            AND inv.status = 'accepted'
            AND (NOT require_edit OR inv.role IN ('edit', 'manage'))
        )
      )
  );
$$;

-- Enable RLS on all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_artists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lyrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lyric_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chords ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_edit_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ministries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ministry_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_fonts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentation_slides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slide_elements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentation_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentation_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.template_favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.template_copies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collaboration_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- PROFILES
DROP POLICY IF EXISTS "Public profiles are viewable or own profile" ON public.profiles;
CREATE POLICY "Public profiles are viewable or own profile" ON public.profiles FOR SELECT
  USING (is_public = TRUE OR auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

-- SONG CATEGORIES & ARTISTS (Public read, authenticated create)
DROP POLICY IF EXISTS "Anyone can view song categories" ON public.song_categories;
CREATE POLICY "Anyone can view song categories" ON public.song_categories FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Anyone can view song artists" ON public.song_artists;
CREATE POLICY "Anyone can view song artists" ON public.song_artists FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Authenticated users can add song artists" ON public.song_artists;
CREATE POLICY "Authenticated users can add song artists" ON public.song_artists FOR INSERT
  TO authenticated WITH CHECK (TRUE);

-- SONGS
DROP POLICY IF EXISTS "Public or workspace songs are viewable" ON public.songs;
CREATE POLICY "Public or workspace songs are viewable" ON public.songs FOR SELECT
  USING (
    is_public = TRUE
    OR created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Authenticated users can create songs" ON public.songs;
CREATE POLICY "Authenticated users can create songs" ON public.songs FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Owners or workspace editors can update songs" ON public.songs;
CREATE POLICY "Owners or workspace editors can update songs" ON public.songs FOR UPDATE
  TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Owners or workspace admins can delete songs" ON public.songs;
CREATE POLICY "Owners or workspace admins can delete songs" ON public.songs FOR DELETE
  TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  );

-- LYRICS, LYRIC SECTIONS, CHORDS (follow song access)
DROP POLICY IF EXISTS "View lyrics if song is accessible" ON public.lyrics;
CREATE POLICY "View lyrics if song is accessible" ON public.lyrics FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = lyrics.song_id
      AND (s.is_public = TRUE OR s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id)))
  ));

DROP POLICY IF EXISTS "Authenticated users manage lyrics on editable songs" ON public.lyrics;
CREATE POLICY "Authenticated users manage lyrics on editable songs" ON public.lyrics FOR ALL
  TO authenticated
  USING (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = lyrics.song_id
        AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = lyrics.song_id
        AND (s.created_by = auth.uid() OR s.is_public = TRUE OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
    )
  );

DROP POLICY IF EXISTS "View lyric sections if song is accessible" ON public.lyric_sections;
CREATE POLICY "View lyric sections if song is accessible" ON public.lyric_sections FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = lyric_sections.song_id
      AND (s.is_public = TRUE OR s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id)))
  ));

DROP POLICY IF EXISTS "Manage lyric sections on editable songs" ON public.lyric_sections;
CREATE POLICY "Manage lyric sections on editable songs" ON public.lyric_sections FOR ALL
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = lyric_sections.song_id
      AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = lyric_sections.song_id
      AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
  ));

DROP POLICY IF EXISTS "View chords if song is accessible" ON public.chords;
CREATE POLICY "View chords if song is accessible" ON public.chords FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = chords.song_id
      AND (s.is_public = TRUE OR s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id)))
  ));

DROP POLICY IF EXISTS "Manage chords on editable songs" ON public.chords;
CREATE POLICY "Manage chords on editable songs" ON public.chords FOR ALL
  TO authenticated
  USING (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = chords.song_id
        AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
    )
  )
  WITH CHECK (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = chords.song_id
        AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
    )
  );

-- SONG FAVOURITES & SUGGESTIONS
DROP POLICY IF EXISTS "Users manage own song favourites" ON public.song_favourites;
CREATE POLICY "Users manage own song favourites" ON public.song_favourites FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users view own suggestions or submit suggestions" ON public.song_edit_suggestions;
CREATE POLICY "Users view own suggestions or submit suggestions" ON public.song_edit_suggestions FOR SELECT
  TO authenticated
  USING (suggested_by = auth.uid());

DROP POLICY IF EXISTS "Authenticated users submit edit suggestions" ON public.song_edit_suggestions;
CREATE POLICY "Authenticated users submit edit suggestions" ON public.song_edit_suggestions FOR INSERT
  TO authenticated
  WITH CHECK (suggested_by = auth.uid());

-- WORKSPACES & MEMBERS
DROP POLICY IF EXISTS "Members view their workspaces" ON public.workspaces;
CREATE POLICY "Members view their workspaces" ON public.workspaces FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR public.is_workspace_member(id));

DROP POLICY IF EXISTS "Users create workspaces" ON public.workspaces;
CREATE POLICY "Users create workspaces" ON public.workspaces FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "Workspace owners and admins update workspace" ON public.workspaces;
CREATE POLICY "Workspace owners and admins update workspace" ON public.workspaces FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid() OR public.is_workspace_member(id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS "Workspace owners delete workspace" ON public.workspaces;
CREATE POLICY "Workspace owners delete workspace" ON public.workspaces FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

DROP POLICY IF EXISTS "Members view workspace membership" ON public.workspace_members;
CREATE POLICY "Members view workspace membership" ON public.workspace_members FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "Workspace admins manage members" ON public.workspace_members;
CREATE POLICY "Workspace admins manage members" ON public.workspace_members FOR ALL
  TO authenticated
  USING (public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  WITH CHECK (public.is_workspace_member(workspace_id, ARRAY['owner','admin']));

-- MINISTRIES, MINISTRY MEMBERS, FOLDERS
DROP POLICY IF EXISTS "Workspace members view ministries" ON public.ministries;
CREATE POLICY "Workspace members view ministries" ON public.ministries FOR SELECT
  TO authenticated
  USING (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "Workspace editors manage ministries" ON public.ministries;
CREATE POLICY "Workspace editors manage ministries" ON public.ministries FOR ALL
  TO authenticated
  USING (public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  WITH CHECK (public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']));

DROP POLICY IF EXISTS "View ministry members" ON public.ministry_members;
CREATE POLICY "View ministry members" ON public.ministry_members FOR SELECT
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.ministries m WHERE m.id = ministry_members.ministry_id AND public.is_workspace_member(m.workspace_id)
  ));

DROP POLICY IF EXISTS "Workspace admins manage ministry members" ON public.ministry_members;
CREATE POLICY "Workspace admins manage ministry members" ON public.ministry_members FOR ALL
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.ministries m WHERE m.id = ministry_members.ministry_id AND public.is_workspace_member(m.workspace_id, ARRAY['owner','admin','editor'])
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.ministries m WHERE m.id = ministry_members.ministry_id AND public.is_workspace_member(m.workspace_id, ARRAY['owner','admin','editor'])
  ));

DROP POLICY IF EXISTS "Workspace members manage folders" ON public.workspace_folders;
CREATE POLICY "Workspace members manage folders" ON public.workspace_folders FOR ALL
  TO authenticated
  USING (public.is_workspace_member(workspace_id))
  WITH CHECK (public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']));

-- MEDIA ASSETS & USER FONTS
DROP POLICY IF EXISTS "View builtin, own, or workspace media" ON public.media_assets;
CREATE POLICY "View builtin, own, or workspace media" ON public.media_assets FOR SELECT
  USING (
    is_builtin = TRUE
    OR owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Authenticated users manage own or workspace media" ON public.media_assets;
CREATE POLICY "Authenticated users manage own or workspace media" ON public.media_assets FOR ALL
  TO authenticated
  USING (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Users manage own fonts" ON public.user_fonts;
CREATE POLICY "Users manage own fonts" ON public.user_fonts FOR ALL
  TO authenticated
  USING (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id)))
  WITH CHECK (owner_id = auth.uid());

-- PRESENTATIONS, SLIDES, ELEMENTS, ASSETS, VERSIONS
DROP POLICY IF EXISTS "View accessible presentations" ON public.presentations;
CREATE POLICY "View accessible presentations" ON public.presentations FOR SELECT
  USING (public.can_access_presentation(id, FALSE));

DROP POLICY IF EXISTS "Authenticated users create presentations" ON public.presentations;
CREATE POLICY "Authenticated users create presentations" ON public.presentations FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Editors update presentations" ON public.presentations;
CREATE POLICY "Editors update presentations" ON public.presentations FOR UPDATE
  TO authenticated
  USING (public.can_access_presentation(id, TRUE));

DROP POLICY IF EXISTS "Owners delete presentations" ON public.presentations;
CREATE POLICY "Owners delete presentations" ON public.presentations FOR DELETE
  TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  );

DROP POLICY IF EXISTS "View slides of accessible presentations" ON public.presentation_slides;
CREATE POLICY "View slides of accessible presentations" ON public.presentation_slides FOR SELECT
  USING (public.can_access_presentation(presentation_id, FALSE));

DROP POLICY IF EXISTS "Edit slides of editable presentations" ON public.presentation_slides;
CREATE POLICY "Edit slides of editable presentations" ON public.presentation_slides FOR ALL
  TO authenticated
  USING (public.can_access_presentation(presentation_id, TRUE))
  WITH CHECK (public.can_access_presentation(presentation_id, TRUE));

DROP POLICY IF EXISTS "View elements of accessible slides" ON public.slide_elements;
CREATE POLICY "View elements of accessible slides" ON public.slide_elements FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = slide_elements.slide_id AND public.can_access_presentation(s.presentation_id, FALSE)
  ));

DROP POLICY IF EXISTS "Edit elements of editable slides" ON public.slide_elements;
CREATE POLICY "Edit elements of editable slides" ON public.slide_elements FOR ALL
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = slide_elements.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = slide_elements.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
  ));

DROP POLICY IF EXISTS "Manage presentation assets" ON public.presentation_assets;
CREATE POLICY "Manage presentation assets" ON public.presentation_assets FOR ALL
  TO authenticated
  USING (public.can_access_presentation(presentation_id, TRUE))
  WITH CHECK (public.can_access_presentation(presentation_id, TRUE));

DROP POLICY IF EXISTS "View presentation versions" ON public.presentation_versions;
CREATE POLICY "View presentation versions" ON public.presentation_versions FOR SELECT
  TO authenticated
  USING (public.can_access_presentation(presentation_id, FALSE));

DROP POLICY IF EXISTS "Create presentation versions" ON public.presentation_versions;
CREATE POLICY "Create presentation versions" ON public.presentation_versions FOR INSERT
  TO authenticated
  WITH CHECK (public.can_access_presentation(presentation_id, TRUE));

-- TEMPLATES, FAVOURITES, COPIES
DROP POLICY IF EXISTS "Public or own templates viewable" ON public.templates;
CREATE POLICY "Public or own templates viewable" ON public.templates FOR SELECT
  USING (is_public = TRUE OR creator_id = auth.uid());

DROP POLICY IF EXISTS "Authenticated users create templates" ON public.templates;
CREATE POLICY "Authenticated users create templates" ON public.templates FOR INSERT
  TO authenticated
  WITH CHECK (creator_id = auth.uid());

DROP POLICY IF EXISTS "Creators manage own templates" ON public.templates;
CREATE POLICY "Creators manage own templates" ON public.templates FOR UPDATE
  TO authenticated
  USING (creator_id = auth.uid());

DROP POLICY IF EXISTS "Creators delete own templates" ON public.templates;
CREATE POLICY "Creators delete own templates" ON public.templates FOR DELETE
  TO authenticated
  USING (creator_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own template favourites" ON public.template_favourites;
CREATE POLICY "Users manage own template favourites" ON public.template_favourites FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users track own template copies" ON public.template_copies;
CREATE POLICY "Users track own template copies" ON public.template_copies FOR ALL
  TO authenticated
  USING (copied_by = auth.uid())
  WITH CHECK (copied_by = auth.uid());

-- COLLECTIONS & COLLECTION SONGS
DROP POLICY IF EXISTS "Public or workspace collections viewable" ON public.collections;
CREATE POLICY "Public or workspace collections viewable" ON public.collections FOR SELECT
  USING (
    is_public = TRUE
    OR created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Authenticated users manage own or workspace collections" ON public.collections;
CREATE POLICY "Authenticated users manage own or workspace collections" ON public.collections FOR ALL
  TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    created_by = auth.uid()
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "View collection songs if collection accessible" ON public.collection_songs;
CREATE POLICY "View collection songs if collection accessible" ON public.collection_songs FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.collections c WHERE c.id = collection_songs.collection_id
      AND (c.is_public = TRUE OR c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id)))
  ));

DROP POLICY IF EXISTS "Manage collection songs if collection editable" ON public.collection_songs;
CREATE POLICY "Manage collection songs if collection editable" ON public.collection_songs FOR ALL
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.collections c WHERE c.id = collection_songs.collection_id
      AND (c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id, ARRAY['owner','admin','editor'])))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.collections c WHERE c.id = collection_songs.collection_id
      AND (c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id, ARRAY['owner','admin','editor'])))
  ));

-- SHARED LINKS & INVITATIONS
DROP POLICY IF EXISTS "Creators manage shared links" ON public.shared_links;
CREATE POLICY "Creators manage shared links" ON public.shared_links FOR ALL
  TO authenticated
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

-- RPC for resolving an active non-revoked shared link safely without listing all tokens
CREATE OR REPLACE FUNCTION public.resolve_shared_link(link_token TEXT)
RETURNS TABLE (
  id UUID,
  resource_type TEXT,
  resource_id UUID,
  permission TEXT,
  created_by UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.shared_links
  SET access_count = access_count + 1,
      last_accessed_at = NOW()
  WHERE token = link_token AND is_revoked = FALSE;

  RETURN QUERY
  SELECT sl.id, sl.resource_type, sl.resource_id, sl.permission, sl.created_by
  FROM public.shared_links sl
  WHERE sl.token = link_token AND sl.is_revoked = FALSE;
END;
$$;

DROP POLICY IF EXISTS "Inviters and invitees view invitations" ON public.invitations;
CREATE POLICY "Inviters and invitees view invitations" ON public.invitations FOR SELECT
  TO authenticated
  USING (
    invited_by = auth.uid()
    OR accepted_by = auth.uid()
    OR LOWER(invited_email) = LOWER(COALESCE((SELECT email FROM public.profiles WHERE id = auth.uid()), ''))
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  );

DROP POLICY IF EXISTS "Workspace admins or presentation owners create invitations" ON public.invitations;
CREATE POLICY "Workspace admins or presentation owners create invitations" ON public.invitations FOR INSERT
  TO authenticated
  WITH CHECK (
    invited_by = auth.uid()
    AND (
      (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
      OR (presentation_id IS NOT NULL AND public.can_access_presentation(presentation_id, TRUE))
    )
  );

DROP POLICY IF EXISTS "Inviters or invitees update invitations" ON public.invitations;
CREATE POLICY "Inviters or invitees update invitations" ON public.invitations FOR UPDATE
  TO authenticated
  USING (
    invited_by = auth.uid()
    OR LOWER(invited_email) = LOWER(COALESCE((SELECT email FROM public.profiles WHERE id = auth.uid()), ''))
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  );

-- COLLABORATION SESSIONS, COMMENTS, ACTIVITY LOGS, NOTIFICATIONS
DROP POLICY IF EXISTS "Authenticated users manage collaboration sessions on accessible resources" ON public.collaboration_sessions;
CREATE POLICY "Authenticated users manage collaboration sessions on accessible resources" ON public.collaboration_sessions FOR ALL
  TO authenticated
  USING (
    user_id = auth.uid()
    OR (resource_type = 'presentation' AND public.can_access_presentation(resource_id, FALSE))
    OR (resource_type = 'workspace' AND public.is_workspace_member(resource_id))
  )
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "View comments on accessible resources" ON public.comments;
CREATE POLICY "View comments on accessible resources" ON public.comments FOR SELECT
  TO authenticated
  USING (
    author_id = auth.uid()
    OR (resource_type = 'presentation' AND public.can_access_presentation(resource_id, FALSE))
    OR (resource_type = 'workspace' AND public.is_workspace_member(resource_id))
    OR resource_type = 'song'
  );

DROP POLICY IF EXISTS "Authenticated users post comments" ON public.comments;
CREATE POLICY "Authenticated users post comments" ON public.comments FOR INSERT
  TO authenticated
  WITH CHECK (author_id = auth.uid());

DROP POLICY IF EXISTS "Authors edit or resolve own comments" ON public.comments;
CREATE POLICY "Authors edit or resolve own comments" ON public.comments FOR UPDATE
  TO authenticated
  USING (author_id = auth.uid());

DROP POLICY IF EXISTS "Workspace members view activity logs" ON public.activity_logs;
CREATE POLICY "Workspace members view activity logs" ON public.activity_logs FOR SELECT
  TO authenticated
  USING (
    actor_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Authenticated users insert activity logs" ON public.activity_logs;
CREATE POLICY "Authenticated users insert activity logs" ON public.activity_logs FOR INSERT
  TO authenticated
  WITH CHECK (actor_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own notifications" ON public.notifications;
CREATE POLICY "Users manage own notifications" ON public.notifications FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Enable Realtime on collaborative tables (safe idempotent block)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.presentations;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.presentation_slides;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.slide_elements;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.comments;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.lyric_sections;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;


-- >>> SOURCE: 003_storage_buckets.sql
-- LyricalChurch Supabase Storage Buckets & Policies
-- Buckets: avatars (public), media-assets (private, RLS-protected), user-fonts (public read, user-scoped write)

INSERT INTO storage.buckets (id, name, public)
VALUES
  ('avatars', 'avatars', true),
  ('media-assets', 'media-assets', false),
  ('user-fonts', 'user-fonts', true)
ON CONFLICT (id) DO NOTHING;

-- Avatars policies
DROP POLICY IF EXISTS "Avatar images are publicly accessible" ON storage.objects;
CREATE POLICY "Avatar images are publicly accessible"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Users upload own avatar" ON storage.objects;
CREATE POLICY "Users upload own avatar"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Users update own avatar" ON storage.objects;
CREATE POLICY "Users update own avatar"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Users delete own avatar" ON storage.objects;
CREATE POLICY "Users delete own avatar"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

-- Media assets policies (folder structure: <user_id>/... or workspace/<workspace_id>/...)
DROP POLICY IF EXISTS "Authenticated users read own or workspace media files" ON storage.objects;
CREATE POLICY "Authenticated users read own or workspace media files"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'media-assets'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (
        CASE
          WHEN (storage.foldername(name))[1] = 'workspace'
            AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN public.is_workspace_member(((storage.foldername(name))[2])::uuid)
          ELSE FALSE
        END
      )
    )
  );

DROP POLICY IF EXISTS "Authenticated users upload own or workspace media files" ON storage.objects;
CREATE POLICY "Authenticated users upload own or workspace media files"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'media-assets'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (
        CASE
          WHEN (storage.foldername(name))[1] = 'workspace'
            AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN public.is_workspace_member(((storage.foldername(name))[2])::uuid, ARRAY['owner','admin','editor'])
          ELSE FALSE
        END
      )
    )
  );

DROP POLICY IF EXISTS "Authenticated users delete own media files" ON storage.objects;
CREATE POLICY "Authenticated users delete own media files"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'media-assets'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- User fonts policies
DROP POLICY IF EXISTS "User fonts are readable" ON storage.objects;
CREATE POLICY "User fonts are readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'user-fonts');

DROP POLICY IF EXISTS "Users upload own fonts" ON storage.objects;
CREATE POLICY "Users upload own fonts"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'user-fonts' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Users delete own fonts" ON storage.objects;
CREATE POLICY "Users delete own fonts"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'user-fonts' AND (storage.foldername(name))[1] = auth.uid()::text);


-- >>> SOURCE: 004_seed_songs.sql
-- LyricalChurch Initial Song Catalogue Seed (50 English Christian Worship Songs)
-- Strictly respects copyright: contemporary worship songs are seeded with metadata ONLY.
-- Verified 19th-century public-domain hymns include public-domain lyrics for immediate testing.

INSERT INTO public.song_categories (slug, name, description, sort_order) VALUES
  ('contemporary-worship', 'Contemporary Worship', 'Modern congregational praise and worship songs', 1),
  ('praise-celebration', 'Praise & Celebration', 'Upbeat joyful praise songs for gatherings and youth events', 2),
  ('adoration-reflection', 'Adoration & Reflection', 'Reverent, contemplative songs for prayer and Eucharistic adoration', 3),
  ('gospel-anthem', 'Gospel Anthem', 'Soulful gospel-rooted declarations of faith', 4),
  ('traditional-hymn', 'Traditional Hymn', 'Classic timeless hymns of the Christian church', 5),
  ('modern-hymn', 'Modern Hymn', 'Theologically rich contemporary hymns', 6),
  ('liturgical-mass', 'Liturgical & Mass', 'Songs suited for Holy Mass and liturgical celebrations', 7)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.songs (
  title, slug, artist_name, worship_band, original_key, tempo_bpm, time_signature,
  language, category_name, mood_tags, occasion_tags, bible_references, description,
  credits, copyright_info, license_type, is_public_domain, has_lyrics, has_chords,
  has_presentation, is_featured, is_public, popularity_score
) VALUES
  ('What a Beautiful Name', 'what-a-beautiful-name', 'Hillsong Worship', 'Hillsong Worship', 'D', 68, '4/4', 'English', 'Contemporary Worship', ARRAY['reverent','majestic'], ARRAY['Sunday Worship','Adoration','Easter'], 'Philippians 2:9-11; Hebrews 1:4', 'A declaration of the beauty, wonder, and power of the name of Jesus.', 'Ben Fielding, Brooke Ligertwood', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 99),
  ('Oceans (Where Feet May Fail)', 'oceans-where-feet-may-fail', 'Hillsong UNITED', 'Hillsong UNITED', 'D', 66, '4/4', 'English', 'Adoration & Reflection', ARRAY['reflective','trusting'], ARRAY['Adoration','Prayer Meeting','Retreat'], 'Matthew 14:22-33', 'A prayer of trust when stepping out in faith beyond what is comfortable.', 'Matt Crocker, Joel Houston, Salomon Ligthelm', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 98),
  ('Cornerstone', 'cornerstone', 'Hillsong Worship', 'Hillsong Worship', 'C', 71, '4/4', 'English', 'Modern Hymn', ARRAY['steadfast','hopeful'], ARRAY['Sunday Worship','Holy Mass','Funeral'], 'Ephesians 2:20; 1 Peter 2:6', 'Built upon the classic hymn My Hope Is Built on Nothing Less, anchoring faith in Christ.', 'Edward Mote, Eric Liljero, Jonas Myrin, Reuben Morgan', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 94),
  ('Mighty to Save', 'mighty-to-save', 'Hillsong Worship', 'Hillsong Worship', 'A', 74, '4/4', 'English', 'Contemporary Worship', ARRAY['victorious','hopeful'], ARRAY['Sunday Worship','Praise and Worship','Youth Gathering'], 'Zephaniah 3:17', 'An anthem proclaiming God''s compassion and power to save.', 'Ben Fielding, Reuben Morgan', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('Who You Say I Am', 'who-you-say-i-am', 'Hillsong Worship', 'Hillsong Worship', 'G', 86, '6/8', 'English', 'Contemporary Worship', ARRAY['joyful','identity'], ARRAY['Sunday Worship','Youth Retreat','Youth Gathering'], 'John 8:36; 1 John 3:1', 'Celebrating our identity as children of God set free in Christ.', 'Ben Fielding, Reuben Morgan', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 92),
  ('King of Kings', 'king-of-kings', 'Hillsong Worship', 'Hillsong Worship', 'D', 68, '4/4', 'English', 'Modern Hymn', ARRAY['triumphant','narrative'], ARRAY['Easter','Good Friday','Sunday Worship','Christmas'], '1 Timothy 6:15; Luke 2', 'Recounts the Gospel narrative from creation and incarnation to resurrection.', 'Brooke Ligertwood, Scott Ligertwood, Jason Ingram', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 96),
  ('Goodness of God', 'goodness-of-god', 'Bethel Music', 'Bethel Music / Jenn Johnson', 'Ab', 63, '4/4', 'English', 'Contemporary Worship', ARRAY['grateful','warm'], ARRAY['Sunday Worship','Adoration','Wedding','Evening Worship'], 'Psalm 23:6; Psalm 107:1', 'A testimony of God''s faithfulness throughout every season of life.', 'Jenn Johnson, Ed Cash, Jason Ingram, Ben Fielding, Brian Johnson', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 99),
  ('No Longer Slaves', 'no-longer-slaves', 'Bethel Music', 'Bethel Music / Jonathan & Melissa Helser', 'Bb', 74, '4/4', 'English', 'Contemporary Worship', ARRAY['freedom','courageous'], ARRAY['Praise and Worship','Retreat','Youth Retreat','Healing Service'], 'Romans 8:15; Exodus 14', 'Proclaiming freedom from fear as beloved sons and daughters of God.', 'Jonathan David Helser, Melissa Helser, Brian Johnson, Joel Case', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 93),
  ('The Blessing', 'the-blessing', 'Kari Jobe / Cody Carnes', 'Elevation Worship', 'B', 70, '4/4', 'English', 'Adoration & Reflection', ARRAY['peaceful','blessing'], ARRAY['Sunday Worship','Wedding','Healing Service','Night Prayer'], 'Numbers 6:24-26', 'Musical setting of the Aaronic blessing over families and generations.', 'Chris Brown, Cody Carnes, Kari Jobe, Steven Furtick', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 97),
  ('Way Maker', 'way-maker', 'Sinach', 'Sinach', 'E', 68, '4/4', 'English', 'Gospel Anthem', ARRAY['faithful','miracle'], ARRAY['Sunday Worship','Healing Service','Prayer Meeting','Adoration'], 'Isaiah 43:16; John 14:6', 'Declaring God as miracle worker, promise keeper, and light in the darkness.', 'Osinachi Kalu Okoro Egbu (Sinach)', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 98),
  ('10,000 Reasons (Bless the Lord)', '10000-reasons', 'Matt Redman', 'Matt Redman', 'G', 73, '4/4', 'English', 'Contemporary Worship', ARRAY['grateful','peaceful'], ARRAY['Sunday Worship','Holy Mass','Evening Worship'], 'Psalm 103:1-5', 'Calling on the soul to bless the Lord through every morning and evening.', 'Jonas Myrin, Matt Redman', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 97),
  ('Blessed Be Your Name', 'blessed-be-your-name', 'Matt Redman', 'Matt Redman', 'B', 116, '4/4', 'English', 'Praise & Celebration', ARRAY['steadfast','upbeat'], ARRAY['Praise and Worship','Youth Gathering','Outdoor Worship'], 'Job 1:21', 'Praising God in times of abundance as well as in seasons of trial.', 'Beth Redman, Matt Redman', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Here I Am to Worship', 'here-i-am-to-worship', 'Tim Hughes', 'Tim Hughes', 'E', 72, '4/4', 'English', 'Adoration & Reflection', ARRAY['humble','adoration'], ARRAY['Adoration','Eucharistic Celebration','Christmas','Prayer Meeting'], 'John 8:12; Philippians 2:6-11', 'Simple, timeless invitation to bow down before the Light of the World.', 'Tim Hughes', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 91),
  ('How Great Is Our God', 'how-great-is-our-god', 'Chris Tomlin', 'Chris Tomlin', 'C', 78, '4/4', 'English', 'Contemporary Worship', ARRAY['majestic','awe'], ARRAY['Sunday Worship','Praise and Worship','Outdoor Worship'], 'Psalm 104:1-2; Revelation 5', 'Exalting the splendor and eternal majesty of the Triune God.', 'Chris Tomlin, Ed Cash, Jesse Reeves', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 95),
  ('Good Good Father', 'good-good-father', 'Chris Tomlin', 'Chris Tomlin', 'A', 48, '6/8', 'English', 'Adoration & Reflection', ARRAY['tender','intimate'], ARRAY['Adoration','Chill Worship','Prayer Meeting'], 'Matthew 7:11; Psalm 68:5', 'Reflecting on the loving fatherhood of God.', 'Anthony Brown, Pat Barrett', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 91),
  ('Amazing Grace (My Chains Are Gone)', 'amazing-grace-my-chains-are-gone', 'Chris Tomlin', 'Chris Tomlin', 'F', 68, '4/4', 'English', 'Modern Hymn', ARRAY['grace','redemption'], ARRAY['Sunday Worship','Easter','Good Friday','Funeral'], 'Ephesians 2:8-9', 'Traditional hymn paired with a modern chorus of freedom and mercy.', 'John Newton, Chris Tomlin, Louie Giglio', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('Our God', 'our-god', 'Chris Tomlin', 'Chris Tomlin', 'B', 105, '4/4', 'English', 'Praise & Celebration', ARRAY['bold','energetic'], ARRAY['Youth Retreat','Youth Gathering','Praise and Worship'], 'Romans 8:31', 'Bold proclamation that our God is greater and stronger than anything we face.', 'Chris Tomlin, Jesse Reeves, Jonas Myrin, Matt Redman', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('In Christ Alone', 'in-christ-alone', 'Keith Getty / Stuart Townend', 'Getty Music', 'Eb', 68, '3/4', 'English', 'Modern Hymn', ARRAY['theological','reverent'], ARRAY['Sunday Worship','Easter','Good Friday','Holy Mass'], 'Acts 4:12; 1 Corinthians 15', 'A sweeping modern hymn tracing Christ''s life, cross, resurrection, and return.', 'Keith Getty, Stuart Townend', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 94),
  ('How Deep the Father''s Love for Us', 'how-deep-the-fathers-love-for-us', 'Stuart Townend', 'Stuart Townend', 'F', 64, '4/4', 'English', 'Modern Hymn', ARRAY['contemplative','sacrificial'], ARRAY['Good Friday','Passion Service','Adoration','Eucharistic Celebration'], '1 John 3:1; Romans 5:8', 'Meditating on the Father''s immeasurable love displayed at Calvary.', 'Stuart Townend', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Build My Life', 'build-my-life', 'Pat Barrett', 'Housefires / Pat Barrett', 'G', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['devoted','surrender'], ARRAY['Sunday Worship','Adoration','Retreat','Evening Worship'], 'Matthew 7:24; Psalm 27:4', 'Rooting one''s whole life upon the unshakeable love of Jesus.', 'Brett Younker, Karl Martin, Kirby Kaple, Matt Redman, Pat Barrett', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 95),
  ('Living Hope', 'living-hope', 'Phil Wickham', 'Phil Wickham', 'Eb', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['resurrection','joyful'], ARRAY['Easter','Sunday Worship','Praise and Worship'], '1 Peter 1:3', 'Celebrating the cross and empty tomb that brought a living hope.', 'Brian Johnson, Phil Wickham', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 95),
  ('This Is Amazing Grace', 'this-is-amazing-grace', 'Phil Wickham', 'Phil Wickham', 'Bb', 98, '4/4', 'English', 'Praise & Celebration', ARRAY['joyful','energetic'], ARRAY['Praise and Worship','Youth Gathering','Easter'], 'Ephesians 1:7; Revelation 5:12', 'High-energy song of praise to the King of Glory.', 'Jeremy Riddle, Josh Farro, Phil Wickham', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 91),
  ('Battle Belongs', 'battle-belongs', 'Phil Wickham', 'Phil Wickham', 'Db', 81, '4/4', 'English', 'Contemporary Worship', ARRAY['courageous','victorious'], ARRAY['Prayer Meeting','Youth Retreat','Praise and Worship'], '2 Chronicles 20:15', 'Facing trials with worship knowing the battle belongs to the Lord.', 'Brian Johnson, Phil Wickham', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 92),
  ('Gratitude', 'gratitude', 'Brandon Lake', 'Brandon Lake', 'B', 78, '6/8', 'English', 'Adoration & Reflection', ARRAY['passionate','thankful'], ARRAY['Sunday Worship','Adoration','Evening Worship'], 'Psalm 100:4; 1 Thessalonians 5:18', 'Offering a simple hallelujah as an act of heartfelt gratitude.', 'Brandon Lake, Benjamin Hastings, Dante Bowe', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 96),
  ('I Speak Jesus', 'i-speak-jesus', 'Charity Gayle', 'Charity Gayle', 'E', 74, '4/4', 'English', 'Gospel Anthem', ARRAY['healing','prayerful'], ARRAY['Healing Service','Prayer Meeting','Adoration'], 'Acts 4:12; Philippians 2:9', 'Speaking the name of Jesus over families, fear, and brokenness.', 'Abby Benton, Carlene Prince, Dustin Smith, Jesse Reeves, Kristen Dutton, Raina Pratt', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 94),
  ('Firm Foundation (He Won''t)', 'firm-foundation-he-wont', 'Cody Carnes', 'Cody Carnes / Maverick City', 'Bb', 75, '6/8', 'English', 'Gospel Anthem', ARRAY['steadfast','hopeful'], ARRAY['Sunday Worship','Prayer Meeting','Retreat'], 'Matthew 7:24-25', 'Confidence that Christ remains an unfailing foundation through every storm.', 'Austin Davis, Chandler Moore, Cody Carnes', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 93),
  ('Christ Be Magnified', 'christ-be-magnified', 'Cody Carnes', 'Cody Carnes', 'A', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['exalting','devoted'], ARRAY['Sunday Worship','Adoration','Retreat'], 'Philippians 1:20', 'A prayer that Christ be magnified in every circumstance.', 'Cody Carnes, Cory Asbury, Ethan Hulse', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 87),
  ('Raise a Hallelujah', 'raise-a-hallelujah', 'Bethel Music', 'Bethel Music / Jonathan & Melissa Helser', 'Db', 82, '4/4', 'English', 'Praise & Celebration', ARRAY['bold','triumphant'], ARRAY['Praise and Worship','Youth Retreat','Youth Gathering'], 'Psalm 23:5; 2 Chronicles 20:22', 'Singing praise as an act of faith in the presence of adversity.', 'Jake Stevens, Jonathan David Helser, Melissa Helser, Molly Skaggs', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 91),
  ('Reckless Love', 'reckless-love', 'Cory Asbury', 'Cory Asbury', 'Gb', 56, '6/8', 'English', 'Contemporary Worship', ARRAY['compassionate','emotive'], ARRAY['Retreat','Youth Retreat','Adoration'], 'Luke 15:4-7', 'Marveling at the pursuing love of God for the lost.', 'Caleb Culver, Cory Asbury, Ran Jackson', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('King of My Heart', 'king-of-my-heart', 'Bethel Music', 'Bethel Music / John Mark & Sarah McMillan', 'A', 68, '4/4', 'English', 'Adoration & Reflection', ARRAY['intimate','chill'], ARRAY['Chill Worship','Adoration','Evening Worship','Night Prayer'], 'Psalm 73:26', 'Affirming that God is good and faithful as King of our hearts.', 'John Mark McMillan, Sarah McMillan', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Holy Spirit', 'holy-spirit-torwalt', 'Bryan and Katie Torwalt', 'Jesus Culture', 'D', 72, '4/4', 'English', 'Adoration & Reflection', ARRAY['welcoming','peaceful'], ARRAY['Adoration','Prayer Meeting','Retreat','Night Prayer'], 'John 14:26; Acts 2', 'Welcoming the presence of the Holy Spirit in worship.', 'Bryan Torwalt, Katie Torwalt', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('Great Are You Lord', 'great-are-you-lord', 'All Sons & Daughters', 'All Sons & Daughters', 'G', 48, '6/8', 'English', 'Adoration & Reflection', ARRAY['breath','reverent'], ARRAY['Adoration','Eucharistic Celebration','Chill Worship'], 'Psalm 145:3; Genesis 2:7', 'Giving back to God the very breath He placed within us.', 'David Leonard, Jason Ingram, Leslie Jordan', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 92),
  ('Forever', 'forever-kari-jobe', 'Kari Jobe', 'Kari Jobe', 'G', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['resurrection','majestic'], ARRAY['Easter','Good Friday','Sunday Worship'], '1 Corinthians 15:55; Revelation 5', 'Celebrating the victory of Christ from the cross to the empty grave.', 'Brian Johnson, Christa Black Gifford, Gabriel Wilson, Jenn Johnson, Joel Taylor, Kari Jobe', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('The Stand', 'the-stand', 'Hillsong UNITED', 'Hillsong UNITED', 'A', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['surrender','crescendo'], ARRAY['Youth Retreat','Retreat','Evening Worship'], 'Ephesians 6:13; Romans 12:1', 'Surrendering heart and soul in response to Christ''s sacrifice.', 'Joel Houston', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 87),
  ('From the Inside Out', 'from-the-inside-out', 'Hillsong UNITED', 'Hillsong UNITED', 'C', 67, '6/8', 'English', 'Adoration & Reflection', ARRAY['humble','surrender'], ARRAY['Retreat','Prayer Meeting','Adoration'], 'Psalm 51:10', 'A prayer for renewal and devotion from the inside out.', 'Joel Houston', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 85),
  ('Hosanna', 'hosanna-hillsong', 'Hillsong UNITED', 'Hillsong UNITED', 'E', 76, '4/4', 'English', 'Contemporary Worship', ARRAY['passionate','expectant'], ARRAY['Sunday Worship','Passion Service','Youth Gathering'], 'Matthew 21:9; Psalm 51:10', 'Crying out Hosanna for renewal in the church and world.', 'Brooke Ligertwood', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Touch of Heaven', 'touch-of-heaven', 'Hillsong Worship', 'Hillsong Worship', 'F', 68, '4/4', 'English', 'Adoration & Reflection', ARRAY['intimate','chill'], ARRAY['Chill Worship','Adoration','Night Prayer'], 'Psalm 63:1-3', 'Longing for the presence of God above everything else.', 'Aodhan King, Hannah Hobbs, Michael Fatkin', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 84),
  ('Yet Not I But Through Christ in Me', 'yet-not-i-but-through-christ-in-me', 'CityAlight', 'CityAlight', 'C', 74, '4/4', 'English', 'Modern Hymn', ARRAY['hopeful','christ-centered'], ARRAY['Sunday Worship','Holy Mass','Funeral'], 'Galatians 2:20', 'A deeply encouraging modern hymn centered on Christ''s indwelling grace.', 'Jonny Robinson, Michael Farren, Rich Thompson', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 93),
  ('Only a Holy God', 'only-a-holy-god', 'CityAlight', 'CityAlight', 'D', 62, '6/8', 'English', 'Modern Hymn', ARRAY['holy','reverent'], ARRAY['Adoration','Sunday Worship','Holy Mass'], 'Isaiah 6:3; Revelation 15:4', 'Meditating on the unmatched holiness and mercy of God.', 'Dustin Smith, Jonny Robinson, Michael Farren, Rich Thompson', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('Ancient of Days', 'ancient-of-days-cityalight', 'CityAlight', 'CityAlight', 'C', 78, '3/4', 'English', 'Modern Hymn', ARRAY['steadfast','majestic'], ARRAY['Sunday Worship','Holy Mass','Adoration'], 'Daniel 7:9; Psalm 90:2', 'Rejoicing that the Ancient of Days remains sovereign over all nations.', 'Jesse Reeves, Jonny Robinson, Michael Farren, Rich Thompson', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 86),
  ('Is He Worthy?', 'is-he-worthy', 'Chris Tomlin', 'Andrew Peterson / Chris Tomlin', 'A', 70, '6/8', 'English', 'Liturgical & Mass', ARRAY['call-and-response','reverent'], ARRAY['Good Friday','Easter','Eucharistic Celebration','Holy Mass'], 'Revelation 5:1-14', 'Call-and-response liturgical worship declaring the Lamb worthy.', 'Andrew Peterson, Ben Shive', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 87),
  ('At the Cross (Love Ran Red)', 'at-the-cross-love-ran-red', 'Chris Tomlin', 'Chris Tomlin', 'A', 73, '4/4', 'English', 'Contemporary Worship', ARRAY['cross','merciful'], ARRAY['Good Friday','Passion Service','Sunday Worship'], 'Romans 5:8; John 19:30', 'Remembering the mercy poured out at Calvary.', 'Chris Tomlin, Ed Cash, Jonas Myrin, Matt Armstrong, Matt Redman', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 86),
  ('Jesus Paid It All', 'jesus-paid-it-all-stanfill', 'Kristian Stanfill', 'Passion', 'B', 68, '4/4', 'English', 'Modern Hymn', ARRAY['redemption','cross'], ARRAY['Good Friday','Easter','Passion Service'], 'Isaiah 1:18; Colossians 2:14', 'Modern arrangement of Elvina Hall''s classic hymn of redemption.', 'Alex Nifong, Elvina M. Hall, John Thomas Grape', 'Copyrighted arrangement â€” add licensed lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('I Will Follow', 'i-will-follow', 'Chris Tomlin', 'Chris Tomlin', 'C', 110, '4/4', 'English', 'Praise & Celebration', ARRAY['upbeat','discipleship'], ARRAY['Youth Gathering','Praise and Worship','Outdoor Worship'], 'Luke 9:23', 'Upbeat commitment to follow Jesus wherever He leads.', 'Chris Tomlin, Jason Ingram, Reuben Morgan', 'Copyrighted â€” add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 82),
  ('Be Thou My Vision', 'be-thou-my-vision', 'Traditional Hymn', 'Traditional Irish Hymn', 'Eb', 72, '3/4', 'English', 'Traditional Hymn', ARRAY['ancient','devotional'], ARRAY['Holy Mass','Adoration','Wedding','Night Prayer'], 'Psalm 27:1; Colossians 3:1-2', 'Ancient Irish prayer asking Christ to be our wisdom, shield, and treasure.', 'Ancient Irish (c. 8th century); trans. Mary E. Byrne; versified Eleanor Hull', 'Public Domain', 'Public Domain', TRUE, FALSE, TRUE, FALSE, TRUE, TRUE, 91),
  ('How Great Thou Art', 'how-great-thou-art', 'Traditional Hymn', 'Traditional Hymn', 'Bb', 70, '4/4', 'English', 'Traditional Hymn', ARRAY['majestic','creation'], ARRAY['Sunday Worship','Funeral','Outdoor Worship'], 'Psalm 8; Psalm 19:1', 'Classic hymn of awe at God''s creation, redemption, and promised return.', 'Carl Boberg (1885); English trans. Stuart K. Hine', 'Copyrighted English translation â€” add licensed lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 93),
  ('Holy, Holy, Holy (Lord God Almighty)', 'holy-holy-holy', 'Traditional Hymn', 'Traditional Hymn', 'D', 82, '4/4', 'English', 'Traditional Hymn', ARRAY['trinitarian','solemn'], ARRAY['Holy Mass','Sunday Worship','Adoration','Eucharistic Celebration'], 'Revelation 4:8; Isaiah 6:3', 'Reginald Heber''s 1826 Trinitarian morning hymn of adoration.', 'Reginald Heber (1826), John B. Dykes (1861)', 'Public Domain (1826)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 94),
  ('Great Is Thy Faithfulness', 'great-is-thy-faithfulness', 'Traditional Hymn', 'Traditional Hymn', 'D', 72, '3/4', 'English', 'Traditional Hymn', ARRAY['faithful','comforting'], ARRAY['Sunday Worship','Wedding','Funeral','Evening Worship'], 'Lamentations 3:22-23', 'Hymn celebrating God''s unchanging mercy morning by morning.', 'Thomas O. Chisholm, William M. Runyan', 'Check local copyright status before reproducing lyrics', 'CCLI / Local PD Check', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('It Is Well with My Soul', 'it-is-well-with-my-soul', 'Traditional Hymn', 'Traditional Hymn', 'C', 74, '4/4', 'English', 'Traditional Hymn', ARRAY['peaceful','steadfast'], ARRAY['Funeral','Healing Service','Sunday Worship','Night Prayer'], 'Psalm 46:1-3; Philippians 4:7', 'Horatio Spafford''s 1873 hymn of deep peace in Christ through grief and trial.', 'Horatio G. Spafford (1873), Philip P. Bliss (1876)', 'Public Domain (1873)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 92),
  ('Nothing But the Blood', 'nothing-but-the-blood', 'Traditional Hymn', 'Traditional Hymn', 'G', 92, '4/4', 'English', 'Traditional Hymn', ARRAY['atonement','joyful'], ARRAY['Good Friday','Passion Service','Sunday Worship'], 'Hebrews 9:22; 1 John 1:7', 'Robert Lowry''s 1876 hymn proclaiming cleansing and pardon in Christ''s blood.', 'Robert Lowry (1876)', 'Public Domain (1876)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, FALSE, TRUE, 86)
ON CONFLICT (slug) DO NOTHING;

-- Seed verified Public Domain lyrics for the 3 19th-century Public Domain hymns
DO $$
DECLARE
  v_song_id UUID;
  v_lyrics_id UUID;
BEGIN
  -- 1. Holy, Holy, Holy (1826)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'holy-holy-holy';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1826 Public Domain)', 'Words by Reginald Heber, 1826')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee;\nHoly, holy, holy! merciful and mighty!\nGod in three Persons, blessed Trinity!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 2, E'Holy, holy, holy! all the saints adore Thee,\nCasting down their golden crowns around the glassy sea;\nCherubim and seraphim falling down before Thee,\nWho wert, and art, and evermore shalt be.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 3, E'Holy, holy, holy! though the darkness hide Thee,\nThough the eye of sinful man Thy glory may not see;\nOnly Thou art holy; there is none beside Thee,\nPerfect in power, in love, and purity.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 4', 4, E'Holy, holy, holy! Lord God Almighty!\nAll Thy works shall praise Thy name, in earth, and sky, and sea;\nHoly, holy, holy! merciful and mighty!\nGod in three Persons, blessed Trinity!');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'D', E'[D]Holy, [Bm]holy, [A]ho-[D]ly! [G]Lord God Al-[D]mighty!\n[A]Early in the [D]morn-[Bm]ing our [E7]song shall rise to [A]Thee;\n[D]Holy, [Bm]holy, [A]ho-[D]ly! [G]merciful and [D]mighty!\n[Bm]God in three [G]Per-[D]sons, [A]blessed Trini-[D]ty!', 'Guitar / Piano');
  END IF;

  -- 2. It Is Well with My Soul (1873)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'it-is-well-with-my-soul';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1873 Public Domain)', 'Words by Horatio G. Spafford, 1873')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'When peace, like a river, attendeth my way,\nWhen sorrows like sea billows roll;\nWhatever my lot, Thou hast taught me to say,\nIt is well, it is well with my soul.'),
      (v_lyrics_id, v_song_id, 'chorus', 'Chorus', 2, E'It is well with my soul,\nIt is well, it is well with my soul.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 3, E'Though Satan should buffet, though trials should come,\nLet this blest assurance control,\nThat Christ hath regarded my helpless estate,\nAnd hath shed His own blood for my soul.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 4, E'My sinâ€”oh, the bliss of this glorious thought!â€”\nMy sin, not in part but the whole,\nIs nailed to the cross, and I bear it no more,\nPraise the Lord, praise the Lord, O my soul!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 4', 5, E'And Lord, haste the day when my faith shall be sight,\nThe clouds be rolled back as a scroll;\nThe trump shall resound, and the Lord shall descend,\nEven so, it is well with my soul.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'C', E'When [C]peace, like a river, at-[F]tendeth my [C]way,\nWhen [Am]sorrows like [D7]sea billows [G]roll;\nWhat-[C]ever my [F]lot, Thou hast [D7]taught me to [G]say,\nIt is [C]well, [F]it is [G]well with my [C]soul.\n\n[C]It is well [G]with my soul,\nIt is [F]well, it is [G]well with my [C]soul.', 'Guitar / Piano');
  END IF;

  -- 3. Nothing But the Blood (1876)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'nothing-but-the-blood';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1876 Public Domain)', 'Words by Robert Lowry, 1876')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'What can wash away my sin?\nNothing but the blood of Jesus;\nWhat can make me whole again?\nNothing but the blood of Jesus.'),
      (v_lyrics_id, v_song_id, 'chorus', 'Chorus', 2, E'Oh! precious is the flow\nThat makes me white as snow;\nNo other fount I know,\nNothing but the blood of Jesus.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 3, E'For my pardon, this I see,\nNothing but the blood of Jesus;\nFor my cleansing this my plea,\nNothing but the blood of Jesus.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 4, E'Nothing can for sin atone,\nNothing but the blood of Jesus;\nNaught of good that I have done,\nNothing but the blood of Jesus.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'G', E'[G]What can wash a-[Em]way my sin?\n[D]Nothing but the [G]blood of Jesus;\n[G]What can make me [Em]whole again?\n[D]Nothing but the [G]blood of Jesus.\n\n[G]Oh! precious is the [D]flow\nThat makes me white as [G]snow;\nNo other fount I [Em]know,\n[D]Nothing but the [G]blood of Jesus.', 'Guitar / Piano');
  END IF;
END $$;

-- Seed a few public starter templates (idempotent by title for built-in starter templates)
INSERT INTO public.templates (
  title, description, category, slide_count, tags, template_type, is_public, is_featured, payload
)
SELECT v.title, v.description, v.category, v.slide_count, v.tags, v.template_type, v.is_public, v.is_featured, v.payload
FROM (
  VALUES
  (
    'Sanctuary Deep Violet',
    'Clean 16:9 widescreen worship lyric layout with soft violet aura and crisp serif title.',
    'Sunday Worship',
    4,
    ARRAY['16:9', 'Dark', 'Violet', 'Widescreen'],
    'presentation',
    TRUE,
    TRUE,
    '{"aspectRatio":"16:9","width":1920,"height":1080,"slides":[{"label":"Title","background":{"type":"gradient","value":"radial-gradient(circle at 20% 20%, #3a1f63 0%, #101014 65%)"},"elements":[{"type":"text","content":"Holy, Holy, Holy","fontFamily":"Playfair Display","fontSize":96,"color":"#FFFFFF"},{"type":"text","content":"Revelation 4:8 â€¢ Sunday Worship","fontFamily":"Inter","fontSize":34,"color":"#C4A5FF"}]},{"label":"Verse 1","background":{"type":"gradient","value":"linear-gradient(135deg, #101014 0%, #26183b 100%)"},"elements":[{"type":"text","content":"Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee","fontFamily":"Inter","fontSize":64,"color":"#FFFFFF"}]}]}'::jsonb
  ),
  (
    'Candlelight Adoration',
    'Warm contemplative dark canvas designed for Eucharistic adoration and night prayer.',
    'Adoration',
    3,
    ARRAY['16:9', 'Adoration', 'Prayer', 'Minimal'],
    'presentation',
    TRUE,
    TRUE,
    '{"aspectRatio":"16:9","width":1920,"height":1080,"slides":[{"label":"Opening Reflection","background":{"type":"gradient","value":"linear-gradient(160deg, #121018 0%, #2a1a3d 55%, #16131f 100%)"},"elements":[{"type":"text","content":"Be Still and Know","fontFamily":"Cormorant Garamond","fontSize":88,"color":"#F7F6FA"}]}]}'::jsonb
  ),
  (
    'Vertical Youth Reels',
    '9:16 vertical lyric & scripture slide deck for youth nights and church social displays.',
    'Youth Retreat',
    3,
    ARRAY['9:16', 'Youth', 'Bold', 'Vertical'],
    'presentation',
    TRUE,
    TRUE,
    '{"aspectRatio":"9:16","width":1080,"height":1920,"slides":[{"label":"Youth Night","background":{"type":"gradient","value":"linear-gradient(180deg, #7041A5 0%, #101014 85%)"},"elements":[{"type":"text","content":"Youth Worship Night","fontFamily":"Montserrat","fontSize":84,"color":"#FFFFFF"}]}]}'::jsonb
  ),
  (
    'Print Liturgy Booklet (A4)',
    'High-contrast light background A4 portrait layout ready for print PDF song sheets.',
    'Holy Mass',
    2,
    ARRAY['A4', 'Print', 'Light', 'Liturgy'],
    'slide_layout',
    TRUE,
    TRUE,
    '{"aspectRatio":"a4_portrait","width":1240,"height":1754,"slides":[{"label":"Order of Service","background":{"type":"solid","value":"#F7F6FA"},"elements":[{"type":"text","content":"Sunday Eucharistic Celebration","fontFamily":"Lora","fontSize":56,"color":"#191920"}]}]}'::jsonb
  )
) AS v(title, description, category, slide_count, tags, template_type, is_public, is_featured, payload)
WHERE NOT EXISTS (
  SELECT 1 FROM public.templates t
  WHERE t.title = v.title AND t.creator_id IS NULL
);


-- >>> SOURCE: 005_expansion_schema.sql
-- LyricalChurch Feature Expansion Schema (Additive Migration)
-- Adds: Complete 66-book Bible structure, translations, bookmarks, highlights,
-- cross-references, reading plans/history, personal Bible journal, expanded
-- presentation layer/overlay/mask/glow fields, Worship Service Planner,
-- and Live Presentation remote/stage control state.

-- 1. BIBLE TRANSLATIONS, BOOKS (66), VERSES, CROSS-REFERENCES
CREATE TABLE IF NOT EXISTS public.bible_translations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'English',
  license_type TEXT NOT NULL DEFAULT 'Public Domain',
  copyright_attribution TEXT NOT NULL DEFAULT '',
  is_public_domain BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bible_books (
  id INT PRIMARY KEY,
  testament TEXT NOT NULL CHECK (testament IN ('OT', 'NT')),
  name TEXT UNIQUE NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  abbreviation TEXT NOT NULL,
  chapter_count INT NOT NULL,
  sort_order INT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.bible_verses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  translation_id UUID NOT NULL REFERENCES public.bible_translations(id) ON DELETE CASCADE,
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse INT NOT NULL,
  text TEXT NOT NULL,
  UNIQUE (translation_id, book_id, chapter, verse)
);

CREATE INDEX IF NOT EXISTS idx_bible_verses_lookup
  ON public.bible_verses(translation_id, book_id, chapter, verse);

CREATE INDEX IF NOT EXISTS idx_bible_verses_fts
  ON public.bible_verses USING GIN (to_tsvector('english', text));

CREATE TABLE IF NOT EXISTS public.bible_cross_references (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  from_chapter INT NOT NULL,
  from_verse INT NOT NULL,
  to_book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  to_chapter INT NOT NULL,
  to_verse_start INT NOT NULL,
  to_verse_end INT,
  relevance_note TEXT DEFAULT ''
);

-- 2. BIBLE BOOKMARKS, HIGHLIGHTS, JOURNAL, READING PLANS & HISTORY
CREATE TABLE IF NOT EXISTS public.bible_bookmarks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse INT,
  label TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, translation_code, book_id, chapter, verse)
);

CREATE TABLE IF NOT EXISTS public.bible_highlights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse INT NOT NULL,
  color TEXT NOT NULL DEFAULT '#8B5CF6',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, translation_code, book_id, chapter, verse)
);

CREATE TABLE IF NOT EXISTS public.bible_journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  entry_type TEXT NOT NULL DEFAULT 'reflection' CHECK (
    entry_type IN ('reflection', 'prayer', 'sermon_note', 'study')
  ),
  book_id INT REFERENCES public.bible_books(id) ON DELETE SET NULL,
  chapter INT,
  verse_start INT,
  verse_end INT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_private BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_bible_journal_updated_at ON public.bible_journal_entries;
CREATE TRIGGER trg_bible_journal_updated_at BEFORE UPDATE ON public.bible_journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.bible_reading_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  duration_days INT NOT NULL DEFAULT 30,
  schedule JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bible_reading_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES public.bible_reading_plans(id) ON DELETE CASCADE,
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, plan_id, book_id, chapter)
);

CREATE TABLE IF NOT EXISTS public.bible_reading_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  visited_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bible_verse_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  is_private BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bible_verse_collection_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id UUID NOT NULL REFERENCES public.bible_verse_collections(id) ON DELETE CASCADE,
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse_start INT NOT NULL,
  verse_end INT,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. EXPAND PRESENTATIONS & SLIDE ELEMENTS FOR ADVANCED LAYERS, MASKS, GLOW, CONTENT TYPES
ALTER TABLE public.presentations
  ADD COLUMN IF NOT EXISTS content_category TEXT NOT NULL DEFAULT 'worship_lyrics'
  CHECK (content_category IN (
    'worship_lyrics', 'bible_verse', 'bible_passage', 'christian_quotation',
    'prayer_slide', 'sermon_notes', 'reflection', 'announcement', 'event_info'
  ));

ALTER TABLE public.slide_elements
  ADD COLUMN IF NOT EXISTS group_id TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS blend_mode TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS mask_shape TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS crop_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS filter_config JSONB NOT NULL DEFAULT '{"brightness":100,"contrast":100,"saturation":100,"blur":0}'::jsonb,
  ADD COLUMN IF NOT EXISTS glow_config JSONB NOT NULL DEFAULT '{"enabled":false,"color":"#C4A5FF","blur":16}'::jsonb;

-- Allow video and decorative_graphic element types in slide_elements
ALTER TABLE public.slide_elements DROP CONSTRAINT IF EXISTS slide_elements_element_type_check;
ALTER TABLE public.slide_elements
  ADD CONSTRAINT slide_elements_element_type_check
  CHECK (element_type IN ('text', 'image', 'shape', 'logo', 'video', 'decorative_graphic', 'metadata_tag'));

-- 4. WORSHIP SERVICE PLANNER
CREATE TABLE IF NOT EXISTS public.service_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  service_date DATE,
  occasion TEXT DEFAULT 'Sunday Worship',
  notes TEXT DEFAULT '',
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_service_plans_updated_at ON public.service_plans;
CREATE TRIGGER trg_service_plans_updated_at BEFORE UPDATE ON public.service_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.service_plan_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_plan_id UUID NOT NULL REFERENCES public.service_plans(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (
    item_type IN (
      'welcome', 'opening_prayer', 'praise_song', 'worship_song',
      'bible_reading', 'sermon_slides', 'announcements', 'closing_prayer', 'custom'
    )
  ),
  title TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  duration_minutes INT NOT NULL DEFAULT 5,
  song_id UUID REFERENCES public.songs(id) ON DELETE SET NULL,
  presentation_id UUID REFERENCES public.presentations(id) ON DELETE SET NULL,
  bible_reference TEXT DEFAULT '',
  assigned_to TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. LIVE PRESENTATION REMOTE CONTROL & STAGE DISPLAY STATE
CREATE TABLE IF NOT EXISTS public.live_presentation_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  presentation_id UUID NOT NULL REFERENCES public.presentations(id) ON DELETE CASCADE,
  host_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  remote_code TEXT UNIQUE NOT NULL DEFAULT upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6)),
  current_slide_index INT NOT NULL DEFAULT 0,
  is_blackout BOOLEAN NOT NULL DEFAULT FALSE,
  countdown_seconds_remaining INT NOT NULL DEFAULT 0,
  countdown_running BOOLEAN NOT NULL DEFAULT FALSE,
  stage_message TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_live_sessions_updated_at ON public.live_presentation_sessions;
CREATE TRIGGER trg_live_sessions_updated_at BEFORE UPDATE ON public.live_presentation_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. SEED ALL 66 BOOKS OF THE BIBLE + KJV & WEB TRANSLATION METADATA
INSERT INTO public.bible_translations (code, name, language, license_type, copyright_attribution, is_public_domain)
VALUES
  ('KJV', 'King James Version (1769)', 'English', 'Public Domain', 'Public Domain (Crown copyright applies only inside UK; Public Domain worldwide)', TRUE),
  ('WEB', 'World English Bible', 'English', 'Public Domain', 'Public Domain â€” dedicated freely to the public domain by eBible.org', TRUE),
  ('ASV', 'American Standard Version (1901)', 'English', 'Public Domain', 'Public Domain (1901)', TRUE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.bible_books (id, testament, name, slug, abbreviation, chapter_count, sort_order) VALUES
  (1,'OT','Genesis','genesis','Gen',50,1),
  (2,'OT','Exodus','exodus','Exod',40,2),
  (3,'OT','Leviticus','leviticus','Lev',27,3),
  (4,'OT','Numbers','numbers','Num',36,4),
  (5,'OT','Deuteronomy','deuteronomy','Deut',34,5),
  (6,'OT','Joshua','joshua','Josh',24,6),
  (7,'OT','Judges','judges','Judg',21,7),
  (8,'OT','Ruth','ruth','Ruth',4,8),
  (9,'OT','1 Samuel','1-samuel','1Sam',31,9),
  (10,'OT','2 Samuel','2-samuel','2Sam',24,10),
  (11,'OT','1 Kings','1-kings','1Kgs',22,11),
  (12,'OT','2 Kings','2-kings','2Kgs',25,12),
  (13,'OT','1 Chronicles','1-chronicles','1Chr',29,13),
  (14,'OT','2 Chronicles','2-chronicles','2Chr',36,14),
  (15,'OT','Ezra','ezra','Ezra',10,15),
  (16,'OT','Nehemiah','nehemiah','Neh',13,16),
  (17,'OT','Esther','esther','Esth',10,17),
  (18,'OT','Job','job','Job',42,18),
  (19,'OT','Psalms','psalms','Ps',150,19),
  (20,'OT','Proverbs','proverbs','Prov',31,20),
  (21,'OT','Ecclesiastes','ecclesiastes','Eccl',12,21),
  (22,'OT','Song of Solomon','song-of-solomon','Song',8,22),
  (23,'OT','Isaiah','isaiah','Isa',66,23),
  (24,'OT','Jeremiah','jeremiah','Jer',52,24),
  (25,'OT','Lamentations','lamentations','Lam',5,25),
  (26,'OT','Ezekiel','ezekiel','Ezek',48,26),
  (27,'OT','Daniel','daniel','Dan',12,27),
  (28,'OT','Hosea','hosea','Hos',14,28),
  (29,'OT','Joel','joel','Joel',3,29),
  (30,'OT','Amos','amos','Amos',9,30),
  (31,'OT','Obadiah','obadiah','Obad',1,31),
  (32,'OT','Jonah','jonah','Jonah',4,32),
  (33,'OT','Micah','micah','Mic',7,33),
  (34,'OT','Nahum','nahum','Nah',3,34),
  (35,'OT','Habakkuk','habakkuk','Hab',3,35),
  (36,'OT','Zephaniah','zephaniah','Zeph',3,36),
  (37,'OT','Haggai','haggai','Hag',2,37),
  (38,'OT','Zechariah','zechariah','Zech',14,38),
  (39,'OT','Malachi','malachi','Mal',4,39),
  (40,'NT','Matthew','matthew','Matt',28,40),
  (41,'NT','Mark','mark','Mark',16,41),
  (42,'NT','Luke','luke','Luke',24,42),
  (43,'NT','John','john','John',21,43),
  (44,'NT','Acts','acts','Acts',28,44),
  (45,'NT','Romans','romans','Rom',16,45),
  (46,'NT','1 Corinthians','1-corinthians','1Cor',16,46),
  (47,'NT','2 Corinthians','2-corinthians','2Cor',13,47),
  (48,'NT','Galatians','galatians','Gal',6,48),
  (49,'NT','Ephesians','ephesians','Eph',6,49),
  (50,'NT','Philippians','philippians','Phil',4,50),
  (51,'NT','Colossians','colossians','Col',4,51),
  (52,'NT','1 Thessalonians','1-thessalonians','1Thess',5,52),
  (53,'NT','2 Thessalonians','2-thessalonians','2Thess',3,53),
  (54,'NT','1 Timothy','1-timothy','1Tim',6,54),
  (55,'NT','2 Timothy','2-timothy','2Tim',4,55),
  (56,'NT','Titus','titus','Titus',3,56),
  (57,'NT','Philemon','philemon','Phlm',1,57),
  (58,'NT','Hebrews','hebrews','Heb',13,58),
  (59,'NT','James','james','Jas',5,59),
  (60,'NT','1 Peter','1-peter','1Pet',5,60),
  (61,'NT','2 Peter','2-peter','2Pet',3,61),
  (62,'NT','1 John','1-john','1John',5,62),
  (63,'NT','2 John','2-john','2John',1,63),
  (64,'NT','3 John','3-john','3John',1,64),
  (65,'NT','Jude','jude','Jude',1,65),
  (66,'NT','Revelation','revelation','Rev',22,66)
ON CONFLICT (id) DO NOTHING;


-- >>> SOURCE: 006_expansion_rls.sql
-- LyricalChurch Feature Expansion RLS Policies

ALTER TABLE public.bible_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_verses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_cross_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_highlights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_reading_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_reading_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_reading_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_verse_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_verse_collection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_plan_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_presentation_sessions ENABLE ROW LEVEL SECURITY;

-- Public scripture metadata & verses
DROP POLICY IF EXISTS "Anyone can view bible translations" ON public.bible_translations;
CREATE POLICY "Anyone can view bible translations" ON public.bible_translations FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Anyone can view bible books" ON public.bible_books;
CREATE POLICY "Anyone can view bible books" ON public.bible_books FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Anyone can view bible verses" ON public.bible_verses;
CREATE POLICY "Anyone can view bible verses" ON public.bible_verses FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Anyone can view cross references" ON public.bible_cross_references;
CREATE POLICY "Anyone can view cross references" ON public.bible_cross_references FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Anyone can view reading plans" ON public.bible_reading_plans;
CREATE POLICY "Anyone can view reading plans" ON public.bible_reading_plans FOR SELECT USING (TRUE);

-- Strict user privacy for personal bookmarks, highlights, journal, reading progress & collections
DROP POLICY IF EXISTS "Users manage own bookmarks" ON public.bible_bookmarks;
CREATE POLICY "Users manage own bookmarks" ON public.bible_bookmarks FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own highlights" ON public.bible_highlights;
CREATE POLICY "Users manage own highlights" ON public.bible_highlights FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users view own or explicitly shared journal entries" ON public.bible_journal_entries;
CREATE POLICY "Users view own or explicitly shared journal entries" ON public.bible_journal_entries FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_private = FALSE);

DROP POLICY IF EXISTS "Users manage own journal entries" ON public.bible_journal_entries;
CREATE POLICY "Users manage own journal entries" ON public.bible_journal_entries FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users update own journal entries" ON public.bible_journal_entries;
CREATE POLICY "Users update own journal entries" ON public.bible_journal_entries FOR UPDATE TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users delete own journal entries" ON public.bible_journal_entries;
CREATE POLICY "Users delete own journal entries" ON public.bible_journal_entries FOR DELETE TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own reading progress" ON public.bible_reading_progress;
CREATE POLICY "Users manage own reading progress" ON public.bible_reading_progress FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own reading history" ON public.bible_reading_history;
CREATE POLICY "Users manage own reading history" ON public.bible_reading_history FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own verse collections" ON public.bible_verse_collections;
CREATE POLICY "Users manage own verse collections" ON public.bible_verse_collections FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own verse collection items" ON public.bible_verse_collection_items;
CREATE POLICY "Users manage own verse collection items" ON public.bible_verse_collection_items FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.bible_verse_collections c
    WHERE c.id = bible_verse_collection_items.collection_id AND c.user_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.bible_verse_collections c
    WHERE c.id = bible_verse_collection_items.collection_id AND c.user_id = auth.uid()
  ));

-- Service Plans
DROP POLICY IF EXISTS "View own or workspace service plans" ON public.service_plans;
CREATE POLICY "View own or workspace service plans" ON public.service_plans FOR SELECT TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Manage own or workspace service plans" ON public.service_plans;
CREATE POLICY "Manage own or workspace service plans" ON public.service_plans FOR ALL TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    created_by = auth.uid()
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "View service plan items" ON public.service_plan_items;
CREATE POLICY "View service plan items" ON public.service_plan_items FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.service_plans sp
    WHERE sp.id = service_plan_items.service_plan_id
      AND (sp.created_by = auth.uid() OR (sp.workspace_id IS NOT NULL AND public.is_workspace_member(sp.workspace_id)))
  ));

DROP POLICY IF EXISTS "Manage service plan items" ON public.service_plan_items;
CREATE POLICY "Manage service plan items" ON public.service_plan_items FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.service_plans sp
    WHERE sp.id = service_plan_items.service_plan_id
      AND (sp.created_by = auth.uid() OR (sp.workspace_id IS NOT NULL AND public.is_workspace_member(sp.workspace_id, ARRAY['owner','admin','editor'])))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.service_plans sp
    WHERE sp.id = service_plan_items.service_plan_id
      AND (sp.created_by = auth.uid() OR (sp.workspace_id IS NOT NULL AND public.is_workspace_member(sp.workspace_id, ARRAY['owner','admin','editor'])))
  ));

-- Live Presentation Remote Sessions
DROP POLICY IF EXISTS "View active live presentation sessions" ON public.live_presentation_sessions;
CREATE POLICY "View active live presentation sessions" ON public.live_presentation_sessions FOR SELECT
  USING (is_active = TRUE AND public.can_access_presentation(presentation_id, FALSE));

DROP POLICY IF EXISTS "Host manages live presentation sessions" ON public.live_presentation_sessions;
CREATE POLICY "Host manages live presentation sessions" ON public.live_presentation_sessions FOR ALL TO authenticated
  USING (host_user_id = auth.uid() OR public.can_access_presentation(presentation_id, TRUE))
  WITH CHECK (host_user_id = auth.uid() AND public.can_access_presentation(presentation_id, TRUE));

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.live_presentation_sessions;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;


-- >>> SOURCE: 007_v2_extensions.sql
-- LyricalChurch Version 2 Extensions (Additive & Reversible Migration)
-- Adds: bible_chapters, bible_notes, journal_categories, christian_quotes,
-- master_slide_templates, presentation_animations, background_assets

-- 1. BIBLE CHAPTERS & VERSE MARGIN NOTES
CREATE TABLE IF NOT EXISTS public.bible_chapters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter_number INT NOT NULL,
  verse_count INT NOT NULL DEFAULT 0,
  summary TEXT DEFAULT '',
  UNIQUE (book_id, chapter_number)
);

CREATE TABLE IF NOT EXISTS public.bible_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse_start INT NOT NULL,
  verse_end INT,
  note_text TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_private BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bible_notes_user ON public.bible_notes(user_id, book_id, chapter);

DROP TRIGGER IF EXISTS trg_bible_notes_updated_at ON public.bible_notes;
CREATE TRIGGER trg_bible_notes_updated_at BEFORE UPDATE ON public.bible_notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. JOURNAL CATEGORIES
CREATE TABLE IF NOT EXISTS public.journal_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#7041A5',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, name)
);

ALTER TABLE public.bible_journal_entries
  ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.journal_categories(id) ON DELETE SET NULL;

-- 3. CHRISTIAN QUOTATION LIBRARY
CREATE TABLE IF NOT EXISTS public.christian_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_text TEXT NOT NULL,
  author TEXT NOT NULL,
  source TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Faith & Grace',
  language TEXT NOT NULL DEFAULT 'English',
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. MASTER SLIDE LAYOUTS, PRESENTATION ANIMATIONS & BACKGROUND GENERATOR ASSETS
CREATE TABLE IF NOT EXISTS public.master_slide_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Worship Lyrics',
  layout_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_master_slides_updated_at ON public.master_slide_templates;
CREATE TRIGGER trg_master_slides_updated_at BEFORE UPDATE ON public.master_slide_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.presentation_animations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slide_id UUID NOT NULL REFERENCES public.presentation_slides(id) ON DELETE CASCADE,
  element_id UUID REFERENCES public.slide_elements(id) ON DELETE CASCADE,
  phase TEXT NOT NULL DEFAULT 'entry' CHECK (phase IN ('entry', 'exit', 'emphasis')),
  animation_type TEXT NOT NULL DEFAULT 'fade_in',
  start_ms INT NOT NULL DEFAULT 0,
  duration_ms INT NOT NULL DEFAULT 500,
  delay_ms INT NOT NULL DEFAULT 0,
  easing TEXT NOT NULL DEFAULT 'ease-out',
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.background_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Gradient',
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  thumbnail_url TEXT DEFAULT '',
  is_builtin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add BBE (Bible in Basic English - US Public Domain due to 1965 notice omission) translation metadata
INSERT INTO public.bible_translations (code, name, language, license_type, copyright_attribution, is_public_domain)
VALUES
  ('BBE', 'Bible in Basic English (1949/1965)', 'English', 'Public Domain (US)', 'Public Domain in the United States (1965 notice omission); verify local copyright outside the US', TRUE)
ON CONFLICT (code) DO UPDATE SET
  license_type = EXCLUDED.license_type,
  copyright_attribution = EXCLUDED.copyright_attribution;

-- Seed default Reading Plans
INSERT INTO public.bible_reading_plans (slug, title, description, duration_days, schedule)
VALUES
  ('7-day-psalms-peace', '7-Day Psalms of Peace & Worship', 'Seven foundational Psalms for prayer, thanksgiving, and sanctuary meditation.', 7, '[{"day":1,"ref":"Psalm 23","bookId":19,"chapter":23},{"day":2,"ref":"Psalm 27","bookId":19,"chapter":27},{"day":3,"ref":"Psalm 46","bookId":19,"chapter":46},{"day":4,"ref":"Psalm 91","bookId":19,"chapter":91},{"day":5,"ref":"Psalm 100","bookId":19,"chapter":100},{"day":6,"ref":"Psalm 103","bookId":19,"chapter":103},{"day":7,"ref":"Psalm 150","bookId":19,"chapter":150}]'::jsonb),
  ('30-day-gospel-john', '30-Day Gospel of John & Letters', 'Walk through the Gospel of John and letters of love and grace.', 30, '[{"day":1,"ref":"John 1","bookId":43,"chapter":1},{"day":2,"ref":"John 3","bookId":43,"chapter":3},{"day":3,"ref":"John 4","bookId":43,"chapter":4},{"day":4,"ref":"John 10","bookId":43,"chapter":10},{"day":5,"ref":"John 14","bookId":43,"chapter":14},{"day":6,"ref":"John 15","bookId":43,"chapter":15},{"day":7,"ref":"John 17","bookId":43,"chapter":17}]'::jsonb),
  ('90-day-new-testament', '90-Day New Testament Journey', 'Read through the Gospels, Acts, Epistles, and Revelation in 90 days.', 90, '[{"day":1,"ref":"Matthew 1","bookId":40,"chapter":1},{"day":2,"ref":"Matthew 5","bookId":40,"chapter":5},{"day":3,"ref":"Luke 2","bookId":42,"chapter":2},{"day":4,"ref":"Acts 2","bookId":44,"chapter":2},{"day":5,"ref":"Romans 8","bookId":45,"chapter":8}]'::jsonb),
  ('365-day-whole-bible', '365-Day Whole Bible Plan', 'Genesis to Revelation across one year of daily Old and New Testament readings.', 365, '[{"day":1,"ref":"Genesis 1","bookId":1,"chapter":1},{"day":2,"ref":"Genesis 2","bookId":1,"chapter":2},{"day":3,"ref":"Psalm 1","bookId":19,"chapter":1}]'::jsonb)
ON CONFLICT (slug) DO NOTHING;


-- >>> SOURCE: 008_v2_rls.sql
-- LyricalChurch Version 2 RLS Policies

ALTER TABLE public.bible_chapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journal_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.christian_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_slide_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentation_animations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.background_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view bible chapters" ON public.bible_chapters;
CREATE POLICY "Anyone can view bible chapters" ON public.bible_chapters FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Users manage own bible notes" ON public.bible_notes;
CREATE POLICY "Users manage own bible notes" ON public.bible_notes FOR ALL TO authenticated
  USING (user_id = auth.uid() OR is_private = FALSE)
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own journal categories" ON public.journal_categories;
CREATE POLICY "Users manage own journal categories" ON public.journal_categories FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Public or own christian quotes viewable" ON public.christian_quotes;
CREATE POLICY "Public or own christian quotes viewable" ON public.christian_quotes FOR SELECT
  USING (is_public = TRUE OR created_by = auth.uid());

DROP POLICY IF EXISTS "Authenticated users manage own christian quotes" ON public.christian_quotes;
CREATE POLICY "Authenticated users manage own christian quotes" ON public.christian_quotes FOR ALL TO authenticated
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

DROP POLICY IF EXISTS "View public, own, or workspace master slide templates" ON public.master_slide_templates;
CREATE POLICY "View public, own, or workspace master slide templates" ON public.master_slide_templates FOR SELECT
  USING (
    is_public = TRUE
    OR owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Manage own or workspace master slide templates" ON public.master_slide_templates;
CREATE POLICY "Manage own or workspace master slide templates" ON public.master_slide_templates FOR ALL TO authenticated
  USING (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "View presentation animations" ON public.presentation_animations;
CREATE POLICY "View presentation animations" ON public.presentation_animations FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = presentation_animations.slide_id AND public.can_access_presentation(s.presentation_id, FALSE)
  ));

DROP POLICY IF EXISTS "Edit presentation animations" ON public.presentation_animations;
CREATE POLICY "Edit presentation animations" ON public.presentation_animations FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = presentation_animations.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = presentation_animations.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
  ));

DROP POLICY IF EXISTS "View builtin, own, or workspace background assets" ON public.background_assets;
CREATE POLICY "View builtin, own, or workspace background assets" ON public.background_assets FOR SELECT
  USING (
    is_builtin = TRUE
    OR owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Manage own or workspace background assets" ON public.background_assets;
CREATE POLICY "Manage own or workspace background assets" ON public.background_assets FOR ALL TO authenticated
  USING (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );


-- >>> SOURCE: 009_seed_hymns_hindi_quotes.sql
-- LyricalChurch Seed Extension: Verified Public-Domain Hymns, Hindi Worship Metadata,
-- Historical Public-Domain Christian Quotations, and Built-in Background Presets.

-- 1. Verified Public-Domain Classic Hymns (Pre-1900) + Hindi Worship Song Metadata (No copyrighted lyrics)
INSERT INTO public.songs (
  title, slug, artist_name, worship_band, original_key, tempo_bpm, time_signature,
  language, category_name, mood_tags, occasion_tags, bible_references, description,
  credits, copyright_info, license_type, is_public_domain, has_lyrics, has_chords,
  has_presentation, is_featured, is_public, popularity_score
) VALUES
  ('Amazing Grace', 'amazing-grace-traditional', 'Traditional Hymn', 'John Newton (1779)', 'G', 68, '3/4', 'English', 'Traditional Hymn', ARRAY['grace','peaceful','humble'], ARRAY['Sunday Worship','Holy Mass','Funeral','Healing Service'], 'Ephesians 2:8-9; 1 Chronicles 17:16', 'John Newton''s 1779 hymn celebrating God''s saving grace and mercy.', 'John Newton (1779); Tune: New Britain', 'Public Domain (1779)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 98),
  ('Blessed Assurance', 'blessed-assurance', 'Traditional Hymn', 'Fanny J. Crosby (1873)', 'D', 82, '9/8', 'English', 'Traditional Hymn', ARRAY['joyful','assured'], ARRAY['Sunday Worship','Praise and Worship','Evening Worship'], 'Hebrews 10:22; Romans 8:16', 'Fanny Crosby''s 1873 hymn rejoicing in salvation and Christ''s abiding peace.', 'Fanny J. Crosby (1873), Phoebe Palmer Knapp', 'Public Domain (1873)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 93),
  ('What a Friend We Have in Jesus', 'what-a-friend-we-have-in-jesus', 'Traditional Hymn', 'Joseph M. Scriven (1855)', 'F', 76, '4/4', 'English', 'Traditional Hymn', ARRAY['prayerful','comforting'], ARRAY['Prayer Meeting','Healing Service','Night Prayer','Funeral'], 'John 15:15; 1 Peter 5:7', 'Joseph Scriven''s 1855 hymn encouraging believers to bring every sorrow to Jesus in prayer.', 'Joseph M. Scriven (1855), Charles C. Converse (1868)', 'Public Domain (1855)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, FALSE, TRUE, 91),
  ('Come, Thou Fount of Every Blessing', 'come-thou-fount-of-every-blessing', 'Traditional Hymn', 'Robert Robinson (1758)', 'D', 84, '3/4', 'English', 'Traditional Hymn', ARRAY['grateful','devotional'], ARRAY['Sunday Worship','Retreat','Holy Mass'], '1 Samuel 7:12; Psalm 36:9', 'Robert Robinson''s 1758 hymn praising God''s redeeming mercy and faithfulness.', 'Robert Robinson (1758); Tune: Nettleton', 'Public Domain (1758)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 94),
  ('Yeshu Tera Naam (Sabse Ooncha Hai)', 'yeshu-tera-naam', 'Yeshua Ministries', 'Yeshua Band / Cameron Mendes', 'G', 76, '4/4', 'Hindi', 'Contemporary Worship', ARRAY['reverent','exalting'], ARRAY['Sunday Worship','Praise and Worship','Youth Retreat'], 'Philippians 2:9-11', 'Popular Hindi congregational worship anthem exalting the name of Jesus.', 'Cameron Mendes / Yeshua Ministries', 'Copyrighted â€” add licensed Hindi lyrics for your church', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 92),
  ('Pavitra Aatma Aa', 'pavitra-aatma-aa', 'New Life AG Community', 'New Life AG Community (Chennai)', 'D', 72, '4/4', 'Hindi', 'Adoration & Reflection', ARRAY['prayerful','welcoming'], ARRAY['Prayer Meeting','Adoration','Retreat'], 'John 14:26; Acts 2:1-4', 'Widely sung Hindi prayer worship song welcoming the Holy Spirit.', 'New Life AG Community', 'Copyrighted â€” add licensed Hindi lyrics for your church', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('Tu Hi Meri Sharan', 'tu-hi-meri-sharan', 'Allen Ganta & Prakruthi Angelina', 'Bridge Music / Indian Worship', 'G', 74, '4/4', 'Hindi', 'Contemporary Worship', ARRAY['trusting','peaceful'], ARRAY['Sunday Worship','Healing Service','Evening Worship'], 'Psalm 46:1; Psalm 91:2', 'Hindi worship song declaring the Lord as our refuge and strength.', 'Allen Ganta, Prakruthi Angelina, Thanga Selvam', 'Copyrighted â€” add licensed Hindi lyrics for your church', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Aaradhana (Worship Anthem)', 'aaradhana-hindi-worship', 'Indian Worship Collective', 'Congregational Hindi Worship', 'E', 70, '4/4', 'Hindi', 'Adoration & Reflection', ARRAY['adoration','humble'], ARRAY['Adoration','Prayer Meeting','Sunday Worship'], 'Psalm 95:6; John 4:24', 'Traditional and contemporary Hindi congregational worship chorus of adoration.', 'Congregational / Various', 'Copyrighted arrangement â€” add licensed lyrics', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('Chattan (The Rock)', 'chattan-the-rock', 'Sam Alex Pasula / Prakruthi Angelina', 'Indian Christian Worship', 'D', 112, '4/4', 'Hindi', 'Praise & Celebration', ARRAY['energetic','bold'], ARRAY['Youth Gathering','Youth Retreat','Praise and Worship'], 'Psalm 18:2; Matthew 7:24', 'Driving contemporary Hindi praise anthem declaring Christ as our Rock.', 'Sam Alex Pasula, Prakruthi Angelina', 'Copyrighted â€” add licensed Hindi lyrics for your church', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 87)
ON CONFLICT (slug) DO NOTHING;

-- Insert verified public-domain lyrics & chords for the 4 classic hymns
DO $$
DECLARE
  v_song_id UUID;
  v_lyrics_id UUID;
BEGIN
  -- 1. Amazing Grace (1779)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'amazing-grace-traditional';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1779 Public Domain)', 'Words by John Newton, 1779')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'Amazing grace! how sweet the sound,\nThat saved a wretch like me!\nI once was lost, but now am found,\nWas blind, but now I see.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 2, E'''Twas grace that taught my heart to fear,\nAnd grace my fears relieved;\nHow precious did that grace appear\nThe hour I first believed!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 3, E'Through many dangers, toils, and snares,\nI have already come;\n''Tis grace has brought me safe thus far,\nAnd grace will lead me home.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 4', 4, E'When we''ve been there ten thousand years,\nBright shining as the sun,\nWe''ve no less days to sing God''s praise\nThan when we first begun.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'G', E'A-[G]mazing [G7]grace! how [C]sweet the [G]sound,\nThat saved a [Em]wretch like [D]me!\nI [G]once was [G7]lost, but [C]now am [G]found,\nWas [Em]blind, but [D]now I [G]see.', 'Guitar / Piano');
  END IF;

  -- 2. Blessed Assurance (1873)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'blessed-assurance';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1873 Public Domain)', 'Words by Fanny J. Crosby, 1873')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'Blessed assurance, Jesus is mine!\nO what a foretaste of glory divine!\nHeir of salvation, purchase of God,\nBorn of His Spirit, washed in His blood.'),
      (v_lyrics_id, v_song_id, 'chorus', 'Chorus', 2, E'This is my story, this is my song,\nPraising my Savior, all the day long;\nThis is my story, this is my song,\nPraising my Savior, all the day long.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 3, E'Perfect submission, perfect delight,\nVisions of rapture now burst on my sight;\nAngels descending bring from above\nEchoes of mercy, whispers of love.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 4, E'Perfect submission, all is at rest,\nI in my Savior am happy and blest;\nWatching and waiting, looking above,\nFilled with His goodness, lost in His love.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'D', E'[D]Blessed assurance, [G]Jesus is [D]mine!\nO what a [Bm]foretaste of [E7]glory di-[A]vine!\n[D]Heir of salvation, [G]purchase of [D]God,\nBorn of His [Bm]Spirit, [A]washed in His [D]blood.\n\nThis is my [G]story, this is my [D]song,\nPraising my [G]Savior, [Bm]all the day [A]long;\nThis is my [D]story, [G]this is my [D]song,\nPraising my [Bm]Savior, [A]all the day [D]long.', 'Guitar / Piano');
  END IF;

  -- 3. What a Friend We Have in Jesus (1855)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'what-a-friend-we-have-in-jesus';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1855 Public Domain)', 'Words by Joseph M. Scriven, 1855')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'What a Friend we have in Jesus,\nAll our sins and griefs to bear!\nWhat a privilege to carry\nEverything to God in prayer!\nO what peace we often forfeit,\nO what needless pain we bear,\nAll because we do not carry\nEverything to God in prayer!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 2, E'Have we trials and temptations?\nIs there trouble anywhere?\nWe should never be discouraged;\nTake it to the Lord in prayer!\nCan we find a friend so faithful\nWho will all our sorrows share?\nJesus knows our every weakness;\nTake it to the Lord in prayer!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 3, E'Are we weak and heavy-laden,\nCumbered with a load of care?\nPrecious Savior, still our refugeâ€”\nTake it to the Lord in prayer!\nDo your friends despise, forsake you?\nTake it to the Lord in prayer!\nIn His arms He''ll take and shield you;\nYou will find a solace there.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'F', E'[F]What a Friend we have in [Bb]Jesus,\n[F]All our sins and [C]griefs to bear!\n[F]What a privilege to [Bb]carry\n[F]Everything to [C]God in [F]prayer!', 'Guitar / Piano');
  END IF;

  -- 4. Come, Thou Fount of Every Blessing (1758)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'come-thou-fount-of-every-blessing';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1758 Public Domain)', 'Words by Robert Robinson, 1758')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'Come, Thou Fount of every blessing,\nTune my heart to sing Thy grace;\nStreams of mercy, never ceasing,\nCall for songs of loudest praise.\nTeach me some melodious sonnet,\nSung by flaming tongues above.\nPraise the mount! I''m fixed upon it,\nMount of Thy redeeming love.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 2, E'Here I raise my Ebenezer;\nHither by Thy help I''m come;\nAnd I hope, by Thy good pleasure,\nSafely to arrive at home.\nJesus sought me when a stranger,\nWandering from the fold of God;\nHe, to rescue me from danger,\nInterposed His precious blood.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 3, E'O to grace how great a debtor\nDaily I''m constrained to be!\nLet that grace now, like a fetter,\nBind my wandering heart to Thee.\nProne to wander, Lord, I feel it,\nProne to leave the God I love;\nHere''s my heart, O take and seal it,\nSeal it for Thy courts above.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'D', E'[D]Come, Thou Fount of [A]every blessing,\n[G]Tune my heart to [A]sing Thy [D]grace;\n[D]Streams of mercy, [A]never ceasing,\n[G]Call for songs of [A]loudest [D]praise.', 'Guitar / Piano');
  END IF;
END $$;

-- 2. Verified Historical Public-Domain Christian Quotations (idempotent by quote_text + author)
INSERT INTO public.christian_quotes (quote_text, author, source, category, language, tags, is_public)
SELECT v.quote_text, v.author, v.source, v.category, v.language, v.tags, v.is_public
FROM (
  VALUES
  ('Thou hast made us for Thyself, O Lord, and our heart is restless until it finds its rest in Thee.', 'Augustine of Hippo', 'Confessions (c. 397 AD)', 'Prayer & Adoration', 'English', ARRAY['rest', 'adoration', 'classic'], TRUE),
  ('He who sings prays twice.', 'Traditional Christian Maxim (attributed to Augustine)', 'Early Church Tradition', 'Worship & Music', 'English', ARRAY['singing', 'worship', 'music'], TRUE),
  ('Next to the Word of God, the noble art of music is the greatest treasure in the world.', 'Martin Luther', 'Preface to Georg Rhau''s Symphoniae Iucundae (1538)', 'Worship & Music', 'English', ARRAY['music', 'worship', 'reformation'], TRUE),
  ('Faith does not eliminate questions. But faith knows where to take them.', 'Traditional Devotional', 'Christian Heritage', 'Faith & Grace', 'English', ARRAY['faith', 'trust'], TRUE),
  ('God''s work done in God''s way will never lack God''s supplies.', 'J. Hudson Taylor', 'China Inland Mission Writings (19th century)', 'Ministry & Service', 'English', ARRAY['mission', 'faith', 'service'], TRUE),
  ('Begin your day with God; kneel down in prayer and seek His face before speaking to any other.', 'Charles H. Spurgeon', 'Morning by Morning (1865)', 'Prayer & Adoration', 'English', ARRAY['prayer', 'morning', 'devotion'], TRUE),
  ('You can give without loving, but you cannot love without giving.', 'Amy Carmichael', 'If (early 20th century)', 'Love & Discipleship', 'English', ARRAY['love', 'service'], TRUE),
  ('The will of God will never take you where the grace of God cannot keep you.', 'Traditional Christian Proverb', 'Christian Heritage', 'Faith & Grace', 'English', ARRAY['grace', 'encouragement'], TRUE)
) AS v(quote_text, author, source, category, language, tags, is_public)
WHERE NOT EXISTS (
  SELECT 1 FROM public.christian_quotes q
  WHERE q.quote_text = v.quote_text AND q.author = v.author
);

-- 3. Built-in Worship Background Generator Assets (idempotent by title for built-ins)
INSERT INTO public.background_assets (title, category, config, is_builtin)
SELECT v.title, v.category, v.config, v.is_builtin
FROM (
  VALUES
  ('Sanctuary Violet Aura', 'Sanctuary', '{"type":"gradient","value":"radial-gradient(circle at 22% 18%, #7041A5 0%, #24163b 45%, #101014 100%)","overlayOpacity":0.25}'::jsonb, TRUE),
  ('Midnight Cathedral Glow', 'Light Effects', '{"type":"gradient","value":"linear-gradient(135deg, #101014 0%, #2D184E 50%, #191920 100%)","overlayOpacity":0.2}'::jsonb, TRUE),
  ('Dawn Over Mountains', 'Mountains', '{"type":"gradient","value":"linear-gradient(180deg, #1E1B4B 0%, #5B21B6 48%, #31102F 100%)","overlayOpacity":0.3}'::jsonb, TRUE),
  ('Still Waters Ocean', 'Ocean', '{"type":"gradient","value":"linear-gradient(160deg, #0F172A 0%, #1E3A5F 50%, #0B1120 100%)","overlayOpacity":0.25}'::jsonb, TRUE),
  ('Heavenly Sky Clouds', 'Sky', '{"type":"gradient","value":"radial-gradient(ellipse at top, #8B5CF6 0%, #312E81 45%, #0F1016 100%)","overlayOpacity":0.25}'::jsonb, TRUE),
  ('Warm Candlelight Gold', 'Adoration', '{"type":"gradient","value":"radial-gradient(circle at 50% 35%, #78350F 0%, #271711 55%, #101014 100%)","overlayOpacity":0.3}'::jsonb, TRUE),
  ('Parchment Liturgy Light', 'Print & Light', '{"type":"solid","value":"#F7F6FA","overlayOpacity":0}'::jsonb, TRUE)
) AS v(title, category, config, is_builtin)
WHERE NOT EXISTS (
  SELECT 1 FROM public.background_assets b
  WHERE b.title = v.title AND b.is_builtin = TRUE
);

