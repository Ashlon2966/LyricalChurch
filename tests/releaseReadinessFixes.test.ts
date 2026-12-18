import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import {
  encodeSongVariantTags,
  organizeSongFamilyVersions,
  parseSongVariantMeta,
} from '../src/lib/songVariants.ts'
import type { Song } from '../src/types/database.ts'

const root = process.cwd()

function makeSong(overrides: Partial<Song>): Song {
  return {
    id: 'song-orig',
    title: 'Amazing Grace',
    slug: 'amazing-grace',
    artist_id: null,
    artist_name: 'John Newton',
    worship_band: 'Hymns',
    original_key: 'G',
    tempo_bpm: 72,
    time_signature: '3/4',
    language: 'English',
    category_id: null,
    category_name: 'Hymn',
    mood_tags: [],
    occasion_tags: ['Sunday Worship'],
    bible_references: 'Ephesians 2:8',
    description: '',
    cover_url: '',
    youtube_url: '',
    youtube_videos: [],
    credits: '',
    copyright_info: 'Public Domain',
    license_type: 'Public Domain',
    is_public_domain: true,
    has_lyrics: true,
    has_chords: true,
    has_presentation: false,
    is_featured: false,
    is_public: true,
    moderation_status: 'published',
    popularity_score: 95,
    workspace_id: null,
    created_by: 'creator-1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

test('AdminDashboardPage renders exactly 1 Deck Review section (no 4x duplicate bug)', () => {
  const src = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')
  const matches = src.match(/TAB 4B: PRESENTATION PUBLICATION REVIEWS/g) ?? []
  const tabBlocks = src.match(/\{tab === 'presentations' && isPlatformAdmin \?/g) ?? []
  assert.equal(matches.length, 1)
  assert.equal(tabBlocks.length, 1)
})

test('songVariants encodes/parses variant & remix tags cleanly and pins Original first', () => {
  const encoded = encodeSongVariantTags(['Sunday Worship', 'lc:kind=old'], {
    kind: 'variant',
    parentSongId: 'song-orig',
    versionLabel: 'Key C Revival',
    changedAspects: ['Key', 'BPM'],
    reviewPending: true,
  })
  assert.equal(encoded.includes('Sunday Worship'), true)
  assert.equal(encoded.includes('lc:kind=old'), false)

  const original = makeSong({ id: 'song-orig', title: 'Amazing Grace', original_key: 'G', tempo_bpm: 72 })
  const bpmVariant = makeSong({
    id: 'song-v-bpm',
    title: 'Amazing Grace (Fast 96 BPM)',
    slug: 'amazing-grace-fast',
    original_key: 'G',
    tempo_bpm: 96,
    is_public: true,
    occasion_tags: encodeSongVariantTags(['Sunday Worship'], {
      kind: 'variant',
      parentSongId: 'song-orig',
      versionLabel: 'Youth 96 BPM',
      changedAspects: ['BPM'],
    }),
  })
  const keyVariantPrivateSelf = makeSong({
    id: 'song-v-key',
    title: 'Amazing Grace (Key C)',
    slug: 'amazing-grace-key-c',
    original_key: 'C',
    tempo_bpm: 72,
    is_public: false,
    moderation_status: 'unpublished',
    created_by: 'creator-2',
    occasion_tags: encoded,
  })
  const privateOtherUser = makeSong({
    id: 'song-v-hidden',
    title: 'Secret Draft',
    slug: 'secret-draft',
    is_public: false,
    moderation_status: 'unpublished',
    created_by: 'creator-99',
    occasion_tags: encodeSongVariantTags([], {
      kind: 'variant',
      parentSongId: 'song-orig',
      versionLabel: 'Secret Key D',
    }),
  })
  const remixSong = makeSong({
    id: 'song-remix',
    title: 'Amazing Grace (My Chains Are Gone Remix)',
    slug: 'amazing-grace-remix',
    occasion_tags: encodeSongVariantTags([], {
      kind: 'remix',
      remixOfId: 'song-orig',
      versionLabel: 'Remix',
    }),
  })

  const parsedKeyMeta = parseSongVariantMeta(keyVariantPrivateSelf)
  assert.equal(parsedKeyMeta.kind, 'variant')
  assert.equal(parsedKeyMeta.reviewStatus, 'pending_review')
  assert.deepEqual(parsedKeyMeta.visibleOccasionTags, ['Sunday Worship'])

  // Creator-2 sees Original first, then Key C (their private pending variant), then 96 BPM; never sees creator-99 private draft or unrelated remix
  const familyForCreator2 = organizeSongFamilyVersions({
    currentSong: original,
    allSongs: [bpmVariant, keyVariantPrivateSelf, privateOtherUser, remixSong, original],
    userId: 'creator-2',
  })
  assert.equal(familyForCreator2.length, 3)
  assert.equal(familyForCreator2[0].isOriginal, true)
  assert.equal(familyForCreator2[0].song.id, 'song-orig')
  assert.equal(familyForCreator2[1].song.id, 'song-v-key')
  assert.equal(familyForCreator2[1].changeGroup, 'Key Versions')
  assert.equal(familyForCreator2[2].song.id, 'song-v-bpm')
  assert.equal(familyForCreator2[2].changeGroup, 'Tempo / BPM Versions')

  // Public visitor does not see creator-2's private variant before admin approval
  const familyForVisitor = organizeSongFamilyVersions({
    currentSong: original,
    allSongs: [bpmVariant, keyVariantPrivateSelf, privateOtherUser, remixSong, original],
    userId: null,
  })
  assert.deepEqual(
    familyForVisitor.map((v) => v.song.id),
    ['song-orig', 'song-v-bpm']
  )
})

test('LyricsEditor restricts drag to six-dot handle and vertically auto-expands textareas', () => {
  const src = readFileSync(path.join(root, 'src/components/songs/LyricsEditor.tsx'), 'utf8')
  const outerCardMatch = /<div\s+key=\{sec\.id\}[\s\S]*?onDrop=\{[^}]+\}/.exec(src)
  assert.ok(outerCardMatch, 'Expected section card container')
  assert.equal(/\bdraggable\b/.test(outerCardMatch[0]), false, 'Outer card must not have draggable')
  const handleMatch = /<button[\s\S]*?aria-label="Drag section handle"[\s\S]*?<GripVertical/.exec(src)
  assert.ok(handleMatch, 'Expected dedicated GripVertical drag handle button')
  assert.match(handleMatch[0], /\bdraggable\b/)
  assert.match(src, /<ArrowUp/)
  assert.match(src, /<ArrowDown/)
  assert.match(src, /el\.style\.height = `\$\{el\.scrollHeight\}px`/)
})

test('SongDetailPage provides dissolving artwork backdrop, creator/admin artwork edit, duplicate modes, and review flow', () => {
  const src = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')
  assert.match(src, /song\.created_by === user\.id \|\| isPlatformAdmin/)
  assert.match(src, /Top Atmospheric Artwork Background with Bottom Dissolving Gradient/)
  assert.match(src, /Duplicate Song to Your Library/)
  assert.match(src, /Alternate Version/)
  assert.match(src, /Remix \/ New Song/)
  assert.match(src, /Send to Review/)
  assert.match(src, /Song Versions & Changes/)
})

test('Migration 022 SQL has valid column alias ordering and never leaks private Bible notes/bookmarks/highlights', () => {
  const sql = readFileSync(path.join(root, 'supabase/migrations/022_bible_progress_sharing.sql'), 'utf8')
  assert.match(sql, /jsonb_agg\(sub ORDER BY sub\."visitedAt" DESC\)/)
  assert.doesNotMatch(sql, /ORDER BY sub\.visited_at DESC/)
  assert.doesNotMatch(sql, /bible_notes|bible_highlights|bible_bookmarks|bible_journal_entries/i)
})
