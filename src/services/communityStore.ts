import { buildBibleProfileSummary, type BibleHistoryEntry, type BibleProfileSummary } from '../lib/bibleProgress.ts'
import {
  ensureVerifiedCallerProfile,
  formatForeignKeyViolationMessage,
  type ProfileRecoveryClient,
} from '../lib/profileRecovery.ts'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import { suggestUsernameCandidates, validateUsernameFormat } from '../lib/username.ts'
import type {
  CreatorContacts,
  LikeSummary,
  Presentation,
  PublicCreatorContactView,
  PublicCreatorProfile,
  ReportContentType,
  Song,
  SongEditSuggestion,
  SuggestionCategory,
  Template,
  VoteSummary,
} from '../types/database.ts'

export const INTERNATIONAL_PHONE_CODES = [
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'United Kingdom (+44)' },
  { code: '+91', label: 'India (+91)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+49', label: 'Germany (+49)' },
  { code: '+33', label: 'France (+33)' },
  { code: '+34', label: 'Spain (+34)' },
  { code: '+351', label: 'Portugal (+351)' },
  { code: '+55', label: 'Brazil (+55)' },
  { code: '+63', label: 'Philippines (+63)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+234', label: 'Nigeria (+234)' },
  { code: '+27', label: 'South Africa (+27)' },
  { code: '+254', label: 'Kenya (+254)' },
  { code: '+82', label: 'South Korea (+82)' },
  { code: '+81', label: 'Japan (+81)' },
] as const

export function isValidHttpUrl(url: string): boolean {
  if (!url.trim()) return true
  try {
    const parsed = new URL(url.trim())
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export function isValidPhoneNumber(countryCode: string, phoneNumber: string): boolean {
  if (!phoneNumber.trim()) return true
  if (countryCode && !/^\+[1-9][0-9]{0,3}$/.test(countryCode.trim())) return false
  return /^[0-9 ()-]{4,20}$/.test(phoneNumber.trim())
}

const ANON_CREATOR_RPC_ENABLED =
  typeof import.meta !== 'undefined' &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ENABLE_ANON_CREATOR_RPC === 'true'

export async function checkUsernameAvailability(
  rawUsername: string,
  excludeUserId?: string
): Promise<{ available: boolean; normalized: string; suggestions: string[]; reason?: string }> {
  const rawNoAt = rawUsername.trim().replace(/^@+/, '')
  const checked = validateUsernameFormat(rawNoAt)
  if (!checked.normalized) {
    return { available: false, normalized: '', suggestions: [], reason: 'Enter a username or leave blank to auto-generate.' }
  }
  if (!checked.ok) {
    return {
      available: false,
      normalized: checked.normalized,
      suggestions: suggestUsernameCandidates(checked.normalized),
      reason: checked.error,
    }
  }
  if (!supabase) {
    return { available: true, normalized: checked.normalized, suggestions: [] }
  }

  try {
    const { data: sessionRes } = await supabase.auth.getSession()
    let existingId: string | null = null

    if (sessionRes.session) {
      const { data } = await supabase
        .from('public_creator_profiles')
        .select('id')
        .ilike('username', checked.normalized)
        .maybeSingle()
      existingId = (data?.id as string | undefined) ?? null
    } else if (ANON_CREATOR_RPC_ENABLED) {
      const { data } = await supabase.rpc('get_public_creator_profile', { p_username: checked.normalized })
      const row = Array.isArray(data) ? data[0] : data
      existingId = (row?.id as string | undefined) ?? null
    } else {
      return { available: true, normalized: checked.normalized, suggestions: [] }
    }

    if (existingId && existingId !== excludeUserId) {
      return {
        available: false,
        normalized: checked.normalized,
        suggestions: suggestUsernameCandidates(checked.normalized),
        reason: `@${checked.normalized} is already taken.`,
      }
    }
    return { available: true, normalized: checked.normalized, suggestions: [] }
  } catch {
    return { available: true, normalized: checked.normalized, suggestions: [] }
  }
}

export async function fetchPublicCreatorByUsername(username: string): Promise<PublicCreatorProfile | null> {
  const cleanHandle = username.trim().replace(/^@+/, '')
  if (!supabase || !cleanHandle) return null
  const { data: sessionRes } = await supabase.auth.getSession()
  if (!sessionRes.session) {
    const { data, error } = await supabase.rpc('get_public_creator_profile', { p_username: cleanHandle })
    const row = Array.isArray(data) ? data[0] : data
    if (!error && row) return row as PublicCreatorProfile
    return null
  }
  const { data, error } = await supabase
    .from('public_creator_profiles')
    .select('*')
    .ilike('username', cleanHandle)
    .maybeSingle()
  if (!error && data) return data as PublicCreatorProfile
  // Fallback to SECURITY DEFINER RPC in case view filters or case differ
  const rpcRes = await supabase.rpc('get_public_creator_profile', { p_username: cleanHandle })
  const rpcRow = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data
  return !rpcRes.error && rpcRow ? (rpcRow as PublicCreatorProfile) : null
}

export async function fetchPublicOwnerCreatorProfile(): Promise<PublicCreatorProfile | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('get_public_owner_profile')
  const row = Array.isArray(data) ? data[0] : data
  if (!error && row) return row as PublicCreatorProfile
  const gov = await supabase.rpc('get_public_contact_governance')
  const owner = (gov.data as { owner?: Partial<PublicCreatorProfile> } | null)?.owner
  if (!gov.error && owner && owner.id) {
    return {
      id: owner.id,
      username: owner.username || 'ashlon-braganca',
      display_name: owner.display_name || 'Ashlon Bragança',
      avatar_url: owner.avatar_url || '',
      church_name: owner.church_name || 'LyricalChurch',
      role_title: owner.role_title || 'Founder & Permanent Platform Owner',
      bio: owner.bio || '',
      country_region: '',
      ministry_interests: [],
      is_public: true,
      created_at: new Date().toISOString(),
    }
  }
  return null
}

export async function fetchPublicCreatorsMap(userIds: string[]): Promise<Record<string, PublicCreatorProfile>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)))
  if (!supabase || uniqueIds.length === 0) return {}
  const { data: sessionRes } = await supabase.auth.getSession()
  let rows: PublicCreatorProfile[] | null = null
  if (!sessionRes.session) {
    const { data, error } = await supabase.rpc('get_public_creator_profiles', { p_ids: uniqueIds })
    if (error || !Array.isArray(data)) return {}
    rows = data as PublicCreatorProfile[]
  } else {
    const { data, error } = await supabase
      .from('public_creator_profiles')
      .select('*')
      .in('id', uniqueIds)
    if (error || !data) return {}
    rows = data as PublicCreatorProfile[]
  }
  const map: Record<string, PublicCreatorProfile> = {}
  for (const row of rows) {
    map[row.id] = row
  }
  return map
}

export interface CreatorProfileStats {
  total_songs: number
  total_templates: number
  total_quotes: number
  total_likes_received: number
}

export async function fetchCreatorStats(userId: string): Promise<CreatorProfileStats> {
  if (!supabase) return { total_songs: 0, total_templates: 0, total_quotes: 0, total_likes_received: 0 }
  const { data, error } = await supabase.rpc('get_creator_profile_stats', { target_user_id: userId })
  if (error || !data) return { total_songs: 0, total_templates: 0, total_quotes: 0, total_likes_received: 0 }
  const obj = data as Partial<CreatorProfileStats>
  return {
    total_songs: Number(obj.total_songs ?? 0),
    total_templates: Number(obj.total_templates ?? 0),
    total_quotes: Number(obj.total_quotes ?? 0),
    total_likes_received: Number(obj.total_likes_received ?? 0),
  }
}

export interface CreatorQuoteContribution {
  id: string
  quote_text: string
  author: string
  source: string
  category: string
  created_at: string
}

export interface CreatorPublicContent {
  songs: Song[]
  templates: Template[]
  quotes: CreatorQuoteContribution[]
  presentations: Array<
    Pick<
      Presentation,
      'id' | 'title' | 'description' | 'aspect_ratio' | 'created_at' | 'updated_at' | 'is_public'
    > & { publication_status?: string }
  >
}

export interface CreatorShowcaseIds {
  showcase_song_ids: string[]
  showcase_presentation_ids: string[]
}

let showcaseRpcProbePromise: Promise<boolean> | null = null

async function isMigration028ShowcaseRpcReady(): Promise<boolean> {
  if (!supabase) return false
  if (!showcaseRpcProbePromise) {
    showcaseRpcProbePromise = (async () => {
      try {
        const { data: sessionRes } = await supabase.auth.getSession()
        if (!sessionRes.session) {
          return import.meta.env?.VITE_ENABLE_SHOWCASE_RPC === 'true'
        }
        const { data, error } = await supabase
          .from('platform_settings')
          .select('key')
          .eq('key', 'suppressed_starter_templates')
          .maybeSingle()
        return !error && Boolean(data?.key)
      } catch {
        return false
      }
    })()
  }
  return showcaseRpcProbePromise
}

export async function fetchPublicCreatorShowcase(userId: string): Promise<CreatorShowcaseIds> {
  if (!supabase || !isUuidValue(userId)) {
    return { showcase_song_ids: [], showcase_presentation_ids: [] }
  }
  try {
    const rpcReady = await isMigration028ShowcaseRpcReady()
    if (!rpcReady) {
      return { showcase_song_ids: [], showcase_presentation_ids: [] }
    }
    const { data, error } = await supabase.rpc('get_public_creator_showcase', { p_user_id: userId })
    if (error || !data || typeof data !== 'object') {
      return { showcase_song_ids: [], showcase_presentation_ids: [] }
    }
    const obj = data as { showcase_song_ids?: unknown; showcase_presentation_ids?: unknown }
    return {
      showcase_song_ids: Array.isArray(obj.showcase_song_ids)
        ? obj.showcase_song_ids.filter((x): x is string => typeof x === 'string')
        : [],
      showcase_presentation_ids: Array.isArray(obj.showcase_presentation_ids)
        ? obj.showcase_presentation_ids.filter((x): x is string => typeof x === 'string')
        : [],
    }
  } catch {
    return { showcase_song_ids: [], showcase_presentation_ids: [] }
  }
}

export async function fetchCreatorPublicContent(userId: string): Promise<CreatorPublicContent> {
  if (!supabase) return { songs: [], templates: [], quotes: [], presentations: [] }
  const [songsRes, tplRes, quotesRes, presRes] = await Promise.all([
    supabase
      .from('songs')
      .select('*')
      .eq('created_by', userId)
      .eq('is_public', true)
      .order('created_at', { ascending: false }),
    supabase
      .from('templates')
      .select('*')
      .eq('creator_id', userId)
      .eq('is_public', true)
      .order('created_at', { ascending: false }),
    supabase
      .from('christian_quotes')
      .select('id, quote_text, author, source, category, created_at')
      .eq('created_by', userId)
      .eq('is_public', true)
      .order('created_at', { ascending: false }),
    supabase
      .from('presentations')
      .select('id, title, description, aspect_ratio, is_public, publication_status, created_at, updated_at')
      .eq('created_by', userId)
      .eq('is_public', true)
      .order('created_at', { ascending: false }),
  ])

  return {
    songs: ((songsRes.data ?? []) as Song[]).filter(
      (s) => (!s.moderation_status || s.moderation_status === 'published') && !s.merged_into_song_id
    ),
    templates: ((tplRes.data ?? []) as Template[]).filter(
      (t) => (!t.moderation_status || t.moderation_status === 'published') && !t.merged_into_template_id
    ),
    quotes: (quotesRes.data ?? []) as CreatorQuoteContribution[],
    presentations: ((presRes.data ?? []) as CreatorPublicContent['presentations']).filter(
      (pr) => pr.is_public === true && (!pr.publication_status || pr.publication_status === 'published')
    ),
  }
}

export async function fetchPublicCreatorContacts(userId: string): Promise<PublicCreatorContactView | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('get_public_creator_contacts', { target_user_id: userId })
  if (error || !data) return null
  const row = Array.isArray(data) ? data[0] : data
  return (row as PublicCreatorContactView) ?? null
}

export async function fetchPublicCreatorBibleProgress(userId: string): Promise<BibleProfileSummary | null> {
  if (!supabase || !isUuidValue(userId)) return null
  try {
    const { data, error } = await supabase.rpc('get_public_creator_bible_progress', {
      p_user_id: userId,
    })
    if (error || !data || typeof data !== 'object') return null
    const raw = data as {
      shareOnProfile?: boolean
      completedChapterKeys?: unknown
      currentPoint?: {
        bookId?: number
        bookName?: string
        chapter?: number
        translation?: 'KJV' | 'BBE'
        updatedAt?: string
      } | null
      recentHistory?: BibleHistoryEntry[]
    }
    if (!raw.shareOnProfile) return null
    const chapterKeys = Array.isArray(raw.completedChapterKeys)
      ? raw.completedChapterKeys.filter((x): x is string => typeof x === 'string')
      : []
    const cp = raw.currentPoint
    return buildBibleProfileSummary({
      progress: {
        translation: cp?.translation === 'BBE' ? 'BBE' : 'KJV',
        bookId: Number(cp?.bookId) || 1,
        chapter: Number(cp?.chapter) || 1,
        readingMode: 'digital',
        updatedAt: cp?.updatedAt,
      },
      completedChapterKeys: chapterKeys,
      history: Array.isArray(raw.recentHistory) ? raw.recentHistory : [],
      shareOnProfile: true,
    })
  } catch {
    return null
  }
}

export async function fetchOwnCreatorContacts(userId: string): Promise<CreatorContacts> {
  const empty: CreatorContacts = {
    user_id: userId,
    phone_country_code: '+1',
    phone_number: '',
    show_phone: false,
    contact_email: '',
    show_email: false,
    linkedin_url: '',
    show_linkedin: false,
    website_url: '',
    show_website: false,
    instagram_url: '',
    show_instagram: false,
    youtube_url: '',
    show_youtube: false,
    other_links: [],
    show_other_links: false,
  }
  if (!supabase) return empty
  const { data, error } = await supabase.from('creator_contacts').select('*').eq('user_id', userId).maybeSingle()
  if (error || !data) return empty
  return {
    ...empty,
    ...(data as Partial<CreatorContacts>),
    phone_country_code: (data.phone_country_code as string) || '+1',
    other_links: Array.isArray(data.other_links) ? (data.other_links as CreatorContacts['other_links']) : [],
  }
}

export interface CreatorContactsWriteClient extends ProfileRecoveryClient {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (col: string, val: string) => {
        maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>
      }
    }
    insert: (values: Record<string, unknown>) => Promise<{ error: unknown }>
    upsert: (values: Record<string, unknown>, options?: { onConflict?: string }) => Promise<{ error: unknown }>
  }
}

export async function saveOwnCreatorContacts(
  userId: string,
  contacts: CreatorContacts,
  injectedClient?: CreatorContactsWriteClient | null
): Promise<{ error: string | null }> {
  const client = injectedClient ?? (supabase as unknown as CreatorContactsWriteClient | null)
  if (!client) return { error: 'Supabase not configured.' }
  if (!userId?.trim()) return { error: 'Sign in required to save contact details.' }
  if (!isValidPhoneNumber(contacts.phone_country_code, contacts.phone_number)) {
    return { error: 'Invalid international phone country code or phone number format.' }
  }
  if (contacts.contact_email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contacts.contact_email.trim())) {
    return { error: 'Invalid contact email format.' }
  }
  for (const [label, url] of [
    ['LinkedIn URL', contacts.linkedin_url],
    ['Website URL', contacts.website_url],
    ['Instagram URL', contacts.instagram_url],
    ['YouTube URL', contacts.youtube_url],
  ]) {
    if (!isValidHttpUrl(url)) return { error: `${label} must start with https:// or http://` }
  }
  for (const link of contacts.other_links) {
    if (link.url.trim() && !isValidHttpUrl(link.url)) {
      return { error: `Other link "${link.label || link.url}" must start with https:// or http://` }
    }
  }

  // Verify live Auth UID matches requested userId AND ensure public.profiles row exists first
  const profileCheck = await ensureVerifiedCallerProfile(client, userId)
  if (!profileCheck.ok) {
    return { error: profileCheck.message }
  }
  const verifiedUid = profileCheck.user.id

  const payload = {
    user_id: verifiedUid,
    phone_country_code: contacts.phone_number.trim() ? contacts.phone_country_code.trim() || '+1' : '',
    phone_number: contacts.phone_number.trim(),
    show_phone: Boolean(contacts.phone_number.trim() && contacts.show_phone),
    contact_email: contacts.contact_email.trim(),
    show_email: Boolean(contacts.contact_email.trim() && contacts.show_email),
    linkedin_url: contacts.linkedin_url.trim(),
    show_linkedin: Boolean(contacts.linkedin_url.trim() && contacts.show_linkedin),
    website_url: contacts.website_url.trim(),
    show_website: Boolean(contacts.website_url.trim() && contacts.show_website),
    instagram_url: contacts.instagram_url.trim(),
    show_instagram: Boolean(contacts.instagram_url.trim() && contacts.show_instagram),
    youtube_url: contacts.youtube_url.trim(),
    show_youtube: Boolean(contacts.youtube_url.trim() && contacts.show_youtube),
    other_links: contacts.other_links.filter((l) => l.url.trim()),
    show_other_links: Boolean(contacts.other_links.some((l) => l.url.trim()) && contacts.show_other_links),
  }

  const { error } = await client.from('creator_contacts').upsert(payload, { onConflict: 'user_id' })
  if (error) {
    const code = typeof error === 'object' && error && 'code' in error ? String((error as { code?: unknown }).code ?? '') : ''
    if (code === '23503') {
      console.warn('[LyricalChurch Contacts] Foreign key violation on creator_contacts:', { code })
      return { error: formatForeignKeyViolationMessage(error) }
    }
    return { error: getSupabaseErrorMessage(error, 'Could not save contact preferences.') }
  }
  return { error: null }
}

// ============================================================================
// SEPARATE LIKES & PRIVATE-DOWNVOTE VOTING
// ============================================================================

export type EngageableContentType = 'song' | 'template' | 'quote' | 'presentation' | 'comment'

function isUuidValue(id?: string | null): boolean {
  return Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
}

export async function fetchLikeSummaries(
  contentType: EngageableContentType,
  contentIds: string[]
): Promise<Record<string, LikeSummary>> {
  const uniqueIds = Array.from(new Set(contentIds.filter(isUuidValue)))
  if (!supabase || uniqueIds.length === 0) return {}
  const { data, error } = await supabase.rpc('get_content_like_counts', {
    p_content_type: contentType,
    p_content_ids: uniqueIds,
  })
  if (error || !data) return {}
  const map: Record<string, LikeSummary> = {}
  for (const row of data as Array<{ content_id: string; like_count: number; liked_by_me: boolean }>) {
    map[row.content_id] = {
      content_id: row.content_id,
      like_count: Number(row.like_count ?? 0),
      liked_by_me: Boolean(row.liked_by_me),
    }
  }
  return map
}

export async function getUserLikedContentIds(
  userId: string | null | undefined,
  contentType: 'song' | 'template'
): Promise<Set<string>> {
  if (!supabase || !userId) return new Set<string>()
  try {
    const { data, error } = await supabase
      .from('content_likes')
      .select('content_id')
      .eq('user_id', userId)
      .eq('content_type', contentType)
    if (error || !Array.isArray(data)) return new Set<string>()
    return new Set(
      data
        .map((row) => String((row as { content_id?: unknown }).content_id ?? ''))
        .filter(Boolean)
    )
  } catch {
    return new Set<string>()
  }
}

export async function toggleContentLike(
  contentType: EngageableContentType,
  contentId: string,
  userId: string,
  currentlyLiked: boolean
): Promise<{ liked: boolean; error: string | null }> {
  if (!supabase) return { liked: currentlyLiked, error: 'Supabase not configured.' }
  if (!isUuidValue(contentId)) {
    return {
      liked: currentlyLiked,
      error: 'Save or customize this starter item to cloud to enable public likes.',
    }
  }
  if (currentlyLiked) {
    const { error } = await supabase
      .from('content_likes')
      .delete()
      .eq('user_id', userId)
      .eq('content_type', contentType)
      .eq('content_id', contentId)
    if (error) return { liked: currentlyLiked, error: getSupabaseErrorMessage(error) }
    return { liked: false, error: null }
  }
  const { error } = await supabase
    .from('content_likes')
    .insert({ user_id: userId, content_type: contentType, content_id: contentId })
  if (error) {
    const msg = getSupabaseErrorMessage(error)
    if (contentType === 'comment' && /content_likes_content_type_check|23514/i.test(msg)) {
      return { liked: currentlyLiked, error: 'Comment likes require Migration 019 in Supabase.' }
    }
    return { liked: currentlyLiked, error: msg }
  }
  return { liked: true, error: null }
}

export async function fetchVoteSummaries(
  contentType: 'song' | 'template' | 'quote' | 'presentation',
  contentIds: string[]
): Promise<Record<string, VoteSummary>> {
  const uniqueIds = Array.from(new Set(contentIds.filter(isUuidValue)))
  if (!supabase || uniqueIds.length === 0) return {}
  const { data, error } = await supabase.rpc('get_content_vote_summary', {
    p_content_type: contentType,
    p_content_ids: uniqueIds,
  })
  if (error || !data) return {}
  const map: Record<string, VoteSummary> = {}
  for (const row of data as Array<{ content_id: string; upvote_count: number; my_vote: number }>) {
    map[row.content_id] = {
      content_id: row.content_id,
      upvote_count: Number(row.upvote_count ?? 0),
      my_vote: (row.my_vote === 1 ? 1 : row.my_vote === -1 ? -1 : 0),
    }
  }
  return map
}

export async function castVote(
  contentType: 'song' | 'template' | 'quote' | 'presentation',
  contentId: string,
  vote: -1 | 0 | 1
): Promise<{ vote: -1 | 0 | 1; error: string | null }> {
  if (!supabase) return { vote: 0, error: 'Supabase not configured.' }
  if (!isUuidValue(contentId)) {
    return { vote: 0, error: 'Voting is supported on saved cloud items.' }
  }
  const { data, error } = await supabase.rpc('cast_content_vote', {
    p_content_type: contentType,
    p_content_id: contentId,
    p_vote: vote,
  })
  if (error) return { vote: 0, error: getSupabaseErrorMessage(error) }
  const next = data === 1 ? 1 : data === -1 ? -1 : 0
  return { vote: next, error: null }
}

// ============================================================================
// SONG SUGGESTIONS & REPORTING
// ============================================================================

export async function fetchSongSuggestions(songId: string): Promise<SongEditSuggestion[]> {
  if (!supabase || !isUuidValue(songId)) return []
  const { data, error } = await supabase
    .from('song_edit_suggestions')
    .select('*')
    .eq('song_id', songId)
    .order('created_at', { ascending: false })
  if (error || !data) return []
  return data as SongEditSuggestion[]
}

export interface SubmitSuggestionInput {
  songId: string
  suggestedBy: string
  category: SuggestionCategory
  summary: string
  originalValue: Record<string, unknown>
  proposedValue: Record<string, unknown>
  explanation?: string
  referenceUrl?: string
}

export async function submitSongSuggestion(input: SubmitSuggestionInput): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  if (input.referenceUrl?.trim() && !isValidHttpUrl(input.referenceUrl)) {
    return { error: 'Reference URL must start with https:// or http://' }
  }
  const { error } = await supabase.from('song_edit_suggestions').insert({
    song_id: input.songId,
    suggested_by: input.suggestedBy,
    suggestion_category: input.category,
    summary: input.summary.trim(),
    original_value: input.originalValue,
    proposed_value: input.proposedValue,
    proposed_payload: input.proposedValue,
    explanation: input.explanation?.trim() || '',
    reference_url: input.referenceUrl?.trim() || '',
    status: 'pending',
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function reviewSongSuggestion(
  suggestionId: string,
  decision: 'accepted' | 'rejected',
  moderationNote = ''
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('review_song_suggestion', {
    p_suggestion_id: suggestionId,
    p_decision: decision,
    p_moderation_note: moderationNote.trim(),
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function submitContentReport(input: {
  reporterId: string
  contentType: ReportContentType
  contentId: string
  reportedUserId?: string | null
  reason: string
  details?: string
}): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  if (!isUuidValue(input.contentId)) {
    return { error: 'Built-in starter items do not have community reports.' }
  }
  const { error } = await supabase.from('content_reports').insert({
    reporter_id: input.reporterId,
    content_type: input.contentType,
    content_id: input.contentId,
    reported_user_id: input.reportedUserId ?? null,
    reason: input.reason.trim(),
    details: input.details?.trim() || '',
    status: 'pending',
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}
