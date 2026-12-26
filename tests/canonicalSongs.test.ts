import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildCanonicalSongCatalog,
  isDuplicateMusicalVersion,
  isSameCanonicalComposition,
  matchesCanonicalSongFilter,
} from '../src/lib/songCanonical.ts'
import { findDuplicateSongClusters } from '../src/lib/songDuplicates.ts'
import { encodeSongVariantTags } from '../src/lib/songVariants.ts'
import { decodeServiceItemMeta, encodeServiceItemMeta } from '../src/lib/plannerConfig.ts'
import type { Song, SongVersionRecord } from '../src/types/database.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

function makeDisposableSong(overrides: Partial<Song> = {}): Song {
  const now = '2026-06-01T10:00:00Z'
  return {
    id: crypto.randomUUID(),
    title: 'What a Beautiful Name',
    slug: `song-${Math.random().toString(36).slice(2, 8)}`,
    artist_id: null,
    artist_name: 'Hillsong Worship',
    worship_band: 'Hillsong Worship',
    original_key: 'C',
    tempo_bpm: 72,
    time_signature: '4/4',
    language: 'English',
    category_id: null,
    category_name: 'Contemporary Worship',
    mood_tags: [],
    occasion_tags: ['Sunday Worship'],
    bible_references: 'Colossians 1:16',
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
    popularity_score: 80,
    workspace_id: null,
    created_by: 'user-owner-1',
    created_at: now,
    updated_at: now,
    ...overrides,
  }
}

test('Canonical Engine: Same song with Key C / 72 BPM and Key D / 68 BPM appears as ONE canonical card with 2 versions', () => {
  const dbSong = makeDisposableSong({
    id: '6b9bcfd6-80f1-489c-a7fe-8a32c21708ea',
    slug: 'what-a-beautiful-name-mxu0af5w',
    original_key: 'C',
    tempo_bpm: 72,
  })
  const seedVariant = makeDisposableSong({
    id: '00000000-0000-4000-8000-000000000108',
    slug: 'what-a-beautiful-name',
    original_key: 'D',
    tempo_bpm: 68,
  })

  const entries = buildCanonicalSongCatalog([dbSong, seedVariant])
  assert.equal(entries.length, 1)
  assert.equal(entries[0].canonicalSong.id, dbSong.id)
  assert.equal(entries[0].versions.length, 2)
  assert.deepEqual(
    entries[0].versions.map((v) => `${v.musicalKey}:${v.tempoBpm}`),
    ['C:72', 'D:68']
  )
})

test('Canonical Engine: Adding a 3rd distinct musical version attaches to same card while identical duplicate versions are rejected', () => {
  const baseSong = makeDisposableSong({
    id: 'canon-1',
    original_key: 'C',
    tempo_bpm: 72,
  })
  const ver2: SongVersionRecord = {
    id: 'ver-2',
    canonical_song_id: 'canon-1',
    version_label: 'Key D • 68 BPM',
    musical_key: 'D',
    tempo_bpm: 68,
    time_signature: '4/4',
    language: 'English',
    arrangement_name: '',
    lyrics_text: '[Verse 1]\nYou were the Word at the beginning',
    chord_pro_text: '[D]You were the [G]Word',
    notes: '',
    is_default: false,
    is_public: true,
    moderation_status: 'published',
    created_by: 'user-owner-1',
    created_at: '2026-06-02T10:00:00Z',
    updated_at: '2026-06-02T10:00:00Z',
  }
  const ver3: SongVersionRecord = {
    id: 'ver-3',
    canonical_song_id: 'canon-1',
    version_label: 'Acoustic Slow',
    musical_key: 'G',
    tempo_bpm: 64,
    time_signature: '6/8',
    language: 'English',
    arrangement_name: 'Acoustic',
    lyrics_text: '[Chorus]\nWhat a beautiful Name it is',
    chord_pro_text: '[G]What a [D]beautiful Name',
    notes: 'Capo 2',
    is_default: false,
    is_public: true,
    moderation_status: 'published',
    created_by: 'user-2',
    created_at: '2026-06-03T10:00:00Z',
    updated_at: '2026-06-03T10:00:00Z',
  }

  const catalog = buildCanonicalSongCatalog([baseSong], [ver2, ver3], { userId: 'user-2' })
  assert.equal(catalog.length, 1)
  assert.equal(catalog[0].versions.length, 3)

  // Duplicate identical signature detection
  assert.equal(
    isDuplicateMusicalVersion(
      { musicalKey: 'D', tempoBpm: 68, timeSignature: '4/4', language: 'English', arrangementName: '' },
      catalog[0].versions
    ),
    true
  )
  // New distinct key/BPM passes duplicate guard
  assert.equal(
    isDuplicateMusicalVersion(
      { musicalKey: 'E', tempoBpm: 74, timeSignature: '4/4', language: 'English', arrangementName: '' },
      catalog[0].versions
    ),
    false
  )
})

test('Distinct Songs, Remixes & Language Translations NEVER silently merge together', () => {
  const amazingHymn = makeDisposableSong({
    id: 'hymn-1',
    title: 'Amazing Grace',
    artist_name: 'Traditional Hymn',
    original_key: 'G',
    tempo_bpm: 68,
    language: 'English',
  })
  const amazingTomlin = makeDisposableSong({
    id: 'tomlin-1',
    title: 'Amazing Grace (My Chains Are Gone)',
    artist_name: 'Chris Tomlin',
    original_key: 'F',
    tempo_bpm: 68,
    language: 'English',
  })
  const remixSong = makeDisposableSong({
    id: 'remix-1',
    title: 'What a Beautiful Name (EDM Worship Remix)',
    artist_name: 'Hillsong Worship',
    occasion_tags: encodeSongVariantTags(['Sunday Worship'], { kind: 'remix', remixOfId: 'canon-1' }),
    original_key: 'C',
    tempo_bpm: 120,
  })
  const origSong = makeDisposableSong({
    id: 'canon-1',
    title: 'What a Beautiful Name',
    artist_name: 'Hillsong Worship',
    original_key: 'C',
    tempo_bpm: 72,
  })
  const hindiSong = makeDisposableSong({
    id: 'hindi-1',
    title: 'What a Beautiful Name',
    artist_name: 'Hillsong Worship',
    language: 'Hindi',
    original_key: 'C',
    tempo_bpm: 72,
  })

  assert.equal(isSameCanonicalComposition(amazingHymn, amazingTomlin), false)
  assert.equal(isSameCanonicalComposition(origSong, remixSong), false)
  assert.equal(isSameCanonicalComposition(origSong, hindiSong), false)

  const catalog = buildCanonicalSongCatalog([amazingHymn, amazingTomlin, origSong, remixSong, hindiSong])
  assert.equal(catalog.length, 5)

  // Admin duplicate scanner flags Amazing Grace vs Chris Tomlin as uncertain manual review only
  const clusters = findDuplicateSongClusters([amazingHymn, amazingTomlin, origSong, makeDisposableSong({
    id: 'dup-d',
    title: 'What a Beautiful Name',
    artist_name: 'Hillsong Worship',
    original_key: 'D',
    tempo_bpm: 68,
  })])
  const amazingCluster = clusters.find((c) => c.songs.some((s) => s.title === 'Amazing Grace'))
  assert.ok(amazingCluster)
  assert.equal(amazingCluster.recommendedAction, 'manual_review_only')

  const beautifulCluster = clusters.find((c) => c.normalizedTitle === 'what a beautiful name')
  assert.ok(beautifulCluster)
  assert.equal(beautifulCluster.clusterKind, 'musical_variation')
  assert.equal(beautifulCluster.recommendedAction, 'consolidate_version')
})

test('Search & Filters work across versions and auto-select matching key, BPM, or lyrics while returning 1 card', () => {
  const canon = makeDisposableSong({ id: 'c1', original_key: 'C', tempo_bpm: 72 })
  const verD: SongVersionRecord = {
    id: 'v-d-68',
    canonical_song_id: 'c1',
    version_label: 'Key D • 68 BPM',
    musical_key: 'D',
    tempo_bpm: 68,
    time_signature: '4/4',
    language: 'English',
    arrangement_name: '',
    lyrics_text: 'Death could not hold You the veil tore before You',
    chord_pro_text: '[D]Death could not hold You',
    notes: '',
    is_default: false,
    is_public: true,
    moderation_status: 'published',
    created_by: 'user-owner-1',
    created_at: '2026-06-02T10:00:00Z',
    updated_at: '2026-06-02T10:00:00Z',
  }

  const [entry] = buildCanonicalSongCatalog([canon], [verD])

  const keyRes = matchesCanonicalSongFilter(entry, { key: 'D' })
  assert.equal(keyRes.matched, true)
  assert.equal(keyRes.matchedVersion.id, 'v-d-68')

  const bpmRes = matchesCanonicalSongFilter(entry, { query: '68 BPM' })
  assert.equal(bpmRes.matched, true)
  assert.equal(bpmRes.matchedVersion.id, 'v-d-68')

  const lyricRes = matchesCanonicalSongFilter(entry, { query: 'veil tore before You' })
  assert.equal(lyricRes.matched, true)
  assert.equal(lyricRes.matchedVersion.id, 'v-d-68')
})

test('Service Planner & Studio metadata envelope preserves songVersionId and version label cleanly', () => {
  const encoded = encodeServiceItemMeta({
    songName: 'What a Beautiful Name',
    sectionLabel: 'Praise & Worship Song',
    songVersionId: 'ver-d-68',
    songVersionLabel: 'Key D · 68 BPM',
    plainNotes: 'Acoustic intro',
  })
  const decoded = decodeServiceItemMeta(encoded)
  assert.equal(decoded.songName, 'What a Beautiful Name')
  assert.equal(decoded.songVersionId, 'ver-d-68')
  assert.equal(decoded.songVersionLabel, 'Key D · 68 BPM')
  assert.equal(decoded.plainNotes, 'Acoustic intro')
})

test('Migration 029 defines canonical song_versions table, RLS, audit trigger & consolidation RPC cleanly', () => {
  const sql029 = readFileSync(path.join(root, 'supabase/migrations/029_canonical_song_versions.sql'), 'utf8')
  assert.match(sql029, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql029, /CREATE TABLE IF NOT EXISTS public\.song_versions/)
  assert.match(sql029, /idx_song_versions_unique_sig/)
  assert.match(sql029, /protect_song_version_governance/)
  assert.match(sql029, /trg_audit_song_versions/)
  assert.match(sql029, /admin_consolidate_song_as_version/)
  assert.match(sql029, /cleanup_consolidated_version_on_merge_revert/)
  assert.match(sql029, /Cannot add musical versions to another user''s private or unpublished song/)
  assert.match(sql029, /collection_songs[\s\S]*song_edit_suggestions/)
  assert.match(sql029, /ALTER TABLE public\.presentations[\s\S]*song_version_id/)
  assert.match(sql029, /ALTER TABLE public\.service_plan_items[\s\S]*song_version_id/)
  assert.match(sql029, /OWNER TO postgres/)
})

test('Frontend integration: Public Home, Creator Profile, Collection, Song Detail & Sync preserve canonical versions & isolation', () => {
  const home = readFileSync(path.join(root, 'src/pages/LandingHomePage.tsx'), 'utf8')
  const profile = readFileSync(path.join(root, 'src/pages/CreatorProfilePage.tsx'), 'utf8')
  const collection = readFileSync(path.join(root, 'src/pages/CreatorCollectionPage.tsx'), 'utf8')
  const detail = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')
  const sync = readFileSync(path.join(root, 'src/services/syncEngine.ts'), 'utf8')

  assert.match(home, /listCanonicalSongsUnified/)
  assert.match(home, /matchesCanonicalSongFilter/)
  assert.match(home, /versions=\{canonicalEntriesById\[song\.id\]\?\.versions\}/)

  assert.match(profile, /listSongVersionsUnified/)
  assert.match(profile, /buildCanonicalSongCatalog\(content\.songs,\s*songVersions/)

  assert.match(collection, /listSongVersionsUnified/)
  assert.match(collection, /buildCanonicalSongCatalog\(content\.songs,\s*songVersions/)
  assert.doesNotMatch(collection, /:\s*content\.songs/)

  // Non-default version edits isolate to ver:<id> & updateMusicalVersionContentUnified without mutating canonical song_key
  assert.match(detail, /ver:\$\{selectedVersion!\.id\}/)
  assert.match(detail, /updateMusicalVersionContentUnified/)
  assert.match(detail, /setSearchParams\(\{\s*version:\s*ver\.id\s*\},\s*\{\s*replace:\s*true\s*\}\)/)

  // Sync only sends song_version_id for persisted db_version UUIDs when feature flag is active
  assert.match(sync, /VITE_ENABLE_SONG_VERSIONS === 'true'/)
  assert.match(sync, /songVersionSourceKind === 'db_version'/)
})

test('Song deletion permanently removes songs & seed resurrection while deleting 1 version keeps canonical song', async () => {
  const { listSongsUnified, getSongDetailUnified } = await import('../src/services/songStore.ts')
  const { SEED_SONGS } = await import('../src/data/seedSongs.ts')
  const seedAmazing = SEED_SONGS.find((s) => /amazing grace/i.test(s.title))!
  const seedBeautiful = SEED_SONGS.find((s) => /what a beautiful name/i.test(s.title))!

  // Simulate a live DB where seed songs were deleted (only 1 non-Amazing-Grace song remains in cloud)
  const dbOnlySong = makeDisposableSong({
    id: '6b9bcfd6-80f1-489c-a7fe-8a32c21708ea',
    slug: 'what-a-beautiful-name-mxu0af5w',
    title: 'What a Beautiful Name',
    artist_name: 'Hillsong Worship',
    original_key: 'C',
    tempo_bpm: 72,
  })
  const removedSong = makeDisposableSong({
    id: 'deadbeef-0000-4000-8000-000000000999',
    slug: 'removed-disposable-song',
    title: 'Disposable Deleted Song',
    moderation_status: 'removed',
  })
  const hiddenSong = makeDisposableSong({
    id: 'deadbeef-0000-4000-8000-000000000998',
    slug: 'hidden-disposable-song',
    title: 'Disposable Hidden Song',
    moderation_status: 'hidden',
  })

  const makeMockClient = (rows: Song[]) => ({
    from: () => ({
      select: () => ({
        order: () => ({
          range: async () => ({ data: rows, error: null }),
        }),
        eq: (_col: string, val: string) => ({
          maybeSingle: async () => ({
            data: rows.find((r) => r.id === val || r.slug === val) ?? null,
            error: null,
          }),
        }),
      }),
    }),
  })

  // 1. Deleted seed song ("Amazing Grace") must NOT resurrect from SEED_SONGS when DB trimmed it
  //    AND removed/hidden songs must NOT appear, while What a Beautiful Name's D/68 seed sibling still attaches
  const fetched = await listSongsUnified(null, { client: makeMockClient([dbOnlySong, removedSong, hiddenSong]) })
  assert.equal(fetched.some((s) => s.id === seedAmazing.id || s.slug === seedAmazing.slug), false)
  assert.equal(fetched.some((s) => s.id === removedSong.id || s.id === hiddenSong.id), false)
  assert.equal(fetched.some((s) => s.id === dbOnlySong.id), true)
  assert.equal(fetched.some((s) => s.id === seedBeautiful.id), true)

  // 2. Detail lookup for removed/hidden song returns null
  const removedDetail = await getSongDetailUnified(removedSong.id, null, {
    client: makeMockClient([removedSong]),
  })
  assert.equal(removedDetail.song, null)

  // 3. Removing 1 non-default version from a canonical song leaves canonical entry intact with remaining version
  const canon = makeDisposableSong({ id: 'canon-multi-1', original_key: 'C', tempo_bpm: 72 })
  const v2: SongVersionRecord = {
    id: 'ver-keep-1',
    canonical_song_id: 'canon-multi-1',
    version_label: 'Acoustic',
    musical_key: 'D',
    tempo_bpm: 68,
    time_signature: '4/4',
    language: 'English',
    arrangement_name: 'Acoustic',
    lyrics_text: 'Verse 1',
    chord_pro_text: '[D]Verse 1',
    notes: '',
    is_default: false,
    is_public: true,
    moderation_status: 'published',
    created_by: 'user-owner-1',
    created_at: '2026-06-02T10:00:00Z',
    updated_at: '2026-06-02T10:00:00Z',
  }
  const vRemoved: SongVersionRecord = {
    ...v2,
    id: 'ver-removed-2',
    musical_key: 'E',
    moderation_status: 'removed',
  }
  const catalogWithPreferred = buildCanonicalSongCatalog([canon], [v2, vRemoved], {
    preferredVersionIds: { [canon.id]: v2.id },
  })
  assert.equal(catalogWithPreferred.length, 1)
  assert.equal(catalogWithPreferred[0].versions.length, 2)
  assert.equal(catalogWithPreferred[0].defaultVersion.id, v2.id)
  assert.equal(catalogWithPreferred[0].defaultVersion.isUserPreferred, true)
})

test('Migration 030 enforces Owner/Superadmin song deletion governance, seed suppression & default version RPC', () => {
  const sql030 = readFileSync(path.join(root, 'supabase/migrations/030_song_deletion_governance_and_version_default.sql'), 'utf8')
  const adminStoreSrc = readFileSync(path.join(root, 'src/services/adminStore.ts'), 'utf8')
  const adminPageSrc = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')

  assert.match(sql030, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql030, /get_public_suppressed_seed_songs/)
  assert.match(sql030, /superadmin_suppress_seed_song/)
  assert.match(sql030, /delete_song_safe\(/)
  assert.match(sql030, /set_default_song_version\(/)
  assert.match(sql030, /OWNER TO postgres/)
  assert.match(sql030, /suppressed_seed_songs/)
  assert.match(sql030, /can_actor_delete_or_archive_song/)
  assert.match(sql030, /Insufficient governance authority to delete or archive this song/)

  // adminDeleteSong must never report silent success when count === 0
  assert.match(adminStoreSrc, /delete_song_safe/)
  assert.match(adminStoreSrc, /delete\(\{\s*count:\s*'exact'\s*\}\)/)
  assert.match(adminStoreSrc, /count === 0/)
  assert.match(adminStoreSrc, /purgeDeletedSongFromCaches/)

  // AdminDashboardPage exposes Owner/Superadmin Archive vs Permanent Delete cleanly
  assert.match(adminPageSrc, /Archive song \$\{s\.title\}/)
  assert.match(adminPageSrc, /Delete Permanently/)
})
