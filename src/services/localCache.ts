import { openDB, type IDBPDatabase } from 'idb'

export interface SyncConflictInfo {
  reason: 'remote_newer' | 'remote_deleted'
  remoteUpdatedAt: string | null
  remoteSnapshot: Record<string, unknown> | null
}

export type SyncEntityType =
  | 'presentation'
  | 'bible_note'
  | 'bible_highlight'
  | 'bible_bookmark'
  | 'journal_entry'
  | 'service_plan'
  | 'song'
  | 'song_version'
  | 'template'
  | 'song_arrangement'
  | 'testimony'

export type SyncOperationStatus = 'pending' | 'syncing' | 'failed' | 'conflict' | 'synced'

export interface SyncOperationRecord {
  operationId: string
  userId: string
  operationType: 'upsert' | 'delete'
  entityType: SyncEntityType
  recordId: string
  payload: Record<string, unknown>
  baseUpdatedAt: string | null
  localUpdatedAt: string
  createdAt: string
  lastAttemptedAt: string | null
  nextRetryAt: string | null
  retryCount: number
  status: SyncOperationStatus
  errorMessage: string | null
  conflictInfo?: SyncConflictInfo
}

interface LyricalChurchDB {
  bibleTranslations: {
    key: string
    value: {
      code: string
      books: unknown[]
      cachedAt: number
    }
  }
  studioDrafts: {
    key: string
    value: {
      id: string
      userId: string
      payload: unknown
      updatedAt: number
    }
  }
  bibleLocalState: {
    key: string
    value: unknown
  }
  syncQueue: {
    key: string
    value: SyncOperationRecord
    indexes: { byUserId: string }
  }
}

let dbPromise: Promise<IDBPDatabase<LyricalChurchDB>> | null = null

function getDb() {
  if (typeof indexedDB === 'undefined') return null
  if (!dbPromise) {
    dbPromise = openDB<LyricalChurchDB>('lyricalchurch-cache', 3, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('bibleTranslations')) {
          db.createObjectStore('bibleTranslations', { keyPath: 'code' })
        }
        if (!db.objectStoreNames.contains('studioDrafts')) {
          db.createObjectStore('studioDrafts', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('bibleLocalState')) {
          db.createObjectStore('bibleLocalState')
        }
        if (!db.objectStoreNames.contains('syncQueue')) {
          const store = db.createObjectStore('syncQueue', { keyPath: 'operationId' })
          store.createIndex('byUserId', 'userId')
        }
      },
    })
  }
  return dbPromise
}

export async function getCachedBibleTranslation<T>(code: string): Promise<T[] | null> {
  const db = getDb()
  if (!db) return null
  try {
    const record = await (await db).get('bibleTranslations', code)
    return record ? (record.books as T[]) : null
  } catch {
    return null
  }
}

export async function setCachedBibleTranslation(code: string, books: unknown[]): Promise<void> {
  const db = getDb()
  if (!db) return
  try {
    await (await db).put('bibleTranslations', { code, books, cachedAt: Date.now() })
  } catch {
    // Ignore quota errors gracefully
  }
}

export interface LocalCacheWriteResult {
  ok: boolean
  error?: string
}

export async function saveStudioDraft(
  id: string,
  payload: unknown,
  userId: string
): Promise<LocalCacheWriteResult> {
  if (!userId) {
    return { ok: false, error: 'Authentication required to save local drafts.' }
  }
  const db = getDb()
  if (!db) {
    return { ok: false, error: 'IndexedDB storage is unavailable in this environment.' }
  }
  try {
    const scopedKey = `${userId}:${id}`
    await (await db).put('studioDrafts', { id: scopedKey, userId, payload, updatedAt: Date.now() })
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Browser local storage quota exceeded or write failed.'
    return { ok: false, error: msg }
  }
}

export async function loadStudioDraft<T>(id: string, userId: string): Promise<T | null> {
  const db = getDb()
  if (!db || !userId) return null
  try {
    const rec = await (await db).get('studioDrafts', `${userId}:${id}`)
    if (!rec || rec.userId !== userId) return null
    return rec.payload as T
  } catch {
    return null
  }
}

export async function listStudioDrafts(
  userId: string
): Promise<Array<{ id: string; userId: string; payload: unknown; updatedAt: number }>> {
  const db = getDb()
  if (!db || !userId) return []
  try {
    const all = await (await db).getAll('studioDrafts')
    return all.filter((item) => item.userId === userId)
  } catch {
    return []
  }
}

export async function deleteStudioDraft(
  id: string,
  userId: string
): Promise<LocalCacheWriteResult> {
  if (!userId || !id) {
    return { ok: false, error: 'Authentication and presentation ID are required to delete drafts.' }
  }
  const db = getDb()
  if (!db) {
    return { ok: false, error: 'IndexedDB storage is unavailable in this environment.' }
  }
  try {
    const conn = await db
    const scopedKey = `${userId}:${id}`
    const existing = await conn.get('studioDrafts', scopedKey)
    if (existing && existing.userId !== userId) {
      return { ok: false, error: 'Access denied deleting another user draft.' }
    }
    if (existing) {
      await conn.delete('studioDrafts', scopedKey)
    }
    await conn.delete('bibleLocalState', `lyricalchurch:${userId}:studio_versions:${id}`)
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not delete local presentation draft.',
    }
  }
}

export async function getBibleLocalKV<T>(key: string): Promise<T | null> {
  const db = getDb()
  if (!db) return null
  try {
    const val = await (await db).get('bibleLocalState', key)
    return (val as T) ?? null
  } catch {
    return null
  }
}

export async function setBibleLocalKV(key: string, value: unknown): Promise<LocalCacheWriteResult> {
  const db = getDb()
  if (!db) {
    return { ok: false, error: 'IndexedDB storage is unavailable in this environment.' }
  }
  try {
    await (await db).put('bibleLocalState', value, key)
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Browser local storage quota exceeded or write failed.'
    return { ok: false, error: msg }
  }
}

export function isOwnedDraftRecord(
  recordUserId: string | null | undefined,
  activeUserId: string | null | undefined
): boolean {
  return Boolean(activeUserId && recordUserId && recordUserId === activeUserId)
}

export function buildUserScopedKey(
  userId: string | null | undefined,
  suffix: string
): string | null {
  if (!userId || !suffix) return null
  return `lyricalchurch:${userId}:${suffix}`
}

/**
 * Locks the current session on sign-out by clearing active pointers in localStorage
 * and deleting any legacy unscoped (`!d.userId`, `:guest`, `local_`) entries.
 * User-partitioned (`userId:*`) IndexedDB records remain preserved on disk for account switching
 * and are inaccessible unless re-authenticated as that matching `userId`.
 */
export async function lockSessionLocalPointers(userId?: string | null): Promise<void> {
  try {
    window.localStorage.removeItem('lyricalchurch-active-deck-id')
    window.localStorage.removeItem('lc-fav-fonts')
    if (userId) {
      window.localStorage.removeItem(`lyricalchurch-active-deck-id:${userId}`)
    }
  } catch {
    // ignore
  }

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const toDelete: string[] = []
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i)
        if (k && k.startsWith('lc_gdrive_token:')) {
          toDelete.push(k)
        }
      }
      for (const k of toDelete) {
        window.sessionStorage.removeItem(k)
      }
    }
  } catch {
    // ignore
  }

  const db = getDb()
  if (!db) return
  try {
    const conn = await db

    const allDrafts = await conn.getAll('studioDrafts')
    for (const d of allDrafts) {
      if (!d.userId) {
        await conn.delete('studioDrafts', d.id)
      }
    }

    const keys = await conn.getAllKeys('bibleLocalState')
    for (const k of keys) {
      const ks = String(k)
      if (ks.startsWith('lyricalchurch:local_') || ks.endsWith(':guest')) {
        await conn.delete('bibleLocalState', k)
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Explicitly purges all private cached records belonging to a specific user (plus legacy unscoped keys).
 */
export async function clearUserLocalCache(userId?: string | null): Promise<void> {
  await lockSessionLocalPointers(userId)

  const db = getDb()
  if (!db || !userId) return
  try {
    const conn = await db

    const allDrafts = await conn.getAll('studioDrafts')
    for (const d of allDrafts) {
      if (d.userId === userId) {
        await conn.delete('studioDrafts', d.id)
      }
    }

    const keys = await conn.getAllKeys('bibleLocalState')
    for (const k of keys) {
      const ks = String(k)
      if (ks.includes(`:${userId}`) || ks.startsWith(`lyricalchurch:${userId}:`)) {
        await conn.delete('bibleLocalState', k)
      }
    }

    const queueItems = await conn.getAllFromIndex('syncQueue', 'byUserId', userId)
    for (const op of queueItems) {
      await conn.delete('syncQueue', op.operationId)
    }
  } catch {
    // Ignore cleanup errors
  }
}

export async function getSyncQueueForUser(userId: string): Promise<SyncOperationRecord[]> {
  const db = getDb()
  if (!db || !userId) return []
  try {
    const items = await (await db).getAllFromIndex('syncQueue', 'byUserId', userId)
    return items.filter((item) => item.userId === userId)
  } catch {
    return []
  }
}

export async function putSyncQueueItem(item: SyncOperationRecord): Promise<void> {
  const db = getDb()
  if (!db || !item.userId || !item.operationId) return
  try {
    await (await db).put('syncQueue', item)
  } catch {
    // Ignore quota errors
  }
}

export async function deleteSyncQueueItem(operationId: string, userId: string): Promise<void> {
  const db = getDb()
  if (!db || !userId || !operationId) return
  try {
    const conn = await db
    const existing = await conn.get('syncQueue', operationId)
    if (existing && existing.userId === userId) {
      await conn.delete('syncQueue', operationId)
    }
  } catch {
    // Ignore cleanup errors
  }
}

export async function estimateCacheUsageMB(): Promise<{ usedMB: number; quotaMB: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null
  try {
    const est = await navigator.storage.estimate()
    return {
      usedMB: Math.round(((est.usage ?? 0) / (1024 * 1024)) * 10) / 10,
      quotaMB: Math.round(((est.quota ?? 0) / (1024 * 1024)) * 10) / 10,
    }
  } catch {
    return null
  }
}
