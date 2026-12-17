import type { AdminOverviewStats, AdminUserRecord } from '../services/adminStore.ts'
import type {
  ContentReport,
  ModerationStatus,
  PlatformRole,
  PlatformSetting,
  ReportStatus,
  Song,
  SongEditSuggestion,
  Template,
} from '../types/database.ts'

export function patchAdminUserRoleInList(
  users: AdminUserRecord[],
  targetUserId: string,
  role: PlatformRole,
  action: 'grant' | 'revoke'
): AdminUserRecord[] {
  return users.map((u) => {
    if (u.profile.id !== targetUserId) return u
    const nextRoles =
      action === 'grant'
        ? Array.from(new Set([...u.roles, role]))
        : u.roles.filter((r) => r !== role)
    return { ...u, roles: nextRoles }
  })
}

export function patchAdminUserStatusInList(
  users: AdminUserRecord[],
  targetUserId: string,
  nextStatus: 'active' | 'suspended',
  reason?: string
): AdminUserRecord[] {
  return users.map((u) =>
    u.profile.id === targetUserId
      ? {
          ...u,
          profile: {
            ...u.profile,
            account_status: nextStatus,
            suspended_reason: nextStatus === 'suspended' ? reason ?? u.profile.suspended_reason : '',
          },
        }
      : u
  )
}

export function patchAdminUserProfileInList(
  users: AdminUserRecord[],
  targetUserId: string,
  updates: Partial<AdminUserRecord['profile']>
): AdminUserRecord[] {
  return users.map((u) =>
    u.profile.id === targetUserId
      ? { ...u, profile: { ...u.profile, ...updates } }
      : u
  )
}

export function patchSongModerationInList(
  songs: Song[],
  songId: string,
  moderationStatus: ModerationStatus,
  isFeatured: boolean
): Song[] {
  return songs.map((s) =>
    s.id === songId
      ? { ...s, moderation_status: moderationStatus, is_featured: isFeatured }
      : s
  )
}

export function patchSongInAdminList(songs: Song[], updated: Song): Song[] {
  const exists = songs.some((s) => s.id === updated.id)
  return exists
    ? songs.map((s) => (s.id === updated.id ? { ...s, ...updated } : s))
    : [updated, ...songs]
}

export function patchTemplateModerationInList(
  templates: Template[],
  templateId: string,
  moderationStatus: ModerationStatus,
  isFeatured: boolean
): Template[] {
  return templates.map((t) =>
    t.id === templateId
      ? { ...t, moderation_status: moderationStatus, is_featured: isFeatured }
      : t
  )
}

export function patchSuggestionDecisionInList<T extends SongEditSuggestion>(
  suggestions: T[],
  suggestionId: string,
  decision: 'accepted' | 'rejected',
  note?: string,
  reviewedBy?: string | null
): T[] {
  return suggestions.map((s) =>
    s.id === suggestionId
      ? {
          ...s,
          status: decision,
          moderation_note: note ?? s.moderation_note,
          reviewer_id: reviewedBy ?? s.reviewer_id,
          decided_at: new Date().toISOString(),
        }
      : s
  )
}

export function patchReportResolutionInList(
  reports: ContentReport[],
  reportId: string,
  status: ReportStatus,
  actionTaken?: string,
  moderationNote?: string
): ContentReport[] {
  return reports.map((r) =>
    r.id === reportId
      ? {
          ...r,
          status,
          action_taken: actionTaken ?? r.action_taken,
          moderation_note: moderationNote ?? r.moderation_note,
          resolved_at:
            status === 'resolved' || status === 'rejected'
              ? new Date().toISOString()
              : r.resolved_at,
        }
      : r
  )
}

export function upsertPlatformSettingInList(
  settings: PlatformSetting[],
  key: string,
  value: Record<string, unknown>,
  isPublic: boolean,
  updatedBy: string
): PlatformSetting[] {
  const now = new Date().toISOString()
  const exists = settings.some((s) => s.key === key)
  if (exists) {
    return settings.map((s) =>
      s.key === key ? { ...s, value, is_public: isPublic, updated_by: updatedBy, updated_at: now } : s
    )
  }
  return [
    { key, value, description: '', is_public: isPublic, updated_by: updatedBy, updated_at: now },
    ...settings,
  ]
}

export function removeEntityById<T extends { id: string }>(items: T[], id: string): T[] {
  return items.filter((item) => item.id !== id)
}

export function adjustAdminOverviewCounts(
  overview: AdminOverviewStats | null,
  delta: Partial<AdminOverviewStats>
): AdminOverviewStats | null {
  if (!overview) return null
  return {
    ...overview,
    total_users: Math.max(0, overview.total_users + (delta.total_users ?? 0)),
    active_users: Math.max(0, overview.active_users + (delta.active_users ?? 0)),
    suspended_users: Math.max(0, overview.suspended_users + (delta.suspended_users ?? 0)),
    total_songs: Math.max(0, overview.total_songs + (delta.total_songs ?? 0)),
    total_templates: Math.max(0, overview.total_templates + (delta.total_templates ?? 0)),
    pending_suggestions: Math.max(0, overview.pending_suggestions + (delta.pending_suggestions ?? 0)),
    pending_reports: Math.max(0, overview.pending_reports + (delta.pending_reports ?? 0)),
  }
}
