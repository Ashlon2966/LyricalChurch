import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { buildCanonicalSongCatalog } from '../src/lib/songCanonical.ts'
import { SEED_SONGS } from '../src/data/seedSongs.ts'
import {
  getSongDetailUnified,
  listSongsUnified,
  type SongQueryClient,
} from '../src/services/songStore.ts'
import {
  buildPresentationUpdateFields,
  SyncCoordinator,
  type SyncStorageAdapter,
} from '../src/services/syncEngine.ts'
import type { SyncOperationRecord } from '../src/services/localCache.ts'
import type { Song, SongVersionRecord } from '../src/types/database.ts'

const root = process.cwd()
const sql030 = readFileSync(
  path.join(root, 'supabase/migrations/030_song_deletion_governance_and_version_default.sql'),
  'utf8'
)
const songStoreSrc = readFileSync(path.join(root, 'src/services/songStore.ts'), 'utf8')
const adminStoreSrc = readFileSync(path.join(root, 'src/services/adminStore.ts'), 'utf8')
const adminPageSrc = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')
const songDetailSrc = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')

function makeSong(overrides: Partial<Song> = {}): Song {
  const now = '2026-07-01T10:00:00Z'
  return {
    id: crypto.randomUUID(),
    title: 'Sample Worship Song',
    slug: `sample-${Math.random().toString(36).slice(2, 8)}`,
    artist_id: null,
    artist_name: 'Worship Collective',
    worship_band: 'Worship Collective',
    original_key: 'G',
    tempo_bpm: 76,
    time_signature: '4/4',
    language: 'English',
    category_id: null,
    category_name: 'Praise',
    mood_tags: [],
    occasion_tags: ['Sunday Worship'],
    bible_references: 'Psalm 95:1',
    description: '',
    cover_url: '',
    youtube_url: '',
    youtube_videos: [],
    credits: '',
    copyright_info: 'User Contributed',
    license_type: 'User Contributed',
    is_public_domain: false,
    has_lyrics: true,
    has_chords: true,
    has_presentation: false,
    is_featured: false,
    is_public: true,
    moderation_status: 'published',
    popularity_score: 70,
    workspace_id: null,
    created_by: 'user-regular-1',
    created_at: now,
    updated_at: now,
    ...overrides,
  }
}

function makeMockSongClient(rows: Song[]): SongQueryClient {
  return {
    from: () => ({
      select: () => ({
        order: () => ({
          range: async (from: number, to: number) => ({
            data: rows.slice(from, to + 1),
            error: null,
          }),
        }),
        eq: (col: string, val: unknown) => ({
          maybeSingle: async () => ({
            data:
              rows.find((r) => (col === 'id' ? r.id === val : r.slug === val)) ?? null,
            error: null,
          }),
        }),
      }),
    }),
  }
}

function createMemorySyncStorage(
  seed: SyncOperationRecord[] = []
): SyncStorageAdapter & { rows: Map<string, SyncOperationRecord> } {
  const rows = new Map<string, SyncOperationRecord>()
  for (const r of seed) rows.set(r.operationId, structuredClone(r))
  return {
    rows,
    async getAllForUser(userId: string) {
      return Array.from(rows.values())
        .filter((r) => r.userId === userId)
        .map((r) => structuredClone(r))
    },
    async put(item: SyncOperationRecord) {
      rows.set(item.operationId, structuredClone(item))
    },
    async remove(operationId: string, userId: string) {
      const existing = rows.get(operationId)
      if (existing && existing.userId === userId) rows.delete(operationId)
    },
  }
}

test('Scenario 1-3: Migration 030 Archive snapshots, Reversible Restore & Permanent Delete cleanup', () => {
  // 1-2. Reversible archive snapshot table & archive/restore RPCs
  assert.match(sql030, /CREATE TABLE IF NOT EXISTS public\.song_archive_snapshots/)
  assert.match(sql030, /prev_is_public\s+BOOLEAN\s+NOT NULL/)
  assert.match(sql030, /prev_moderation_status\s+TEXT\s+NOT NULL/)
  assert.match(sql030, /prev_is_featured\s+BOOLEAN\s+NOT NULL/)
  assert.match(sql030, /version_states\s+JSONB\s+NOT NULL\s+DEFAULT\s+'\[\]'::jsonb/)

  assert.match(sql030, /CREATE OR REPLACE FUNCTION public\.delete_song_safe\([\s\S]*p_song_id UUID,[\s\S]*p_permanent BOOLEAN DEFAULT TRUE/)
  assert.match(sql030, /INSERT INTO public\.song_archive_snapshots[\s\S]*ON CONFLICT \(song_id\) DO NOTHING;/)
  assert.match(sql030, /CREATE OR REPLACE FUNCTION public\.restore_archived_song_safe\(p_song_id UUID\)/)
  assert.match(sql030, /jsonb_array_elements\(v_snap\.version_states\)/)
  assert.match(sql030, /SET is_default = TRUE,[\s\S]*WHERE id = v_default_ver_id AND canonical_song_id = p_song_id/)

  // 3. Permanent delete cleans polymorphic orphans & clears presentation/service_plan/version links safely
  assert.match(sql030, /DELETE FROM public\.comments[\s\S]*resource_type = 'song' AND resource_id = p_song_id/)
  assert.match(sql030, /DELETE FROM public\.content_likes[\s\S]*content_type = 'song' AND content_id = p_song_id/)
  assert.match(sql030, /DELETE FROM public\.content_votes[\s\S]*content_type = 'song' AND content_id = p_song_id/)
  assert.match(sql030, /DELETE FROM public\.content_reports[\s\S]*content_type = 'song' AND content_id = p_song_id/)
  assert.match(sql030, /UPDATE public\.presentations[\s\S]*SET song_id = NULL, song_version_id = NULL/)
  assert.match(sql030, /UPDATE public\.service_plan_items[\s\S]*SET song_id = NULL, song_version_id = NULL/)
  assert.match(sql030, /DELETE FROM public\.song_versions WHERE canonical_song_id = p_song_id/)
  assert.match(sql030, /DELETE FROM public\.songs WHERE id = p_song_id/)
})

test('Scenario 4 & 19: Presentation FK SET NULL allowed safely on deleted song without opening published/under_review edits', () => {
  // Unforgeable _internal_tx_locks table with RLS & revoked grants
  assert.match(sql030, /CREATE TABLE IF NOT EXISTS public\._internal_tx_locks/)
  assert.match(sql030, /ALTER TABLE public\._internal_tx_locks ENABLE ROW LEVEL SECURITY/)
  assert.match(sql030, /REVOKE ALL ON TABLE public\._internal_tx_locks FROM PUBLIC, anon, authenticated/)
  assert.doesNotMatch(sql030, /current_setting\(\s*'lyricalchurch\./i)

  // Narrow FK-cleanup exception in protect_presentation_publication_lifecycle()
  assert.match(sql030, /CREATE OR REPLACE FUNCTION public\.protect_presentation_publication_lifecycle\(\)/)
  assert.match(sql030, /v_is_song_cleanup_only :=/)
  assert.match(sql030, /NOT EXISTS \(SELECT 1 FROM public\.songs s WHERE s\.id = OLD\.song_id\)/)
  assert.match(sql030, /NOT EXISTS \(SELECT 1 FROM public\.song_versions sv WHERE sv\.id = OLD\.song_version_id\)/)
  assert.match(sql030, /INSERT INTO public\._internal_tx_locks \(txid, action, target_id, actor_id\)[\s\S]*VALUES \(txid_current\(\), 'song_delete_cleanup', p_song_id, v_uid\)/)
  assert.match(sql030, /Published presentations must be withdrawn to draft before editing content/)
  assert.match(sql030, /Presentation content is locked while awaiting publication review/)
})

test('Scenario 5-9: Owner, NULL created_by, Superadmin slot hierarchy, Admin/Moderator restrictions, suspended block & draft creator rule', () => {
  assert.match(sql030, /CREATE OR REPLACE FUNCTION public\.can_actor_delete_or_archive_song\(/)
  assert.match(sql030, /IF v_is_owner THEN[\s\S]*RETURN TRUE;/)
  // NULL created_by & Owner-owned locked to Owner only
  assert.match(sql030, /IF v_song\.created_by IS NULL OR \(v_owner_id IS NOT NULL AND v_song\.created_by = v_owner_id\) THEN[\s\S]*RETURN FALSE;/)
  // Hierarchy comparison: caller rank must strictly outrank target rank unless self
  assert.match(sql030, /v_caller_slot IS NULL OR v_caller_slot >= v_target_slot/)
  // Admin & Moderator blocked from delete_song_safe / restore_archived_song_safe / 'removed' moderation
  assert.match(sql030, /v_is_super := public\.is_super_admin\(p_actor_id\);[\s\S]*IF v_is_super THEN/)
  assert.match(sql030, /v_song\.created_by = p_actor_id[\s\S]*AND v_song\.is_public = FALSE[\s\S]*AND v_song\.moderation_status = 'unpublished'[\s\S]*AND v_song\.merged_into_song_id IS NULL/)
  assert.match(sql030, /Only the permanent Owner or an authorized Superadmin can archive or restore removed songs/)
  // Suspended block
  assert.match(sql030, /Suspended accounts cannot delete or archive songs/)
  assert.match(sql030, /Suspended accounts cannot restore archived songs/)
  assert.match(sql030, /Suspended accounts cannot modify default musical versions/)
  // Direct RLS + trigger parity
  assert.match(sql030, /CREATE POLICY "Owners or superadmins or draft creators can delete songs"/)
  assert.match(sql030, /CREATE OR REPLACE FUNCTION public\.protect_song_governance\(\)/)
  assert.match(sql030, /CREATE TRIGGER trg_protect_song_governance[\s\S]*BEFORE UPDATE ON public\.songs/)
})

test('Scenario 10-11: Migration 029 song_version governance preserved + set_default_song_version contributor promotion', () => {
  assert.match(sql030, /CREATE OR REPLACE FUNCTION public\.protect_song_version_governance\(\)/)
  // Full 029 safeguards preserved (canonical owner / superadmin / contributor checks)
  assert.match(sql030, /SELECT \* INTO v_canon FROM public\.songs WHERE id = NEW\.canonical_song_id/)
  assert.match(sql030, /Insufficient authority to change default musical version/)
  assert.match(sql030, /Only the song creator, an authorized Superadmin, or the Owner can change the canonical default version/)
  assert.match(sql030, /Only the permanent Owner may edit Owner-created song versions/)
  assert.match(sql030, /CREATE OR REPLACE FUNCTION public\.set_default_song_version\(/)
  assert.match(sql030, /Target musical version not found or unavailable/)
  assert.match(sql030, /is_public = CASE WHEN v_canon\.is_public THEN TRUE ELSE is_public END/)
  assert.match(sql030, /ALTER FUNCTION public\.protect_song_version_governance\(\) OWNER TO postgres/)
  assert.match(sql030, /REVOKE ALL ON FUNCTION public\.protect_song_version_governance\(\) FROM PUBLIC, anon, authenticated/)
})

test('Scenario 12-13 & 16: Deleted/archived seeds suppressed on BOTH listing and direct URL lookup even with standard UUIDs; single version removal preserves canonical song', async () => {
  const seedAmazing = SEED_SONGS.find((s) => s.slug === 'amazing-grace-traditional')!
  const seedBeautiful = SEED_SONGS.find((s) => s.slug === 'what-a-beautiful-name')!
  assert.ok(seedAmazing && seedBeautiful)

  const dbOnly = makeSong({
    id: crypto.randomUUID(),
    title: seedBeautiful.title,
    slug: 'what-a-beautiful-name-live-c',
    artist_name: seedBeautiful.artist_name,
    original_key: 'C',
    tempo_bpm: 72,
  })
  const removedAmazing = makeSong({
    id: crypto.randomUUID(),
    title: seedAmazing.title,
    slug: seedAmazing.slug,
    moderation_status: 'removed',
    is_public: false,
  })

  // Direct URL lookup by slug when seed is marked 'removed' in cloud DB must return null (no resurrection!)
  const detailRemovedSlug = await getSongDetailUnified(seedAmazing.slug, null, {
    client: makeMockSongClient([dbOnly, removedAmazing]),
  })
  assert.equal(detailRemovedSlug.song, null)

  // Direct URL lookup by deterministic seed ID when DB has active trimmed catalog WITHOUT Amazing Grace must also return null (pre-030 deleted seed!)
  const detailPre030Deleted = await getSongDetailUnified(seedAmazing.id, null, {
    client: makeMockSongClient([dbOnly]),
  })
  assert.equal(detailPre030Deleted.song, null)

  // Offline / unseeded DB fallback still works cleanly
  const detailOffline = await getSongDetailUnified(seedAmazing.slug, null, { client: null })
  assert.equal(detailOffline.song?.slug, seedAmazing.slug)

  // Standard-UUID deleted song with seed slug stays suppressed in listSongsUnified
  const catalogList = await listSongsUnified(null, { client: makeMockSongClient([dbOnly, removedAmazing]) })
  assert.equal(catalogList.some((s) => s.slug === seedAmazing.slug), false)

  // Single non-default version removed leaves canonical song + default version intact
  const canon = makeSong({ id: 'canon-ver-test', original_key: 'C', tempo_bpm: 72 })
  const vDefault: SongVersionRecord = {
    id: 'v-default-keep',
    canonical_song_id: canon.id,
    version_label: 'Acoustic',
    musical_key: 'D',
    tempo_bpm: 68,
    time_signature: '4/4',
    language: 'English',
    arrangement_name: '',
    lyrics_text: 'Verse 1',
    chord_pro_text: '',
    notes: '',
    is_default: true,
    is_public: true,
    moderation_status: 'published',
    created_by: 'user-owner',
    created_at: '2026-07-01T10:00:00Z',
    updated_at: '2026-07-01T10:00:00Z',
  }
  const vRemoved: SongVersionRecord = {
    ...vDefault,
    id: 'v-removed',
    is_default: false,
    musical_key: 'E',
    moderation_status: 'removed',
  }
  const canonical = buildCanonicalSongCatalog([canon], [vDefault, vRemoved])
  assert.equal(canonical.length, 1)
  assert.equal(canonical[0].defaultVersion.id, 'v-default-keep')
})

test('Scenario 14: Deleted song/version references stripped across camelCase & snake_case sync queue and tombstones prevent 23503 on upload', async () => {
  const deletedSongId = '11111111-1111-4111-8111-111111111111'
  const deletedVerId = '22222222-2222-4222-8222-222222222222'
  const keptSongId = '33333333-3333-4333-8333-333333333333'

  const opPresCamel: SyncOperationRecord = {
    operationId: 'op-pres-1',
    userId: 'u-1',
    operationType: 'upsert',
    entityType: 'presentation',
    recordId: 'pres-1',
    payload: {
      title: 'Sunday Deck',
      songId: deletedSongId,
      songVersionId: deletedVerId,
      songVersionSourceKind: 'db_version',
      slides: [],
    },
    baseUpdatedAt: null,
    localUpdatedAt: '2026-07-01T10:00:00Z',
    createdAt: '2026-07-01T10:00:00Z',
    lastAttemptedAt: null,
    nextRetryAt: null,
    retryCount: 0,
    status: 'pending',
    errorMessage: null,
  }

  const opPlanCamel: SyncOperationRecord = {
    ...opPresCamel,
    operationId: 'op-plan-1',
    entityType: 'service_plan',
    recordId: 'plan-1',
    payload: {
      title: 'Morning Service',
      items: [
        {
          id: 'item-1',
          songId: deletedSongId,
          songVersionId: deletedVerId,
          songVersionSourceKind: 'db_version',
          songVersionLabel: 'Key D',
        },
        {
          id: 'item-2',
          songId: keptSongId,
          songVersionId: deletedVerId,
          songVersionSourceKind: 'db_version',
          songVersionLabel: 'Key C',
        },
      ],
    },
  }

  const storage = createMemorySyncStorage([opPresCamel, opPlanCamel])
  const coordinator = new SyncCoordinator({
    storage,
    isOnline: () => false,
    executor: async () => ({ status: 'synced', remoteUpdatedAt: null }),
  })
  await coordinator.setActiveUser('u-1')
  await coordinator.purgeDeletedSongReferences(deletedSongId, [deletedVerId])

  const savedPres = storage.rows.get('op-pres-1')!
  assert.equal(savedPres.payload.songId, null)
  assert.equal(savedPres.payload.songVersionId, null)
  assert.equal(savedPres.payload.songVersionSourceKind, null)

  const savedPlan = storage.rows.get('op-plan-1')!
  const items = savedPlan.payload.items as Array<Record<string, unknown>>
  assert.equal(items[0].songId, null)
  assert.equal(items[0].songVersionId, null)
  assert.equal(items[1].songId, keptSongId)
  assert.equal(items[1].songVersionId, null)

  // buildPresentationUpdateFields must ALSO sanitize even if caller passes tombstones directly
  const sanitizedUpdate = buildPresentationUpdateFields(
    {
      title: 'Stale Offline Deck',
      songId: deletedSongId,
      songVersionId: deletedVerId,
      songVersionSourceKind: 'db_version',
    },
    'u-1',
    { id: 'pres-1' },
    { songIds: new Set([deletedSongId]), versionIds: new Set([deletedVerId]) }
  )
  assert.equal(sanitizedUpdate.song_id, null)
  assert.equal(sanitizedUpdate.song_version_id, null)
})

test('Scenario 15, 17, 18 & 20: adminStore safe pre-030 fallback, UI rank guards, Restore Archive & Personal vs Global default separation', () => {
  // 15. Pre-030 fallback checks count === 0 and NEVER deletes song_versions prematurely
  assert.match(adminStoreSrc, /delete\(\{\s*count:\s*'exact'\s*\}\)/)
  assert.match(adminStoreSrc, /if \(count === 0\)/)
  const fallbackSection = adminStoreSrc.slice(adminStoreSrc.indexOf('Safe pre-Migration-030 fallback'))
  assert.doesNotMatch(fallbackSection, /\.from\('song_versions'\)\.delete\(\)/)

  // 17-18. AdminDashboardPage enforces Owner/NULL/Superadmin rank protection + Archive/Restore controls
  assert.match(adminPageSrc, /songOwnerProtected/)
  assert.match(adminPageSrc, /creatorRankProtected/)
  assert.match(adminPageSrc, /canArchiveOrRestore/)
  assert.match(adminPageSrc, /adminRestoreArchivedSong/)
  assert.match(adminPageSrc, /disabled=\{busy \|\| creatorRankProtected\}/)
  assert.match(adminPageSrc, /disabled=\{!canArchiveOrRestore && mod !== 'removed'\}/)

  // 20. Personal default vs Canonical global default clearly separated in SongDetailPage & songStore
  assert.match(songDetailSrc, /Set My Default/)
  assert.match(songDetailSrc, /Make Global Default/)
  assert.match(songStoreSrc, /unSuppressRestoredSongInCaches/)
  assert.match(songStoreSrc, /SEED_CATALOG_SYNCED_FLAG/)
})
