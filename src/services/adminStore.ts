import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import type {
  ActivityLogItem,
  AdminVoteStats,
  AuditActorType,
  ContentReport,
  ModerationStatus,
  OwnerGovernanceOverview,
  PlatformAuditLog,
  PlatformRole,
  PlatformSetting,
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
  const { error } = await supabase.rpc('admin_moderate_content', {
    p_content_type: contentType,
    p_content_id: contentId,
    p_moderation_status: moderationStatus,
    p_is_featured: isFeatured,
    p_moderation_note: note.trim(),
  })
  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function adminDeleteSong(songId: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.from('songs').delete().eq('id', songId)
  return { error: error ? getSupabaseErrorMessage(error) : null }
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

export async function adminDeleteTemplate(templateId: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  const { error } = await supabase.from('templates').delete().eq('id', templateId)
  return { error: error ? getSupabaseErrorMessage(error) : null }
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
  slotNumber: 1 | 2 | 3 | 4 | 5,
  action: 'assign' | 'vacate' | 'move_up' | 'move_down',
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
