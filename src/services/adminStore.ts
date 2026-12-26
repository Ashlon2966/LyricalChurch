import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import {
  resolveHomepageCopyConfig,
  type HeroBrandingConfig,
  type HomepageCopyConfig,
} from '../lib/heroBranding.ts'
import { parseSongVariantMeta } from '../lib/songVariants.ts'
import type {
  ActivityLogItem,
  AdminVoteStats,
  AuditActorType,
  BackgroundAssetRecord,
  ContentReport,
  MasterSlideTemplateRecord,
  ModerationStatus,
  OwnerGovernanceOverview,
  PlatformAuditLog,
  PlatformRole,
  PlatformSetting,
  Presentation,
  PresentationPublicationStatus,
  Profile,
  ReportStatus,
  Song,
  SongCategoryItem,
  SongEditSuggestion,
  SuperadminSlot,
  Template,
} from '../types/database.ts'

export interface AdminOverviewStats {
  total_users: number
  active_users: number
  suspended_users: number
  total_songs: number
  total_templates: number
  total_contributions: number
  total_likes: number
  pending_suggestions: number
  pending_reports: number
}

export interface AdminUserRecord {
  profile: Profile
  roles: PlatformRole[]
  songCount: number
  templateCount: number
}

export async function fetchAdminOverview(): Promise<{ stats: AdminOverviewStats | null; error: string | null }> {
  if (!supabase) return { stats: null, error: 'Supabase not configured.' }
  const { data, error } = await supabase.rpc('admin_get_platform_overview')
  if (error) return { stats: null, error: getSupabaseErrorMessage(error) }
  return { stats: data as AdminOverviewStats, error: null }
}

export async function fetchAdminUsers(): Promise<{ users: AdminUserRecord[]; error: string | null }> {
  if (!supabase) return { users: [], error: 'Supabase not configured.' }
  const [profRes, roleRes, songsRes, tplRes] = await Promise.all([
    supabase.from('profiles').select('*').order('created_at', { ascending: false }),
    supabase.from('user_roles').select('user_id, role'),
    supabase.from('songs').select('created_by').not('created_by', 'is', null),
    supabase.from('templates').select('creator_id').not('creator_id', 'is', null),
  ])

  if (profRes.error) return { users: [], error: getSupabaseErrorMessage(profRes.error) }

  const rolesByUser = new Map<string, PlatformRole[]>()
  for (const r of (roleRes.data ?? []) as Array<{ user_id: string; role: PlatformRole }>) {
    const arr = rolesByUser.get(r.user_id) ?? []
    arr.push(r.role)
    rolesByUser.set(r.user_id, arr)
  }

  const songCounts = new Map<string, number>()
  for (const s of (songsRes.data ?? []) as Array<{ created_by: string | null }>) {
    if (s.created_by) songCounts.set(s.created_by, (songCounts.get(s.created_by) ?? 0) + 1)
  }

  const tplCounts = new Map<string, number>()
  for (const t of (tplRes.data ?? []) as Array<{ creator_id: string | null }>) {
    if (t.creator_id) tplCounts.set(t.creator_id, (tplCounts.get(t.creator_id) ?? 0) + 1)
  }

  const users: AdminUserRecord[] = ((profRes.data ?? []) as Profile[]).map((profile) => ({
    profile,
    roles: rolesByUser.get(profile.id) ?? [],
    songCount: songCounts.get(profile.id) ?? 0,
    templateCount: tplCounts.get(profile.id) ?? 0,
  }))

  return { users, error: null }
}

export async function adminSetUserRole(
  targetUserId: string,
  role: PlatformRole,
  action: 'grant' | 'revoke'
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('admin_set_user_role', {
    p_target_user_id: targetUserId,
    p_role: role,
    p_action: action,
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function adminSetAccountStatus(
  targetUserId: string,
  status: 'active' | 'suspended',
  reason = ''
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('admin_set_account_status', {
    p_target_user_id: targetUserId,
    p_status: status,
    p_reason: reason.trim(),
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function adminUpdateUserProfile(
  targetUserId: string,
  patch: Partial<Pick<Profile, 'display_name' | 'full_name' | 'church_name' | 'role_title' | 'country_region' | 'bio' | 'is_public' | 'username'>>
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.from('profiles').update(patch).eq('id', targetUserId)
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function fetchAdminSongs(): Promise<{ songs: Song[]; error: string | null }> {
  if (!supabase) return { songs: [], error: 'Supabase not configured.' }
  const { data, error } = await supabase.from('songs').select('*').order('created_at', { ascending: false })
  if (error) return { songs: [], error: getSupabaseErrorMessage(error) }
  return { songs: (data ?? []) as Song[], error: null }
}

export async function adminModerateContent(
  contentType: 'song' | 'template',
  contentId: string,
  moderationStatus: ModerationStatus,
  isFeatured: boolean | null,
  note = ''
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(contentId)) {
    return { error: 'Save starter item to cloud first before applying moderation flags.' }
  }
  const { error } = await supabase.rpc('admin_moderate_content', {
    p_content_type: contentType,
    p_content_id: contentId,
    p_moderation_status: moderationStatus,
    p_is_featured: isFeatured,
    p_moderation_note: note.trim(),
  })
  if (error) return { error: getSupabaseErrorMessage(error) }

  if (contentType === 'song') {
    try {
      const { purgeDeletedSongFromCaches, unSuppressRestoredSongInCaches } = await import('./songStore.ts')
      if (moderationStatus === 'removed') {
        await purgeDeletedSongFromCaches({ id: contentId })
      } else {
        await unSuppressRestoredSongInCaches({ id: contentId })
      }
    } catch {
      // ignore cache sync warning
    }
  }
  return { error: null }
}

export async function adminDeleteSong(
  songId: string,
  options?: { slug?: string; title?: string; actorId?: string; permanent?: boolean }
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const permanent = options?.permanent ?? true

  // Capture linked cloud version IDs before deletion so tombstones/sync cleanup remove stale db_version links
  let preFetchedVersionIds: string[] = []
  try {
    const { data: verRows } = await supabase
      .from('song_versions')
      .select('id')
      .eq('canonical_song_id', songId)
    if (Array.isArray(verRows)) {
      preFetchedVersionIds = verRows
        .map((r) => (typeof (r as { id?: unknown }).id === 'string' ? (r as { id: string }).id : ''))
        .filter(Boolean)
    }
  } catch {
    // Ignore pre-029 missing song_versions table
  }

  // Prefer Migration 030 governance RPC (enforces Owner > Superadmin hierarchy & seed suppression atomically)
  const { data: rpcData, error: rpcErr } = await supabase.rpc('delete_song_safe', {
    p_song_id: songId,
    p_permanent: permanent,
  })
  if (!rpcErr) {
    const rpcVers = Array.isArray((rpcData as { version_ids?: unknown } | null)?.version_ids)
      ? ((rpcData as { version_ids: unknown[] }).version_ids.filter((v): v is string => typeof v === 'string'))
      : []
    const versionIds = Array.from(new Set([...preFetchedVersionIds, ...rpcVers]))
    const { purgeDeletedSongFromCaches } = await import('./songStore.ts')
    await purgeDeletedSongFromCaches({
      id: songId,
      slug: options?.slug ?? ((rpcData as { slug?: string } | null)?.slug || undefined),
      title: options?.title,
      actorId: options?.actorId,
      versionIds,
    })
    return { error: null }
  }

  const code = (rpcErr as { code?: string }).code || ''
  const msg = rpcErr.message || ''
  const missingRpc = code === '42883' || code === 'PGRST202' || /delete_song_safe/i.test(msg)
  if (!missingRpc) {
    return { error: getSupabaseErrorMessage(rpcErr, 'Song deletion failed.') }
  }

  // Safe pre-Migration-030 fallback: NEVER delete child song_versions before songs.delete succeeds cleanly
  if (!permanent) {
    const modRes = await adminModerateContent('song', songId, 'removed', false)
    if (modRes.error) return modRes
  } else {
    const { error, count } = await supabase.from('songs').delete({ count: 'exact' }).eq('id', songId)
    if (error) return { error: getSupabaseErrorMessage(error, 'Could not delete song from Supabase.') }
    if (count === 0) {
      return {
        error:
          'Song deletion was denied by row-level permissions or the song was already removed.',
      }
    }
  }

  const { purgeDeletedSongFromCaches } = await import('./songStore.ts')
  await purgeDeletedSongFromCaches({
    id: songId,
    slug: options?.slug,
    title: options?.title,
    actorId: options?.actorId,
    versionIds: preFetchedVersionIds,
  })
  return { error: null }
}

export async function adminRestoreArchivedSong(
  songId: string,
  options?: { slug?: string; actorId?: string }
): Promise<{
  error: string | null
  moderationStatus?: ModerationStatus
  isPublic?: boolean
}> {
  if (!supabase) return { error: 'Supabase not configured.' }

  const { data: rpcData, error: rpcErr } = await supabase.rpc('restore_archived_song_safe', {
    p_song_id: songId,
  })
  if (!rpcErr) {
    const { unSuppressRestoredSongInCaches } = await import('./songStore.ts')
    await unSuppressRestoredSongInCaches({
      id: songId,
      slug: options?.slug,
      actorId: options?.actorId,
    })
    const payload = (rpcData ?? {}) as { moderation_status?: ModerationStatus; is_public?: boolean }
    return {
      error: null,
      moderationStatus: payload.moderation_status ?? 'published',
      isPublic: payload.is_public ?? true,
    }
  }

  const code = (rpcErr as { code?: string }).code || ''
  const msg = rpcErr.message || ''
  const missingRpc = code === '42883' || code === 'PGRST202' || /restore_archived_song_safe/i.test(msg)
  if (!missingRpc) {
    return { error: getSupabaseErrorMessage(rpcErr, 'Could not restore archived song.') }
  }

  const fallback = await adminModerateContent('song', songId, 'published', null)
  if (fallback.error) return fallback
  const { unSuppressRestoredSongInCaches } = await import('./songStore.ts')
  await unSuppressRestoredSongInCaches({
    id: songId,
    slug: options?.slug,
    actorId: options?.actorId,
  })
  return { error: null, moderationStatus: 'published', isPublic: true }
}

export async function fetchAdminTemplates(): Promise<{ templates: Template[]; error: string | null }> {
  if (!supabase) return { templates: [], error: 'Supabase not configured.' }
  const { data, error } = await supabase.from('templates').select('*').order('created_at', { ascending: false })
  if (error) return { templates: [], error: getSupabaseErrorMessage(error) }
  return { templates: (data ?? []) as Template[], error: null }
}

export async function adminCreateTemplate(input: {
  title: string
  description: string
  category: string
  template_type: Template['template_type']
  slide_count: number
  is_public: boolean
  is_featured: boolean
  creator_id: string
}): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.from('templates').insert({
    ...input,
    tags: [input.category, '16:9'],
    payload: {
      aspectRatio: '16:9',
      width: 1920,
      height: 1080,
      slides: [
        {
          label: 'Slide 1',
          background: { type: 'gradient', value: 'linear-gradient(135deg, #101014 0%, #26183b 100%)' },
          elements: [{ type: 'text', content: input.title, fontFamily: 'Inter', fontSize: 64, color: '#FFFFFF' }],
        },
      ],
    },
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function adminDeleteTemplate(
  templateId: string,
  actorId?: string
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(templateId)) {
    const { suppressStarterTemplateId } = await import('./songStore.ts')
    await suppressStarterTemplateId(templateId, actorId)
    return { error: null }
  }

  const { error: rpcErr } = await supabase.rpc('delete_template_safe', { p_template_id: templateId })
  if (!rpcErr) return { error: null }
  const code = (rpcErr as { code?: string }).code || ''
  if (code !== '42883' && code !== 'PGRST202' && !/delete_template_safe/i.test(rpcErr.message || '')) {
    return { error: getSupabaseErrorMessage(rpcErr) }
  }

  const { error, count } = await supabase.from('templates').delete({ count: 'exact' }).eq('id', templateId)
  if (error) return { error: getSupabaseErrorMessage(error) }
  if (count === 0) {
    return {
      error:
        'Template deletion was denied by row-level permissions (or already removed). Ensure Owner/Superadmin privileges or unapprove first.',
    }
  }
  return { error: null }
}

export async function fetchAdminSuggestions(): Promise<{
  suggestions: Array<SongEditSuggestion & { song_title?: string; song_slug?: string }>
  error: string | null
}> {
  if (!supabase) return { suggestions: [], error: 'Supabase not configured.' }
  const [sugRes, songRes] = await Promise.all([
    supabase.from('song_edit_suggestions').select('*').order('created_at', { ascending: false }),
    supabase.from('songs').select('id, title, slug'),
  ])
  if (sugRes.error) return { suggestions: [], error: getSupabaseErrorMessage(sugRes.error) }
  const songMap = new Map<string, { title: string; slug: string }>()
  for (const s of (songRes.data ?? []) as Array<{ id: string; title: string; slug: string }>) {
    songMap.set(s.id, { title: s.title, slug: s.slug })
  }
  const suggestions = ((sugRes.data ?? []) as SongEditSuggestion[]).map((item) => ({
    ...item,
    song_title: songMap.get(item.song_id)?.title,
    song_slug: songMap.get(item.song_id)?.slug,
  }))
  return { suggestions, error: null }
}

export async function fetchAdminReports(): Promise<{ reports: ContentReport[]; error: string | null }> {
  if (!supabase) return { reports: [], error: 'Supabase not configured.' }
  const { data, error } = await supabase.from('content_reports').select('*').order('created_at', { ascending: false })
  if (error) return { reports: [], error: getSupabaseErrorMessage(error) }
  return { reports: (data ?? []) as ContentReport[], error: null }
}

export async function adminResolveReport(
  reportId: string,
  status: Exclude<ReportStatus, 'pending'>,
  actionTaken: string,
  moderationNote: string
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('admin_resolve_report', {
    p_report_id: reportId,
    p_status: status,
    p_action_taken: actionTaken.trim(),
    p_moderation_note: moderationNote.trim(),
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function fetchAdminVoteStats(
  contentType: 'song' | 'template',
  contentIds: string[]
): Promise<Record<string, AdminVoteStats>> {
  if (!supabase || contentIds.length === 0) return {}
  const { data, error } = await supabase.rpc('admin_get_vote_stats', {
    p_content_type: contentType,
    p_content_ids: contentIds,
  })
  if (error || !data) return {}
  const map: Record<string, AdminVoteStats> = {}
  for (const row of data as AdminVoteStats[]) {
    map[row.content_id] = {
      content_id: row.content_id,
      upvote_count: Number(row.upvote_count ?? 0),
      downvote_count: Number(row.downvote_count ?? 0),
      total_votes: Number(row.total_votes ?? 0),
    }
  }
  return map
}

export async function fetchSongCategories(): Promise<SongCategoryItem[]> {
  if (!supabase) return []
  const { data } = await supabase.from('song_categories').select('*').order('sort_order', { ascending: true })
  return (data ?? []) as SongCategoryItem[]
}

export async function adminCreateCategory(name: string, description: string, sortOrder: number): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  const { error } = await supabase.from('song_categories').insert({
    name: name.trim(),
    slug: slug || `cat-${Date.now().toString(36)}`,
    description: description.trim(),
    sort_order: sortOrder,
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function adminDeleteCategory(categoryId: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.from('song_categories').delete().eq('id', categoryId)
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function fetchPlatformSettings(): Promise<{ settings: PlatformSetting[]; error: string | null }> {
  if (!supabase) return { settings: [], error: 'Supabase not configured.' }
  const { data, error } = await supabase.from('platform_settings').select('*').order('key')
  if (error) return { settings: [], error: getSupabaseErrorMessage(error) }
  return { settings: (data ?? []) as PlatformSetting[], error: null }
}

export async function adminUpsertPlatformSetting(
  key: string,
  value: Record<string, unknown>,
  description: string,
  isPublic: boolean,
  updatedBy: string
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.from('platform_settings').upsert({
    key: key.trim(),
    value,
    description: description.trim(),
    is_public: isPublic,
    updated_by: updatedBy,
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function fetchAdminAuditLogs(limit = 50): Promise<{ logs: ActivityLogItem[]; error: string | null }> {
  if (!supabase) return { logs: [], error: 'Supabase not configured.' }
  const { data, error } = await supabase
    .from('activity_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) return { logs: [], error: getSupabaseErrorMessage(error) }
  return { logs: (data ?? []) as ActivityLogItem[], error: null }
}

// ============================================================================
// PRIVILEGED AUTH ADMIN EDGE FUNCTION CLIENT (CALLER JWT -> SERVER-SIDE VERIFIED)
// ============================================================================

async function extractEdgeFunctionError(error: unknown, data: unknown, fallback: string): Promise<string> {
  if (data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string') {
    return (data as { error: string }).error
  }
  if (error && typeof error === 'object' && 'context' in error) {
    const ctx = (error as { context?: unknown }).context
    if (ctx && typeof ctx === 'object' && 'json' in ctx && typeof (ctx as Response).clone === 'function') {
      try {
        const parsed = (await (ctx as Response).clone().json()) as { error?: unknown }
        if (typeof parsed?.error === 'string' && parsed.error.trim()) {
          return parsed.error
        }
      } catch {
        // Ignore JSON parse error on non-JSON response
      }
    }
  }
  return getSupabaseErrorMessage(error, fallback)
}

export async function adminAuthSetBan(
  targetUserId: string,
  banDuration: string
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { data: sessionData } = await supabase.auth.getSession()
  if (!sessionData.session?.access_token) {
    return { error: 'Active authenticated session is required.' }
  }
  const { data, error } = await supabase.functions.invoke('admin-auth', {
    body: {
      action: 'update_auth_ban',
      targetUserId,
      banDuration,
    },
  })
  if (error) {
    return { error: await extractEdgeFunctionError(error, data, 'Failed to update Auth ban status.') }
  }
  return { error: null }
}

export async function adminAuthDeleteUser(targetUserId: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { data: sessionData } = await supabase.auth.getSession()
  if (!sessionData.session?.access_token) {
    return { error: 'Active authenticated session is required.' }
  }
  const { data, error } = await supabase.functions.invoke('admin-auth', {
    body: {
      action: 'delete_user',
      targetUserId,
    },
  })
  if (error) {
    return { error: await extractEdgeFunctionError(error, data, 'Failed to permanently delete Auth user.') }
  }
  return { error: null }
}

// ============================================================================
// OWNER-EXCLUSIVE GOVERNANCE & COMPLETE AUDIT HISTORY
// ============================================================================

export async function fetchSuperadminSlots(): Promise<{ slots: SuperadminSlot[]; error: string | null }> {
  if (!supabase) return { slots: [], error: 'Supabase not configured.' }
  const { data, error } = await supabase
    .from('superadmin_slots')
    .select('*')
    .order('slot_number', { ascending: true })
  if (error) return { slots: [], error: getSupabaseErrorMessage(error) }
  return { slots: (data ?? []) as SuperadminSlot[], error: null }
}

export async function ownerManageSuperadminSlot(
  slotNumber: number,
  action: 'assign' | 'vacate' | 'vacate_compact' | 'move_up' | 'move_down' | 'compact',
  targetUserId?: string | null
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('owner_manage_superadmin_slot', {
    p_slot_number: slotNumber,
    p_action: action,
    p_target_user_id: targetUserId ?? null,
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function ownerCompactSuperadminSlots(): Promise<{ error: string | null }> {
  return ownerManageSuperadminSlot(1, 'compact', null)
}

export async function ownerSetSuperadminCapacity(
  nextCapacity: number
): Promise<{ error: string | null; pendingMigration024?: boolean }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('owner_set_superadmin_capacity', {
    p_next_capacity: nextCapacity,
  })
  if (error) {
    const code = (error as { code?: string }).code || ''
    if (code === 'PGRST202' || /owner_set_superadmin_capacity/i.test(error.message || '')) {
      return { error: null, pendingMigration024: true }
    }
    return { error: getSupabaseErrorMessage(error) }
  }
  return { error: null }
}

export async function ownerSetAdminCapacity(
  nextCapacity: number
): Promise<{ error: string | null; pendingMigration032?: boolean }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('owner_set_admin_capacity', {
    p_next_capacity: nextCapacity,
  })
  if (error) {
    const code = (error as { code?: string }).code || ''
    if (code === 'PGRST202' || code === '42883' || /owner_set_admin_capacity/i.test(error.message || '')) {
      return { error: null, pendingMigration032: true }
    }
    return { error: getSupabaseErrorMessage(error) }
  }
  return { error: null }
}

export interface PlatformRoleCapacities {
  superadmin_capacity: number
  superadmin_occupied: number
  superadmin_min: number
  superadmin_max: number
  admin_capacity: number
  admin_occupied: number
  admin_min: number
  admin_max: number
}

export async function fetchPlatformRoleCapacities(): Promise<{
  capacities: PlatformRoleCapacities | null
  error: string | null
}> {
  if (!supabase) return { capacities: null, error: null }
  const { data, error } = await supabase.rpc('get_platform_role_capacities')
  if (error) {
    const code = (error as { code?: string }).code || ''
    if (code === 'PGRST202' || code === '42883' || /get_platform_role_capacities/i.test(error.message || '')) {
      return { capacities: null, error: null }
    }
    return { capacities: null, error: getSupabaseErrorMessage(error) }
  }
  return { capacities: (data as PlatformRoleCapacities) ?? null, error: null }
}

export async function fetchPublicContactGovernance(): Promise<{
  owner: {
    id: string
    username: string
    display_name: string
    avatar_url: string
    role_title: string
    church_name: string
    bio: string
  } | null
  superadmin_slots: Array<{
    slot_number: number
    user_id: string | null
    display_name?: string
    username?: string
    avatar_url?: string
    role_title?: string
    church_name?: string
    bio?: string
    occupied?: boolean
  }>
  admins: Array<{
    id: string
    role?: 'admin' | 'moderator'
    display_name: string
    username?: string
    avatar_url?: string
    role_title?: string
    church_name?: string
    bio?: string
  }>
} | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('get_public_contact_governance')
  if (error || !data || typeof data !== 'object') return null
  return data as {
    owner: {
      id: string
      username: string
      display_name: string
      avatar_url: string
      role_title: string
      church_name: string
      bio: string
    } | null
    superadmin_slots: Array<{
      slot_number: number
      user_id: string | null
      display_name?: string
      username?: string
      avatar_url?: string
      role_title?: string
      church_name?: string
      bio?: string
      occupied?: boolean
    }>
    admins: Array<{
      id: string
      role?: 'admin' | 'moderator'
      display_name: string
      username?: string
      avatar_url?: string
      role_title?: string
      church_name?: string
      bio?: string
    }>
  }
}

export async function fetchOwnerGovernanceOverview(): Promise<{
  overview: OwnerGovernanceOverview | null
  error: string | null
}> {
  if (!supabase) return { overview: null, error: 'Supabase not configured.' }
  const { data, error } = await supabase.rpc('owner_get_governance_overview')
  if (error) return { overview: null, error: getSupabaseErrorMessage(error) }
  return { overview: (data as OwnerGovernanceOverview) ?? null, error: null }
}

export interface AuditLogFilterParams {
  limit?: number
  offset?: number
  actorType?: AuditActorType | ''
  actorId?: string | null
  entityTable?: string
  actionQuery?: string
  search?: string
  fromTs?: string | null
  toTs?: string | null
}

export async function fetchOwnerAuditLogs(
  filters: AuditLogFilterParams = {}
): Promise<{ logs: PlatformAuditLog[]; error: string | null }> {
  if (!supabase) return { logs: [], error: 'Supabase not configured.' }
  const { data, error } = await supabase.rpc('owner_list_audit_logs', {
    p_limit: filters.limit ?? 100,
    p_offset: filters.offset ?? 0,
    p_actor_type: filters.actorType || null,
    p_actor_id: filters.actorId || null,
    p_entity_table: filters.entityTable || null,
    p_action_query: filters.actionQuery || null,
    p_search: filters.search || null,
    p_from_ts: filters.fromTs || null,
    p_to_ts: filters.toTs || null,
  })
  if (error) return { logs: [], error: getSupabaseErrorMessage(error) }
  return { logs: (data ?? []) as PlatformAuditLog[], error: null }
}

// ============================================================================
// PHASE 1 GOVERNANCE: PRESENTATION REVIEWS, CURATED RESOURCES & HERO BRANDING
// ============================================================================

export interface AdminPresentationReviewRow extends Presentation {
  publication_status?: PresentationPublicationStatus
  review_note?: string
  submitted_at?: string | null
  reviewed_by?: string | null
  reviewed_at?: string | null
  published_at?: string | null
}

export async function fetchAdminReviewPresentations(): Promise<{
  presentations: AdminPresentationReviewRow[]
  error: string | null
}> {
  if (!supabase) return { presentations: [], error: 'Supabase not configured.' }
  const { data, error } = await supabase
    .from('presentations')
    .select('*')
    .in('publication_status', ['under_review', 'published', 'rejected'])
    .order('updated_at', { ascending: false })
  if (error) return { presentations: [], error: getSupabaseErrorMessage(error) }
  return { presentations: (data ?? []) as AdminPresentationReviewRow[], error: null }
}

export async function adminReviewPresentation(
  presentationId: string,
  decision: 'published' | 'rejected',
  reviewNote = ''
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('review_presentation_publication', {
    p_presentation_id: presentationId,
    p_decision: decision,
    p_review_note: reviewNote.trim(),
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function fetchAdminCuratedCatalogs(): Promise<{
  masterSlides: MasterSlideTemplateRecord[]
  backgrounds: BackgroundAssetRecord[]
  error: string | null
}> {
  if (!supabase) return { masterSlides: [], backgrounds: [], error: 'Supabase not configured.' }
  const [mstRes, bgRes] = await Promise.all([
    supabase.from('master_slide_templates').select('*').order('created_at', { ascending: false }),
    supabase.from('background_assets').select('*').order('created_at', { ascending: false }),
  ])
  const err = mstRes.error || bgRes.error
  return {
    masterSlides: (mstRes.data ?? []) as MasterSlideTemplateRecord[],
    backgrounds: (bgRes.data ?? []) as BackgroundAssetRecord[],
    error: err ? getSupabaseErrorMessage(err) : null,
  }
}

export async function adminSetCuratedResourceApproval(
  resourceTable: 'templates' | 'master_slide_templates' | 'background_assets',
  resourceId: string,
  flags: {
    isPlatformApproved?: boolean | null
    isFeatured?: boolean | null
    isBuiltin?: boolean | null
    isPublic?: boolean | null
  }
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resourceId)) {
    return { error: 'Edit starter item globally first before setting approval flags.' }
  }
  const { error } = await supabase.rpc('admin_set_curated_resource_approval', {
    p_resource_table: resourceTable,
    p_resource_id: resourceId,
    p_is_platform_approved: flags.isPlatformApproved ?? null,
    p_is_featured: flags.isFeatured ?? null,
    p_is_builtin: flags.isBuiltin ?? null,
    p_is_public: flags.isPublic ?? null,
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function uploadPlatformBrandingImage(
  file: File,
  folder: 'hero' | 'contact' | 'seats' = 'contact'
): Promise<{ url: string | null; error: string | null }> {
  if (!supabase) return { url: null, error: 'Supabase not configured.' }
  const allowedTypes = new Set(['image/png', 'image/webp', 'image/jpeg', 'image/avif'])
  if (!allowedTypes.has(file.type)) {
    return { url: null, error: 'Please upload a PNG, WEBP, JPG, or AVIF image.' }
  }
  if (file.size > 5 * 1024 * 1024) {
    return { url: null, error: 'Image must be 5 MB or smaller.' }
  }
  const ext = (file.name.split('.').pop() || 'webp').toLowerCase().replace(/[^a-z0-9]/g, '')
  const safeExt = ['png', 'webp', 'jpg', 'jpeg', 'avif'].includes(ext) ? ext : 'webp'
  // Align with Migration 018 platform-branding Storage RLS (^(hero|branding)/...)
  const storagePrefix = folder === 'hero' ? 'hero' : `branding/${folder}`
  const objectPath = `${storagePrefix}-${Date.now()}.${safeExt}`
  const { error: uploadErr } = await supabase.storage
    .from('platform-branding')
    .upload(objectPath, file, { upsert: true })
  if (uploadErr) return { url: null, error: getSupabaseErrorMessage(uploadErr) }

  void supabase
    .rpc('record_storage_audit_event', {
      p_bucket_id: 'platform-branding',
      p_object_path: objectPath,
      p_operation: 'upload',
    })
    .then(() => {}, () => {})

  const { data } = supabase.storage.from('platform-branding').getPublicUrl(objectPath)
  return { url: data.publicUrl, error: null }
}

export async function uploadPlatformHeroImage(
  file: File
): Promise<{ url: string | null; error: string | null }> {
  return uploadPlatformBrandingImage(file, 'hero')
}

export async function adminSetHomepageHero(
  config: Partial<HeroBrandingConfig>
): Promise<{ branding: HeroBrandingConfig | null; error: string | null }> {
  if (!supabase) return { branding: null, error: 'Supabase not configured.' }
  const { data, error } = await supabase.rpc('admin_set_homepage_hero', {
    p_config: config,
  })
  if (error) return { branding: null, error: getSupabaseErrorMessage(error) }
  return { branding: (data as HeroBrandingConfig) ?? null, error: null }
}

export async function adminSetHomepageContent(
  copy: Partial<HomepageCopyConfig>,
  updatedBy: string
): Promise<{ copy: HomepageCopyConfig | null; error: string | null }> {
  if (!supabase) return { copy: null, error: 'Supabase not configured.' }
  const normalized = resolveHomepageCopyConfig(copy)
  const { error } = await adminUpsertPlatformSetting(
    'homepage_content',
    normalized as unknown as Record<string, unknown>,
    'Public homepage hero copy, CTAs, dashboard title, and sanctuary banner',
    true,
    updatedBy
  )
  if (error) return { copy: null, error }
  return { copy: normalized, error: null }
}

export async function fetchSongMergeReferenceCounts(
  secondarySongId: string,
  allCatalogSongs: Array<{
    occasion_tags?: string[]
    is_public?: boolean
    moderation_status?: ModerationStatus
  }> = []
): Promise<{
  favourites: number
  likes: number
  votes: number
  comments: number
  suggestions: number
  collections: number
  servicePlans: number
  presentations: number
  variantChildren: number
}> {
  const variantChildren = allCatalogSongs.filter((s) => {
    const meta = parseSongVariantMeta({
      occasion_tags: s.occasion_tags ?? [],
      is_public: s.is_public ?? true,
      moderation_status: s.moderation_status,
    })
    return meta.parentSongId === secondarySongId || meta.remixOfId === secondarySongId
  }).length

  if (!supabase || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(secondarySongId)) {
    return {
      favourites: 0,
      likes: 0,
      votes: 0,
      comments: 0,
      suggestions: 0,
      collections: 0,
      servicePlans: 0,
      presentations: 0,
      variantChildren,
    }
  }

  // Prefer SECURITY DEFINER admin RPC (023/027+) when deployed so private user favourites/collections/plans count accurately
  try {
    const { data: rpcCounts, error: rpcErr } = await supabase.rpc('get_song_merge_reference_counts_admin', {
      p_song_id: secondarySongId,
    })
    if (!rpcErr && rpcCounts && typeof rpcCounts === 'object') {
      const c = rpcCounts as Record<string, unknown>
      let presentationsCount = Number(c.presentations) || 0
      if (c.presentations === undefined) {
        const { count } = await supabase
          .from('presentations')
          .select('*', { count: 'exact', head: true })
          .eq('song_id', secondarySongId)
        presentationsCount = count ?? 0
      }
      return {
        favourites: Number(c.favourites) || 0,
        likes: Number(c.likes) || 0,
        votes: Number(c.votes) || 0,
        comments: Number(c.comments) || 0,
        suggestions: Number(c.suggestions) || 0,
        collections: Number(c.collections) || 0,
        servicePlans: Number(c.servicePlans) || 0,
        presentations: presentationsCount,
        variantChildren,
      }
    }
  } catch {
    // Fallback cleanly to direct read queries if Migration 023 is not yet applied
  }

  const countTable = async (
    table: string,
    filters: Array<[string, string]>
  ): Promise<number> => {
    try {
      let q = supabase!.from(table).select('*', { count: 'exact', head: true })
      for (const [col, val] of filters) q = q.eq(col, val)
      const { count } = await q
      return count ?? 0
    } catch {
      return 0
    }
  }

  const [favourites, likes, votes, comments, suggestions, collections, servicePlans, presentations] = await Promise.all([
    countTable('song_favourites', [['song_id', secondarySongId]]),
    countTable('content_likes', [['content_type', 'song'], ['content_id', secondarySongId]]),
    countTable('content_votes', [['content_type', 'song'], ['content_id', secondarySongId]]),
    countTable('comments', [['resource_type', 'song'], ['resource_id', secondarySongId]]),
    countTable('song_edit_suggestions', [['song_id', secondarySongId]]),
    countTable('collection_songs', [['song_id', secondarySongId]]),
    countTable('service_plan_items', [['song_id', secondarySongId]]),
    countTable('presentations', [['song_id', secondarySongId]]),
  ])

  return {
    favourites,
    likes,
    votes,
    comments,
    suggestions,
    collections,
    servicePlans,
    presentations,
    variantChildren,
  }
}

export interface SongMergeHistoryRecord {
  id: string
  canonical_song_id: string
  merged_song_id: string
  canonical_song_title: string
  merged_song_title: string
  merged_by: string | null
  merge_reason: string
  merge_status: 'merged' | 'reverted'
  reverted_by: string | null
  reverted_at: string | null
  created_at: string
  moved_references?: Record<string, unknown>
}

export async function fetchSongMergeHistory(): Promise<{
  history: SongMergeHistoryRecord[]
  backendReady: boolean
}> {
  if (!supabase) return { history: [], backendReady: false }
  const { data, error } = await supabase
    .from('song_merge_history')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) {
    return { history: [], backendReady: false }
  }
  return { history: (data as SongMergeHistoryRecord[]) ?? [], backendReady: true }
}

export async function adminMergeDuplicateSongs(params: {
  primarySongId: string
  secondarySongId: string
  reason: string
}): Promise<{ mergeId: string | null; error: string | null }> {
  if (!supabase) return { mergeId: null, error: 'Supabase not configured.' }
  const { data, error } = await supabase.rpc('admin_merge_duplicate_songs', {
    p_primary_song_id: params.primarySongId,
    p_secondary_song_id: params.secondarySongId,
    p_reason: params.reason.trim(),
  })
  if (error) {
    const code = (error as { code?: string }).code || ''
    if (code === 'PGRST202' || /admin_merge_duplicate_songs/i.test(error.message || '')) {
      return {
        mergeId: null,
        error: 'Atomic merge requires executing Migration 027 in Supabase SQL Editor first.',
      }
    }
    return { mergeId: null, error: getSupabaseErrorMessage(error) }
  }
  return { mergeId: (data as string) || null, error: null }
}

export async function adminRestoreMergedSong(mergeId: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('admin_restore_merged_song', { p_merge_id: mergeId })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function adminConsolidateSongAsVersion(params: {
  canonicalSongId: string
  variantSongId: string
  versionLabel?: string
  reason?: string
}): Promise<{ versionId: string | null; error: string | null }> {
  if (!supabase) return { versionId: null, error: 'Supabase not configured.' }
  const { data, error } = await supabase.rpc('admin_consolidate_song_as_version', {
    p_canonical_song_id: params.canonicalSongId,
    p_variant_song_id: params.variantSongId,
    p_version_label: (params.versionLabel || '').trim(),
    p_reason: (params.reason || '').trim(),
  })
  if (error) {
    const code = (error as { code?: string }).code || ''
    if (code === 'PGRST202' || /admin_consolidate_song_as_version/i.test(error.message || '')) {
      return {
        versionId: null,
        error:
          'Server-side version consolidation RPC requires executing Migration 029 in Supabase SQL Editor first (songs remain grouped safely in the UI meanwhile).',
      }
    }
    return { versionId: null, error: getSupabaseErrorMessage(error) }
  }
  return { versionId: (data as string) || null, error: null }
}

export interface TemplateMergeHistoryRecord {
  id: string
  canonical_template_id: string
  merged_template_id: string
  canonical_template_title: string
  merged_template_title: string
  merged_by: string | null
  merge_reason: string
  merge_status: 'merged' | 'reverted'
  reverted_by: string | null
  reverted_at: string | null
  created_at: string
  moved_references?: Record<string, unknown>
}

export async function fetchTemplateMergeReferenceCounts(templateId: string): Promise<{
  favourites: number
  copies: number
  likes: number
  votes: number
  comments: number
}> {
  if (!supabase || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(templateId)) {
    return { favourites: 0, copies: 0, likes: 0, votes: 0, comments: 0 }
  }
  try {
    const { data, error } = await supabase.rpc('get_template_merge_reference_counts_admin', {
      p_template_id: templateId,
    })
    if (!error && data && typeof data === 'object') {
      const c = data as Record<string, unknown>
      return {
        favourites: Number(c.favourites) || 0,
        copies: Number(c.copies) || 0,
        likes: Number(c.likes) || 0,
        votes: Number(c.votes) || 0,
        comments: Number(c.comments) || 0,
      }
    }
  } catch {
    // Fallback below if Migration 028 hasn't run remotely yet
  }
  const countTable = async (table: string, filters: Array<[string, string]>): Promise<number> => {
    try {
      let q = supabase!.from(table).select('*', { count: 'exact', head: true })
      for (const [k, v] of filters) q = q.eq(k, v)
      const { count } = await q
      return count ?? 0
    } catch {
      return 0
    }
  }
  const [favourites, copies, likes, votes, comments] = await Promise.all([
    countTable('template_favourites', [['template_id', templateId]]),
    countTable('template_copies', [['template_id', templateId]]),
    countTable('content_likes', [['content_type', 'template'], ['content_id', templateId]]),
    countTable('content_votes', [['content_type', 'template'], ['content_id', templateId]]),
    countTable('comments', [['resource_type', 'template'], ['resource_id', templateId]]),
  ])
  return { favourites, copies, likes, votes, comments }
}

export async function fetchTemplateMergeHistory(): Promise<{
  history: TemplateMergeHistoryRecord[]
  backendReady: boolean
}> {
  if (!supabase) return { history: [], backendReady: false }
  const { data, error } = await supabase
    .from('template_merge_history')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) return { history: [], backendReady: false }
  return { history: (data as TemplateMergeHistoryRecord[]) ?? [], backendReady: true }
}

export async function adminMergeDuplicateTemplates(params: {
  primaryTemplateId: string
  secondaryTemplateId: string
  reason: string
}): Promise<{ mergeId: string | null; error: string | null }> {
  if (!supabase) return { mergeId: null, error: 'Supabase not configured.' }
  const { data, error } = await supabase.rpc('admin_merge_duplicate_templates', {
    p_primary_template_id: params.primaryTemplateId,
    p_secondary_template_id: params.secondaryTemplateId,
    p_reason: params.reason.trim(),
  })
  if (error) {
    const code = (error as { code?: string }).code || ''
    if (code === 'PGRST202' || /admin_merge_duplicate_templates/i.test(error.message || '')) {
      return {
        mergeId: null,
        error: 'Atomic template merge requires executing Migration 028 in Supabase SQL Editor first.',
      }
    }
    return { mergeId: null, error: getSupabaseErrorMessage(error) }
  }
  return { mergeId: (data as string) || null, error: null }
}

export async function adminRestoreMergedTemplate(mergeId: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.rpc('admin_restore_merged_template', { p_merge_id: mergeId })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}
