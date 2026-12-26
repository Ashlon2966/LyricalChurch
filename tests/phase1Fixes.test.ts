import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {
  buildSongMergeImpactPreview,
  findDuplicateSongCandidates,
  findDuplicateSongClusters,
  normalizeArtistText,
  normalizeSongText,
} from '../src/lib/songDuplicates.ts'
import { isSectionLabelToken } from '../src/lib/chords.ts'
import { parseChordProSections } from '../src/lib/songArrangement.ts'
import { encodeSongVariantTags } from '../src/lib/songVariants.ts'
import { fetchSongMergeReferenceCounts } from '../src/services/adminStore.ts'
import type { Song } from '../src/types/database.ts'

const root = process.cwd()

function makeSong(overrides: Partial<Song>): Song {
  return {
    id: overrides.id || crypto.randomUUID(),
    title: overrides.title || 'Amazing Grace',
    slug: overrides.slug || 'amazing-grace',
    artist_id: null,
    artist_name: overrides.artist_name ?? 'John Newton',
    worship_band: overrides.worship_band ?? '',
    original_key: overrides.original_key || 'G',
    tempo_bpm: overrides.tempo_bpm ?? 72,
    time_signature: '4/4',
    language: 'English',
    category_id: null,
    category_name: 'Hymn',
    mood_tags: [],
    occasion_tags: overrides.occasion_tags ?? [],
    bible_references: '',
    description: '',
    cover_url: overrides.cover_url ?? '',
    youtube_url: overrides.youtube_url ?? '',
    credits: overrides.credits ?? '',
    copyright_info: '',
    license_type: 'Public Domain',
    is_public_domain: true,
    has_lyrics: overrides.has_lyrics ?? true,
    has_chords: overrides.has_chords ?? true,
    has_presentation: false,
    is_featured: false,
    is_public: true,
    moderation_status: 'published',
    popularity_score: 50,
    created_by: overrides.created_by ?? null,
    created_at: overrides.created_at || '2026-01-01T00:00:00Z',
    updated_at: overrides.updated_at || '2026-01-01T00:00:00Z',
  }
}

test('Phase 1.2: ShareResourceModal & SharedResourcePage implement distinct view, download, duplicate, and edit workflows cleanly', () => {
  const modalSrc = readFileSync(path.join(root, 'src/components/community/ShareResourceModal.tsx'), 'utf8')
  const songSrc = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')
  const studioSrc = readFileSync(path.join(root, 'src/pages/PresentationStudioPage.tsx'), 'utf8')
  const sharedPageSrc = readFileSync(path.join(root, 'src/pages/SharedResourcePage.tsx'), 'utf8')

  assert.match(modalSrc, /export type SharePermission = 'view' \| 'download' \| 'duplicate' \| 'edit'/)
  assert.match(modalSrc, /\.from\('shared_links'\)/)
  assert.match(modalSrc, /is_revoked/)
  assert.match(songSrc, /<ShareResourceModal/)
  assert.match(studioSrc, /<ShareResourceModal/)
  assert.match(sharedPageSrc, /resolve_shared_link/)
  assert.match(sharedPageSrc, /Shared link unavailable or revoked/)
  assert.match(sharedPageSrc, /Download PDF/)
  assert.match(sharedPageSrc, /Download Slides \(\.zip\)/)
  assert.match(sharedPageSrc, /Download Lyrics \/ ChordPro/)
  assert.match(sharedPageSrc, /Duplicate to My Library/)
  assert.match(sharedPageSrc, /blockedPrivateByRls/)
})

test('Phase 1.4: Duplicate song normalization, non-destructive candidate warnings, cluster scan & merge impact preview preserve attribution and refs', async () => {
  assert.equal(normalizeSongText('Goodness of God (Live / Key of A)'), 'goodness of god')
  assert.equal(normalizeSongText('  Way Maker — Acoustic!  '), 'way maker acoustic')
  assert.equal(normalizeArtistText('The Bethel Music & Jenn Johnson'), 'bethel music jenn johnson')

  const s1 = makeSong({
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Way Maker',
    artist_name: 'Sinach',
    created_by: 'user-a',
    cover_url: '',
    youtube_url: 'https://youtu.be/111',
  })
  const s2 = makeSong({
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Way Maker (Live)',
    artist_name: 'Sinach',
    created_by: 'user-b',
    cover_url: 'https://example.com/art.jpg',
    youtube_url: 'https://youtu.be/222',
    credits: 'Acoustic arrangement',
  })
  const sVariant = makeSong({
    id: '33333333-3333-4333-8333-333333333333',
    title: 'Way Maker (Key of D)',
    artist_name: 'Sinach',
    occasion_tags: encodeSongVariantTags([], {
      kind: 'variant',
      parentSongId: '11111111-1111-4111-8111-111111111111',
      versionLabel: 'Key D',
    }),
  })

  const matches = findDuplicateSongCandidates({ title: 'Way Maker', artist_name: 'Sinach' }, [s1, s2, sVariant])
  assert.equal(matches.length, 3)
  assert.equal(matches[0].strength, 'exact_title_artist')
  assert.equal(matches.find((m) => m.song.id === sVariant.id)?.isVariantOrRemix, true)

  const refCounts = await fetchSongMergeReferenceCounts('not-a-uuid', [s1, s2, sVariant])
  assert.equal(refCounts.variantChildren, 0)
  const s1RefCounts = await fetchSongMergeReferenceCounts(s1.id, [s1, s2, sVariant])
  assert.ok(s1RefCounts.variantChildren >= 1)

  const clusters = findDuplicateSongClusters([s1, s2, makeSong({ id: '444', title: '10,000 Reasons' })])
  assert.equal(clusters.length, 1)
  assert.equal(clusters[0].songs.length, 2)

  const preview = buildSongMergeImpactPreview({
    primary: s1,
    secondary: s2,
    counts: { favourites: 4, likes: 9, comments: 2, collections: 3, servicePlans: 1 },
  })
  assert.equal(preview.willAdoptSecondaryArtwork, true)
  assert.equal(preview.willKeepPrimaryArtwork, false)
  assert.equal(preview.mergedYoutubeCount, 2)
  assert.equal(preview.counts.favourites, 4)
  assert.equal(preview.counts.collections, 3)
  assert.equal(preview.requiresApprovedMergeRpc, true)
  assert.match(preview.attributionSummary, /user-a/)
  assert.match(preview.attributionSummary, /user-b/)
})

test('Phase 1.7: Live remote termination broadcasts session_ended, monitors postgres_changes, blocks ended commands, and surfaces DB errors', () => {
  const collabSvc = readFileSync(path.join(root, 'src/services/collaborationService.ts'), 'utf8')
  const sectionPages = readFileSync(path.join(root, 'src/pages/SectionPages.tsx'), 'utf8')
  const livePages = readFileSync(path.join(root, 'src/pages/LivePresentationPages.tsx'), 'utf8')

  assert.match(collabSvc, /export async function broadcastLiveSessionEvent/)
  assert.match(collabSvc, /export async function endLiveRemoteSession[\s\S]*Promise<\{ ok: boolean; error\?: string \}>/)
  assert.match(collabSvc, /event: 'session_ended'/)
  assert.match(sectionPages, /End Session/)
  assert.match(livePages, /handleStopRemote/)
  assert.match(livePages, /End Remote/)
  assert.match(livePages, /on\('broadcast', \{ event: 'session_ended' \}/)
  assert.match(livePages, /postgres_changes[\s\S]*table: 'live_presentation_sessions'/)
  assert.match(livePages, /terminateLocalSession/)
  assert.match(livePages, /endedRemoteCodesRef/)
  assert.match(livePages, /isSessionHost/)
  assert.match(livePages, /setCmdNotice/)
})

test('Phase 1.8 & PDF standardFonts: PdfBookReader configures standardFontDataUrl from static assets, guards page-1 mount, and BiblePage lazy-loads PdfBookReader', () => {
  const pdfSrc = readFileSync(path.join(root, 'src/components/bible/PdfBookReader.tsx'), 'utf8')
  const bibleSrc = readFileSync(path.join(root, 'src/pages/BiblePage.tsx'), 'utf8')

  assert.match(pdfSrc, /standardFontDataUrl:\s*'\/pdfjs\/standard_fonts\/'/)
  assert.match(pdfSrc, /if \(!pdfDoc \|\| loadingDoc\) return/)
  assert.match(pdfSrc, /\}, \[pdfDoc, loadingDoc, pageNum, zoom, mode, editionId, user\?\.id\]\)/)
  assert.match(bibleSrc, /const PdfBookReader = lazy\(/)
  assert.match(bibleSrc, /<Suspense fallback=/)

  const fontsDir = path.join(root, 'public/pdfjs/standard_fonts')
  assert.equal(existsSync(fontsDir), true, 'Expected public/pdfjs/standard_fonts directory')
  const files = readdirSync(fontsDir)
  assert.ok(files.includes('LiberationSans-Regular.ttf'))
  assert.ok(files.includes('LiberationSans-Bold.ttf'))
  assert.ok(files.includes('FoxitSerif.pfb'))
})

test('Phase 1.9: Studio layer animations & slide transitions define matching @keyframes and run in LivePresentationPages', () => {
  const cssSrc = readFileSync(path.join(root, 'src/index.css'), 'utf8')
  const canvasSrc = readFileSync(path.join(root, 'src/components/studio/SlideStageCanvas.tsx'), 'utf8')
  const liveSrc = readFileSync(path.join(root, 'src/pages/LivePresentationPages.tsx'), 'utf8')

  for (const kf of [
    'lcAnimFadeIn',
    'lcAnimFadeOut',
    'lcAnimSlideUp',
    'lcAnimSlideLeft',
    'lcAnimZoomIn',
    'lcAnimRotateIn',
    'lcAnimBlurReveal',
    'lcSlideTransFade',
    'lcSlideTransSlide',
    'lcSlideTransZoom',
    'lcSlideTransFlip',
  ]) {
    assert.match(cssSrc, new RegExp(`@keyframes ${kf}\\b`), `Missing CSS keyframes ${kf}`)
  }

  assert.match(canvasSrc, /getSlideTransitionStyle/)
  assert.match(liveSrc, /<SlideStageCanvas key=\{slide\.id\}/)
  assert.match(liveSrc, /<SlideStageCanvas key=\{current\.id\}/)
})

test('Phase 1.11: AppShell notifications distinguish read vs unread and provide mark-read, mark-unread, clear, and clear-all', () => {
  const shellSrc = readFileSync(path.join(root, 'src/components/layout/AppShell.tsx'), 'utf8')
  assert.match(shellSrc, /const markNotificationRead = async/)
  assert.match(shellSrc, /const deleteNotification = async/)
  assert.match(shellSrc, /const markAllRead = async/)
  assert.match(shellSrc, /const clearAllNotifications = async/)
  assert.match(shellSrc, /!n\.is_read \? 'bg-\[#7041A5\]\/12 border-l-2 border-\[#8B5CF6\]' : 'opacity-75'/)
})

test('Phase 1.12: Anon sessions skip direct platform_settings & creator-view REST queries to prevent 401 console errors', () => {
  const uiSrc = readFileSync(path.join(root, 'src/lib/platformUiSettings.ts'), 'utf8')
  const heroSrc = readFileSync(path.join(root, 'src/lib/heroBranding.ts'), 'utf8')
  const communitySrc = readFileSync(path.join(root, 'src/services/communityStore.ts'), 'utf8')

  assert.match(uiSrc, /const \{ data: sessionRes \} = await supabase\.auth\.getSession\(\)[\s\S]*if \(!sessionRes\.session\) return/)
  assert.match(heroSrc, /const \{ data: sessionRes \} = await supabase\.auth\.getSession\(\)[\s\S]*if \(!sessionRes\.session\) return/)
  assert.match(communitySrc, /fetchPublicCreatorsMap[\s\S]*getSession\(\)[\s\S]*if \(!sessionRes\.session\)/)
})

test('Audit regression: parseChordProSections treats standalone chords as chords and chords.ts recognizes (Repeat) headers', () => {
  const sheet = '[Verse 1]\n[G]\nAmazing grace\n[C/E]\nHow sweet the sound\n\n[Chorus (Repeat)]\n[F#m7]\nMy chains are gone'
  const blocks = parseChordProSections(sheet)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].label, 'Verse 1')
  assert.match(blocks[0].body, /\[G\]/)
  assert.match(blocks[0].body, /\[C\/E\]/)
  assert.equal(blocks[1].label, 'Chorus (Repeat)')
  assert.match(blocks[1].body, /\[F#m7\]/)
  assert.equal(isSectionLabelToken('Chorus (Repeat)'), true)
})

test('Audit regression: broadcastLiveSessionEvent reuses active channels, SlideStageCanvas isolates transitions, adminStore queries song_favourites', () => {
  const collabSvc = readFileSync(path.join(root, 'src/services/collaborationService.ts'), 'utf8')
  const canvasSrc = readFileSync(path.join(root, 'src/components/studio/SlideStageCanvas.tsx'), 'utf8')
  const adminSvc = readFileSync(path.join(root, 'src/services/adminStore.ts'), 'utf8')
  const plannerSrc = readFileSync(path.join(root, 'src/pages/ServicePlannerPage.tsx'), 'utf8')
  const toastSrc = readFileSync(path.join(root, 'src/contexts/ToastContext.tsx'), 'utf8')

  assert.match(collabSvc, /existingChannel && existingChannel\.state === 'joined'/)
  assert.match(canvasSrc, /style=\{\{ width: displayW, height: displayH, \.\.\.getSlideTransitionStyle\(\) \}\}/)
  assert.doesNotMatch(canvasSrc, /<style>\{`[\s\S]*@keyframes lcAnimFadeIn/)
  assert.match(adminSvc, /countTable\('song_favourites'/)
  assert.doesNotMatch(adminSvc, /countTable\('favourites'/)
  assert.match(plannerSrc, /duplicateActivePlan[\s\S]*remoteUpdatedAt: null/)
  assert.match(toastSrc, /useEffect\(\(\) => \{\s*for \(const entry of toasts\)/)
})

test('Audit regression: unapplied Migration 023 SQL passes strict security, signature, privacy, and ACL checks', () => {
  const sql = readFileSync(
    path.join(root, 'supabase/migrations/023_share_security_and_public_creator_rpcs.sql'),
    'utf8'
  )

  assert.match(sql, /^--\s*=+[\s\S]*BEGIN;/m)
  assert.match(sql, /COMMIT;\s*$/m)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.can_manage_shared_resource\([\s\S]*p_permission TEXT DEFAULT 'view'/)
  assert.match(sql, /p_permission <> 'edit'/)
  assert.match(sql, /SET search_path = public, pg_temp/)
  assert.doesNotMatch(sql, /\bto_jsonb\s*\(/i)
  assert.match(sql, /IF v_mode = 'edit' THEN[\s\S]*ELSE\s+v_can_edit_collaborator := FALSE/)
  assert.match(sql, /FROM public\.invitations inv[\s\S]*inv\.status = 'accepted'[\s\S]*inv\.role IN \('edit', 'manage'\)/)
  assert.match(sql, /owner_prof\.account_status = 'active'/)
  assert.match(sql, /youtube_videos/)
  assert.match(sql, /arrangement_order/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.resolve_shared_link\(TEXT\) FROM PUBLIC, anon, authenticated;/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_shared_presentation_bundle\(TEXT, TEXT\) FROM PUBLIC, anon, authenticated;\s*GRANT EXECUTE ON FUNCTION public\.get_shared_presentation_bundle\(TEXT, TEXT\) TO authenticated;/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.duplicate_shared_presentation\(TEXT\) FROM PUBLIC, anon, authenticated;\s*GRANT EXECUTE ON FUNCTION public\.duplicate_shared_presentation\(TEXT\) TO authenticated;/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.handle_new_user\(\) FROM PUBLIC, anon, authenticated;/)
  assert.doesNotMatch(sql, /get_public_creator_profile[\s\S]*share_bible_progress[\s\S]*FROM public\.profiles/)
  assert.match(sql, /NEW\.raw_user_meta_data->>'church_name'/)
  assert.match(sql, /ON CONFLICT \(id\) DO UPDATE SET[\s\S]*COALESCE\(NULLIF\(public\.profiles\.username, ''\), EXCLUDED\.username\)/)
})

test('Audit regression: frontend RPC compatibility for invitations and feature-gated Migration 023 share RPCs', () => {
  const collabSvc = readFileSync(path.join(root, 'src/services/collaborationService.ts'), 'utf8')
  const sharedPage = readFileSync(path.join(root, 'src/pages/SharedResourcePage.tsx'), 'utf8')

  assert.match(collabSvc, /accept_collaboration_invitation_by_token[\s\S]*Array\.isArray\(rpcRes\) \? rpcRes\[0\] : rpcRes/)
  assert.match(collabSvc, /row\?\.invitation_id/)
  assert.match(collabSvc, /42883[\s\S]*PGRST202/)

  assert.match(sharedPage, /VITE_ENABLE_SHARE_BUNDLE_RPC === 'true'/)
  assert.match(sharedPage, /get_shared_presentation_bundle/)
  assert.match(sharedPage, /duplicate_shared_presentation/)
  assert.match(sharedPage, /get_shared_song_bundle/)
  assert.match(sharedPage, /duplicate_shared_song/)
})
