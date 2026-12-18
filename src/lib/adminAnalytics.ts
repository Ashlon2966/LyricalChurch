import type {
  ActivityLogItem,
  ContentReport,
  Song,
  SongEditSuggestion,
  Template,
} from '../types/database.ts'
import type { AdminPresentationReviewRow, AdminUserRecord } from '../services/adminStore.ts'

export interface DailyChangePoint {
  isoDate: string
  dayLabel: string
  count: number
  topAction: string
}

export interface StatBarSegment {
  label: string
  count: number
  color: string
  detail: string
}

export function filterLogsByBaseline<T extends { created_at: string }>(
  logs: T[],
  baselineIso: string | null | undefined
): T[] {
  if (!baselineIso) return logs
  const baseMs = Date.parse(baselineIso)
  if (Number.isNaN(baseMs)) return logs
  return logs.filter((entry) => {
    const t = Date.parse(entry.created_at)
    return !Number.isNaN(t) && t >= baseMs
  })
}

export function buildDailyChangeSeries<T extends { created_at: string; action?: string }>(
  logs: T[],
  days = 7,
  nowDate = new Date()
): DailyChangePoint[] {
  const safeDays = Math.max(3, Math.min(30, days))
  const buckets = new Map<string, { count: number; actions: Record<string, number> }>()

  const keys: string[] = []
  for (let i = safeDays - 1; i >= 0; i -= 1) {
    const d = new Date(nowDate)
    d.setUTCHours(0, 0, 0, 0)
    d.setUTCDate(d.getUTCDate() - i)
    const key = d.toISOString().slice(0, 10)
    keys.push(key)
    buckets.set(key, { count: 0, actions: {} })
  }

  for (const log of logs) {
    const parsed = Date.parse(log.created_at)
    if (Number.isNaN(parsed)) continue
    const key = new Date(parsed).toISOString().slice(0, 10)
    const bucket = buckets.get(key)
    if (!bucket) continue
    bucket.count += 1
    const act = log.action || 'change'
    bucket.actions[act] = (bucket.actions[act] ?? 0) + 1
  }

  return keys.map((isoDate) => {
    const b = buckets.get(isoDate)!
    const topAction =
      Object.entries(b.actions).sort((a, c) => c[1] - a[1])[0]?.[0] ?? 'none'
    const dt = new Date(`${isoDate}T00:00:00Z`)
    const dayLabel = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    return {
      isoDate,
      dayLabel,
      count: b.count,
      topAction,
    }
  })
}

export function buildActionTypeDistribution<T extends { action?: string }>(
  logs: T[],
  limit = 6
): StatBarSegment[] {
  const counts = new Map<string, number>()
  for (const entry of logs) {
    const act = (entry.action || 'activity').trim()
    counts.set(act, (counts.get(act) ?? 0) + 1)
  }
  const colors = ['#8B5CF6', '#10B981', '#F59E0B', '#38BDF8', '#EC4899', '#A78BFA']
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([action, count], idx) => ({
      label: action.replace(/_/g, ' '),
      count,
      color: colors[idx % colors.length],
      detail: `${count} recorded change event${count === 1 ? '' : 's'}`,
    }))
}

export function buildOverviewDistribution(params: {
  users: AdminUserRecord[]
  songs: Song[]
  templates: Template[]
  reviewPresentations: AdminPresentationReviewRow[]
  suggestions: SongEditSuggestion[]
  reports: ContentReport[]
  logs: ActivityLogItem[]
  baselineIso: string | null
}) {
  const { users, songs, templates, reviewPresentations, suggestions, reports, logs, baselineIso } = params
  const scopedLogs = filterLogsByBaseline(logs, baselineIso)
  const dailySeries = buildDailyChangeSeries(scopedLogs, 7)
  const actionBreakdown = buildActionTypeDistribution(scopedLogs, 6)

  const songStats: StatBarSegment[] = [
    {
      label: 'Published',
      count: songs.filter((s) => s.is_public !== false && (s.moderation_status || 'published') === 'published').length,
      color: '#10B981',
      detail: 'Live in the public Christian song library',
    },
    {
      label: 'Private / In Review',
      count: songs.filter((s) => s.is_public === false || s.moderation_status === 'unpublished').length,
      color: '#F59E0B',
      detail: 'Private user library drafts or awaiting review',
    },
    {
      label: 'Hidden / Removed',
      count: songs.filter((s) => s.moderation_status === 'hidden' || s.moderation_status === 'removed').length,
      color: '#EF4444',
      detail: 'Restricted by moderation',
    },
  ]

  const deckStats: StatBarSegment[] = [
    {
      label: 'Published Decks',
      count: reviewPresentations.filter((p) => (p.publication_status || (p.is_public ? 'published' : 'draft')) === 'published').length,
      color: '#8B5CF6',
      detail: 'Approved for public worship showcase',
    },
    {
      label: 'Under Review',
      count: reviewPresentations.filter((p) => p.publication_status === 'under_review').length,
      color: '#F59E0B',
      detail: 'Awaiting Superadmin/Admin approval',
    },
    {
      label: 'Returned / Rejected',
      count: reviewPresentations.filter((p) => p.publication_status === 'rejected').length,
      color: '#EF4444',
      detail: 'Returned to creator for revisions',
    },
  ]

  const healthStats: StatBarSegment[] = [
    {
      label: 'Active Members',
      count: users.filter((u) => u.profile.account_status !== 'suspended').length,
      color: '#38BDF8',
      detail: 'Accounts in good standing',
    },
    {
      label: 'Approved Templates',
      count: templates.filter((t) => t.is_platform_approved !== false && (t.moderation_status || 'published') === 'published').length,
      color: '#A78BFA',
      detail: 'Curated & published slide templates',
    },
    {
      label: 'Open Suggestions',
      count: suggestions.filter((s) => s.status === 'pending').length,
      color: '#F59E0B',
      detail: 'Song edit suggestions pending review',
    },
    {
      label: 'Open Reports',
      count: reports.filter((r) => r.status === 'pending').length,
      color: '#F43F5E',
      detail: 'Flagged items requiring moderation',
    },
  ]

  return {
    scopedLogs,
    dailySeries,
    actionBreakdown,
    songStats,
    deckStats,
    healthStats,
  }
}
