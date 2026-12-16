import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { SyncOperationRecord } from '../src/services/localCache.ts'
import {
  classifySupabaseSyncError,
  createSupabaseSyncExecutor,
  SyncCoordinator,
  type SyncExecutionOutcome,
  type SyncStorageAdapter,
  type SyncSupabaseClient,
} from '../src/services/syncEngine.ts'

function createMemoryStorage(seed: SyncOperationRecord[] = []): SyncStorageAdapter & { rows: Map<string, SyncOperationRecord> } {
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
      if (existing && existing.userId === userId) {
        rows.delete(operationId)
      }
    },
  }
}

test('Phase 6 queue persists offline writes, strips sensitive keys, and recovers after reload', async () => {
  const storage = createMemoryStorage()
  let online = false

  const coord1 = new SyncCoordinator({
    storage,
    isOnline: () => online,
    sessionVerifier: { verifyUserSession: async () => ({ valid: true }) },
    executor: { execute: async () => ({ status: 'synced', remoteUpdatedAt: '2026-12-16T12:00:00Z' }) },
  })

  await coord1.setActiveUser('user-a')
  const queued = await coord1.enqueueOperation({
    userId: 'user-a',
    entityType: 'journal_entry',
    recordId: 'j-1',
    operationType: 'upsert',
    payload: { title: 'Morning Prayer', access_token: 'leak-attempt', jwt: 'bad-token' },
  })
  assert.equal(queued.syncedImmediately, false)
  assert.equal(storage.rows.size, 1)

  const persisted = Array.from(storage.rows.values())[0]
  assert.equal(persisted.userId, 'user-a')
  assert.equal('access_token' in persisted.payload, false)
  assert.equal('jwt' in persisted.payload, false)

  // Simulate browser crash mid-sync ('syncing' left in storage) + reload while online
  await storage.put({ ...persisted, status: 'syncing' })
  online = true
  const executed: string[] = []
  const coord2 = new SyncCoordinator({
    storage,
    isOnline: () => online,
    sessionVerifier: { verifyUserSession: async () => ({ valid: true }) },
    executor: {
      execute: async (op) => {
        executed.push(op.operationId)
        return { status: 'synced', remoteUpdatedAt: '2026-12-16T12:05:00Z' }
      },
    },
  })

  await coord2.setActiveUser('user-a')
  assert.deepEqual(executed, [persisted.operationId])
  assert.equal(storage.rows.size, 0)
  assert.equal(coord2.getSnapshot().overallState, 'synced')
})

test('Phase 6 isolates User A and User B queues strictly and ignores guest writes', async () => {
  const storage = createMemoryStorage()
  let online = false
  let activeSessionUser: string | null = 'user-a'

  const syncedByUser: Array<{ opUser: string; sessionUser: string | null }> = []
  const coord = new SyncCoordinator({
    storage,
    isOnline: () => online,
    sessionVerifier: {
      verifyUserSession: async (expected) =>
        activeSessionUser === expected ? { valid: true } : { valid: false, reason: 'mismatch' },
    },
    executor: {
      execute: async (op) => {
        syncedByUser.push({ opUser: op.userId, sessionUser: activeSessionUser })
        return { status: 'synced', remoteUpdatedAt: null }
      },
    },
  })

  // Guest write rejected
  const guestRes = await coord.enqueueOperation({
    userId: null,
    entityType: 'bible_note',
    recordId: 'n-guest',
    operationType: 'upsert',
    payload: { noteText: 'invalid' },
  })
  assert.equal(guestRes.op, null)
  assert.equal(storage.rows.size, 0)

  // User A queues offline
  await coord.setActiveUser('user-a')
  await coord.enqueueOperation({
    userId: 'user-a',
    entityType: 'bible_note',
    recordId: 'n-a',
    operationType: 'upsert',
    payload: { noteText: 'User A private note' },
  })
  assert.equal(coord.getSnapshot().pendingCount, 1)

  // Sign out User A, go online, sign in User B -> User A's op stays untouched on disk!
  await coord.setActiveUser(null)
  assert.equal(coord.getSnapshot().items.length, 0)

  online = true
  activeSessionUser = 'user-b'
  await coord.setActiveUser('user-b')
  assert.equal(syncedByUser.length, 0)
  assert.equal(storage.rows.size, 1)

  await coord.enqueueOperation({
    userId: 'user-b',
    entityType: 'bible_bookmark',
    recordId: '43:3:16',
    operationType: 'upsert',
    payload: { bookId: 43, chapter: 3, verse: 16 },
  })
  assert.deepEqual(syncedByUser, [{ opUser: 'user-b', sessionUser: 'user-b' }])
  assert.equal(storage.rows.size, 1)
  assert.equal(Array.from(storage.rows.values())[0].userId, 'user-a')
})

test('Phase 6 reconnects cleanly, prevents concurrent duplicates, and coalesces pending edits', async () => {
  const storage = createMemoryStorage()
  let online = false
  let inFlightCalls = 0
  let maxConcurrent = 0
  const executedPayloads: Array<Record<string, unknown>> = []

  const coord = new SyncCoordinator({
    storage,
    isOnline: () => online,
    sessionVerifier: { verifyUserSession: async () => ({ valid: true }) },
    executor: {
      execute: async (op) => {
        inFlightCalls += 1
        maxConcurrent = Math.max(maxConcurrent, inFlightCalls)
        await new Promise((r) => setTimeout(r, 15))
        executedPayloads.push(op.payload)
        inFlightCalls -= 1
        return { status: 'synced', remoteUpdatedAt: '2026-12-16T12:10:00Z' }
      },
    },
  })

  await coord.setActiveUser('user-1')
  await coord.enqueueOperation({
    userId: 'user-1',
    entityType: 'presentation',
    recordId: 'deck-1',
    operationType: 'upsert',
    payload: { title: 'Draft v1' },
    baseUpdatedAt: '2026-12-16T10:00:00Z',
  })
  await coord.enqueueOperation({
    userId: 'user-1',
    entityType: 'presentation',
    recordId: 'deck-1',
    operationType: 'upsert',
    payload: { title: 'Draft v2' },
    baseUpdatedAt: '2026-12-16T10:05:00Z',
  })

  // Coalesced into 1 queue row preserving original baseline timestamp
  assert.equal(storage.rows.size, 1)
  assert.equal(Array.from(storage.rows.values())[0].baseUpdatedAt, '2026-12-16T10:00:00Z')

  online = true
  await Promise.all([coord.handleConnectivityChange(true), coord.syncPending('user-1', true)])
  assert.equal(maxConcurrent, 1)
  assert.equal(executedPayloads.length, 1)
  assert.equal(executedPayloads[0].title, 'Draft v2')
})

test('Phase 6 retries transient failures with bounds and preserves RLS-failed operations', async () => {
  const storage = createMemoryStorage()
  let mode: 'transient' | 'rls' | 'success' = 'transient'

  const coord = new SyncCoordinator({
    storage,
    isOnline: () => true,
    maxRetries: 2,
    retryDelaysMs: [1, 1],
    sessionVerifier: { verifyUserSession: async () => ({ valid: true }) },
    executor: {
      execute: async () => {
        if (mode === 'transient') {
          return { status: 'error', message: 'Network timeout', retryable: true }
        }
        if (mode === 'rls') {
          return { status: 'error', ...classifySupabaseSyncError({ code: '42501', message: 'row-level security violation' }) }
        }
        return { status: 'synced', remoteUpdatedAt: null }
      },
    },
  })

  await coord.setActiveUser('user-retry')
  const res = await coord.enqueueOperation({
    userId: 'user-retry',
    entityType: 'service_plan',
    recordId: 'plan-1',
    operationType: 'upsert',
    payload: { title: 'Sunday Service' },
  })
  assert.equal(res.syncedImmediately, false)
  let row = Array.from(storage.rows.values())[0]
  assert.equal(row.status, 'pending')
  assert.equal(row.retryCount, 1)

  // Second failure exceeds maxRetries -> marks 'failed' without discarding user payload
  await coord.syncPending('user-retry', true)
  row = Array.from(storage.rows.values())[0]
  assert.equal(row.status, 'failed')
  assert.equal((row.payload as { title: string }).title, 'Sunday Service')

  // RLS failure marks terminal 'failed' immediately on retry
  mode = 'rls'
  await coord.retryOperation(row.operationId, 'user-retry')
  row = Array.from(storage.rows.values())[0]
  assert.equal(row.status, 'failed')
  assert.match(row.errorMessage ?? '', /row-level security/i)

  // Manual retry once recovered succeeds cleanly
  mode = 'success'
  await coord.retryOperation(row.operationId, 'user-retry')
  assert.equal(storage.rows.size, 0)
  assert.equal(coord.getSnapshot().overallState, 'synced')
})

test('Phase 6 detects remote_newer conflicts and resolves Keep Local vs Use Remote', async () => {
  const storage = createMemoryStorage()
  let simulateConflict = true

  const coord = new SyncCoordinator({
    storage,
    isOnline: () => true,
    sessionVerifier: { verifyUserSession: async () => ({ valid: true }) },
    executor: {
      execute: async (op): Promise<SyncExecutionOutcome> => {
        if (simulateConflict && op.baseUpdatedAt === '2026-12-16T09:00:00Z') {
          return {
            status: 'conflict',
            reason: 'remote_newer',
            remoteUpdatedAt: '2026-12-16T11:30:00Z',
            remoteSnapshot: { id: op.recordId, title: 'Remote Edited Title', updated_at: '2026-12-16T11:30:00Z' },
          }
        }
        return { status: 'synced', remoteUpdatedAt: '2026-12-16T12:00:00Z' }
      },
    },
  })

  await coord.setActiveUser('user-c')
  const enq = await coord.enqueueOperation({
    userId: 'user-c',
    entityType: 'presentation',
    recordId: 'deck-c',
    operationType: 'upsert',
    baseUpdatedAt: '2026-12-16T09:00:00Z',
    payload: { title: 'Offline Local Title' },
  })
  assert.equal(enq.conflict, true)
  assert.equal(coord.getSnapshot().overallState, 'conflict')

  // Resolve with Keep Local -> updates baseUpdatedAt to remoteUpdatedAt & syncs
  simulateConflict = false
  const opId = Array.from(storage.rows.keys())[0]
  await coord.resolveConflict(opId, 'user-c', 'keep_local')
  assert.equal(storage.rows.size, 0)
  assert.equal(coord.getSnapshot().overallState, 'synced')
})

test('Phase 6 pauses on expired JWT and aborts safely on sign-out mid-batch', async () => {
  const storage = createMemoryStorage()
  let online = true
  let validSession: { valid: boolean; reason?: 'expired' | 'mismatch' } = { valid: true }
  let signOutMidFlight = false
  const executedIds: string[] = []

  const coord = new SyncCoordinator({
    storage,
    isOnline: () => online,
    sessionVerifier: { verifyUserSession: async () => validSession },
    executor: {
      execute: async (op) => {
        executedIds.push(op.recordId)
        if (signOutMidFlight) {
          await coord.setActiveUser(null)
        }
        return { status: 'synced', remoteUpdatedAt: null }
      },
    },
  })

  await coord.setActiveUser('user-s')
  validSession = { valid: false, reason: 'expired' }
  await coord.enqueueOperation({
    userId: 'user-s',
    entityType: 'bible_note',
    recordId: 'n-exp',
    operationType: 'upsert',
    payload: { noteText: 'Wait for fresh login' },
  })
  assert.equal(coord.getSnapshot().sessionExpired, true)
  assert.equal(coord.getSnapshot().overallState, 'error')
  assert.equal(storage.rows.size, 1)

  // Queue a second item offline, then go online and trigger signOut mid-batch during op 1
  online = false
  validSession = { valid: true }
  await coord.enqueueOperation({
    userId: 'user-s',
    entityType: 'bible_note',
    recordId: 'n-exp-2',
    operationType: 'upsert',
    payload: { noteText: 'Second op' },
  })
  assert.equal(storage.rows.size, 2)

  online = true
  signOutMidFlight = true
  await coord.syncPending('user-s', true)
  assert.equal(coord.getSnapshot().activeUserId, null)
  assert.deepEqual(executedIds, ['n-exp'])
  assert.equal(storage.rows.size, 1)
  assert.equal(Array.from(storage.rows.values())[0].recordId, 'n-exp-2')
})

test('Phase 6 integrates IndexedDB v3 syncQueue, UI status indicator, and offline-capable stores', () => {
  const localCache = readFileSync(new URL('../src/services/localCache.ts', import.meta.url), 'utf8')
  const studioStore = readFileSync(new URL('../src/services/studioStore.ts', import.meta.url), 'utf8')
  const biblePage = readFileSync(new URL('../src/pages/BiblePage.tsx', import.meta.url), 'utf8')
  const journalPage = readFileSync(new URL('../src/pages/JournalPage.tsx', import.meta.url), 'utf8')
  const plannerPage = readFileSync(new URL('../src/pages/ServicePlannerPage.tsx', import.meta.url), 'utf8')
  const appShell = readFileSync(new URL('../src/components/layout/AppShell.tsx', import.meta.url), 'utf8')

  assert.match(localCache, /openDB<LyricalChurchDB>\('lyricalchurch-cache', 3/)
  assert.match(localCache, /createObjectStore\('syncQueue'/)
  assert.match(studioStore, /appSyncCoordinator\.enqueueOperation/)
  assert.match(biblePage, /appSyncCoordinator\.enqueueOperation/)
  assert.match(journalPage, /appSyncCoordinator\.enqueueOperation/)
  assert.match(plannerPage, /appSyncCoordinator\.enqueueOperation/)
  assert.match(appShell, /<SyncStatusIndicator \/>/)
})

interface MockPresentationRow {
  id: string
  title: string
  description: string
  workspace_id: string | null
  ministry_id: string | null
  song_id: string | null
  aspect_ratio: string
  canvas_width: number
  canvas_height: number
  dimension_unit: string
  content_category: string
  header_footer_config: Record<string, unknown>
  theme_config: Record<string, unknown>
  is_public: boolean
  created_by: string
  updated_by: string | null
  updated_at: string
}

/**
 * Deterministic mock of Supabase Postgres + RLS for `public.presentations` mirroring migrations 002 & 013:
 * - SELECT enforces can_access_presentation(id, false) AND simulates PostgreSQL STABLE self-query blocking INSERT..RETURNING!
 * - INSERT enforces created_by = auth.uid(), NOT suspended, and workspace_id IS NULL OR workspace editor/admin/owner.
 * - UPDATE enforces NOT suspended and can_access_presentation(id, true), filtering unauthorized rows to count = 0.
 */
function createMockRlsPresentationSupabase(options: {
  callerId: string
  suspendedUsers?: Set<string>
  workspaceRoles?: Record<string, Record<string, 'owner' | 'admin' | 'editor' | 'viewer'>>
  presentationInvites?: Record<string, Record<string, 'view' | 'edit' | 'manage'>>
  initialRows?: MockPresentationRow[]
  onRaceBeforeInsert?: () => void
  failFollowUpSelect?: boolean
}) {
  const db = new Map<string, MockPresentationRow>()
  for (const r of options.initialRows ?? []) db.set(r.id, structuredClone(r))

  const trace: string[] = []
  const capturedUpdates: Array<Record<string, unknown>> = []
  const capturedInserts: Array<Record<string, unknown>> = []
  let tick = 1

  const isSuspended = () => options.suspendedUsers?.has(options.callerId) ?? false
  const isWorkspaceMember = (wsId: string | null, allowed: string[]) => {
    if (!wsId) return false
    const role = options.workspaceRoles?.[wsId]?.[options.callerId]
    return Boolean(role && allowed.includes(role))
  }
  const canAccess = (row: MockPresentationRow, requireEdit: boolean) => {
    if (row.created_by === options.callerId) return true
    if (!requireEdit && row.is_public) return true
    if (
      isWorkspaceMember(
        row.workspace_id,
        requireEdit ? ['owner', 'admin', 'editor'] : ['owner', 'admin', 'editor', 'viewer']
      )
    ) {
      return true
    }
    const invRole = options.presentationInvites?.[row.id]?.[options.callerId]
    if (invRole && (!requireEdit || invRole === 'edit' || invRole === 'manage')) return true
    return false
  }

  let didRaceOnce = false

  const client: SyncSupabaseClient = {
    from(table: string) {
      assert.equal(table, 'presentations')
      return {
        select(columns: string) {
          return {
            eq(col: string, val: unknown) {
              assert.equal(col, 'id')
              const handleMaybeSingle = async () => {
                trace.push(`select:${columns}`)
                if (options.failFollowUpSelect && columns === 'updated_at') {
                  return { data: null, error: { code: '42501', message: 'permission denied on select updated_at' } }
                }
                const row = db.get(String(val))
                if (!row || !canAccess(row, false)) {
                  return { data: null, error: null }
                }
                return { data: structuredClone(row) as unknown as Record<string, unknown>, error: null }
              }
              return {
                eq() {
                  return { maybeSingle: handleMaybeSingle }
                },
                maybeSingle: handleMaybeSingle,
              }
            },
          }
        },
        async insert(values: Record<string, unknown> | Array<Record<string, unknown>>) {
          const v = Array.isArray(values) ? values[0] : values
          trace.push('insert_minimal')
          capturedInserts.push(structuredClone(v))
          if (!didRaceOnce && options.onRaceBeforeInsert) {
            didRaceOnce = true
            options.onRaceBeforeInsert()
          }
          const wsId = (v.workspace_id as string | null) ?? null
          const insertAllowed =
            v.created_by === options.callerId &&
            !isSuspended() &&
            (wsId === null || isWorkspaceMember(wsId, ['owner', 'admin', 'editor']))

          if (!insertAllowed) {
            return {
              data: null,
              error: { code: '42501', message: 'new row violates row-level security policy for table "presentations"' },
            }
          }
          if (db.has(String(v.id))) {
            return {
              data: null,
              error: { code: '23505', message: 'duplicate key value violates unique constraint "presentations_pkey"' },
            }
          }
          const row: MockPresentationRow = {
            id: String(v.id),
            title: String(v.title || 'Untitled'),
            description: String(v.description || ''),
            workspace_id: wsId,
            ministry_id: (v.ministry_id as string | null) ?? null,
            song_id: (v.song_id as string | null) ?? null,
            aspect_ratio: String(v.aspect_ratio || '16:9'),
            canvas_width: Number(v.canvas_width || 1920),
            canvas_height: Number(v.canvas_height || 1080),
            dimension_unit: String(v.dimension_unit || 'px'),
            content_category: String(v.content_category || 'worship_lyrics'),
            header_footer_config: (v.header_footer_config as Record<string, unknown>) || {},
            theme_config: (v.theme_config as Record<string, unknown>) || {},
            is_public: Boolean(v.is_public ?? false),
            created_by: String(v.created_by),
            updated_by: (v.updated_by as string | null) ?? null,
            updated_at: `2026-12-16T12:00:0${tick++}Z`,
          }
          db.set(row.id, row)
          return { data: null, error: null }
        },
        update(values: Record<string, unknown>) {
          return {
            async eq(col: string, val: unknown) {
              assert.equal(col, 'id')
              trace.push('update_minimal')
              capturedUpdates.push(structuredClone(values))
              const existing = db.get(String(val))
              if (!existing || isSuspended() || !canAccess(existing, true)) {
                // Simulate PostgreSQL UPDATE USING filtering the row out cleanly
                return { data: null, error: null, count: 0 }
              }
              const next: MockPresentationRow = {
                ...existing,
                ...(values as Partial<MockPresentationRow>),
                updated_at: `2026-12-16T12:00:0${tick++}Z`,
              }
              db.set(existing.id, next)
              return { data: null, error: null, count: 1 }
            },
          }
        },
        upsert() {
          throw new Error('BUG: presentations sync must NOT call upsert().select()')
        },
        delete() {
          const res = Promise.resolve({ data: null, error: null })
          return {
            eq: () => Object.assign(res, { eq: () => res }),
            then: res.then.bind(res),
          } as unknown as ReturnType<SyncSupabaseClient['from']>['delete']
        },
      }
    },
  }

  return { db, client, trace, capturedInserts, capturedUpdates }
}

function makePresentationOp(overrides: Partial<SyncOperationRecord> = {}): SyncOperationRecord {
  return {
    operationId: 'op-1',
    userId: 'creator-a',
    operationType: 'upsert',
    entityType: 'presentation',
    recordId: 'pres-1',
    payload: {
      title: 'Sunday Worship Deck',
      aspectRatio: '16:9',
      width: 1920,
      height: 1080,
      unit: 'px',
      contentCategory: 'worship_lyrics',
      workspaceId: null,
      songId: null,
      headerFooter: {},
      slides: [],
    },
    baseUpdatedAt: null,
    localUpdatedAt: '2026-12-16T12:00:00Z',
    createdAt: '2026-12-16T12:00:00Z',
    lastAttemptedAt: null,
    nextRetryAt: null,
    retryCount: 0,
    status: 'pending',
    errorMessage: null,
    ...overrides,
  }
}

test('Phase 6 presentation INSERT runs without RETURNING, fetches updated_at separately, and reports follow-up SELECT failures cleanly', async () => {
  const storage = createMemoryStorage()
  const mock = createMockRlsPresentationSupabase({ callerId: 'creator-a' })

  const coord = new SyncCoordinator({
    storage,
    isOnline: () => true,
    sessionVerifier: { verifyUserSession: async () => ({ valid: true }) },
    executor: createSupabaseSyncExecutor(mock.client),
  })

  await coord.setActiveUser('creator-a')
  const res = await coord.enqueueOperation({
    userId: 'creator-a',
    entityType: 'presentation',
    recordId: 'pres-new-1',
    operationType: 'upsert',
    payload: {
      title: 'Brand New Deck',
      created_by: 'attacker-spoof', // must be ignored!
      userId: 'attacker-spoof',
    },
  })

  assert.equal(res.syncedImmediately, true)
  assert.equal(mock.trace[0].startsWith('select:'), true)
  assert.equal(mock.trace[1], 'insert_minimal')
  assert.equal(mock.trace[2], 'select:updated_at')
  assert.equal(mock.capturedInserts[0].created_by, 'creator-a')
  assert.equal(mock.db.get('pres-new-1')?.title, 'Brand New Deck')

  // Follow-up SELECT failure must report write succeeded / timestamp retrieval failed without repeating writes
  const storageFail = createMemoryStorage()
  const mockFailSelect = createMockRlsPresentationSupabase({ callerId: 'creator-a', failFollowUpSelect: true })
  const coordFail = new SyncCoordinator({
    storage: storageFail,
    isOnline: () => true,
    sessionVerifier: { verifyUserSession: async () => ({ valid: true }) },
    executor: createSupabaseSyncExecutor(mockFailSelect.client),
  })
  await coordFail.setActiveUser('creator-a')
  await coordFail.enqueueOperation({
    userId: 'creator-a',
    entityType: 'presentation',
    recordId: 'pres-new-2',
    operationType: 'upsert',
    payload: { title: 'Deck Select Fails' },
  })
  assert.equal(mockFailSelect.capturedInserts.length, 1)
  const failedItem = Array.from(storageFail.rows.values())[0]
  assert.equal(failedItem.status, 'failed')
  assert.match(failedItem.errorMessage ?? '', /write succeeded, but timestamp retrieval failed/i)
})

test('Phase 6 creator, workspace editor, and invited collaborator UPDATE presentations without changing created_by or unrelated fields', async () => {
  const existingRow: MockPresentationRow = {
    id: 'pres-shared',
    title: 'Original Deck',
    description: 'Preserve this description',
    workspace_id: 'ws-worship',
    ministry_id: 'min-choir',
    song_id: null,
    aspect_ratio: '16:9',
    canvas_width: 1920,
    canvas_height: 1080,
    dimension_unit: 'px',
    content_category: 'worship_lyrics',
    header_footer_config: {},
    theme_config: {},
    is_public: true,
    created_by: 'creator-a',
    updated_by: 'creator-a',
    updated_at: '2026-12-16T10:00:00Z',
  }

  // 1. Existing creator update
  const mockCreator = createMockRlsPresentationSupabase({
    callerId: 'creator-a',
    initialRows: [existingRow],
  })
  const creatorOutcome = await createSupabaseSyncExecutor(mockCreator.client).execute(
    makePresentationOp({
      userId: 'creator-a',
      recordId: 'pres-shared',
      baseUpdatedAt: '2026-12-16T10:00:00Z',
      payload: { title: 'Creator Updated' },
    })
  )
  assert.equal(creatorOutcome.status, 'synced')
  assert.equal(mockCreator.capturedUpdates.length, 1)
  assert.equal('created_by' in mockCreator.capturedUpdates[0], false)
  assert.equal(mockCreator.db.get('pres-shared')?.description, 'Preserve this description')

  // 2. Authorized workspace editor updates Creator A's deck
  const mockWsEditor = createMockRlsPresentationSupabase({
    callerId: 'editor-ws',
    workspaceRoles: { 'ws-worship': { 'editor-ws': 'editor' } },
    initialRows: [existingRow],
  })
  const wsOutcome = await createSupabaseSyncExecutor(mockWsEditor.client).execute(
    makePresentationOp({
      userId: 'editor-ws',
      recordId: 'pres-shared',
      baseUpdatedAt: '2026-12-16T10:00:00Z',
      payload: { title: 'Workspace Editor Updated', workspaceId: 'ws-worship' },
    })
  )
  assert.equal(wsOutcome.status, 'synced')
  assert.equal(mockWsEditor.db.get('pres-shared')?.created_by, 'creator-a')
  assert.equal(mockWsEditor.db.get('pres-shared')?.updated_by, 'editor-ws')

  // 3. Authorized invited collaborator (NOT a member of ws-worship) updates Creator A's deck!
  const mockInvitee = createMockRlsPresentationSupabase({
    callerId: 'collab-invitee',
    presentationInvites: { 'pres-shared': { 'collab-invitee': 'edit' } },
    initialRows: [existingRow],
  })
  const invOutcome = await createSupabaseSyncExecutor(mockInvitee.client).execute(
    makePresentationOp({
      userId: 'collab-invitee',
      recordId: 'pres-shared',
      baseUpdatedAt: '2026-12-16T10:00:00Z',
      payload: { title: 'Invitee Updated' },
    })
  )
  assert.equal(invOutcome.status, 'synced')
  assert.equal('created_by' in mockInvitee.capturedUpdates[0], false)
  assert.equal(mockInvitee.db.get('pres-shared')?.created_by, 'creator-a')
  assert.equal(mockInvitee.db.get('pres-shared')?.workspace_id, 'ws-worship')
  assert.equal(mockInvitee.db.get('pres-shared')?.is_public, true)
})

test('Phase 6 blocks viewer, unauthorized, and suspended users non-retryably', async () => {
  const existingRow: MockPresentationRow = {
    id: 'pres-locked',
    title: 'Locked Deck',
    description: '',
    workspace_id: 'ws-worship',
    ministry_id: null,
    song_id: null,
    aspect_ratio: '16:9',
    canvas_width: 1920,
    canvas_height: 1080,
    dimension_unit: 'px',
    content_category: 'worship_lyrics',
    header_footer_config: {},
    theme_config: {},
    is_public: false,
    created_by: 'creator-a',
    updated_by: 'creator-a',
    updated_at: '2026-12-16T10:00:00Z',
  }

  // Workspace viewer cannot update
  const mockViewer = createMockRlsPresentationSupabase({
    callerId: 'viewer-1',
    workspaceRoles: { 'ws-worship': { 'viewer-1': 'viewer' } },
    initialRows: [existingRow],
  })
  const viewerRes = await createSupabaseSyncExecutor(mockViewer.client).execute(
    makePresentationOp({ userId: 'viewer-1', recordId: 'pres-locked', baseUpdatedAt: '2026-12-16T10:00:00Z' })
  )
  assert.equal(viewerRes.status, 'error')
  if (viewerRes.status === 'error') {
    assert.equal(viewerRes.retryable, false)
  }
  assert.equal(mockViewer.db.get('pres-locked')?.title, 'Locked Deck')

  // Unauthorized user trying to insert into someone else's workspace or hijack existing private ID fails non-retryably
  const mockStranger = createMockRlsPresentationSupabase({
    callerId: 'stranger-1',
    initialRows: [existingRow],
  })
  const strangerRes = await createSupabaseSyncExecutor(mockStranger.client).execute(
    makePresentationOp({ userId: 'stranger-1', recordId: 'pres-locked', baseUpdatedAt: null })
  )
  assert.equal(strangerRes.status, 'error')
  if (strangerRes.status === 'error') {
    assert.equal(strangerRes.retryable, false)
  }
  assert.equal(mockStranger.db.get('pres-locked')?.created_by, 'creator-a')

  // Suspended user blocked from inserting and updating
  const mockSuspended = createMockRlsPresentationSupabase({
    callerId: 'creator-a',
    suspendedUsers: new Set(['creator-a']),
    initialRows: [existingRow],
  })
  const suspInsert = await createSupabaseSyncExecutor(mockSuspended.client).execute(
    makePresentationOp({ userId: 'creator-a', recordId: 'pres-susp-new' })
  )
  assert.equal(suspInsert.status, 'error')
  if (suspInsert.status === 'error') assert.equal(suspInsert.retryable, false)

  const suspUpdate = await createSupabaseSyncExecutor(mockSuspended.client).execute(
    makePresentationOp({ userId: 'creator-a', recordId: 'pres-locked', baseUpdatedAt: '2026-12-16T10:00:00Z' })
  )
  assert.equal(suspUpdate.status, 'error')
  if (suspUpdate.status === 'error') assert.equal(suspUpdate.retryable, false)
})

test('Phase 6 handles duplicate-key (23505) races and collaborator remote_newer conflicts safely', async () => {
  // 1. Same-user race: row inserted right between existence check and INSERT -> re-checks & updates cleanly
  let mockRace!: ReturnType<typeof createMockRlsPresentationSupabase>
  mockRace = createMockRlsPresentationSupabase({
    callerId: 'creator-a',
    onRaceBeforeInsert: () => {
      mockRace.db.set('pres-race', {
        id: 'pres-race',
        title: 'First Tab Insert',
        description: '',
        workspace_id: null,
        ministry_id: null,
        song_id: null,
        aspect_ratio: '16:9',
        canvas_width: 1920,
        canvas_height: 1080,
        dimension_unit: 'px',
        content_category: 'worship_lyrics',
        header_footer_config: {},
        theme_config: {},
        is_public: false,
        created_by: 'creator-a',
        updated_by: 'creator-a',
        updated_at: '2026-12-16T11:59:59Z',
      })
    },
  })
  const raceOutcome = await createSupabaseSyncExecutor(mockRace.client).execute(
    makePresentationOp({
      userId: 'creator-a',
      recordId: 'pres-race',
      localUpdatedAt: '2026-12-16T12:00:00Z',
      payload: { title: 'Second Tab Title' },
    })
  )
  assert.equal(raceOutcome.status, 'synced')
  assert.equal(mockRace.capturedUpdates.length, 1)
  assert.equal(mockRace.db.get('pres-race')?.title, 'Second Tab Title')

  // 2. Concurrent foreign creator race (visible workspace row) -> returns conflict instead of overwriting
  let mockForeignRace!: ReturnType<typeof createMockRlsPresentationSupabase>
  mockForeignRace = createMockRlsPresentationSupabase({
    callerId: 'editor-ws',
    workspaceRoles: { 'ws-worship': { 'editor-ws': 'editor' } },
    onRaceBeforeInsert: () => {
      mockForeignRace.db.set('pres-conflict-race', {
        id: 'pres-conflict-race',
        title: 'Creator Concurrent Insert',
        description: '',
        workspace_id: 'ws-worship',
        ministry_id: null,
        song_id: null,
        aspect_ratio: '16:9',
        canvas_width: 1920,
        canvas_height: 1080,
        dimension_unit: 'px',
        content_category: 'worship_lyrics',
        header_footer_config: {},
        theme_config: {},
        is_public: false,
        created_by: 'creator-a',
        updated_by: 'creator-a',
        updated_at: '2026-12-16T12:05:00Z',
      })
    },
  })
  const foreignRaceRes = await createSupabaseSyncExecutor(mockForeignRace.client).execute(
    makePresentationOp({
      userId: 'editor-ws',
      recordId: 'pres-conflict-race',
      payload: { title: 'Editor Local Draft', workspaceId: 'ws-worship' },
    })
  )
  assert.equal(foreignRaceRes.status, 'conflict')
  assert.equal(mockForeignRace.capturedUpdates.length, 0)

  // 3. Authorized collaborator detects remote_newer conflict when another creator edited first
  const mockCollabConflict = createMockRlsPresentationSupabase({
    callerId: 'editor-ws',
    workspaceRoles: { 'ws-worship': { 'editor-ws': 'editor' } },
    initialRows: [
      {
        id: 'pres-ws-conflict',
        title: 'Updated By Creator',
        description: '',
        workspace_id: 'ws-worship',
        ministry_id: null,
        song_id: null,
        aspect_ratio: '16:9',
        canvas_width: 1920,
        canvas_height: 1080,
        dimension_unit: 'px',
        content_category: 'worship_lyrics',
        header_footer_config: {},
        theme_config: {},
        is_public: false,
        created_by: 'creator-a',
        updated_by: 'creator-a',
        updated_at: '2026-12-16T12:30:00Z',
      },
    ],
  })
  const conflictRes = await createSupabaseSyncExecutor(mockCollabConflict.client).execute(
    makePresentationOp({
      userId: 'editor-ws',
      recordId: 'pres-ws-conflict',
      baseUpdatedAt: '2026-12-16T12:00:00Z',
      payload: { title: 'Stale Editor Change', workspaceId: 'ws-worship' },
    })
  )
  assert.equal(conflictRes.status, 'conflict')
  if (conflictRes.status === 'conflict') {
    assert.equal(conflictRes.reason, 'remote_newer')
  }
})
