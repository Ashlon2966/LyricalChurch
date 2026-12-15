import { openDB, type IDBPDatabase } from 'idb'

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
      payload: unknown
      updatedAt: number
    }
  }
  bibleLocalState: {
    key: string
    value: unknown
  }
}

let dbPromise: Promise<IDBPDatabase<LyricalChurchDB>> | null = null

function getDb() {
  if (typeof indexedDB === 'undefined') return null
  if (!dbPromise) {
    dbPromise = openDB<LyricalChurchDB>('lyricalchurch-cache', 1, {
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

export async function saveStudioDraft(id: string, payload: unknown): Promise<void> {
  const db = getDb()
  if (!db) return
  try {
    await (await db).put('studioDrafts', { id, payload, updatedAt: Date.now() })
  } catch {
    // Ignore quota errors
  }
}

export async function loadStudioDraft<T>(id: string): Promise<T | null> {
  const db = getDb()
  if (!db) return null
  try {
    const rec = await (await db).get('studioDrafts', id)
    return rec ? (rec.payload as T) : null
  } catch {
    return null
  }
}

export async function listStudioDrafts(): Promise<Array<{ id: string; payload: unknown; updatedAt: number }>> {
  const db = getDb()
  if (!db) return []
  try {
    return await (await db).getAll('studioDrafts')
  } catch {
    return []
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

export async function setBibleLocalKV(key: string, value: unknown): Promise<void> {
  const db = getDb()
  if (!db) return
  try {
    await (await db).put('bibleLocalState', value, key)
  } catch {
    // Ignore quota errors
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
