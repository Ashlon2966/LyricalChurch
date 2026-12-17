import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { DEFAULT_HOMEPAGE_COPY, resolveHomepageCopyConfig } from '../src/lib/heroBranding.ts'
import { filterAndSortTemplates } from '../src/lib/templateSorting.ts'
import type { Template } from '../src/types/database.ts'

const root = process.cwd()

const SAMPLE_TEMPLATES: Template[] = [
  {
    id: 'tpl-z',
    title: 'Zion Midnight Prayer',
    description: 'Deep blue & violet evening watch',
    category: 'Prayer',
    template_type: 'presentation',
    thumbnail_url: '',
    slide_count: 3,
    payload: {},
    is_featured: false,
    is_public: true,
    use_count: 5,
    creator_id: 'user-2',
    workspace_id: null,
    created_at: '2026-01-01T10:00:00Z',
    updated_at: '2026-01-02T10:00:00Z',
  },
  {
    id: 'tpl-a',
    title: 'Amazing Grace Sunrise',
    description: 'Warm sanctuary typography',
    category: 'Sunday Worship',
    template_type: 'song',
    thumbnail_url: '',
    slide_count: 8,
    payload: {},
    is_featured: true,
    is_public: true,
    use_count: 20,
    creator_id: 'user-1',
    workspace_id: null,
    created_at: '2026-01-10T10:00:00Z',
    updated_at: '2026-01-12T10:00:00Z',
  },
  {
    id: 'tpl-m',
    title: 'Mercy Scripture Deck',
    description: 'Clean sermon verse slides',
    category: 'Scripture Slides',
    template_type: 'scripture',
    thumbnail_url: '',
    slide_count: 5,
    payload: {},
    is_featured: false,
    is_public: true,
    use_count: 10,
    creator_id: null,
    workspace_id: null,
    created_at: '2026-01-05T10:00:00Z',
    updated_at: '2026-01-05T10:00:00Z',
  },
]

test('Phase 3 (1): filterAndSortTemplates supports Time (newest/oldest) and Alphabetical (A-Z / Z-A) sequences & scope filters', () => {
  assert.deepEqual(
    filterAndSortTemplates(SAMPLE_TEMPLATES, { sort: 'newest' }).map((t) => t.id),
    ['tpl-a', 'tpl-m', 'tpl-z']
  )
  assert.deepEqual(
    filterAndSortTemplates(SAMPLE_TEMPLATES, { sort: 'oldest' }).map((t) => t.id),
    ['tpl-z', 'tpl-m', 'tpl-a']
  )
  assert.deepEqual(
    filterAndSortTemplates(SAMPLE_TEMPLATES, { sort: 'title_asc' }).map((t) => t.id),
    ['tpl-a', 'tpl-m', 'tpl-z']
  )
  assert.deepEqual(
    filterAndSortTemplates(SAMPLE_TEMPLATES, { sort: 'title_desc' }).map((t) => t.id),
    ['tpl-z', 'tpl-m', 'tpl-a']
  )
  assert.deepEqual(
    filterAndSortTemplates(SAMPLE_TEMPLATES, { scope: 'mine', userId: 'user-1' }).map((t) => t.id),
    ['tpl-a']
  )
  assert.deepEqual(
    filterAndSortTemplates(SAMPLE_TEMPLATES, { scope: 'platform' }).map((t) => t.id),
    ['tpl-m']
  )
})

test('Phase 3 (2): resolveHomepageCopyConfig sanitizes HTML tags and preserves defaults safely', () => {
  const resolved = resolveHomepageCopyConfig({
    badgeText: '<script>Sunday Live</script>',
    headingHighlight: 'Sanctuary Media',
    announcementBanner: 'Good Friday Vigil at 7 PM',
  })
  assert.equal(resolved.badgeText, 'scriptSunday Live/script')
  assert.equal(resolved.headingHighlight, 'Sanctuary Media')
  assert.equal(resolved.announcementBanner, 'Good Friday Vigil at 7 PM')
  assert.equal(resolved.primaryCtaLabel, DEFAULT_HOMEPAGE_COPY.primaryCtaLabel)
})

test('Phase 3 (3): Individual template editor, Homepage copy editor, and Bible/Journal/Pdf polish are wired', () => {
  const sectionSrc = readFileSync(path.join(root, 'src/pages/SectionPages.tsx'), 'utf8')
  assert.match(sectionSrc, /TemplateEditorModal/)
  assert.match(sectionSrc, /Alphabetical: A/)
  assert.match(sectionSrc, /Time: Newest First/)

  const homeSrc = readFileSync(path.join(root, 'src/pages/LandingHomePage.tsx'), 'utf8')
  assert.match(homeSrc, /fetchPublicHomepageContent/)
  assert.match(homeSrc, /heroCopy\.headingHighlight/)
  assert.match(homeSrc, /Edit Hero & Copy/)

  const adminSrc = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')
  assert.match(adminSrc, /adminSetHomepageContent/)
  assert.match(adminSrc, /Edit Slides/)

  const bibleSrc = readFileSync(path.join(root, 'src/pages/BiblePage.tsx'), 'utf8')
  assert.match(bibleSrc, /Journal/)
  const pdfSrc = readFileSync(path.join(root, 'src/components/bible/PdfBookReader.tsx'), 'utf8')
  assert.match(pdfSrc, /Journal Page/)
  assert.match(pdfSrc, /ArrowRight/)

  const journalSrc = readFileSync(path.join(root, 'src/pages/JournalPage.tsx'), 'utf8')
  assert.match(journalSrc, /parseJournalBodyWithRef/)
  assert.match(journalSrc, /turnEntryIntoSlides/)
  assert.match(journalSrc, /exportJournalMarkdown/)

  const mig021 = readFileSync(
    path.join(root, 'supabase/migrations/021_homepage_content_governance.sql'),
    'utf8'
  )
  assert.match(mig021, /validate_homepage_content_config/)
  assert.match(mig021, /admin_set_homepage_content/)
})
