import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { fetchPrayerCatalog, submitPrayerSuggestion } from '../src/services/prayerStore.ts'
import { LOCAL_KONKANI_HYMNBOOK_ASSETS } from '../src/services/hymnbookOwnerStore.ts'
import { mergeTemplatesCatalog } from '../src/services/songStore.ts'
import { SEED_TEMPLATES } from '../src/data/seedSongs.ts'
import {
  buildTemplateMergeImpactPreview,
  findDuplicateTemplateClusters,
  getTemplatePermissions,
} from '../src/lib/templateDuplicates.ts'
import {
  compareTitleWithSymbolsRule,
  paginateCollection,
  selectShowcaseItems,
  sortCreatorCollection,
} from '../src/lib/showcaseSort.ts'
import type { Template } from '../src/types/database.ts'

const root = process.cwd()

function makeTpl(patch: Partial<Template> & { id: string; title: string }): Template {
  return {
    id: patch.id,
    title: patch.title,
    description: patch.description ?? 'Worship layout',
    category: patch.category ?? 'Sunday Worship',
    preview_url: patch.preview_url ?? '',
    slide_count: patch.slide_count ?? 4,
    tags: patch.tags ?? ['16:9'],
    included_song_ids: [],
    template_type: patch.template_type ?? 'presentation',
    payload: patch.payload ?? { aspectRatio: '16:9', slides: [] },
    source_presentation_id: null,
    creator_id: patch.creator_id === undefined ? 'user-1' : patch.creator_id,
    is_public: patch.is_public ?? true,
    is_featured: patch.is_featured ?? false,
    is_platform_approved: patch.is_platform_approved ?? false,
    moderation_status: patch.moderation_status ?? 'published',
    merged_into_template_id: patch.merged_into_template_id ?? null,
    use_count: patch.use_count ?? 0,
    created_at: patch.created_at ?? '2026-01-01T00:00:00Z',
    updated_at: patch.updated_at ?? '2026-01-01T00:00:00Z',
  }
}

test('Phase 5: Prayer catalog falls back safely to starter liturgy offline and sanitizes non-UUID seed category IDs', async () => {
  const catalog = await fetchPrayerCatalog(false)
  assert.ok(catalog.categories.length >= 6)
  assert.ok(catalog.prayers.length >= 10)

  const res = await submitPrayerSuggestion({
    userId: '11111111-1111-4111-8111-111111111111',
    categoryId: 'pray-cat-adoration',
    title: 'Sanctuary Morning Prayer',
    body: 'Lord, guide our worship team today.',
    scriptureRef: 'Psalm 95:1-2',
    language: 'English',
    tags: ['morning'],
  })
  assert.equal(res.error, null)
  assert.ok(res.suggestion)

  const storeSrc = readFileSync(path.join(root, 'src/services/prayerStore.ts'), 'utf8')
  assert.match(storeSrc, /resolvePrayerCategoryUuid/)
  assert.match(storeSrc, /UUID_RE\s*=/)
  assert.match(storeSrc, /starterExtras/)
})

test('Phase 5: OwnerHymnbookLibraryPanel blocks publishing before PDF upload and preserves Konkani PDFs intact', () => {
  const panelSrc = readFileSync(path.join(root, 'src/components/admin/OwnerHymnbookLibraryPanel.tsx'), 'utf8')
  const prayerMgrSrc = readFileSync(path.join(root, 'src/components/admin/PrayerManager.tsx'), 'utf8')

  assert.match(panelSrc, /storageReadyMap/)
  assert.match(panelSrc, /Local Only \(Upload Required\)/)
  assert.match(panelSrc, /!hasStorageCopy && !doc\.is_published/)
  assert.match(prayerMgrSrc, /aria-label="Move prayer up"/)
  assert.match(prayerMgrSrc, /aria-label="Move prayer down"/)

  for (const asset of LOCAL_KONKANI_HYMNBOOK_ASSETS) {
    const abs = path.join(root, asset.local_asset_path)
    assert.equal(existsSync(abs), true, `Missing local asset ${asset.local_asset_path}`)
    assert.equal(statSync(abs).size, asset.file_size_bytes)
  }
})

test('Phase 5 Completion: Template permission hierarchy & starter suppression prevent unauthorized or ghost deletions', () => {
  const ownerId = '00000000-0000-4000-8000-000000000001'
  const userOwnCustom = makeTpl({
    id: '11111111-1111-4111-8111-111111111111',
    title: 'My Sunday Deck',
    creator_id: 'user-a',
    is_platform_approved: false,
    is_featured: false,
  })
  const userApproved = makeTpl({
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Approved Youth Layout',
    creator_id: 'user-a',
    is_platform_approved: true,
    is_featured: true,
  })
  const ownerTpl = makeTpl({
    id: '33333333-3333-4333-8333-333333333333',
    title: 'Sanctuary Deep Violet',
    creator_id: ownerId,
    is_platform_approved: true,
    is_featured: true,
  })

  // Creator manages own unapproved template, locked out once approved or owned by another
  assert.equal(getTemplatePermissions(userOwnCustom, { userId: 'user-a', ownerUserId: ownerId }).canDelete, true)
  assert.equal(getTemplatePermissions(userOwnCustom, { userId: 'user-b', ownerUserId: ownerId }).canDelete, false)
  assert.equal(getTemplatePermissions(userApproved, { userId: 'user-a', ownerUserId: ownerId }).canDelete, false)
  assert.equal(
    getTemplatePermissions(userOwnCustom, { userId: 'user-a', ownerUserId: ownerId, isSuspended: true }).canDelete,
    false
  )

  // Admin cannot delete Owner or Platform-Approved templates
  assert.equal(
    getTemplatePermissions(ownerTpl, { userId: 'admin-1', ownerUserId: ownerId, isPlatformAdmin: true }).canDelete,
    false
  )
  assert.equal(
    getTemplatePermissions(userApproved, { userId: 'admin-1', ownerUserId: ownerId, isPlatformAdmin: true }).canDelete,
    false
  )

  // Superadmin can delete community/approved templates NOT owned by permanent Owner
  assert.equal(
    getTemplatePermissions(userApproved, { userId: 'super-1', ownerUserId: ownerId, isSuperAdmin: true, isPlatformAdmin: true }).canDelete,
    true
  )
  assert.equal(
    getTemplatePermissions(ownerTpl, { userId: 'super-1', ownerUserId: ownerId, isSuperAdmin: true, isPlatformAdmin: true }).canDelete,
    false
  )

  // Owner retains platform-wide authority
  assert.equal(
    getTemplatePermissions(ownerTpl, { userId: ownerId, ownerUserId: ownerId, isPlatformOwner: true, isSuperAdmin: true }).canDelete,
    true
  )

  // Deduplicates DB seeded rows against hardcoded SEED_TEMPLATES & respects suppressedStarterIds
  const dbSeededCopy = makeTpl({
    id: '44444444-4444-4444-8444-444444444444',
    title: SEED_TEMPLATES[0].title,
    creator_id: null,
    is_platform_approved: true,
  })
  const merged = mergeTemplatesCatalog([dbSeededCopy], [], SEED_TEMPLATES, [SEED_TEMPLATES[1].id])
  assert.equal(merged.filter((t) => t.title === SEED_TEMPLATES[0].title).length, 1)
  assert.equal(merged.some((t) => t.id === SEED_TEMPLATES[1].id), false)
})

test('Phase 5 Completion: Duplicate template clustering detects purpose mismatches cleanly without auto-merging user items', () => {
  const t1 = makeTpl({
    id: 't1',
    title: 'Sanctuary Worship',
    category: 'Sunday Worship',
    payload: { aspectRatio: '16:9' },
    creator_id: 'user-1',
  })
  const t2 = makeTpl({
    id: 't2',
    title: 'Sanctuary Worship!',
    category: 'Youth Retreat',
    payload: { aspectRatio: '9:16' },
    creator_id: null,
  })
  const tMerged = makeTpl({
    id: 't3',
    title: 'Sanctuary Worship',
    merged_into_template_id: 't1',
  })

  const clusters = findDuplicateTemplateClusters([t1, t2, tMerged])
  assert.equal(clusters.length, 1)
  assert.equal(clusters[0].templates.some((t) => t.id === 't3'), false)
  assert.equal(clusters[0].hasCategoryOrTypeMismatch, true)

  const preview = buildTemplateMergeImpactPreview({
    primary: t1,
    secondary: t2,
    counts: { favourites: 3, copies: 5, likes: 4, votes: 2, comments: 1 },
  })
  assert.equal(preview.distinctPurposeWarning, true)
  assert.equal(preview.counts.copies, 5)
})

test('Phase 5 Completion: Creator Showcase enforces Top 9 curation order, public-only visibility, pagination, and exact 6 sort rules', () => {
  const items = Array.from({ length: 12 }, (_, idx) => ({
    id: `song-${idx + 1}`,
    title: `Song ${idx + 1}`,
    is_featured: idx === 10,
    popularity_score: idx * 5,
    created_at: `2026-01-${String(idx + 1).padStart(2, '0')}T00:00:00Z`,
    updated_at: `2026-02-${String(12 - idx).padStart(2, '0')}T00:00:00Z`,
  }))

  // Curated Top 9 respects order & skips private/non-existent IDs
  const curated = selectShowcaseItems({
    publicItems: items,
    selectedIds: ['song-12', 'song-1', 'nonexistent-private-id', 'song-5'],
    maxCount: 9,
  })
  assert.deepEqual(
    curated.map((x) => x.id),
    ['song-12', 'song-1', 'song-5']
  )

  // Uncurated defaults up to 9 cleanly
  assert.equal(selectShowcaseItems({ publicItems: items, maxCount: 9 }).length, 9)
  assert.equal(selectShowcaseItems({ publicItems: items.slice(0, 4), maxCount: 9 }).length, 4)

  // Alphabetical rule: A-Z symbols/digits first; Z-A letters Z-A first then symbols/digits
  const alphaSample = [
    { id: '1', title: 'Zion Praise' },
    { id: '2', title: '10,000 Reasons' },
    { id: '3', title: '#100 Hymn' },
    { id: '4', title: '!Shout to the Lord' },
    { id: '5', title: 'Amazing Grace' },
  ]
  const asc = sortCreatorCollection(alphaSample, 'alpha_asc').map((x) => x.title)
  assert.equal(asc[0], '!Shout to the Lord')
  assert.equal(asc[1], '#100 Hymn')
  assert.equal(asc[2], '10,000 Reasons')
  assert.equal(asc[3], 'Amazing Grace')
  assert.equal(asc[4], 'Zion Praise')

  const desc = sortCreatorCollection(alphaSample, 'alpha_desc').map((x) => x.title)
  assert.equal(desc[0], 'Zion Praise')
  assert.equal(desc[1], 'Amazing Grace')
  assert.equal(compareTitleWithSymbolsRule('Zion', '10,000 Reasons', 'desc') < 0, true)

  // Popularity sorting uses consistent likes + popularity_score
  const pop = sortCreatorCollection(
    [
      { id: 'a', title: 'Low Score High Likes', popularity_score: 5 },
      { id: 'b', title: 'High Score Zero Likes', popularity_score: 15 },
    ],
    'popularity',
    { a: 4, b: 0 }
  )
  assert.equal(pop[0].id, 'a')

  const page2 = paginateCollection(items, 2, 5)
  assert.equal(page2.page, 2)
  assert.equal(page2.totalPages, 3)
  assert.equal(page2.pageItems.length, 5)
})

test('Phase 5 Completion: Migration 028 SQL & Admin Console straight right-aligned row structure are properly configured', () => {
  const sql028 = readFileSync(
    path.join(root, 'supabase/migrations/028_templates_governance_merge_and_showcase.sql'),
    'utf8'
  )
  const adminSrc = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')
  const appSrc = readFileSync(path.join(root, 'src/App.tsx'), 'utf8')

  assert.match(sql028, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql028, /can_delete_template_by_actor/)
  assert.match(sql028, /p_actor_id <> auth\.uid\(\)/)
  assert.match(sql028, /superadmin_suppress_starter_template/)
  assert.match(sql028, /get_public_suppressed_starter_templates/)
  assert.match(sql028, /delete_template_safe/)
  assert.match(sql028, /CREATE TABLE IF NOT EXISTS public\.template_merge_history/)
  assert.match(sql028, /trg_audit_template_merge_history/)
  assert.match(sql028, /admin_merge_duplicate_templates/)
  assert.match(sql028, /admin_restore_merged_template/)
  assert.match(sql028, /secondary_favourite_users/)
  assert.match(sql028, /secondary_like_users/)
  assert.match(sql028, /secondary_votes/)
  assert.match(sql028, /secondary_after_updated_at/)
  assert.match(sql028, /validate_profile_showcase_refs/)
  assert.match(sql028, /cleanup_showcase_on_song_change/)
  assert.match(sql028, /cleanup_showcase_on_presentation_change/)
  assert.match(sql028, /showcase_song_ids/)
  assert.match(sql028, /showcase_presentation_ids/)
  assert.match(sql028, /get_public_creator_showcase/)
  assert.match(sql028, /merged_into_song_id IS NULL/)
  assert.doesNotMatch(sql028, /s\.merged_into_template_id/)
  assert.doesNotMatch(sql028, /resolution_note/)
  assert.match(sql028, /OWNER TO postgres/)

  assert.match(adminSrc, /DuplicateTemplatesManager/)
  assert.match(adminSrc, /data-admin-row-actions="true"/)
  assert.match(adminSrc, /lg:flex-nowrap items-center justify-end/)
  assert.match(appSrc, /path="\/creator\/:username\/songs"/)
  assert.match(appSrc, /path="\/creator\/:username\/presentations"/)

  const biblePageSrc = readFileSync(path.join(root, 'src/pages/BiblePage.tsx'), 'utf8')
  const flipReaderSrc = readFileSync(path.join(root, 'src/components/bible/BookFlipReader.tsx'), 'utf8')
  assert.match(biblePageSrc, /e\.key === 'Escape'/)
  assert.match(biblePageSrc, /aria-label="Bible fullscreen controls"/)
  assert.match(biblePageSrc, /aria-label="Exit Fullscreen"/)
  assert.match(biblePageSrc, /pdfEdition === 'none' && !distractionFree/)
  assert.match(biblePageSrc, /<span>Previous<\/span>[\s\S]*(?:<span>Mark as Read<\/span>|Chapter Read)[\s\S]*<span>Next<\/span>[\s\S]*<span>Exit<\/span>/)
  assert.match(flipReaderSrc, /aspect-\[4\/3\]/)
  assert.match(flipReaderSrc, /grid-cols-2 grid-rows-\[minmax\(0,1fr\)\]/)
  assert.match(flipReaderSrc, /paginateBibleVersesByLayout/)
  assert.match(flipReaderSrc, /transformStyle:\s*'preserve-3d'/)
  assert.match(flipReaderSrc, /min-h-0 overflow-hidden/)
  assert.doesNotMatch(flipReaderSrc, /overflow-y-auto/)
})
