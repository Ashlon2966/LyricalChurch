import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { SEED_PRAYER_CATEGORIES, SEED_PRAYERS } from '../src/data/seedPrayers.ts'
import { validatePrayerAudioFile } from '../src/services/prayerAudioStore.ts'
import { LOCAL_KONKANI_HYMNBOOK_ASSETS } from '../src/services/hymnbookOwnerStore.ts'
import { DESKTOP_APP_VERSION, checkDesktopUpdate } from '../src/lib/desktopUpdater.ts'
import {
  extractNotebooksAndFolders,
  normalizeJournalEntry,
  sanitizeJournalHtml,
  stripHtmlToText,
} from '../src/lib/journalHelpers.ts'
import { GOOGLE_DRIVE_SCOPE, isValidSafeDriveOrVideoUrl } from '../src/lib/googleDrive.ts'
import { isTestimonyPubliclyVisible, type TestimonyRecord } from '../src/services/testimonyStore.ts'
import { findDuplicateSongClusters, buildSongMergeImpactPreview } from '../src/lib/songDuplicates.ts'
import type { Song } from '../src/types/database.ts'

const root = process.cwd()

test('Phase 4.1/4.2: Seed prayer categories & prayers are structured cleanly and PrayerManager is wired', () => {
  assert.ok(SEED_PRAYER_CATEGORIES.length >= 6)
  assert.ok(SEED_PRAYERS.length >= 10)
  for (const p of SEED_PRAYERS) {
    assert.ok(p.title.trim().length > 0)
    assert.ok(p.body.trim().length > 0)
    assert.equal(p.is_published, true)
  }

  const appSrc = readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
  const prayersPageSrc = readFileSync(path.join(root, 'src/pages/PrayersPage.tsx'), 'utf8')
  const adminSrc = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')

  assert.match(appSrc, /path="\/prayers"[\s\S]*PrayersPage/)
  assert.match(appSrc, /path="\/prayers\/:id"[\s\S]*PrayersPage/)
  assert.match(appSrc, /path="\/testimonies"[\s\S]*TestimoniesPage/)
  assert.match(prayersPageSrc, /PrayerAudioPlayer/)
  assert.match(prayersPageSrc, /togglePrayerFavourite/)
  assert.match(prayersPageSrc, /submitPrayerSuggestion/)
  assert.match(adminSrc, /PrayerManager/)
  assert.match(adminSrc, /PrayerAudioLibraryPanel/)
  assert.match(adminSrc, /'prayers', 'Prayer Management'/)
  assert.match(adminSrc, /'prayer-audio', 'Prayer Audio Library'/)
})

test('Prayer Audio Library & Recorded Listening: validates MP3/WAV, drops Web Speech primary player, shows Audio coming soon', () => {
  const playerSrc = readFileSync(path.join(root, 'src/components/prayers/PrayerAudioPlayer.tsx'), 'utf8')
  assert.doesNotMatch(playerSrc, /speechSynthesis|SpeechSynthesisUtterance/)
  assert.match(playerSrc, /<audio/)
  assert.match(playerSrc, /Audio coming soon\./)
  assert.match(playerSrc, /fetchPublicPrayerAudio/)

  assert.equal(
    validatePrayerAudioFile({ name: 'prayer.mp3', size: 1024 * 512, type: 'audio/mpeg' } as File).ok,
    true
  )
  assert.equal(
    validatePrayerAudioFile({ name: 'prayer.wav', size: 1024 * 512, type: 'audio/wav' } as File).ok,
    true
  )
  assert.equal(
    validatePrayerAudioFile({ name: 'bad.exe', size: 1024, type: 'application/octet-stream' } as File).ok,
    false
  )

  const sql025 = readFileSync(path.join(root, 'supabase/migrations/025_phase4_prayers_journal_testimonies.sql'), 'utf8')
  assert.match(sql025, /prayer-audio/)
  assert.match(sql025, /CREATE TABLE IF NOT EXISTS public\.prayer_audio_recordings/)
  assert.match(sql025, /get_public_prayer_audio/)
})

test('Owner Profile Redirect, Konkani Hymnbook PDF Ownership (026), & Tauri v2 Updater Architecture', async () => {
  const creatorSrc = readFileSync(path.join(root, 'src/pages/CreatorProfilePage.tsx'), 'utf8')
  const contactSrc = readFileSync(path.join(root, 'src/pages/ContactPage.tsx'), 'utf8')
  const sql024 = readFileSync(path.join(root, 'supabase/migrations/024_phase3_owner_identity_capacities_contact.sql'), 'utf8')
  const sql026 = readFileSync(path.join(root, 'supabase/migrations/026_konkani_hymnbook_pdf_ownership.sql'), 'utf8')

  assert.match(creatorSrc, /fetchPublicOwnerCreatorProfile/)
  assert.match(creatorSrc, /ashlon-braganca/)
  assert.match(contactSrc, /ashlon-braganca/)
  assert.match(sql024, /get_public_owner_profile/)

  assert.equal(LOCAL_KONKANI_HYMNBOOK_ASSETS.length, 2)
  assert.match(sql026, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql026, /holy_books\/Hymns_with_translation\.pdf/)
  assert.match(sql026, /holy_books\/hymns_with_translation2\.pdf/)
  assert.match(sql026, /protect_owner_library_documents/)
  assert.match(sql026, /owner-documents/)

  assert.equal(DESKTOP_APP_VERSION, '2.0.0')
  const updateState = await checkDesktopUpdate()
  assert.equal(updateState.status, 'unsupported')
})

test('Phase 4.4: Journal HTML sanitizer strips unsafe scripts/handlers, normalizes legacy notes, and keeps private defaults', () => {
  const dirty = `<p>Blessed <b>morning</b>!</p><script>alert(1)</script><p onclick="steal()">Prayer focus</p><a href="javascript:evil()">bad</a>`
  const clean = sanitizeJournalHtml(dirty)
  assert.equal(clean.includes('<script'), false)
  assert.equal(clean.includes('onclick'), false)
  assert.equal(clean.includes('javascript:'), false)
  assert.equal(clean.includes('<b>morning</b>'), true)
  assert.equal(stripHtmlToText(clean).includes('Blessed morning!'), true)

  const legacy = normalizeJournalEntry({
    id: 'legacy-1',
    title: 'Old Reflection',
    body: '[Psalm 23:1]\n\nThe Lord is my shepherd.',
  })
  assert.equal(legacy.isPrivate, true)
  assert.equal(legacy.scriptureRef, 'Psalm 23:1')
  assert.equal(legacy.notebookName, 'Personal Devotions')
  assert.equal(legacy.folderName, 'General')

  const tree = extractNotebooksAndFolders([
    legacy,
    normalizeJournalEntry({ id: 'n2', title: 'Youth Sermon', body: 'Notes', notebookName: 'Youth Ministry', folderName: 'Sunday Notes' }),
  ])
  assert.equal(tree.notebooks.includes('Youth Ministry'), true)
  assert.equal(tree.folders.includes('Sunday Notes'), true)
})

test('Phase 4.4: Testimony visibility requires explicit consent + approval and Drive integration uses minimal drive.file scope', () => {
  assert.equal(GOOGLE_DRIVE_SCOPE, 'https://www.googleapis.com/auth/drive.file')
  assert.equal(isValidSafeDriveOrVideoUrl('https://drive.google.com/file/d/abc/view'), true)
  assert.equal(isValidSafeDriveOrVideoUrl('javascript:alert(1)'), false)

  const makeTestimony = (patch: Partial<TestimonyRecord>): TestimonyRecord => ({
    id: 't1',
    author_id: 'u1',
    title: 'Story',
    body: 'God is faithful.',
    scripture_ref: '',
    tags: [],
    video_provider: 'none',
    drive_file_id: '',
    drive_file_name: '',
    drive_mime_type: '',
    drive_thumbnail_url: '',
    video_url: '',
    explicit_consent: false,
    consent_at: null,
    is_published: false,
    moderation_status: 'draft',
    reviewer_notes: '',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...patch,
  })

  assert.equal(isTestimonyPubliclyVisible(makeTestimony({ is_published: true, moderation_status: 'pending', explicit_consent: true })), false)
  assert.equal(isTestimonyPubliclyVisible(makeTestimony({ is_published: true, moderation_status: 'approved', explicit_consent: false })), false)
  assert.equal(isTestimonyPubliclyVisible(makeTestimony({ is_published: true, moderation_status: 'approved', explicit_consent: true })), true)

  const sql025 = readFileSync(path.join(root, 'supabase/migrations/025_phase4_prayers_journal_testimonies.sql'), 'utf8')
  assert.match(sql025, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql025, /CREATE TABLE IF NOT EXISTS public\.public_prayers/)
  assert.match(sql025, /CREATE TABLE IF NOT EXISTS public\.prayer_suggestions/)
  assert.match(sql025, /CREATE TABLE IF NOT EXISTS public\.testimonies/)
  assert.match(sql025, /admin_review_prayer_suggestion/)
  assert.match(sql025, /admin_moderate_testimony/)
  assert.match(sql025, /Users view own journal entries strictly/)
  assert.match(sql025, /explicit_consent = TRUE/)
})

test('Song Ownership Attribution & Migration 027: separates Platform Catalog from Owner (@ashlon-braganca) and preserves 3rd-party creators', () => {
  const sql027 = readFileSync(path.join(root, 'supabase/migrations/027_song_ownership_and_duplicate_merge.sql'), 'utf8')
  const songCardSrc = readFileSync(path.join(root, 'src/components/songs/SongCard.tsx'), 'utf8')
  const songDetailSrc = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')
  const adminSrc = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')

  assert.match(sql027, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql027, /UPDATE public\.songs[\s\S]*SET created_by = v_owner_id[\s\S]*WHERE created_by IS NULL/)
  assert.match(sql027, /owner_catalog_attribution_backfill/)
  assert.match(sql027, /CREATE TABLE IF NOT EXISTS public\.song_merge_history/)
  assert.match(sql027, /pg_advisory_xact_lock/)
  assert.match(sql027, /admin_merge_duplicate_songs/)
  assert.match(sql027, /admin_restore_merged_song/)
  assert.match(sql027, /OWNER TO postgres/)

  assert.match(songCardSrc, /ashlon-braganca/)
  assert.match(songDetailSrc, /@ashlon-braganca/)
  assert.match(songDetailSrc, /Platform Catalog/)
  assert.doesNotMatch(songDetailSrc, /Platform Catalog \(Admin Managed\)/)
  assert.match(adminSrc, /DuplicateSongsManager/)
})

test('Duplicate Song Clustering & Merge Impact Preview: warns on language/distinct songs, skips merged rows, tracks presentations', () => {
  const makeSong = (patch: Partial<Song> & { id: string; title: string }): Song =>
    ({
      id: patch.id,
      title: patch.title,
      author: patch.author ?? '',
      artist_name: patch.artist_name ?? '',
      worship_band: patch.worship_band ?? '',
      language: patch.language ?? 'English',
      lyrics: patch.lyrics ?? 'Amazing grace how sweet the sound',
      chords: patch.chords ?? '',
      key: patch.key ?? 'C',
      tempo: patch.tempo ?? 72,
      tags: patch.tags ?? [],
      youtube_url: patch.youtube_url ?? '',
      cover_url: patch.cover_url ?? '',
      is_public: patch.is_public ?? true,
      moderation_status: patch.moderation_status ?? 'approved',
      created_by: patch.created_by === undefined ? null : patch.created_by,
      created_at: patch.created_at ?? '2026-01-01T00:00:00Z',
      updated_at: patch.updated_at ?? '2026-01-01T00:00:00Z',
      merged_into_song_id: patch.merged_into_song_id ?? null,
    }) as Song

  const englishOriginal = makeSong({
    id: 's1',
    title: 'Amazing Grace',
    artist_name: 'John Newton',
    language: 'English',
    created_by: 'user-3rd-party',
    lyrics: 'Amazing grace how sweet the sound that saved a wretch like me',
  })
  const englishDuplicate = makeSong({
    id: 's2',
    title: 'Amazing Grace!',
    artist_name: 'John Newton',
    language: 'English',
    created_by: null,
    lyrics: 'Amazing grace how sweet the sound that saved a wretch like me',
  })
  const konkaniSong = makeSong({
    id: 's3',
    title: 'Amazing Grace',
    artist_name: 'Konkani Choir',
    language: 'Konkani',
    created_by: null,
    lyrics: 'Totally different devotional text in another language and arrangement',
  })
  const alreadyMerged = makeSong({
    id: 's4',
    title: 'Amazing Grace',
    language: 'English',
    merged_into_song_id: 's1',
  })

  const clusters = findDuplicateSongClusters([englishOriginal, englishDuplicate, konkaniSong, alreadyMerged])
  assert.equal(clusters.length, 1)
  assert.equal(clusters[0].songs.some((s) => s.id === 's4'), false)
  assert.equal(clusters[0].hasLanguageMismatch, true)
  assert.equal(clusters[0].hasDistinctSongWarning, true)

  const preview = buildSongMergeImpactPreview({
    primary: englishOriginal,
    secondary: konkaniSong,
    counts: {
      favourites: 1,
      collections: 2,
      servicePlans: 3,
      presentations: 4,
      comments: 1,
      suggestions: 0,
      likes: 2,
      votes: 1,
      variantChildren: 0,
    },
  })
  assert.equal(preview.counts.presentations, 4)
  assert.equal(preview.languageMismatchWarning, true)
  assert.equal(preview.differentSongWarning, true)
  assert.ok(preview.attributionSummary.includes('user-3rd-party'))
  assert.ok(preview.attributionSummary.includes('@ashlon-braganca (Owner)'))
})
