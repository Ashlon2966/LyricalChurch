import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {
  buildAccountCleanupImpactReport,
  buildSystemContentCleanupReport,
  validateCapacityAdjustment,
} from '../src/lib/governanceCleanupAudit.ts'
import {
  DEFAULT_CONTACT_PAGE_CONFIG,
  buildLeadershipHierarchyTree,
  resolveContactPageConfig,
} from '../src/lib/platformUiSettings.ts'
import { SEED_SONGS, SEED_TEMPLATES } from '../src/data/seedSongs.ts'
import type { AdminUserRecord } from '../src/services/adminStore.ts'
import type { Profile, Song, Template } from '../src/types/database.ts'

const root = path.resolve('.')

test('Phase 3.1/3.2: Owner handle strips @, mirrors live avatar fallback, and syncs via Profile Settings', () => {
  const cfg = resolveContactPageConfig({
    ...DEFAULT_CONTACT_PAGE_CONFIG,
    ownerName: 'Ashlon',
    ownerUsername: '@Ashlon_Worship',
    ownerAvatarUrl: 'https://dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/avatars/owner/pic.webp',
  })
  assert.equal(cfg.ownerUsername, 'ashlon_worship')

  const treeWithoutLiveProfile = buildLeadershipHierarchyTree({
    contactConfig: cfg,
    ownerProfile: null,
  })
  assert.equal(treeWithoutLiveProfile.owner.username, 'ashlon_worship')
  assert.equal(
    treeWithoutLiveProfile.owner.avatarUrl,
    'https://dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/avatars/owner/pic.webp'
  )

  // Live Owner profile overrides stale cached Contact values
  const treeWithLiveProfile = buildLeadershipHierarchyTree({
    contactConfig: cfg,
    ownerProfile: {
      display_name: 'Ashlon F.',
      username: 'ashlon_new',
      avatar_url: 'https://dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/avatars/owner/new.webp',
    },
  })
  assert.equal(treeWithLiveProfile.owner.displayName, 'Ashlon F.')
  assert.equal(treeWithLiveProfile.owner.username, 'ashlon_new')
  assert.equal(
    treeWithLiveProfile.owner.avatarUrl,
    'https://dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/avatars/owner/new.webp'
  )

  const communitySrc = readFileSync(path.join(root, 'src/services/communityStore.ts'), 'utf8')
  const creatorSrc = readFileSync(path.join(root, 'src/pages/CreatorProfilePage.tsx'), 'utf8')
  const authCtxSrc = readFileSync(path.join(root, 'src/contexts/AuthContext.tsx'), 'utf8')
  assert.match(communitySrc, /replace\(\/\^@\+\/, ''\)/)
  assert.match(creatorSrc, /replace\(\/\^@\+\/, ''\)/)
  assert.match(authCtxSrc, /syncOwnerIdentityToContactConfig/)
})

test('Phase 3.3: Email change enforces current password reauthentication for email/password accounts', () => {
  const authCtxSrc = readFileSync(path.join(root, 'src/contexts/AuthContext.tsx'), 'utf8')
  const acctSrc = readFileSync(path.join(root, 'src/pages/AccountPage.tsx'), 'utf8')
  assert.match(authCtxSrc, /signInWithPassword\(\{\s*email: user\.email,\s*password: currentPassword/)
  assert.match(acctSrc, /account-email-current-password/)
})

test('Phase 3.4: Dynamic Superadmin and Admin capacities resize cleanly and block shrinking below occupied seats', () => {
  const denySuper = validateCapacityAdjustment({
    nextCapacity: 2,
    occupiedCount: 1,
    highestOccupiedIndex: 3,
    minAllowed: 1,
    maxAllowed: 20,
    label: 'Superadmin',
  })
  assert.equal(denySuper.ok, false)

  const allowSuper = validateCapacityAdjustment({
    nextCapacity: 7,
    occupiedCount: 2,
    highestOccupiedIndex: 2,
    minAllowed: 1,
    maxAllowed: 20,
    label: 'Superadmin',
  })
  assert.equal(allowSuper.ok, true)

  const cfg = resolveContactPageConfig({
    ...DEFAULT_CONTACT_PAGE_CONFIG,
    superadminCapacity: 7,
    adminCapacity: 5,
  })
  const tree = buildLeadershipHierarchyTree({ contactConfig: cfg })
  assert.equal(tree.superadminSlots.length, 7)
  assert.equal(tree.adminSeats.length, 5)
})

test('Phase 3.5–3.9: ContactPage removes duplicate footer, gates Contact Owner for visitors, and isolates Contact manager tab', () => {
  const contactSrc = readFileSync(path.join(root, 'src/pages/ContactPage.tsx'), 'utf8')
  const adminSrc = readFileSync(path.join(root, 'src/pages/AdminDashboardPage.tsx'), 'utf8')
  const mgrSrc = readFileSync(path.join(root, 'src/components/admin/ContactPageManager.tsx'), 'utf8')

  // No second <footer> element inside ContactPage (AppShell owns the global footer)
  assert.doesNotMatch(contactSrc, /<footer\b/)
  // Visitor Contact Owner gating
  assert.match(contactSrc, /Sign In to Contact Owner/)
  assert.match(contactSrc, /ContactCreatorModal/)
  // Independent section styling applied to hero, story, quote, tree
  assert.match(contactSrc, /config\.heroStyle/)
  assert.match(contactSrc, /config\.storyStyle/)
  assert.match(contactSrc, /config\.quoteStyle/)
  assert.match(contactSrc, /config\.treeStyle/)
  // Dedicated Contact Page tab & Source-of-Truth link in Manager (no editable ownerUsername input)
  assert.match(adminSrc, /'contact', 'Contact Page'/)
  assert.match(mgrSrc, /Source of Truth: Profile Settings/)
  assert.doesNotMatch(mgrSrc, /ownerUsername.*onChange/)
})

test('Phase 3.10/3.11: Governance cleanup audit classifies seed vs user content strictly by ownership/provenance and protects Owner', () => {
  const seedSample = { ...SEED_SONGS[0], created_by: null } as unknown as Song
  const userSong = {
    ...SEED_SONGS[0],
    id: 'user-song-1',
    slug: 'user-worship-song',
    title: 'My Church Anthem',
    created_by: 'user-uuid-1',
    cover_url: 'https://dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/media-assets/u1/cover.webp',
  } as unknown as Song

  const seedTpl = { ...SEED_TEMPLATES[0], creator_id: null, tags: ['seed'] } as unknown as Template
  const userTpl = { ...SEED_TEMPLATES[0], id: 'user-tpl-1', creator_id: 'user-uuid-1', tags: [] } as unknown as Template

  const contentReport = buildSystemContentCleanupReport({
    songs: [seedSample, userSong],
    templates: [seedTpl, userTpl],
  })
  assert.equal(contentReport.proposedSystemSongs.length, 1)
  assert.equal(contentReport.preservedUserSongs.length, 1)
  assert.equal(contentReport.preservedUploadedArtworkCount, 1)
  assert.equal(contentReport.proposedSystemTemplates.length, 1)
  assert.equal(contentReport.preservedUserTemplates.length, 1)

  const makeUserRec = (id: string, email: string, roles: AdminUserRecord['roles']): AdminUserRecord => ({
    profile: {
      id,
      email,
      full_name: email,
      display_name: email,
      username: id,
      avatar_url: '',
      church_name: '',
      role_title: '',
      bio: '',
      country_region: '',
      ministry_interests: [],
      is_public: true,
      preferred_theme: 'dark',
      preferred_language: 'English',
      account_status: 'active',
      created_at: '2026-01-01T00:00:00Z',
    } as Profile,
    roles,
    songCount: id === 'user-uuid-1' ? 1 : 0,
    templateCount: 0,
  })

  const acctReport = buildAccountCleanupImpactReport({
    users: [
      makeUserRec('owner-uuid', 'ashlonpcce@gmail.com', ['owner', 'super_admin']),
      makeUserRec('user-uuid-1', 'member@church.org', ['creator']),
    ],
    songs: [userSong],
    templates: [userTpl],
    permanentOwnerId: 'owner-uuid',
  })
  assert.equal(acctReport.totalAccounts, 2)
  assert.equal(acctReport.accountsToRemoveCount, 1)
  assert.equal(acctReport.accounts.find((a) => a.userId === 'owner-uuid')?.recommendedAttributionAction, 'preserve_owner')
  assert.equal(
    acctReport.accounts.find((a) => a.userId === 'user-uuid-1')?.recommendedAttributionAction,
    'reassign_content_to_owner_before_auth_delete'
  )

  // Local Migration 024 SQL static sanity checks
  const sql024 = readFileSync(
    path.join(root, 'supabase/migrations/024_phase3_owner_identity_capacities_contact.sql'),
    'utf8'
  )
  assert.match(sql024, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql024, /get_public_contact_governance/)
  assert.match(sql024, /owner_set_superadmin_capacity/)
  assert.match(sql024, /on_auth_user_email_updated/)
  assert.match(sql024, /NEW\.email_confirmed_at IS NOT NULL/)
  assert.match(sql024, /LOWER\(au\.email\)\s*=\s*LOWER\(po\.owner_auth_email\)/)
  assert.match(sql024, /THEN\s+100[\s\S]*THEN\s+200[\s\S]*ELSE\s+1000/)
  const ownerProtectFn = sql024.match(/CREATE OR REPLACE FUNCTION public\.protect_platform_owner_row\(\)[\s\S]*?\$\$;/i)?.[0] || ''
  assert.match(ownerProtectFn, /SECURITY INVOKER/)
  assert.doesNotMatch(ownerProtectFn, /SECURITY DEFINER/)
})
