import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import JSZip from 'jszip'
import { buildProfileMenuTargets } from '../src/lib/navigationGuard.ts'
import {
  decodeServiceItemMeta,
  encodeServiceItemMeta,
  resolveConfiguredMinistries,
  resolveConfiguredServiceSections,
} from '../src/lib/plannerConfig.ts'
import { cssColorToOoxml, generatePptxPackage } from '../src/lib/pptxExporter.ts'
import {
  encodeSongVariantTags,
  organizeSongFamilyVersions,
  parseSongVariantMeta,
} from '../src/lib/songVariants.ts'
import {
  normalizeUsername,
  suggestUsernameCandidates,
  validateUsernameFormat,
} from '../src/lib/username.ts'
import type { Song } from '../src/types/database.ts'
import { createDefaultSlide, type PresentationDeck } from '../src/types/studio.ts'

const root = path.resolve('.')

function makeSong(overrides: Partial<Song> = {}): Song {
  return {
    id: 'song-1',
    title: 'Amazing Grace',
    slug: 'amazing-grace',
    artist_name: 'John Newton',
    worship_band: '',
    original_key: 'G',
    tempo_bpm: 72,
    time_signature: '4/4',
    language: 'English',
    category_name: 'Traditional Hymn',
    mood_tags: [],
    occasion_tags: [],
    bible_references: 'Ephesians 2:8',
    description: '',
    cover_url: '',
    youtube_url: '',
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
    popularity_score: 100,
    created_by: 'user-1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

test('Phase 2.1: Song review metadata, feedback state, and latest vs older reviewed version lineage', () => {
  const original = makeSong({
    id: 'orig-1',
    occasion_tags: encodeSongVariantTags([], {
      reviewStatus: 'published',
      reviewerId: 'rev-1',
      reviewedAt: '2026-02-01T10:00:00Z',
      reviewNote: 'Approved for Easter catalog',
    }),
    updated_at: '2026-02-01T10:00:00Z',
  })

  const v2Published = makeSong({
    id: 'ver-2',
    slug: 'amazing-grace-v2',
    original_key: 'A',
    occasion_tags: encodeSongVariantTags([], {
      kind: 'variant',
      parentSongId: 'orig-1',
      prevVersionId: 'orig-1',
      versionLabel: 'v2 Acoustic',
      versionNumber: 2,
      reviewStatus: 'published',
      reviewerId: 'rev-2',
      reviewedAt: '2026-03-01T10:00:00Z',
    }),
    updated_at: '2026-03-01T10:00:00Z',
  })

  const v3Pending = makeSong({
    id: 'ver-3',
    slug: 'amazing-grace-v3',
    is_public: false,
    moderation_status: 'unpublished',
    occasion_tags: encodeSongVariantTags([], {
      kind: 'variant',
      parentSongId: 'orig-1',
      prevVersionId: 'ver-2',
      versionLabel: 'v3 Pending',
      versionNumber: 3,
      reviewStatus: 'pending_review',
      reviewPending: true,
      submittedAt: '2026-04-01T10:00:00Z',
    }),
    updated_at: '2026-04-01T10:00:00Z',
  })

  const feedbackMeta = parseSongVariantMeta(
    makeSong({
      is_public: false,
      moderation_status: 'unpublished',
      occasion_tags: encodeSongVariantTags([], {
        reviewStatus: 'changes_requested',
        reviewNote: 'Fix Bridge%20chords',
        reviewerId: 'rev-9',
        reviewedAt: '2026-04-02T10:00:00Z',
      }),
    })
  )
  assert.equal(feedbackMeta.reviewStatus, 'changes_requested')
  assert.equal(feedbackMeta.reviewerId, 'rev-9')

  const family = organizeSongFamilyVersions({
    currentSong: original,
    allSongs: [original, v2Published, v3Pending],
    userId: 'user-1',
  })

  assert.equal(family.length, 3)
  assert.equal(family[0].isOriginal, true)
  assert.equal(family[0].isOlderReviewed, true)
  assert.equal(family[0].isLatest, false)
  const ver2 = family.find((f) => f.song.id === 'ver-2')!
  assert.equal(ver2.isLatest, true)
  assert.equal(ver2.meta.prevVersionId, 'orig-1')
  const ver3 = family.find((f) => f.song.id === 'ver-3')!
  assert.equal(ver3.meta.reviewStatus, 'pending_review')
})

test('Phase 2.2: Username normalization, format validation, candidate suggestions, and Auth/Account wiring', () => {
  assert.equal(normalizeUsername('  Ashlon.Worshipper!  '), 'ashlon.worshipper')
  assert.equal(validateUsernameFormat('ab').ok, false)
  assert.equal(validateUsernameFormat('john_grace-01').ok, true)
  assert.equal(validateUsernameFormat('').ok, true)

  const candidates = suggestUsernameCandidates('Grace Choir Team', 'worshipper', 'a1b2')
  assert.ok(candidates.length >= 2)
  for (const c of candidates) {
    assert.equal(validateUsernameFormat(c).ok, true)
  }

  const authSrc = readFileSync(path.join(root, 'src/pages/AuthPage.tsx'), 'utf8')
  const ctxSrc = readFileSync(path.join(root, 'src/contexts/AuthContext.tsx'), 'utf8')
  assert.match(authSrc, /auth-username/)
  assert.match(ctxSrc, /lc-profile-updated/)
})

test('Phase 2.3/2.4/2.5: Service plan Song+Hymn metadata, configurable sections, and archive-safe ministries', () => {
  const encoded = encodeServiceItemMeta({
    songName: 'It Is Well With My Soul',
    hymnNumber: '#493',
    sectionLabel: 'Offertory Hymn',
    plainNotes: 'Modulate to E flat on final verse',
  })
  const decoded = decodeServiceItemMeta(encoded)
  assert.equal(decoded.songName, 'It Is Well With My Soul')
  assert.equal(decoded.hymnNumber, '#493')
  assert.equal(decoded.sectionLabel, 'Offertory Hymn')
  assert.equal(decoded.plainNotes, 'Modulate to E flat on final verse')

  // Backward compatibility with plain legacy notes
  const legacy = decodeServiceItemMeta('Leader prays before chorus')
  assert.equal(legacy.songName, '')
  assert.equal(legacy.hymnNumber, '')
  assert.equal(legacy.plainNotes, 'Leader prays before chorus')

  const customSections = resolveConfiguredServiceSections([
    { id: 'sec-1', itemType: 'custom', label: 'Offertory Hymn', defaultDuration: 6, isActive: false, order: 1 },
  ])
  assert.equal(customSections[0].label, 'Offertory Hymn')
  assert.equal(customSections[0].isActive, false)

  const ministries = resolveConfiguredMinistries([
    { id: 'min-choir', name: 'Choir Ministry', description: 'SATB choir', color: '#7041A5', isActive: true, order: 1 },
  ])
  assert.equal(ministries[0].slug, 'choir-ministry')
})

test('Phase 2.6: ProfileDropdown builds complete role-gated targets', () => {
  const adminTargets = buildProfileMenuTargets(
    { username: 'ashlon', is_public: true, account_status: 'active' },
    { isModeratorOrAdmin: true }
  )
  assert.equal(adminTargets.viewProfileTo, '/creator/ashlon')
  assert.equal(adminTargets.myJournalTo, '/journal')
  assert.equal(adminTargets.myContributionsTo, '/songs?scope=mine')
  assert.equal(adminTargets.securitySettingsTo, '/account?section=security#security')
  assert.equal(adminTargets.appearanceSettingsTo, '/settings#appearance')
  assert.equal(adminTargets.notificationPrefsTo, '/settings#notifications')
  assert.equal(adminTargets.sessionDeviceTo, '/settings#sync')
  assert.equal(adminTargets.helpSupportTo, '/contact')
  assert.equal(adminTargets.adminConsoleTo, '/admin')

  const suspendedAdminTargets = buildProfileMenuTargets(
    { username: 'ashlon', is_public: true, account_status: 'suspended' },
    { isModeratorOrAdmin: true }
  )
  assert.equal(suspendedAdminTargets.adminConsoleTo, null)
})

test('Phase 2.7: Pure OOXML PPTX generator creates valid slides, notes, transitions, media, and report', async () => {
  assert.equal(cssColorToOoxml('#8B5CF6').hex, '8B5CF6')
  assert.equal(cssColorToOoxml('rgba(16, 185, 129, 0.5)').hex, '10B981')

  const slide1 = createDefaultSlide('Verse 1', 'Amazing grace how sweet the sound', 'Psalm 23:1')
  slide1.speakerNotes = 'Cue acoustic guitar gently'
  slide1.transition = { type: 'fade', durationMs: 500, delayMs: 0, easing: 'ease-in-out' }
  slide1.layers.push({
    id: 'img-1',
    type: 'image',
    name: 'Tiny Pixel',
    zIndex: 4,
    x: 40,
    y: 40,
    width: 120,
    height: 120,
    rotation: 0,
    locked: false,
    visible: true,
    content: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    animation: { type: 'none', phase: 'entry', startMs: 0, durationMs: 0, delayMs: 0, easing: 'ease', order: 1 },
  })

  const deck: PresentationDeck = {
    id: 'deck-pptx-1',
    title: 'Sunday Morning Test',
    contentCategory: 'worship_lyrics',
    aspectRatio: '16:9',
    width: 1920,
    height: 1080,
    unit: 'px',
    headerFooter: {},
    slides: [slide1],
    updatedAt: '2026-12-23T00:00:00Z',
  }

  const { blob, filename, report } = await generatePptxPackage(deck, [slide1])
  assert.equal(filename, 'sunday-morning-test.pptx')
  assert.equal(report.slideCount, 1)
  assert.equal(report.nativeTextBoxes, 2)
  assert.equal(report.nativeImages, 1)
  assert.equal(report.nativeTransitions, 1)
  assert.equal(report.speakerNotesCount, 1)
  assert.ok(report.unsupportedNotes.length > 0)

  const archive = await JSZip.loadAsync(await blob.arrayBuffer())
  assert.ok(archive.file('[Content_Types].xml'))
  assert.ok(archive.file('ppt/presentation.xml'))
  assert.ok(archive.file('ppt/slides/slide1.xml'))
  assert.ok(archive.file('ppt/notesSlides/notesSlide1.xml'))
  assert.ok(archive.file('ppt/media/media1.png'))
  const slideXml = await archive.file('ppt/slides/slide1.xml')!.async('string')
  assert.match(slideXml, /Amazing grace how sweet the sound/)
  assert.match(slideXml, /<p:fade\/>/)
})
