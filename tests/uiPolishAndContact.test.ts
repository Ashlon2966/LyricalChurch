import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import {
  buildActionTypeDistribution,
  buildDailyChangeSeries,
  filterLogsByBaseline,
} from '../src/lib/adminAnalytics.ts'
import {
  DEFAULT_CONTACT_PAGE_CONFIG,
  buildLeadershipHierarchyTree,
  resolveContactPageConfig,
  resolvePlatformUiConfig,
} from '../src/lib/platformUiSettings.ts'

const root = process.cwd()

test('ImageCropperModal lockAspect is wired across profile avatar, song cover, and homepage hero uploads', () => {
  const cropperSrc = readFileSync(path.join(root, 'src/components/media/ImageCropperModal.tsx'), 'utf8')
  const accountSrc = readFileSync(path.join(root, 'src/pages/AccountPage.tsx'), 'utf8')
  const songSrc = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')
  const adminSrc = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')

  assert.match(cropperSrc, /lockAspect\?: boolean/)
  assert.match(cropperSrc, /\{!lockAspect \?/)
  assert.match(accountSrc, /ImageCropperModal[\s\S]*initialAspect="square"[\s\S]*lockAspect/)
  assert.match(songSrc, /ImageCropperModal[\s\S]*initialAspect="square"[\s\S]*lockAspect/)
  assert.match(adminSrc, /ImageCropperModal[\s\S]*initialAspect="landscape"[\s\S]*lockAspect/)
})

test('Superadmin library hover glow CSS & platformUiSettings resolve cleanly with sanitization', () => {
  const css = readFileSync(path.join(root, 'src/index.css'), 'utf8')
  assert.match(css, /:root\[data-lc-hover-glow="true"\]\s*\.lc-hover-card:hover/)

  const uiOff = resolvePlatformUiConfig({
    libraryHoverGlow: false,
    analyticsBaselineIso: '2026-12-18T10:00:00.000Z',
  })
  assert.equal(uiOff.libraryHoverGlow, false)
  assert.equal(uiOff.analyticsBaselineIso, '2026-12-18T10:00:00.000Z')

  const uiBadDate = resolvePlatformUiConfig({
    analyticsBaselineIso: 'not-a-date',
  })
  assert.equal(uiBadDate.analyticsBaselineIso, null)

  const contact = resolveContactPageConfig({
    ownerName: '<script>Ashlon</script>',
    motto: 'Worship in truth',
  })
  assert.equal(contact.ownerName.includes('<'), false)
  assert.equal(contact.motto, 'Worship in truth')
})

test('adminAnalytics filters non-destructively from baseline and computes daily series & action breakdown', () => {
  const logs = [
    { id: '1', created_at: '2026-12-15T10:00:00Z', action: 'song_approved' },
    { id: '2', created_at: '2026-12-18T08:00:00Z', action: 'song_approved' },
    { id: '3', created_at: '2026-12-18T09:30:00Z', action: 'role_grant' },
  ]

  const allFiltered = filterLogsByBaseline(logs, null)
  assert.equal(allFiltered.length, 3)

  const baselineFiltered = filterLogsByBaseline(logs, '2026-12-18T00:00:00Z')
  assert.equal(baselineFiltered.length, 2)

  const series = buildDailyChangeSeries(baselineFiltered, 5, new Date('2026-12-18T12:00:00Z'))
  assert.equal(series.length, 5)
  assert.equal(series[series.length - 1].count, 2)

  const dist = buildActionTypeDistribution(logs)
  assert.equal(dist[0].label, 'song approved')
  assert.equal(dist[0].count, 2)
})

test('buildLeadershipHierarchyTree always provides Owner + 5 Superadmin slots (including empty spots) + Admins', () => {
  const tree = buildLeadershipHierarchyTree({
    contactConfig: DEFAULT_CONTACT_PAGE_CONFIG,
    occupiedSlots: [
      {
        slot_number: 1,
        user_id: 'uid-1',
        display_name: 'Grace Choir Director',
        username: 'grace-choir',
      },
    ],
    admins: [
      {
        id: 'adm-1',
        display_name: 'Joshua Media',
        username: 'joshua-media',
        role: 'admin',
      },
    ],
    ownerProfile: {
      display_name: 'Ashlon',
      username: 'ashlon',
    },
  })

  assert.equal(tree.owner.level, 'owner')
  assert.equal(tree.owner.username, 'ashlon')
  assert.equal(tree.superadminSlots.length, 5)
  assert.equal(tree.superadminSlots[0].occupied, true)
  assert.equal(tree.superadminSlots[0].displayName, 'Grace Choir Director')
  assert.equal(tree.superadminSlots[1].occupied, false)
  assert.equal(tree.adminSeats.some((a) => a.occupied && a.username === 'joshua-media'), true)
  assert.equal(tree.adminSeats.some((a) => !a.occupied), true)
})

test('ContactPage, App.tsx, and AppShell expose /contact route, click-outside dismissal, and rights notice', () => {
  const appSrc = readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
  const contactSrc = readFileSync(path.join(root, 'src/pages/ContactPage.tsx'), 'utf8')
  const shellSrc = readFileSync(path.join(root, 'src/components/layout/AppShell.tsx'), 'utf8')

  assert.match(appSrc, /path="\/contact"[\s\S]*ContactPage/)
  assert.match(contactSrc, /handleOutsidePointerDown/)
  assert.match(contactSrc, /Why LyricalChurch Was Built/)
  assert.match(contactSrc, /Website Rights/)
  assert.match(shellSrc, /rightsStatement/)
  assert.match(shellSrc, /\/contact/)
})
