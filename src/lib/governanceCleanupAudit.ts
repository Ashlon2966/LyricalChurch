import { SEED_SONGS, SEED_TEMPLATES } from '../data/seedSongs.ts'
import type { AdminUserRecord } from '../services/adminStore.ts'
import type { Song, Template } from '../types/database.ts'

export interface CleanupSongImpactItem {
  id: string
  title: string
  slug: string
  provenance: 'system_seed' | 'user_created' | 'derived_from_seed'
  createdBy: string | null
  coverUrl: string
  hasUserUploadedMedia: boolean
  reason: string
}

export interface SystemContentCleanupImpactReport {
  generatedAt: string
  proposedSystemSongs: CleanupSongImpactItem[]
  preservedUserSongs: CleanupSongImpactItem[]
  proposedSystemTemplates: Array<{ id: string; title: string; reason: string }>
  preservedUserTemplates: Array<{ id: string; title: string; creatorId: string | null }>
  preservedUploadedArtworkCount: number
  preservedChildVariantsCount: number
  backupRecommendation: string
}

export interface AccountCleanupImpactItem {
  userId: string
  email: string
  username: string
  displayName: string
  roles: string[]
  isPermanentOwner: boolean
  ownedSongsCount: number
  ownedTemplatesCount: number
  cascadeRiskTables: string[]
  recommendedAttributionAction: 'preserve_owner' | 'reassign_content_to_owner_before_auth_delete' | 'archive_or_backup_then_delete'
}

export interface AccountCleanupImpactReport {
  generatedAt: string
  permanentOwnerId: string | null
  totalAccounts: number
  accountsToRemoveCount: number
  accounts: AccountCleanupImpactItem[]
  foreignKeyDependencies: Array<{ table: string; behavior: string; impactNote: string }>
  backupStrategyChecklist: string[]
}

const SEED_SONG_SLUGS = new Set(SEED_SONGS.map((s) => s.slug))
const SEED_TEMPLATE_IDS = new Set(SEED_TEMPLATES.map((t) => t.id))

/**
 * Classifies catalog content strictly by ownership & provenance metadata —
 * NEVER identifies system records by title or date alone.
 */
export function buildSystemContentCleanupReport(params: {
  songs: Song[]
  templates: Template[]
}): SystemContentCleanupImpactReport {
  const { songs, templates } = params
  const proposedSystemSongs: CleanupSongImpactItem[] = []
  const preservedUserSongs: CleanupSongImpactItem[] = []

  // Detect user-created variants linked via lc:parent=<id> so parent references aren't broken silently
  const referencedParentIds = new Set<string>()
  for (const s of songs) {
    if (!s.created_by) continue
    for (const tag of s.occasion_tags ?? []) {
      if (typeof tag === 'string' && tag.startsWith('lc:parent=')) {
        referencedParentIds.add(tag.slice('lc:parent='.length).trim())
      }
    }
  }

  let preservedUploadedArtworkCount = 0
  let preservedChildVariantsCount = 0

  for (const s of songs) {
    const hasUploadedArt = Boolean(
      s.cover_url &&
        (/supabase\.co\/storage/i.test(s.cover_url) || s.cover_url.startsWith('data:'))
    )
    const isSeedProvenance =
      s.created_by === null &&
      (SEED_SONG_SLUGS.has(s.slug) || /Platform Catalog|Public Domain|User Contributed/i.test(s.license_type || ''))

    if (s.created_by !== null) {
      if (hasUploadedArt) preservedUploadedArtworkCount += 1
      const isDerived = (s.occasion_tags ?? []).some(
        (t) => typeof t === 'string' && (t.startsWith('lc:parent=') || t.startsWith('lc:remix_of='))
      )
      if (isDerived) preservedChildVariantsCount += 1
      preservedUserSongs.push({
        id: s.id,
        title: s.title,
        slug: s.slug,
        provenance: isDerived ? 'derived_from_seed' : 'user_created',
        createdBy: s.created_by,
        coverUrl: s.cover_url,
        hasUserUploadedMedia: hasUploadedArt,
        reason: 'Created/owned by an authenticated user account (`created_by` IS NOT NULL).',
      })
    } else if (referencedParentIds.has(s.id)) {
      preservedUserSongs.push({
        id: s.id,
        title: s.title,
        slug: s.slug,
        provenance: 'system_seed',
        createdBy: null,
        coverUrl: s.cover_url,
        hasUserUploadedMedia: hasUploadedArt,
        reason: 'Protected: user-created alternate versions reference this song ID as `lc:parent`.',
      })
    } else if (isSeedProvenance) {
      proposedSystemSongs.push({
        id: s.id,
        title: s.title,
        slug: s.slug,
        provenance: 'system_seed',
        createdBy: null,
        coverUrl: s.cover_url,
        hasUserUploadedMedia: hasUploadedArt,
        reason: 'System catalog seed (`created_by IS NULL` and matching platform seed provenance).',
      })
    } else {
      preservedUserSongs.push({
        id: s.id,
        title: s.title,
        slug: s.slug,
        provenance: 'user_created',
        createdBy: null,
        coverUrl: s.cover_url,
        hasUserUploadedMedia: hasUploadedArt,
        reason: 'Retained conservatively: `created_by IS NULL` but provenance does not match default seed slugs.',
      })
    }
  }

  const proposedSystemTemplates: Array<{ id: string; title: string; reason: string }> = []
  const preservedUserTemplates: Array<{ id: string; title: string; creatorId: string | null }> = []

  for (const t of templates) {
    const isSystem = t.creator_id === null && (SEED_TEMPLATE_IDS.has(t.id) || (t.tags ?? []).includes('seed'))
    if (isSystem) {
      proposedSystemTemplates.push({
        id: t.id,
        title: t.title,
        reason: 'Built-in system template (`creator_id IS NULL` with seed provenance).',
      })
    } else {
      preservedUserTemplates.push({
        id: t.id,
        title: t.title,
        creatorId: t.creator_id ?? null,
      })
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    proposedSystemSongs,
    preservedUserSongs,
    proposedSystemTemplates,
    preservedUserTemplates,
    preservedUploadedArtworkCount,
    preservedChildVariantsCount,
    backupRecommendation:
      'Export full JSON catalog backup (songs, lyrics, chords, templates, storage object paths) before approving any SQL deletion of unreferenced system seed rows.',
  }
}

export function buildAccountCleanupImpactReport(params: {
  users: AdminUserRecord[]
  songs: Song[]
  templates: Template[]
  permanentOwnerId: string | null
}): AccountCleanupImpactReport {
  const { users, songs, templates, permanentOwnerId } = params
  const songCounts = new Map<string, number>()
  const templateCounts = new Map<string, number>()

  for (const s of songs) {
    if (s.created_by) songCounts.set(s.created_by, (songCounts.get(s.created_by) ?? 0) + 1)
  }
  for (const t of templates) {
    if (t.creator_id) templateCounts.set(t.creator_id, (templateCounts.get(t.creator_id) ?? 0) + 1)
  }

  const items: AccountCleanupImpactItem[] = users.map((u) => {
    const uid = u.profile.id
    const isOwner = Boolean(
      (permanentOwnerId && uid === permanentOwnerId) || u.roles.includes('owner')
    )
    const ownedSongs = songCounts.get(uid) ?? 0
    const ownedTemplates = templateCounts.get(uid) ?? 0
    const hasContent = ownedSongs > 0 || ownedTemplates > 0
    return {
      userId: uid,
      email: u.profile.email,
      username: u.profile.username || '',
      displayName: u.profile.display_name || u.profile.full_name || u.profile.email,
      roles: u.roles,
      isPermanentOwner: isOwner,
      ownedSongsCount: ownedSongs,
      ownedTemplatesCount: ownedTemplates,
      cascadeRiskTables: isOwner
        ? []
        : ['presentations (ON DELETE CASCADE)', 'collections (ON DELETE CASCADE)', 'service_plans (ON DELETE CASCADE)', 'bible_notes (ON DELETE CASCADE)'],
      recommendedAttributionAction: isOwner
        ? 'preserve_owner'
        : hasContent
          ? 'reassign_content_to_owner_before_auth_delete'
          : 'archive_or_backup_then_delete',
    }
  })

  return {
    generatedAt: new Date().toISOString(),
    permanentOwnerId,
    totalAccounts: items.length,
    accountsToRemoveCount: items.filter((a) => !a.isPermanentOwner).length,
    accounts: items,
    foreignKeyDependencies: [
      {
        table: 'public.songs / public.templates',
        behavior: 'ON DELETE SET NULL (`created_by` / `creator_id`)',
        impactNote: 'Preserves rows when user is deleted, but historical contributor attribution (`@username`) clears unless archived into credits metadata first.',
      },
      {
        table: 'public.presentations / public.collections / public.service_plans / public.bible_notes',
        behavior: 'ON DELETE CASCADE',
        impactNote: 'Deleting an Auth user cascades and deletes their personal decks, plans, collections, and notes unless exported or reassigned first.',
      },
      {
        table: 'public.platform_audit_logs',
        behavior: 'Historical audit trail',
        impactNote: 'Owner audit records must remain intact and never be cleared during non-Owner cleanup.',
      },
    ],
    backupStrategyChecklist: [
      '1. Capture a full Supabase database snapshot / pg_dump before any account deletion.',
      '2. Preserve attribution string (e.g. `Contributed by DisplayName`) inside `songs.credits` before unlinking `created_by`.',
      '3. Export or reassign any needed non-Owner `presentations`, `collections`, and `service_plans` before deleting Auth accounts.',
      '4. Vacate any occupied `superadmin_slots` via Owner Governance BEFORE deleting a slot holder.',
      '5. Keep the permanent Owner account UUID untouched and verified after cleanup.',
    ],
  }
}

export function validateCapacityAdjustment(params: {
  nextCapacity: number
  occupiedCount: number
  highestOccupiedIndex?: number
  minAllowed: number
  maxAllowed: number
  label: string
}): { ok: boolean; error?: string } {
  const { nextCapacity, occupiedCount, highestOccupiedIndex = occupiedCount, minAllowed, maxAllowed, label } = params
  if (!Number.isFinite(nextCapacity) || nextCapacity < minAllowed || nextCapacity > maxAllowed) {
    return { ok: false, error: `${label} capacity must be between ${minAllowed} and ${maxAllowed}.` }
  }
  const requiredFloor = Math.max(occupiedCount, highestOccupiedIndex)
  if (nextCapacity < requiredFloor) {
    return {
      ok: false,
      error: `Cannot reduce ${label} capacity to ${nextCapacity}: ${requiredFloor} seat(s)/slot(s) are currently occupied. Vacate or reassign affected accounts first.`,
    }
  }
  return { ok: true }
}
