import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import {
  canSubmitPresentationForReview,
  canWithdrawPresentation,
  isPresentationContentLocked,
} from '../src/lib/deckManager.ts'
import { isApprovedHeroImageUrl } from '../src/lib/heroBranding.ts'
import { formatRelativeTimestamp } from '../src/lib/timeFormat.ts'
import { executeSupabaseSyncOperation, type SyncSupabaseClientWithOptionalAuth } from '../src/services/syncEngine.ts'

const root = process.cwd()

test('Phase 1 (1): Presentations Library, Presentation Editor, Account, and Settings are genuinely separate pages/routes', () => {
  const appSrc = readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
  assert.match(appSrc, /path="\/presentations"[\s\S]*PresentationsLibraryPage/)
  assert.match(appSrc, /path="\/studio"[\s\S]*PresentationStudioPage/)
  assert.match(appSrc, /path="\/studio\/:id"[\s\S]*PresentationStudioPage/)
  assert.match(appSrc, /path="\/account"[\s\S]*AccountPage/)
  assert.match(appSrc, /path="\/settings"[\s\S]*SettingsPage/)

  const shellSrc = readFileSync(path.join(root, 'src/components/layout/AppShell.tsx'), 'utf8')
  assert.match(shellSrc, /to: '\/presentations'/)
  assert.match(shellSrc, /to: '\/studio'/)
  assert.match(shellSrc, /to: '\/account'/)
  assert.match(shellSrc, /to: '\/settings'/)

  const studioSrc = readFileSync(path.join(root, 'src/pages/PresentationStudioPage.tsx'), 'utf8')
  assert.match(studioSrc, /GuardedLink\s+to="\/presentations"/)
})

test('Phase 1 (2): Publication lifecycle helpers lock under_review/published edits and restrict creator actions', () => {
  assert.equal(
    isPresentationContentLocked({ deck: { publicationStatus: 'draft', createdBy: 'u1' }, userId: 'u2' }).locked,
    false
  )
  assert.equal(
    isPresentationContentLocked({ deck: { publicationStatus: 'under_review', createdBy: 'u1' }, userId: 'u1' }).locked,
    true
  )
  assert.equal(
    isPresentationContentLocked({ deck: { publicationStatus: 'published', createdBy: 'u1' }, userId: 'u1' }).locked,
    true
  )
  assert.equal(
    isPresentationContentLocked({ deck: { publicationStatus: 'rejected', createdBy: 'u1' }, userId: 'u2' }).locked,
    true
  )
  assert.equal(
    isPresentationContentLocked({ deck: { publicationStatus: 'rejected', createdBy: 'u1' }, userId: 'u1' }).locked,
    false
  )

  assert.equal(
    canSubmitPresentationForReview({
      deck: { publicationStatus: 'draft', createdBy: 'u1', remoteUpdatedAt: '2026-01-01T00:00:00Z' },
      userId: 'u1',
      isOnline: true,
      isSuspended: false,
      isDirty: false,
    }).allowed,
    true
  )
  assert.equal(
    canSubmitPresentationForReview({
      deck: { publicationStatus: 'draft', createdBy: 'u1', remoteUpdatedAt: '2026-01-01T00:00:00Z' },
      userId: 'u2',
      isOnline: true,
      isSuspended: false,
      isDirty: false,
    }).allowed,
    false
  )
  assert.equal(
    canWithdrawPresentation({
      deck: { publicationStatus: 'under_review', createdBy: 'u1' },
      userId: 'u1',
      isOnline: true,
      isSuspended: false,
    }).allowed,
    true
  )
})

test('Phase 1 (3): syncEngine omits is_public and refuses overwriting locked remote presentations', async () => {
  let attemptedWrite = false
  const lockedClient = {
    from() {
      return {
        select() {
          return this
        },
        eq() {
          return this
        },
        async maybeSingle() {
          return {
            data: {
              id: 'pres-1',
              updated_at: '2026-01-01T00:00:00.000Z',
              publication_status: 'under_review',
              is_public: false,
              created_by: 'user-1',
            },
            error: null,
          }
        },
        update() {
          attemptedWrite = true
          return this
        },
        insert() {
          attemptedWrite = true
          return this
        },
      }
    },
  } as unknown as SyncSupabaseClientWithOptionalAuth

  const res = await executeSupabaseSyncOperation(
    {
      opId: 'op-locked-1',
      userId: 'user-1',
      entityType: 'presentation',
      recordId: 'pres-1',
      operationType: 'upsert',
      baseUpdatedAt: '2026-01-01T00:00:00.000Z',
      localUpdatedAt: '2026-01-01T00:05:00.000Z',
      status: 'pending',
      retryCount: 0,
      payload: {
        title: 'Edited offline while under review',
        isPublic: true,
        slides: [],
      },
    },
    lockedClient
  )

  assert.equal(attemptedWrite, false)
  assert.equal(res.status, 'error')
  if (res.status === 'error') {
    assert.equal(res.retryable, false)
    assert.match(res.message, /locked|review/i)
  }

  let insertedPayload: Record<string, unknown> | null = null
  const draftInsertClient = {
    from() {
      return {
        select(cols?: string) {
          this._cols = cols
          return this
        },
        eq() {
          return this
        },
        async maybeSingle() {
          if (insertedPayload) {
            return { data: { updated_at: '2026-01-01T01:00:00.000Z' }, error: null }
          }
          return { data: null, error: null }
        },
        async insert(payload: Record<string, unknown>) {
          insertedPayload = payload
          return { error: null }
        },
      }
    },
  } as unknown as SyncSupabaseClientWithOptionalAuth

  const insRes = await executeSupabaseSyncOperation(
    {
      opId: 'op-new-1',
      userId: 'user-1',
      entityType: 'presentation',
      recordId: 'pres-new-1',
      operationType: 'upsert',
      baseUpdatedAt: null,
      localUpdatedAt: '2026-01-01T01:00:00.000Z',
      status: 'pending',
      retryCount: 0,
      payload: {
        title: 'Sunday Deck',
        isPublic: true,
        slides: [],
      },
    },
    draftInsertClient
  )

  assert.equal(insRes.status, 'synced')
  assert.ok(insertedPayload)
  assert.equal('is_public' in (insertedPayload as Record<string, unknown>), false)
  assert.equal('publication_status' in (insertedPayload as Record<string, unknown>), false)
})

test('Phase 1 (4): Migrations 017-019 preserve security invariants without session GUC bypasses', () => {
  const sql017 = readFileSync(path.join(root, 'supabase/migrations/017_presentation_publication_lifecycle.sql'), 'utf8')
  assert.doesNotMatch(sql017, /lyricalchurch\.pres_rpc/i)
  assert.doesNotMatch(sql017, /request\.jwt\.claim/i)
  assert.match(sql017, /current_user = 'service_role'/)
  assert.match(sql017, /presentation_review_history/)
  assert.match(sql017, /withdraw_presentation_publication/)

  const sql018 = readFileSync(path.join(root, 'supabase/migrations/018_platform_branding_and_resource_governance.sql'), 'utf8')
  assert.doesNotMatch(sql018, /request\.jwt\.claim/i)
  assert.match(sql018, /get_public_platform_branding/)
  assert.match(sql018, /admin_set_curated_resource_approval/)
  assert.match(sql018, /platform-branding/)
  assert.match(sql018, /is_platform_approved = TRUE/)

  const sql019 = readFileSync(path.join(root, 'supabase/migrations/019_comment_likes_support.sql'), 'utf8')
  assert.match(sql019, /'comment'/)
  assert.match(sql019, /is_content_publicly_engageable/)
})

test('Phase 1 (5): Hero URL allowlist & Instagram comment timestamps behave cleanly', () => {
  assert.equal(isApprovedHeroImageUrl('/hero-sanctuary.svg'), true)
  assert.equal(isApprovedHeroImageUrl('/hero-bad//double.png'), false)
  assert.equal(isApprovedHeroImageUrl('https://dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/platform-branding/hero/bg.jpg?x=1'), false)
  assert.equal(isApprovedHeroImageUrl('https://dbjmfkgacyvcdlotawlu.supabase.co:8443/storage/v1/object/public/platform-branding/hero/bg.jpg'), false)
  assert.equal(isApprovedHeroImageUrl('https://user:pass@dbjmfkgacyvcdlotawlu.supabase.co/storage/v1/object/public/platform-branding/hero/bg.jpg'), false)

  const justNow = new Date(Date.now() - 10_000).toISOString()
  assert.equal(formatRelativeTimestamp(justNow), 'Just now')
  const twoHoursAgo = new Date(Date.now() - 2 * 3600_000).toISOString()
  assert.equal(formatRelativeTimestamp(twoHoursAgo), '2h')
})
