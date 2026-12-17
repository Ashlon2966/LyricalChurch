import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import {
  buildSafeProfileInsertPayload,
  ensureVerifiedCallerProfile,
  formatForeignKeyViolationMessage,
  verifyLiveAuthUser,
  type ProfileRecoveryClient,
} from '../src/lib/profileRecovery.ts'
import { AuthFetchCoordinator } from '../src/lib/authSessionStabilizer.ts'
import {
  saveOwnCreatorContacts,
  type CreatorContactsWriteClient,
} from '../src/services/communityStore.ts'
import {
  classifySupabaseSyncError,
  executeSupabaseSyncOperation,
  SyncCoordinator,
  type SyncStorageAdapter,
  type SyncSupabaseClientWithOptionalAuth,
} from '../src/services/syncEngine.ts'
import type { SyncOperationRecord } from '../src/services/localCache.ts'
import type { CreatorContacts } from '../src/types/database.ts'

const root = process.cwd()

function emptyContacts(): CreatorContacts {
  return {
    phone_country_code: '+1',
    phone_number: '5551234567',
    show_phone: true,
    contact_email: 'leader@church.org',
    show_email: true,
    linkedin_url: '',
    show_linkedin: false,
    website_url: '',
    show_website: false,
    instagram_url: '',
    show_instagram: false,
    youtube_url: '',
    show_youtube: false,
    other_links: [],
    show_other_links: false,
  }
}

function createMemorySyncStorage(
  seed: SyncOperationRecord[] = []
): SyncStorageAdapter & { rows: Map<string, SyncOperationRecord> } {
  const rows = new Map<string, SyncOperationRecord>()
  for (const r of seed) rows.set(r.operationId, structuredClone(r))
  return {
    rows,
    async getAllForUser(userId: string) {
      return Array.from(rows.values())
        .filter((r) => r.userId === userId)
        .map((r) => structuredClone(r))
    },
    async put(item: SyncOperationRecord) {
      rows.set(item.operationId, structuredClone(item))
    },
    async remove(operationId: string, userId: string) {
      const existing = rows.get(operationId)
      if (existing && existing.userId === userId) rows.delete(operationId)
    },
  }
}

test('FK Recovery (1): Existing profile returns immediately without inserting or overwriting', async () => {
  let insertCalled = 0
  const existingProfile = {
    id: 'uid-existing',
    email: 'member@church.org',
    display_name: 'Custom Worship Name',
    church_name: 'Grace Parish',
  }

  const client: ProfileRecoveryClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: 'uid-existing', email: 'member@church.org', user_metadata: { full_name: 'Other Name' } } },
        error: null,
      }),
    },
    from() {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: existingProfile, error: null }),
          }),
        }),
        insert: async () => {
          insertCalled += 1
          return { error: null }
        },
      }
    },
  }

  const res = await ensureVerifiedCallerProfile(client, 'uid-existing')
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.recovered, false)
    assert.equal(res.profile.display_name, 'Custom Worship Name')
    assert.equal(res.profile.church_name, 'Grace Parish')
  }
  assert.equal(insertCalled, 0)
})

test('FK Recovery (2): Genuinely missing profile is created strictly for verified Auth UID without privileged/moderation fields', async () => {
  let storedProfile: Record<string, unknown> | null = null
  let insertedPayload: Record<string, unknown> | null = null

  const payloadCheck = buildSafeProfileInsertPayload({
    id: 'uid-new',
    email: 'singer@church.org',
    user_metadata: { full_name: 'Anna Fernandes', role: 'super_admin', account_status: 'suspended' },
  })
  assert.equal(payloadCheck.id, 'uid-new')
  assert.equal('role' in payloadCheck, false)
  assert.equal('account_status' in payloadCheck, false)
  assert.equal('suspended_by' in payloadCheck, false)

  const client: ProfileRecoveryClient = {
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'uid-new',
            email: 'singer@church.org',
            user_metadata: { full_name: 'Anna Fernandes' },
          },
        },
        error: null,
      }),
    },
    from() {
      return {
        select: () => ({
          eq: (_col: string, val: string) => ({
            maybeSingle: async () => ({
              data: storedProfile && storedProfile.id === val ? storedProfile : null,
              error: null,
            }),
          }),
        }),
        insert: async (vals: Record<string, unknown>) => {
          insertedPayload = vals
          storedProfile = { ...vals, account_status: 'active' }
          return { error: null }
        },
      }
    },
  }

  const res = await ensureVerifiedCallerProfile(client, 'uid-new')
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.recovered, true)
    assert.equal(res.profile.id, 'uid-new')
  }
  assert.equal(insertedPayload?.id, 'uid-new')
  assert.equal(insertedPayload?.email, 'singer@church.org')
})

test('FK Recovery (3): Profile lookup network or permission error NEVER triggers insert', async () => {
  let insertCalled = 0

  const networkClient: ProfileRecoveryClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: 'uid-1', email: 'a@b.org' } },
        error: null,
      }),
    },
    from() {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: null,
              error: { status: 0, message: 'Failed to fetch' },
            }),
          }),
        }),
        insert: async () => {
          insertCalled += 1
          return { error: null }
        },
      }
    },
  }

  const netRes = await ensureVerifiedCallerProfile(networkClient, 'uid-1')
  assert.equal(netRes.ok, false)
  if (!netRes.ok) assert.equal(netRes.reason, 'network')
  assert.equal(insertCalled, 0)

  const permClient: ProfileRecoveryClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: 'uid-1', email: 'a@b.org' } },
        error: null,
      }),
    },
    from() {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: null,
              error: { code: '42501', status: 403, message: 'permission denied for table profiles' },
            }),
          }),
        }),
        insert: async () => {
          insertCalled += 1
          return { error: null }
        },
      }
    },
  }

  const permRes = await ensureVerifiedCallerProfile(permClient, 'uid-1')
  assert.equal(permRes.ok, false)
  if (!permRes.ok) assert.equal(permRes.reason, 'permission')
  assert.equal(insertCalled, 0)
})

test('FK Recovery (4): Concurrent profile creation handles 23505 race safely without overwriting', async () => {
  let insertCount = 0
  const winnerRow = {
    id: 'uid-race',
    email: 'race@church.org',
    display_name: 'Winner Row',
  }

  const client: ProfileRecoveryClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: 'uid-race', email: 'race@church.org' } },
        error: null,
      }),
    },
    from() {
      let queryCount = 0
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              queryCount += 1
              // First read sees missing; post-23505 re-read gets concurrent winner row
              return { data: queryCount === 1 && insertCount === 0 ? null : winnerRow, error: null }
            },
          }),
        }),
        insert: async () => {
          insertCount += 1
          return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
        },
      }
    },
  }

  const [r1, r2] = await Promise.all([
    ensureVerifiedCallerProfile(client, 'uid-race'),
    ensureVerifiedCallerProfile(client, 'uid-race'),
  ])
  assert.equal(r1.ok, true)
  assert.equal(r2.ok, true)
  if (r1.ok) {
    assert.equal(r1.profile.display_name, 'Winner Row')
  }
  assert.equal(insertCount, 1) // coalesced in-flight calls + preserved concurrent winner row
})

test('FK Recovery (5): Account switching invalidates in-flight profile fetches and AuthContext clears stale profile', async () => {
  const coord = new AuthFetchCoordinator()
  let observedProfile: string | null = null
  let releaseUserA!: () => void
  const gateA = new Promise<void>((r) => {
    releaseUserA = r
  })

  const loadA = coord.runProfileLoad('user-a', async () => {
    const startEpoch = coord.getEpoch()
    await gateA
    if (coord.getEpoch() === startEpoch) {
      observedProfile = 'profile-a'
    }
  })

  const loadB = coord.runProfileLoad('user-b', async () => {
    const startEpoch = coord.getEpoch()
    if (coord.getEpoch() === startEpoch) {
      observedProfile = 'profile-b'
    }
  })

  await loadB
  assert.equal(observedProfile, 'profile-b')
  releaseUserA()
  await loadA
  // Delayed User A response must NEVER overwrite User B's profile
  assert.equal(observedProfile, 'profile-b')

  const authSrc = readFileSync(path.join(root, 'src/contexts/AuthContext.tsx'), 'utf8')
  assert.match(authSrc, /activeProfileOwnerRef/)
  assert.match(authSrc, /ensureVerifiedCallerProfile/)
})

test('FK Recovery (6): creator_contacts blocks mismatched UID and recovers missing profile before upsert', async () => {
  let upsertPayload: Record<string, unknown> | null = null
  const dbProfiles = new Map<string, Record<string, unknown>>()

  const mismatchClient: CreatorContactsWriteClient = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-live', email: 'live@church.org' } }, error: null }),
    },
    from(table: string) {
      return {
        select: () => ({
          eq: (_c: string, id: string) => ({
            maybeSingle: async () => ({ data: dbProfiles.get(id) ?? null, error: null }),
          }),
        }),
        insert: async () => ({ error: null }),
        upsert: async (vals: Record<string, unknown>) => {
          upsertPayload = { table, ...vals }
          return { error: null }
        },
      }
    },
  }

  const mismatchRes = await saveOwnCreatorContacts('user-other', emptyContacts(), mismatchClient)
  assert.match(mismatchRes.error || '', /mismatch/i)
  assert.equal(upsertPayload, null)

  // Missing profile for live authenticated user recovers profile FIRST, then upserts creator_contacts cleanly
  const selfClient: CreatorContactsWriteClient = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-live', email: 'live@church.org' } }, error: null }),
    },
    from(table: string) {
      return {
        select: () => ({
          eq: (_c: string, id: string) => ({
            maybeSingle: async () => ({ data: dbProfiles.get(id) ?? null, error: null }),
          }),
        }),
        insert: async (vals: Record<string, unknown>) => {
          if (table === 'profiles') dbProfiles.set(String(vals.id), vals)
          return { error: null }
        },
        upsert: async (vals: Record<string, unknown>) => {
          if (table === 'creator_contacts') {
            if (!dbProfiles.has(String(vals.user_id))) {
              return {
                error: {
                  code: '23503',
                  message: 'insert or update on table "creator_contacts" violates foreign key constraint "creator_contacts_user_id_fkey"',
                },
              }
            }
            upsertPayload = vals
          }
          return { error: null }
        },
      }
    },
  }

  const okRes = await saveOwnCreatorContacts('user-live', emptyContacts(), selfClient)
  assert.equal(okRes.error, null)
  assert.equal(dbProfiles.has('user-live'), true)
  assert.equal(upsertPayload?.user_id, 'user-live')
})

test('FK Recovery (7): Presentation sync rejects mismatched owner, handles deleted Auth user, and repairs missing profile offline-to-online', async () => {
  const opForUserA: SyncOperationRecord = {
    operationId: 'op-pres-a',
    userId: 'user-a',
    operationType: 'upsert',
    entityType: 'presentation',
    recordId: 'pres-1',
    payload: { title: 'Sunday Hymns', slides: [] },
    baseUpdatedAt: null,
    localUpdatedAt: '2026-12-17T10:00:00.000Z',
    createdAt: '2026-12-17T10:00:00.000Z',
    lastAttemptedAt: null,
    nextRetryAt: null,
    retryCount: 0,
    status: 'pending',
    errorMessage: null,
  }

  // 7a. Live Auth belongs to user-b -> refuse WITHOUT replacing op.userId or created_by
  let presentationInsertCalled = false
  const mismatchSyncClient: SyncSupabaseClientWithOptionalAuth = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-b', email: 'b@church.org' } }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
      insert: async () => {
        presentationInsertCalled = true
        return { error: null }
      },
      update: () => ({ eq: async () => ({ error: null, count: 1 }) }),
      upsert: Object.assign(async () => ({ error: null }), {
        select: () => ({ single: async () => ({ error: null }) }),
      }),
      delete: () => ({ eq: Object.assign(Promise.resolve({ error: null }), { eq: async () => ({ error: null }) }) }),
    }),
  }

  const mismatchOutcome = await executeSupabaseSyncOperation(opForUserA, mismatchSyncClient)
  assert.equal(mismatchOutcome.status, 'error')
  if (mismatchOutcome.status === 'error') {
    assert.equal(mismatchOutcome.retryable, false)
    assert.match(mismatchOutcome.message, /mismatch/i)
  }
  assert.equal(presentationInsertCalled, false)

  // 7b. Deleted Auth user (getUser returns error/null) -> non-retryable sessionExpired pause
  const deletedUserClient: SyncSupabaseClientWithOptionalAuth = {
    ...mismatchSyncClient,
    auth: {
      getUser: async () => ({
        data: { user: null },
        error: { status: 403, message: 'User from sub claim in JWT does not exist' },
      }),
    },
  }
  const deletedCheck = await verifyLiveAuthUser(deletedUserClient as unknown as ProfileRecoveryClient, 'user-a')
  assert.equal(deletedCheck.ok, false)
  if (!deletedCheck.ok) assert.equal(deletedCheck.reason, 'session_invalid')

  const deletedOutcome = await executeSupabaseSyncOperation(opForUserA, deletedUserClient)
  assert.equal(deletedOutcome.status, 'error')
  if (deletedOutcome.status === 'error') {
    assert.equal(deletedOutcome.sessionExpired, true)
    assert.equal(deletedOutcome.retryable, false)
  }

  // 7c. Missing profile offline -> reconnect -> recovers caller profile and inserts presentation with zero 23503!
  const profilesTable = new Map<string, Record<string, unknown>>()
  const presentationsTable = new Map<string, Record<string, unknown>>()
  let online = false

  const reconnectClient: SyncSupabaseClientWithOptionalAuth = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-a', email: 'a@church.org' } }, error: null }),
    },
    from(table: string) {
      return {
        select: () => ({
          eq: (_col: string, val: unknown) => ({
            maybeSingle: async () => {
              if (table === 'profiles') {
                return { data: profilesTable.get(String(val)) ?? null, error: null }
              }
              const row = presentationsTable.get(String(val)) ?? null
              return { data: row ? { ...row, updated_at: '2026-12-17T10:05:00.000Z' } : null, error: null }
            },
            eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          }),
        }),
        insert: async (vals: Record<string, unknown>) => {
          if (table === 'profiles') {
            profilesTable.set(String(vals.id), vals)
            return { error: null }
          }
          if (table === 'presentations') {
            if (!profilesTable.has(String(vals.created_by))) {
              return {
                error: {
                  code: '23503',
                  message: 'insert or update on table "presentations" violates foreign key constraint "presentations_created_by_fkey"',
                },
              }
            }
            presentationsTable.set(String(vals.id), vals)
          }
          return { error: null }
        },
        update: () => ({ eq: async () => ({ error: null, count: 1 }) }),
        upsert: Object.assign(async () => ({ error: null }), {
          select: () => ({ single: async () => ({ error: null }) }),
        }),
        delete: () => ({ eq: Object.assign(Promise.resolve({ error: null }), { eq: async () => ({ error: null }) }) }),
      }
    },
  }

  const storage = createMemorySyncStorage()
  const coordinator = new SyncCoordinator({
    storage,
    isOnline: () => online,
    sessionVerifier: {
      verifyUserSession: async (expected) => {
        const check = await ensureVerifiedCallerProfile(reconnectClient as unknown as ProfileRecoveryClient, expected)
        return check.ok ? { valid: true } : { valid: false, reason: 'profile_missing', message: check.message }
      },
    },
    executor: {
      execute: (op) => executeSupabaseSyncOperation(op, reconnectClient),
    },
  })

  await coordinator.setActiveUser('user-a')
  await coordinator.enqueueOperation({
    userId: 'user-a',
    entityType: 'presentation',
    recordId: 'pres-offline-1',
    operationType: 'upsert',
    payload: { title: 'Offline Draft Fixed', slides: [] },
  })
  assert.equal(storage.rows.size, 1)

  online = true
  await coordinator.handleConnectivityChange(true)
  assert.equal(profilesTable.has('user-a'), true)
  assert.equal(presentationsTable.get('pres-offline-1')?.created_by, 'user-a')
  assert.equal(storage.rows.size, 0)
  assert.equal(coordinator.getSnapshot().overallState, 'synced')
})

test('FK Recovery (8): 23503 foreign key violations classify as non-retryable with actionable messages and do not auto-retry', async () => {
  const ccErr = classifySupabaseSyncError({
    code: '23503',
    message: 'insert or update on table "creator_contacts" violates foreign key constraint "creator_contacts_user_id_fkey"',
  })
  assert.equal(ccErr.retryable, false)
  assert.match(ccErr.message, /profile/i)

  const presErr = classifySupabaseSyncError({
    code: '23503',
    message: 'insert or update on table "presentations" violates foreign key constraint "presentations_created_by_fkey"',
  })
  assert.equal(presErr.retryable, false)
  assert.match(presErr.message, /creator profile/i)

  assert.match(
    formatForeignKeyViolationMessage({ code: '23503', message: 'violates foreign key constraint "profiles_id_fkey"' }),
    /authentication account/i
  )

  const storage = createMemorySyncStorage()
  let executions = 0
  const coord = new SyncCoordinator({
    storage,
    isOnline: () => true,
    sessionVerifier: { verifyUserSession: async () => ({ valid: true }) },
    executor: {
      execute: async () => {
        executions += 1
        return {
          status: 'error',
          ...classifySupabaseSyncError({
            code: '23503',
            message: 'insert or update on table "presentations" violates foreign key constraint "presentations_created_by_fkey"',
          }),
        }
      },
    },
  })

  await coord.setActiveUser('user-fk-fail')
  await coord.enqueueOperation({
    userId: 'user-fk-fail',
    entityType: 'presentation',
    recordId: 'pres-fail',
    operationType: 'upsert',
    payload: { title: 'Blocked', slides: [] },
  })
  assert.equal(executions, 1)
  assert.equal(coord.getSnapshot().failedCount, 1)
  // Running syncPending again must NOT re-submit the permanently failed 23503 item
  await coord.syncPending('user-fk-fail', true)
  assert.equal(executions, 1)
})
