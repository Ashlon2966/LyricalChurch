export type ThemeMode = 'dark' | 'light' | 'system'

export interface Profile {
  id: string
  email: string
  full_name: string
  display_name: string
  avatar_url: string
  church_name: string
  role_title: string
  bio: string
  is_public: boolean
  preferred_theme: ThemeMode
  preferred_language: string
  created_at: string
  updated_at: string
}

export interface YoutubeVideoRef {
  label: 'Original' | 'Live Worship' | 'Acoustic' | 'Instrumental' | string
  url: string
}

export interface Song {
  id: string
  title: string
  slug: string
  artist_id: string | null
  artist_name: string
  worship_band: string
  original_key: string
  tempo_bpm: number | null
  time_signature: string
  language: string
  category_id: string | null
  category_name: string
  mood_tags: string[]
  occasion_tags: string[]
  bible_references: string
  description: string
  cover_url: string
  youtube_url: string
  youtube_videos: YoutubeVideoRef[]
  credits: string
  copyright_info: string
  license_type: string
  is_public_domain: boolean
  has_lyrics: boolean
  has_chords: boolean
  has_presentation: boolean
  is_featured: boolean
  is_public: boolean
  popularity_score: number
  workspace_id: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type LyricSectionType =
  | 'verse'
  | 'chorus'
  | 'pre_chorus'
  | 'bridge'
  | 'intro'
  | 'outro'
  | 'tag'
  | 'ending'
  | 'interlude'

export interface LyricSection {
  id: string
  lyrics_id: string
  song_id: string
  section_type: LyricSectionType
  section_label: string
  sort_order: number
  content: string
  created_at: string
  updated_at: string
}

export interface Workspace {
  id: string
  name: string
  slug: string
  description: string
  cover_url: string
  church_name: string
  owner_id: string
  is_archived: boolean
  settings: Record<string, unknown>
  created_at: string
  updated_at: string
}

export type MinistryType =
  | 'song'
  | 'dance'
  | 'media'
  | 'music'
  | 'youth'
  | 'prayer_adoration'
  | 'liturgy_service'
  | 'event_management'
  | 'custom'

export interface Ministry {
  id: string
  workspace_id: string
  slug: string
  name: string
  ministry_type: MinistryType
  description: string
  icon: string
  color: string
  is_default: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}

export type AspectRatioPreset =
  | '16:9'
  | '4:3'
  | '1:1'
  | '9:16'
  | '3:2'
  | 'a4_landscape'
  | 'a4_portrait'
  | 'custom'

export interface Presentation {
  id: string
  title: string
  description: string
  workspace_id: string | null
  ministry_id: string | null
  folder_id: string | null
  song_id: string | null
  aspect_ratio: AspectRatioPreset
  canvas_width: number
  canvas_height: number
  dimension_unit: 'px' | 'mm' | 'in'
  default_transition: Record<string, unknown>
  header_footer_config: Record<string, unknown>
  theme_config: Record<string, unknown>
  thumbnail_url: string
  is_public: boolean
  is_favourite: boolean
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
}

export interface Template {
  id: string
  title: string
  description: string
  category: string
  preview_url: string
  slide_count: number
  tags: string[]
  included_song_ids: string[]
  template_type: 'presentation' | 'slide_layout' | 'collection' | 'setlist' | 'workspace' | 'event'
  payload: Record<string, unknown>
  source_presentation_id: string | null
  creator_id: string | null
  is_public: boolean
  is_featured: boolean
  use_count: number
  created_at: string
  updated_at: string
}

export interface Collection {
  id: string
  title: string
  description: string
  occasion: string
  workspace_id: string | null
  ministry_id: string | null
  folder_id: string | null
  event_date: string | null
  cover_url: string
  is_public: boolean
  created_by: string
  created_at: string
  updated_at: string
}

export interface NotificationItem {
  id: string
  user_id: string
  type: string
  title: string
  body: string
  link_url: string
  is_read: boolean
  metadata: Record<string, unknown>
  created_at: string
}
