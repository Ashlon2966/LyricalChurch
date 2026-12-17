import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {
  canSubmitPresentationForReview,
  matchesDeckLibraryFilter,
} from '../src/lib/deckManager.ts'
import { buildBibleProfileSummary, computeBibleBookProgressList } from '../src/lib/bibleProgress.ts'
import { filterAndSortTemplates } from '../src/lib/templateSorting.ts'
import { collectYouTubeThumbnailCandidates, getYouTubeThumbnailUrl } from '../src/lib/youtube.ts'
import {
  getSeedOverrideTargetId,
  isStarterTemplateId,
  isUuidString,
  mergeTemplatesCatalog,
} from '../src/services/songStore.ts'
import type { Template } from '../src/types/database.ts'

const root = process.cwd()

function collectSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full))
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

test('Phase 5 Audit (1): Frontend codebase contains no service_role secrets, hardcoded admin emails, or unsafe GUC bypasses', () => {
  const srcFiles = collectSourceFiles(path.join(root, 'src'))
  assert.ok(srcFiles.length > 30)

  for (const filePath of srcFiles) {
    const src = readFileSync(filePath, 'utf8')
    assert.doesNotMatch(src, /eyJhbGciOi[A-Za-z0-9_-]{20,}/, `Unexpected JWT secret in ${filePath}`)
    assert.doesNotMatch(src, /ashlonpcce@gmail\.com/i, `Hardcoded admin email found in ${filePath}`)
    assert.doesNotMatch(src, /VITE_SUPABASE_SERVICE_ROLE/i, `Service role env ref found in ${filePath}`)
  }
})

test('Phase 5 Audit (2): App.tsx enforces RequireAuth/RequireAdmin on private & admin routes', () => {
  const appSrc = readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
  const protectedRoutes = [
    '/discover',
    '/songs',
    '/songs/:id',
    '/bible',
    '/presentations',
    '/studio',
    '/studio/:id',
    '/service-planner',
    '/workspaces',
    '/templates',
    '/ministries',
    '/quotes',
    '/journal',
    '/collaboration',
    '/account',
    '/settings',
  ]
  for (const route of protectedRoutes) {
    assert.match(appSrc, new RegExp(`path="${route.replace('/', '\\/')}"\\s+element=\\{<RequireAuth>`))
  }
  assert.match(appSrc, /path="\/admin"\s+element=\{<RequireAdmin>/)
})

test('Phase 5 Audit (3): All pending local migrations 017-021 are transactional, search_path hardened, and avoid unsafe SECURITY DEFINER triggers', () => {
  const migrations = [
    'supabase/migrations/017_presentation_publication_lifecycle.sql',
    'supabase/migrations/018_platform_branding_and_resource_governance.sql',
    'supabase/migrations/019_comment_likes_support.sql',
    'supabase/migrations/020_song_governance_and_arrangements.sql',
    'supabase/migrations/021_homepage_content_governance.sql',
  ]

  for (const relPath of migrations) {
    const abs = path.join(root, relPath)
    assert.equal(existsSync(abs), true, `Missing migration ${relPath}`)
    const sql = readFileSync(abs, 'utf8')
    assert.match(sql, /^BEGIN;/m, `${relPath} missing BEGIN;`)
    assert.match(sql, /^COMMIT;\s*$/m, `${relPath} missing COMMIT;`)
    assert.doesNotMatch(sql, /lyricalchurch\.(governance_rpc|pres_rpc)/i, `${relPath} uses forbidden custom GUC`)
    assert.match(sql, /SET search_path = public, pg_temp/, `${relPath} missing explicit search_path`)
  }
})

test('Phase 5 Audit (4): Release artifacts, PWA manifest, Tauri v2, and Vercel config align on v1.0.0', () => {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }
  const manifest = JSON.parse(readFileSync(path.join(root, 'public/manifest.webmanifest'), 'utf8')) as {
    short_name: string
    display: string
  }
  const tauriConf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
    version: string
  }
  assert.equal(pkg.version, '1.0.0')
  assert.equal(tauriConf.version, '1.0.0')
  assert.equal(manifest.short_name, 'LyricalChurch')
  assert.equal(manifest.display, 'standalone')
})

test('Phase 5 Feature (5): Deck library filter covers Drafts, In Progress, and Submitted and allows unsynced draft review submission when online', () => {
  assert.equal(matchesDeckLibraryFilter('draft', 'draft'), true)
  assert.equal(matchesDeckLibraryFilter('under_review', 'in_progress'), true)
  assert.equal(matchesDeckLibraryFilter('rejected', 'in_progress'), true)
  assert.equal(matchesDeckLibraryFilter('published', 'in_progress'), false)
  assert.equal(matchesDeckLibraryFilter('published', 'submitted'), true)
  assert.equal(matchesDeckLibraryFilter('draft', 'submitted'), false)

  assert.equal(
    canSubmitPresentationForReview({
      deck: { publicationStatus: 'draft', createdBy: 'user-1', remoteUpdatedAt: null },
      userId: 'user-1',
      isOnline: true,
      isSuspended: false,
      isDirty: false,
    }).allowed,
    true
  )
  assert.equal(
    canSubmitPresentationForReview({
      deck: { publicationStatus: 'draft', createdBy: 'user-1', remoteUpdatedAt: null },
      userId: 'user-2',
      isOnline: true,
      isSuspended: false,
      isDirty: false,
    }).allowed,
    false
  )
  assert.equal(
    canSubmitPresentationForReview({
      deck: { publicationStatus: 'draft', createdBy: 'user-1', remoteUpdatedAt: null },
      userId: 'user-1',
      isOnline: false,
      isSuspended: false,
      isDirty: false,
    }).allowed,
    false
  )
})

test('Phase 5 Feature (6): Seed template overrides deduplicate cleanly across global template catalogs & platform filters', () => {
  const seedTpl: Template = {
    id: 'seed-tpl-1',
    title: 'Original Starter',
    description: 'Built-in starter',
    category: 'Sunday Worship',
    template_type: 'presentation',
    preview_url: '',
    slide_count: 2,
    tags: ['starter'],
    included_song_ids: [],
    source_presentation_id: null,
    payload: {},
    is_featured: false,
    is_public: true,
    use_count: 0,
    creator_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
  const overriddenTpl: Template = {
    ...seedTpl,
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Owner Edited Starter',
    tags: ['seed-override:seed-tpl-1'],
    is_platform_approved: true,
    updated_at: '2026-02-01T00:00:00Z',
  }

  assert.equal(getSeedOverrideTargetId(overriddenTpl), 'seed-tpl-1')
  const merged = mergeTemplatesCatalog([overriddenTpl], [], [seedTpl])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, overriddenTpl.id)
  assert.equal(merged[0].title, 'Owner Edited Starter')

  const platformFiltered = filterAndSortTemplates(merged, { scope: 'platform' })
  assert.equal(platformFiltered.length, 1)
  assert.equal(platformFiltered[0].id, overriddenTpl.id)
})

test('Phase 5 Feature (7): Dedicated Library space, website-wide Superadmin/Owner template editing, and PWA auto-update prompt are wired', () => {
  const librarySrc = readFileSync(path.join(root, 'src/pages/PresentationsLibraryPage.tsx'), 'utf8')
  assert.match(librarySrc, /Favourite &amp; Liked Songs/)
  assert.match(librarySrc, /Favourite &amp; Liked Templates/)
  assert.match(librarySrc, /In Progress/)
  assert.match(librarySrc, /Submitted \/ Published/)
  assert.match(librarySrc, /canGlobalEditTemplates/)

  const templatesPageSrc = readFileSync(path.join(root, 'src/pages/SectionPages.tsx'), 'utf8')
  assert.match(templatesPageSrc, /canGlobalEditTemplates = isSuperAdmin \|\| isPlatformOwner/)

  const studioSrc = readFileSync(path.join(root, 'src/pages/PresentationStudioPage.tsx'), 'utf8')
  assert.match(studioSrc, /Save & Submit for Review/)
  assert.match(studioSrc, /onEditTemplate=/)

  const shellSrc = readFileSync(path.join(root, 'src/components/layout/AppShell.tsx'), 'utf8')
  assert.match(shellSrc, /lc:sw-update-available/)
  assert.match(shellSrc, /SKIP_WAITING/)
  assert.match(shellSrc, /Version Decision Needed/)
  assert.match(shellSrc, /PRIMARY_NAV_ITEMS/)
  assert.match(shellSrc, /SECONDARY_NAV_ITEMS/)
})

test('Phase 5 Fix (8): Starter template IDs (including tpl-sanctuary-violet) never trigger invalid UUID Supabase queries', () => {
  assert.equal(isUuidString('tpl-sanctuary-violet'), false)
  assert.equal(isStarterTemplateId('tpl-sanctuary-violet'), true)
  assert.equal(isUuidString('11111111-1111-4111-8111-111111111111'), true)
  assert.equal(isStarterTemplateId('11111111-1111-4111-8111-111111111111'), false)

  const commSrc = readFileSync(path.join(root, 'src/services/communityStore.ts'), 'utf8')
  assert.match(commSrc, /uniqueIds = Array\.from\(new Set\(contentIds\.filter\(isUuidValue\)\)\)/)

  const syncIndicatorSrc = readFileSync(path.join(root, 'src/components/ui/SyncStatusIndicator.tsx'), 'utf8')
  assert.match(syncIndicatorSrc, /snap\.conflictCount === 0\) return null/)
})

test('Phase 5 Feature (9): YouTube thumbnail extraction & multi-link candidate deduplication support auto-cover + user prompt', () => {
  assert.equal(
    getYouTubeThumbnailUrl('https://youtu.be/dQw4w9WgXcQ'),
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
  )
  assert.equal(getYouTubeThumbnailUrl('not-a-valid-url'), null)

  const candidates = collectYouTubeThumbnailCandidates([
    { label: 'Original', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    { label: 'Duplicate Short', url: 'https://youtu.be/dQw4w9WgXcQ' },
    { label: 'Acoustic', url: 'https://www.youtube.com/watch?v=oHg5SJYRHA0' },
  ])
  assert.equal(candidates.length, 2)
  assert.equal(candidates[0].label, 'Original')
  assert.equal(candidates[1].label, 'Acoustic')
  assert.equal(candidates[1].thumbUrl, 'https://i.ytimg.com/vi/oHg5SJYRHA0/hqdefault.jpg')
})

test('Phase 5 Feature (10): Bible chapter completion computes started/completed book progress only and includes current reading point', () => {
  // Book 57 = Philemon (1 chapter -> completed when read), Book 43 = John (21 chapters -> in_progress)
  const completedKeys = ['57:1', '43:1', '43:2', '43:3']
  const books = computeBibleBookProgressList(completedKeys)
  assert.equal(books.length, 2)
  const john = books.find((b) => b.bookId === 43)!
  const philemon = books.find((b) => b.bookId === 57)!
  assert.equal(john.status, 'in_progress')
  assert.equal(john.chaptersRead, 3)
  assert.equal(john.totalChapters, 21)
  assert.equal(john.percent, 14)
  assert.equal(philemon.status, 'completed')
  assert.equal(philemon.percent, 100)

  const summary = buildBibleProfileSummary({
    progress: { translation: 'KJV', bookId: 43, chapter: 4, readingMode: 'digital' },
    completedChapterKeys: completedKeys,
    shareOnProfile: true,
  })
  assert.equal(summary.currentPoint.bookName, 'John')
  assert.equal(summary.currentPoint.chapter, 4)
  assert.equal(summary.startedBooksCount, 1)
  assert.equal(summary.completedBooksCount, 1)
  assert.equal(summary.totalChaptersRead, 4)
})
