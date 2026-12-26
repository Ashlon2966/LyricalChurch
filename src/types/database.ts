export type ThemeMode = 'dark' | 'light' | 'system'

export type PlatformRole = 'owner' | 'super_admin' | 'admin' | 'moderator' | 'creator'
export type AccountStatus = 'active' | 'suspended'
export type ModerationStatus = 'published' | 'unpublished' | 'hidden' | 'removed'

export interface NotificationPreferences {
  song_suggestions: boolean
  suggestion_decisions: boolean
  content_likes: boolean
  moderation_alerts: boolean
}

export interface Profile {
  id: string
  email: string
  full_name: string
  display_name: string
  avatar_url: string
  church_name: string
  role_title: string
  bio: string
  username?: string | null
  country_region?: string
  ministry_interests?: string[]
  account_status?: AccountStatus
  suspended_reason?: string
  suspended_at?: string | null
  suspended_by?: string | null
  notification_prefs?: NotificationPreferences
  is_public: boolean
  share_bible_progress?: boolean
  showcase_song_ids?: string[]
  showcase_presentation_ids?: string[]
  preferred_theme: ThemeMode
  preferred_language: string
  created_at: string
  updated_at: string
}

export interface PublicCreatorProfile {
  id: string
  username: string
  display_name: string
  avatar_url: string
  church_name: string
  role_title: string
  bio: string
  country_region: string
  ministry_interests: string[]
  is_public: boolean
  share_bible_progress?: boolean
  showcase_song_ids?: string[]
  showcase_presentation_ids?: string[]
  created_at: string
}

export interface OtherContactLink {
  label: string
  url: string
  isPublic: boolean
}

export interface CreatorContacts {
  user_id?: string
  phone_country_code: string
  phone_number: string
  show_phone: boolean
  contact_email: string
  show_email: boolean
  linkedin_url: string
  show_linkedin: boolean
  website_url: string
  show_website: boolean
  instagram_url: string
  show_instagram: boolean
  youtube_url: string
  show_youtube: boolean
  other_links: OtherContactLink[]
  show_other_links: boolean
  updated_at?: string
}

export interface PublicCreatorContactView {
  phone_country_code: string | null
  phone_number: string | null
  contact_email: string | null
  linkedin_url: string | null
  website_url: string | null
  instagram_url: string | null
  youtube_url: string | null
  other_links: OtherContactLink[]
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
  cover_attribution?: string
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
  moderation_status?: ModerationStatus
  moderation_note?: string
  moderated_by?: string | null
  moderated_at?: string | null
  popularity_score: number
  arrangement_order?: string[]
  workspace_id: string | null
  created_by: string | null
  merged_into_song_id?: string | null
  created_at: string
  updated_at: string
}

export interface SongVersionRecord {
  id: string
  canonical_song_id: string
  version_label: string
  musical_key: string
  tempo_bpm: number | null
  time_signature: string
  language: string
  arrangement_name: string
  lyrics_text: string
  chord_pro_text: string
  arrangement_order?: string[]
  notes: string
  is_default: boolean
  is_public: boolean
  moderation_status?: ModerationStatus
  source_legacy_song_id?: string | null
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
  | '16:10'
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
  is_platform_approved?: boolean
  approved_by?: string | null
  approved_at?: string | null
  moderation_status?: ModerationStatus
  moderation_note?: string
  moderated_by?: string | null
  moderated_at?: string | null
  merged_into_template_id?: string | null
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

export type SuggestionCategory = 'lyrics' | 'chords' | 'links' | 'artist' | 'metadata' | 'title' | 'category'
export type SuggestionStatus = 'pending' | 'accepted' | 'approved' | 'rejected'

export interface SongEditSuggestion {
  id: string
  song_id: string
  suggested_by: string | null
  submitter_type?: 'user' | 'guest'
  guest_identifier?: string
  summary: string
  proposed_payload: Record<string, unknown>
  suggestion_category: SuggestionCategory
  original_value: Record<string, unknown>
  proposed_value: Record<string, unknown>
  explanation: string
  reference_url: string
  status: SuggestionStatus
  moderation_note: string
  reviewer_id: string | null
  decided_at: string | null
  created_at: string
}

export type ReportContentType = 'song' | 'template' | 'user' | 'quote' | 'comment' | 'prayer' | 'testimony'
export type ReportStatus = 'pending' | 'investigating' | 'resolved' | 'rejected'

export interface ContentReport {
  id: string
  reporter_id: string
  content_type: ReportContentType
  content_id: string
  reported_user_id: string | null
  reason: string
  details: string
  status: ReportStatus
  moderation_note: string
  action_taken: string
  resolved_by: string | null
  resolved_at: string | null
  created_at: string
}

export interface PlatformSetting {
  key: string
  value: Record<string, unknown>
  description: string
  is_public: boolean
  updated_by: string | null
  updated_at: string
}

export interface ActivityLogItem {
  id: string
  workspace_id: string | null
  actor_id: string | null
  action: string
  resource_type: string
  resource_id: string | null
  summary: string
  metadata: Record<string, unknown>
  created_at: string
}

export interface SongCategoryItem {
  id: string
  slug: string
  name: string
  description: string
  sort_order: number
  created_at: string
}

export interface LikeSummary {
  content_id: string
  like_count: number
  liked_by_me: boolean
}

export interface VoteSummary {
  content_id: string
  upvote_count: number
  my_vote: -1 | 0 | 1
}

export interface AdminVoteStats {
  content_id: string
  upvote_count: number
  downvote_count: number
  total_votes: number
}

export interface SuperadminSlot {
  slot_number: 1 | 2 | 3 | 4 | 5
  user_id: string | null
  assigned_by: string | null
  assigned_at: string | null
  updated_at: string
}

export type AuditActorType =
  | 'owner'
  | 'superadmin'
  | 'admin'
  | 'moderator'
  | 'creator'
  | 'user'
  | 'guest'
  | 'system'

export interface PlatformAuditLog {
  id: string
  actor_id: string | null
  guest_identifier: string
  actor_type: AuditActorType
  action: string
  entity_table: string
  entity_id: string
  before_data: Record<string, unknown>
  after_data: Record<string, unknown>
  source_context: string
  status: 'success' | 'failure'
  error_message: string
  created_at: string
}

export interface OwnerGovernanceOverview {
  occupied_superadmin_slots: number
  vacant_superadmin_slots: number
  total_audit_events: number
  guest_suggestions_count: number
  total_comments: number
}

export type CommentResourceType = 'presentation' | 'song' | 'template' | 'quote' | 'collection' | 'workspace'

export interface CommentItem {
  id: string
  resource_type: CommentResourceType
  resource_id: string
  slide_id: string | null
  author_id: string
  body: string
  is_resolved: boolean
  parent_comment_id: string | null
  created_at: string
  updated_at: string
}

export type PresentationPublicationStatus = 'draft' | 'under_review' | 'published' | 'rejected'

export interface PresentationReviewHistoryItem {
  id: string
  presentation_id: string
  actor_id: string | null
  previous_status: PresentationPublicationStatus | 'none'
  new_status: PresentationPublicationStatus
  action:
    | 'submitted'
    | 'resubmitted'
    | 'approved'
    | 'rejected'
    | 'withdrawn'
    | 'cancelled_submission'
    | 'returned_to_draft'
    | 'service_sync'
  note: string
  metadata: Record<string, unknown>
  created_at: string
}

export interface MasterSlideTemplateRecord {
  id: string
  workspace_id: string | null
  owner_id: string | null
  title: string
  category: string
  layout_config: Record<string, unknown>
  is_public: boolean
  is_builtin?: boolean
  is_platform_approved?: boolean
  approved_by?: string | null
  approved_at?: string | null
  created_at: string
  updated_at: string
}

export interface BackgroundAssetRecord {
  id: string
  owner_id: string | null
  workspace_id: string | null
  title: string
  category: string
  config: Record<string, unknown>
  thumbnail_url: string
  is_builtin: boolean
  is_platform_approved?: boolean
  approved_by?: string | null
  approved_at?: string | null
  created_at: string
  updated_at?: string
}
