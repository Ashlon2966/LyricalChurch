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
