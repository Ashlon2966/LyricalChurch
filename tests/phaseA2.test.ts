import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  buildOAuthCallbackUrl,
  buildPasswordRecoveryUrl,
  buildSignupCallbackUrl,
  CANONICAL_APP_URL,
  getAppOrigin,
  getAuthRedirectOrigin,
  getShareOrigin,
} from '../src/lib/appOrigin.ts'
import {
  AuthFetchCoordinator,
  stabilizeUserReference,
  type MinimalAuthUser,
} from '../src/lib/authSessionStabilizer.ts'
import {
  adjustAdminOverviewCounts,
  patchAdminUserProfileInList,
  patchAdminUserRoleInList,
  patchAdminUserStatusInList,
  patchReportResolutionInList,
  patchSongInAdminList,
  patchSongModerationInList,
  patchSuggestionDecisionInList,
  patchTemplateModerationInList,
  removeEntityById,
  upsertPlatformSettingInList,
} from '../src/lib/adminStateHelpers.ts'
import { buildSongFilterParams, parseSortParam } from '../src/lib/songFilters.ts'
import {
  getSongDetailUnified,
  listSongsUnified,
  sortSongsList,
  type SongQueryClient,
} from '../src/services/songStore.ts'
import type { AdminOverviewStats, AdminUserRecord } from '../src/services/adminStore.ts'
import type { ContentReport, PlatformSetting, Profile, Song, SongEditSuggestion, Template } from '../src/types/database.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

function makeMockSong(index: number, overrides: Partial<Song> = {}): Song {
  const padded = String(index).padStart(3, '0')
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    title: `Worship Song ${padded}`,
    slug: `worship-song-${padded}`,
    artist_name: 'Church Worship Team',
    worship_band: 'Grace Collective',
    cover_url: '',
    cover_source: 'default',
    cover_attribution: '',
    original_key: 'C',
    tempo_bpm: 72,
    time_signature: '4/4',
    language: 'English',
    category_name: 'Contemporary Worship',
    tags: [],
    bible_references: [],
    description: '',
    credits: '',
    copyright_info: 'Public Domain',
    youtube_url: '',
    youtube_videos: [],
    popularity_score: 1000 - index,
    view_count: 10,
    is_featured: false,
    is_verified: true,
    is_public: true,
    created_by: 'user-1',
    created_at: `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
    updated_at: `2026-01-02T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
    ...overrides,
  }
}

function makeMockSongQueryClient(remoteSongs: Song[]): {
  client: SongQueryClient
  rangeCalls: Array<{ from: number; to: number }>
  singleLookupCalls: Array<{ col: string; val: unknown }>
} {
  const rangeCalls: Array<{ from: number; to: number }> = []
  const singleLookupCalls: Array<{ col: string; val: unknown }> = []

  const client: SongQueryClient = {
    from(table: string) {
      assert.equal(table, 'songs')
      return {
        select() {
          return {
            order(col: string, opts?: { ascending?: boolean }) {
              return {
                async range(from: number, to: number) {
                  rangeCalls.push({ from, to })
                  const sorted = [...remoteSongs].sort((a, b) => {
                    if (col === 'popularity_score') {
                      return opts?.ascending
                        ? a.popularity_score - b.popularity_score
                        : b.popularity_score - a.popularity_score
                    }
                    return 0
                  })
                  return { data: sorted.slice(from, to + 1), error: null }
                },
              }
            },
            eq(col: string, val: unknown) {
              return {
                async maybeSingle() {
                  singleLookupCalls.push({ col, val })
                  const match = remoteSongs.find((s) => (col === 'id' ? s.id === val : s.slug === val)) ?? null
                  return { data: match, error: null }
                },
              }
            },
          }
        },
      }
    },
  }

  return { client, rangeCalls, singleLookupCalls }
}

test('Phase A2 (1-6): getShareOrigin and getAuthRedirectOrigin separate sharing vs environment auth callbacks', () => {
  // 1. Share origin stays canonical production even on localhost / preview / tauri
  assert.equal(
    getShareOrigin({ isTauri: false, origin: 'http://localhost:5173', configuredAppUrl: CANONICAL_APP_URL }),
    CANONICAL_APP_URL
  )
  assert.equal(
    getShareOrigin({ isTauri: false, origin: 'https://lyrical-church-git-feat.vercel.app', configuredAppUrl: null }),
    CANONICAL_APP_URL
  )
  assert.equal(
    getShareOrigin({ isTauri: true, origin: 'http://tauri.localhost', configuredAppUrl: null }),
    CANONICAL_APP_URL
  )
  assert.equal(getAppOrigin({ isTauri: false, origin: 'http://localhost:5173', configuredAppUrl: null }), CANONICAL_APP_URL)

  // 2. Localhost signup/OAuth/recovery returns to localhost
  const localOrigin = getAuthRedirectOrigin({
    isTauri: false,
    origin: 'http://localhost:5173',
    configuredAppUrl: CANONICAL_APP_URL,
  })
  assert.equal(localOrigin, 'http://localhost:5173')
  assert.equal(
    buildSignupCallbackUrl({ isTauri: false, origin: 'http://localhost:5173', configuredAppUrl: CANONICAL_APP_URL }),
    'http://localhost:5173/auth/callback?flow=signup'
  )
  assert.equal(
    buildPasswordRecoveryUrl({ isTauri: false, origin: 'http://localhost:5173', configuredAppUrl: CANONICAL_APP_URL }),
    'http://localhost:5173/auth/callback?flow=recovery'
  )

  // 3. Vercel Preview returns to exact preview deployment origin
  const previewOrigin = 'https://lyrical-church-git-phase-a2-ashy.vercel.app'
  assert.equal(
    getAuthRedirectOrigin({ isTauri: false, origin: previewOrigin, configuredAppUrl: CANONICAL_APP_URL }),
    previewOrigin
  )
  assert.equal(
    buildOAuthCallbackUrl({ isTauri: false, origin: previewOrigin, configuredAppUrl: CANONICAL_APP_URL }),
    `${previewOrigin}/auth/callback?flow=oauth`
  )

  // 4. Production returns to production
  assert.equal(
    getAuthRedirectOrigin({ isTauri: false, origin: CANONICAL_APP_URL, configuredAppUrl: CANONICAL_APP_URL }),
    CANONICAL_APP_URL
  )

  // 5. Tauri desktop / SSR fall back cleanly to CANONICAL_APP_URL (never http://tauri.localhost)
  assert.equal(
    getAuthRedirectOrigin({ isTauri: true, origin: 'http://tauri.localhost', configuredAppUrl: CANONICAL_APP_URL }),
    CANONICAL_APP_URL
  )
  assert.equal(
    buildSignupCallbackUrl({ isTauri: true, origin: 'http://tauri.localhost', configuredAppUrl: CANONICAL_APP_URL }),
    `${CANONICAL_APP_URL}/auth/callback?flow=signup`
  )
})

test('Phase A2 (7-10): AuthFetchCoordinator deduplicates bootstrap/SIGNED_IN, skips TOKEN_REFRESHED, prevents race & churn', async () => {
  const coordinator = new AuthFetchCoordinator()
  let loadCountA = 0
  let resolveSlowLoad!: () => void
  const slowGate = new Promise<void>((resolve) => {
    resolveSlowLoad = resolve
  })

  // Start slow bootstrap load for user-a
  assert.equal(coordinator.shouldFetchProfile('BOOTSTRAP', 'user-a'), true)
  const bootPromise = coordinator.runProfileLoad('user-a', async () => {
    loadCountA += 1
    await slowGate
  })

  // Concurrent INITIAL_SESSION & SIGNED_IN for same user must NOT run duplicate fetch
  assert.equal(coordinator.shouldFetchProfile('INITIAL_SESSION', 'user-a'), false)
  assert.equal(coordinator.shouldFetchProfile('SIGNED_IN', 'user-a'), false)
  const dupPromise = coordinator.runProfileLoad('user-a', async () => {
    loadCountA += 1
  })
  assert.equal(coordinator.shouldFetchProfile('TOKEN_REFRESHED', 'user-a'), false)

  resolveSlowLoad()
  const [bootRes, dupRes] = await Promise.all([bootPromise, dupPromise])
  assert.equal(bootRes.executed, true)
  assert.equal(dupRes.executed, false)
  assert.equal(loadCountA, 1)

  // After completion, duplicate SIGNED_IN & TOKEN_REFRESHED still skip fetch
  assert.equal(coordinator.shouldFetchProfile('SIGNED_IN', 'user-a'), false)
  assert.equal(coordinator.shouldFetchProfile('TOKEN_REFRESHED', 'user-a'), false)
  assert.equal(coordinator.shouldFetchProfile('MANUAL_REFRESH', 'user-a'), true)

  // Rapid account switch invalidates in-flight epoch for older account
  const epochBeforeSwitch = coordinator.getEpoch()
  let slowSwitchDone = false
  let releaseOldSwitch!: () => void
  const oldSwitchGate = new Promise<void>((resolve) => {
    releaseOldSwitch = resolve
  })
  const switchOld = coordinator.runProfileLoad('user-a', async () => {
    await oldSwitchGate
    slowSwitchDone = true
  }, { force: true })

  // User switches to user-b before user-a finishes
  const switchNew = coordinator.runProfileLoad('user-b', async () => {
    assert.ok(coordinator.getEpoch() > epochBeforeSwitch)
  })
  releaseOldSwitch()
  const [oldOutcome, newOutcome] = await Promise.all([switchOld, switchNew])
  assert.equal(slowSwitchDone, true)
  assert.equal(oldOutcome.stale, true)
  assert.equal(newOutcome.executed, true)
  assert.equal(newOutcome.stale, false)
  assert.equal(coordinator.getLoadedUserId(), 'user-b')

  assert.equal(coordinator.shouldSyncActiveUser('user-b'), true)
  assert.equal(coordinator.shouldSyncActiveUser('user-b'), false)

  coordinator.resetForSignOut()
  assert.equal(coordinator.getLoadedUserId(), null)

  // stabilizeUserReference retains identity for unchanged metadata
  const u1: MinimalAuthUser = {
    id: 'user-a',
    email: 'leader@church.org',
    email_confirmed_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    user_metadata: { display_name: 'Leader', full_name: 'Worship Leader' },
  }
  const u1Clone: MinimalAuthUser = {
    ...u1,
    user_metadata: { display_name: 'Leader', full_name: 'Worship Leader' },
  }
  const u1Updated: MinimalAuthUser = {
    ...u1,
    updated_at: '2026-02-01T00:00:00Z',
  }
  assert.equal(stabilizeUserReference(u1, u1Clone), u1)
  assert.equal(stabilizeUserReference(u1, u1Updated), u1Updated)
  assert.equal(stabilizeUserReference(u1, null), null)
})

test('Phase A2 (11-12): listSongsUnified paginates past 120 rows and getSongDetailUnified has zero recursion', async () => {
  const remoteSongs = Array.from({ length: 160 }, (_, idx) => makeMockSong(idx + 1))
  const { client, rangeCalls, singleLookupCalls } = makeMockSongQueryClient(remoteSongs)

  // Paginate with pageSize=100 across 160 remote songs (> 120 limit)
  const listed = await listSongsUnified(null, { client, pageSize: 100, maxRows: 500 })
  assert.ok(listed.length >= 160)
  assert.ok(listed.some((s) => s.slug === 'worship-song-160'))
  assert.deepEqual(rangeCalls, [
    { from: 0, to: 99 },
    { from: 100, to: 199 },
  ])

  // Direct detail lookup for song beyond index 120 works with single query & no range scan
  const foundBeyond120 = await getSongDetailUnified('worship-song-160', null, { client })
  assert.equal(foundBeyond120.song?.slug, 'worship-song-160')
  assert.equal(singleLookupCalls.length, 1)
  assert.deepEqual(singleLookupCalls[0], { col: 'slug', val: 'worship-song-160' })

  // Missing song resolves directly to null without recursion or extra scans
  const missing = await getSongDetailUnified('does-not-exist-song', null, { client })
  assert.equal(missing.song, null)
  assert.equal(singleLookupCalls.length, 2)

  // Seed song resolves locally cleanly even with client returning null
  const seed = await getSongDetailUnified('amazing-grace-traditional', null, { client: null })
  assert.equal(seed.song?.slug, 'amazing-grace-traditional')
  assert.ok(seed.sections.length > 0)
})

test('Phase A2 (13): URL filter params preserve unrelated parameters and sortSongsList sorts in-memory', () => {
  const initial = new URLSearchParams('q=grace&lang=English&tab=chords')
  const withSort = buildSongFilterParams(initial, { sort: 'title_asc' })
  assert.equal(withSort.get('q'), 'grace')
  assert.equal(withSort.get('lang'), 'English')
  assert.equal(withSort.get('sort'), 'title_asc')
  assert.equal(withSort.get('tab'), 'chords')

  const clearedDefault = buildSongFilterParams(withSort, { sort: 'recent', lang: 'All' })
  assert.equal(clearedDefault.get('sort'), null)
  assert.equal(clearedDefault.get('lang'), null)
  assert.equal(clearedDefault.get('q'), 'grace')
  assert.equal(parseSortParam('title_desc'), 'title_desc')
  assert.equal(parseSortParam('invalid'), 'recent')
  assert.equal(parseSortParam('popular'), 'popularity')

  const a = makeMockSong(1, { title: 'Amazing Grace', popularity_score: 50, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' })
  const b = makeMockSong(2, { title: 'Way Maker', popularity_score: 90, created_at: '2026-03-01T00:00:00Z', updated_at: '2026-03-01T00:00:00Z' })
  assert.deepEqual(sortSongsList([a, b], 'recent').map((s) => s.title), ['Way Maker', 'Amazing Grace'])
  assert.deepEqual(sortSongsList([a, b], 'popularity').map((s) => s.title), ['Way Maker', 'Amazing Grace'])
  assert.deepEqual(sortSongsList([a, b], 'title_asc').map((s) => s.title), ['Amazing Grace', 'Way Maker'])
  assert.deepEqual(sortSongsList([a, b], 'title_desc').map((s) => s.title), ['Way Maker', 'Amazing Grace'])
  assert.deepEqual(sortSongsList([a, b], 'updated').map((s) => s.title), ['Way Maker', 'Amazing Grace'])
})

test('Phase A2 (14): AdminDashboard targeted state helpers update rows in place without full reload', () => {
  const baseProfile: Profile = {
    id: 'u1',
    username: 'leader1',
    display_name: 'Leader',
    full_name: 'Worship Leader',
    email: 'leader@church.org',
    avatar_url: '',
    bio: '',
    church_name: 'Grace Church',
    role_title: 'Worship Pastor',
    country_region: 'US',
    ministry_interests: ['Worship'],
    is_public: true,
    preferred_theme: 'dark',
    preferred_language: 'English',
    account_status: 'active',
    suspended_reason: '',
    suspended_at: null,
    suspended_by: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
  const users: AdminUserRecord[] = [{ profile: baseProfile, roles: ['user'], songCount: 2, templateCount: 1 }]
  const overview: AdminOverviewStats = {
    total_users: 10,
    active_users: 9,
    suspended_users: 1,
    total_songs: 20,
    total_templates: 5,
    total_contributions: 3,
    total_likes: 50,
    pending_suggestions: 4,
    pending_reports: 2,
  }

  const promoted = patchAdminUserRoleInList(users, 'u1', 'moderator', 'grant')
  assert.deepEqual(promoted[0].roles, ['user', 'moderator'])
  const suspended = patchAdminUserStatusInList(promoted, 'u1', 'suspended', 'Policy check')
  assert.equal(suspended[0].profile.account_status, 'suspended')
  assert.equal(suspended[0].profile.suspended_reason, 'Policy check')
  const editedProfile = patchAdminUserProfileInList(suspended, 'u1', { display_name: 'Pastor Leader' })
  assert.equal(editedProfile[0].profile.display_name, 'Pastor Leader')

  const song = makeMockSong(1)
  const moddedSongs = patchSongModerationInList([song], song.id, 'hidden', true)
  assert.equal(moddedSongs[0].moderation_status, 'hidden')
  assert.equal(moddedSongs[0].is_featured, true)
  const updatedSongs = patchSongInAdminList(moddedSongs, { ...song, title: 'Updated Song Title' })
  assert.equal(updatedSongs[0].title, 'Updated Song Title')
  assert.equal(removeEntityById(updatedSongs, song.id).length, 0)

  const tpl: Template = {
    id: 'tpl-1',
    creator_id: 'u1',
    title: 'Sunday Classic',
    description: 'Clean slides',
    category: 'Sunday Worship',
    template_type: 'presentation',
    preview_url: '',
    slide_count: 4,
    included_song_ids: [],
    payload: {},
    source_presentation_id: null,
    is_featured: false,
    is_public: true,
    moderation_status: 'published',
    tags: [],
    use_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
  const moddedTpl = patchTemplateModerationInList([tpl], 'tpl-1', 'unpublished', true)
  assert.equal(moddedTpl[0].moderation_status, 'unpublished')
  assert.equal(moddedTpl[0].is_featured, true)

  const sug: SongEditSuggestion = {
    id: 'sug-1',
    song_id: song.id,
    suggested_by: 'u2',
    submitter_type: 'user',
    suggestion_category: 'lyrics',
    summary: 'Fix chorus word',
    explanation: '',
    original_value: {},
    proposed_value: {},
    proposed_payload: {},
    reference_url: '',
    status: 'pending',
    moderation_note: '',
    reviewer_id: null,
    decided_at: null,
    created_at: '2026-01-01T00:00:00Z',
  }
  const accepted = patchSuggestionDecisionInList([sug], 'sug-1', 'accepted', 'Verified', 'owner-1')
  assert.equal(accepted[0].status, 'accepted')
  assert.equal(accepted[0].moderation_note, 'Verified')
  assert.equal(accepted[0].reviewer_id, 'owner-1')

  const rep: ContentReport = {
    id: 'rep-1',
    reporter_id: 'u2',
    content_type: 'song',
    content_id: song.id,
    reported_user_id: 'u1',
    reason: 'Wrong attribution',
    details: '',
    status: 'pending',
    action_taken: '',
    moderation_note: '',
    resolved_by: null,
    resolved_at: null,
    created_at: '2026-01-01T00:00:00Z',
  }
  const resolved = patchReportResolutionInList([rep], 'rep-1', 'resolved', 'Corrected', 'Done')
  assert.equal(resolved[0].status, 'resolved')
  assert.equal(resolved[0].action_taken, 'Corrected')

  const settings: PlatformSetting[] = []
  const upserted = upsertPlatformSettingInList(settings, 'community_policy', { strict: true }, true, 'owner-1')
  assert.equal(upserted.length, 1)
  assert.equal(upserted[0].key, 'community_policy')

  const adjusted = adjustAdminOverviewCounts(overview, { active_users: -1, suspended_users: 1, pending_reports: -1 })
  assert.equal(adjusted?.active_users, 8)
  assert.equal(adjusted?.suspended_users, 2)
  assert.equal(adjusted?.pending_reports, 1)
})

test('Phase A2 (15): Critical component wiring prevents reload loops, stale image errors, and N+1 requests', () => {
  const authPage = readFileSync(path.join(root, 'src/pages/AuthPage.tsx'), 'utf8')
  assert.match(authPage, /exchangeCodeForSession/)
  assert.match(authPage, /verifyOtp/)
  assert.match(authPage, /flow\s*===\s*'recovery'/)
  assert.match(authPage, /history\.replaceState/)

  const songCard = readFileSync(path.join(root, 'src/components/songs/SongCard.tsx'), 'utf8')
  assert.match(songCard, /failedCoverUrl/)
  assert.doesNotMatch(songCard, /useState\(false\).*imgError/s)

  const sectionPages = readFileSync(path.join(root, 'src/pages/SectionPages.tsx'), 'utf8')
  assert.match(sectionPages, /fetchLikeSummaries/)
  assert.match(sectionPages, /fetchVoteSummaries/)
  assert.match(sectionPages, /initialLikeCount=/)
  assert.doesNotMatch(sectionPages, /\}, \[user, selectedWs\]\)/)

  const songDetail = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')
  assert.match(songDetail, /loadSong\s*=\s*useCallback\(async\s*\(silent\s*=\s*false\)/)
  assert.doesNotMatch(songDetail, /\}, \[id, user\]\)/)

  const adminPage = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')
  assert.match(adminPage, /debouncedAuditSearch/)
  assert.match(adminPage, /debouncedAuditActionQuery/)
  assert.match(adminPage, /refreshGovernanceSlice/)
  assert.match(adminPage, /patchSongModerationInList/)
})
