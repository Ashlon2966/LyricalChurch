import {
  getBibleLocalKV,
  listStudioDrafts,
  saveStudioDraft,
  setBibleLocalKV,
} from '../services/localCache.ts'
import type { PresentationDeck } from '../types/studio.ts'
import type { Song, Template } from '../types/database.ts'

export interface ExportedUserBackup {
  schemaVersion: number
  exportedAt: string
  accountId: string
  profile: Record<string, unknown> | null
  appSettings: Record<string, unknown>
  presentationDrafts: PresentationDeck[]
  bibleNotes: unknown[]
  bibleHighlights: Record<string, string>
  bibleBookmarks: string[]
  bibleReadingHistory?: unknown[]
  bibleProgressCompleted?: string[]
  bibleProgressPosition?: Record<string, unknown> | null
  bibleCompletedChapters?: string[]
  bibleSharePref?: boolean | null
  customFonts?: unknown[]
  favouriteFonts?: string[]
  studioBackdrop?: Record<string, unknown> | null
  journalEntries: unknown[]
  servicePlans: unknown[]
  localSongs: Song[]
  localTemplates: Template[]
  localArrangements: Record<string, string[]>
}

export interface BackupImportSummary {
  decksImported: number
  notesImported: number
  highlightsImported: number
  bookmarksImported: number
  journalsImported: number
  plansImported: number
  songsImported: number
  templatesImported: number
  fontsImported?: number
}

const MAX_ITEMS_PER_COLLECTION = 1500
const SENSITIVE_SETTING_KEY_REGEX = /token|secret|password|jwt|authorization|apikey|api_key|service_role|gdrive/i

function sanitizeAppSettings(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
    if (SENSITIVE_SETTING_KEY_REGEX.test(k)) continue
    clean[k] = typeof v === 'object' && v && !Array.isArray(v) ? sanitizeAppSettings(v) : v
  }
  return clean
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v))
}

function stripDangerousKeys<T>(input: T): T {
  if (!input || typeof input !== 'object') return input
  if (Array.isArray(input)) {
    return input.map((item) => stripDangerousKeys(item)) as unknown as T
  }
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
    clean[k] = stripDangerousKeys(v)
  }
  return clean as T
}

export function parseAndSanitizeBackupPayload(rawJson: string): {
  ok: boolean
  data?: Partial<ExportedUserBackup>
  error?: string
} {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, error: 'Selected JSON backup file is empty.' }
  }
  if (rawJson.length > 25 * 1024 * 1024) {
    return { ok: false, error: 'Backup file exceeds 25 MB limit.' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return { ok: false, error: 'Invalid JSON file format.' }
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Backup JSON root must be an object.' }
  }

  const sanitized = stripDangerousKeys(parsed)
  const capArray = (val: unknown): unknown[] =>
    Array.isArray(val) ? val.slice(0, MAX_ITEMS_PER_COLLECTION) : []

  const highlights: Record<string, string> = {}
  if (isPlainObject(sanitized.bibleHighlights)) {
    for (const [k, v] of Object.entries(sanitized.bibleHighlights).slice(0, MAX_ITEMS_PER_COLLECTION)) {
      if (typeof v === 'string' && v.trim()) highlights[k] = v.trim()
    }
  }

  const arrangements: Record<string, string[]> = {}
  if (isPlainObject(sanitized.localArrangements)) {
    for (const [k, v] of Object.entries(sanitized.localArrangements).slice(0, MAX_ITEMS_PER_COLLECTION)) {
      if (Array.isArray(v)) {
        arrangements[k] = v.filter((x): x is string => typeof x === 'string')
      }
    }
  }

  const bookmarks = capArray(sanitized.bibleBookmarks).filter((b): b is string => typeof b === 'string')

  return {
    ok: true,
    data: {
      presentationDrafts: capArray(sanitized.presentationDrafts) as PresentationDeck[],
      bibleNotes: capArray(sanitized.bibleNotes),
      bibleHighlights: highlights,
      bibleBookmarks: bookmarks,
      bibleReadingHistory: capArray(sanitized.bibleReadingHistory),
      bibleProgressCompleted: capArray(sanitized.bibleProgressCompleted).filter(
        (x): x is string => typeof x === 'string'
      ),
      bibleProgressPosition: isPlainObject(sanitized.bibleProgressPosition)
        ? sanitized.bibleProgressPosition
        : null,
      bibleCompletedChapters: capArray(sanitized.bibleCompletedChapters).filter(
        (x): x is string => typeof x === 'string'
      ),
      bibleSharePref:
        typeof sanitized.bibleSharePref === 'boolean' ? sanitized.bibleSharePref : null,
      customFonts: capArray(sanitized.customFonts).slice(0, 20),
      favouriteFonts: capArray(sanitized.favouriteFonts).filter((x): x is string => typeof x === 'string'),
      studioBackdrop: isPlainObject(sanitized.studioBackdrop) ? sanitized.studioBackdrop : null,
      journalEntries: capArray(sanitized.journalEntries),
      servicePlans: capArray(sanitized.servicePlans),
      localSongs: capArray(sanitized.localSongs) as Song[],
      localTemplates: capArray(sanitized.localTemplates) as Template[],
      localArrangements: arrangements,
      appSettings: sanitizeAppSettings(sanitized.appSettings),
    },
  }
}

export async function exportFullUserBackupPayload(params: {
  userId: string
  profile: Record<string, unknown> | null
  appSettings: Record<string, unknown>
}): Promise<ExportedUserBackup> {
  const uid = params.userId
  let favouriteFonts: string[] = []
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      favouriteFonts = JSON.parse(
        window.localStorage.getItem(`lc-fav-fonts:${uid}`) ||
          window.localStorage.getItem('lc-fav-fonts') ||
          '[]'
      ) as string[]
    }
  } catch {
    favouriteFonts = []
  }

  const [
    drafts,
    bibleNotes,
    bibleHighlights,
    bibleBookmarks,
    bibleHistory,
    biblePlans,
    bibleProgressPos,
    bibleCompletedCh,
    bibleSharePref,
    journalEntries,
    servicePlans,
    localSongs,
    localTemplates,
    localArrangements,
    customFonts,
    studioBackdrop,
  ] = await Promise.all([
    listStudioDrafts(uid),
    getBibleLocalKV<unknown[]>(`notes:${uid}`),
    getBibleLocalKV<Record<string, string>>(`highlights:${uid}`),
    getBibleLocalKV<string[]>(`bookmarks:${uid}`),
    getBibleLocalKV<unknown[]>(`history:${uid}`),
    getBibleLocalKV<string[]>(`plans:${uid}`),
    getBibleLocalKV<Record<string, unknown>>(`bible_progress:${uid}`),
    getBibleLocalKV<string[]>(`bible_completed:${uid}`),
    getBibleLocalKV<boolean>(`bible_share_pref:${uid}`),
    getBibleLocalKV<unknown[]>(`journal:${uid}`),
    getBibleLocalKV<unknown[]>(`service_plans:${uid}`),
    getBibleLocalKV<Song[]>(`lyricalchurch:${uid}:local_songs`),
    getBibleLocalKV<Template[]>(`lyricalchurch:${uid}:local_templates`),
    getBibleLocalKV<Record<string, string[]>>(`lyricalchurch:${uid}:local_arrangements`),
    getBibleLocalKV<unknown[]>(`lyricalchurch:${uid}:custom_fonts`),
    getBibleLocalKV<Record<string, unknown>>(`lyricalchurch:${uid}:studio_backdrop`),
  ])

  return {
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    accountId: uid,
    profile: params.profile,
    appSettings: sanitizeAppSettings(params.appSettings),
    presentationDrafts: drafts
      .map((entry) => entry.payload as PresentationDeck)
      .filter((deck): deck is PresentationDeck => Boolean(deck && typeof deck.id === 'string')),
    bibleNotes: bibleNotes ?? [],
    bibleHighlights: bibleHighlights ?? {},
    bibleBookmarks: bibleBookmarks ?? [],
    bibleReadingHistory: bibleHistory ?? [],
    bibleProgressCompleted: biblePlans ?? [],
    bibleProgressPosition: bibleProgressPos ?? null,
    bibleCompletedChapters: bibleCompletedCh ?? [],
    bibleSharePref: typeof bibleSharePref === 'boolean' ? bibleSharePref : null,
    customFonts: customFonts ?? [],
    favouriteFonts: Array.isArray(favouriteFonts) ? favouriteFonts : [],
    studioBackdrop: studioBackdrop ?? null,
    journalEntries: journalEntries ?? [],
    servicePlans: servicePlans ?? [],
    localSongs: localSongs ?? [],
    localTemplates: localTemplates ?? [],
    localArrangements: localArrangements ?? {},
  }
}

function mergeById<T extends { id?: string }>(existing: T[], incoming: T[]): T[] {
  const map = new Map<string, T>()
  for (const item of existing) {
    if (item && typeof item.id === 'string') map.set(item.id, item)
  }
  for (const item of incoming) {
    if (item && typeof item.id === 'string') map.set(item.id, item)
  }
  return Array.from(map.values())
}

export async function importUserBackupPayload(
  rawJson: string,
  userId: string
): Promise<{ ok: boolean; summary?: BackupImportSummary; error?: string }> {
  const parsed = parseAndSanitizeBackupPayload(rawJson)
  if (!parsed.ok || !parsed.data) {
    return { ok: false, error: parsed.error || 'Invalid backup file.' }
  }
  const d = parsed.data

  let syncCoord: {
    enqueueOperation: (op: {
      userId: string
      entityType:
        | 'presentation'
        | 'bible_note'
        | 'bible_highlight'
        | 'bible_bookmark'
        | 'journal_entry'
        | 'service_plan'
        | 'song'
        | 'template'
      recordId: string
      operationType: 'upsert'
      baseUpdatedAt: string | null
      payload: Record<string, unknown>
    }) => Promise<unknown>
  } | null = null
  try {
    const mod = await import('../services/syncEngine.ts')
    syncCoord = mod.appSyncCoordinator
  } catch {
    syncCoord = null
  }

  let decksImported = 0
  for (const deck of d.presentationDrafts ?? []) {
    if (!deck || typeof deck.id !== 'string' || !Array.isArray(deck.slides)) continue
    const scopedDeck: PresentationDeck = {
      ...deck,
      createdBy: userId,
      isPublic: false,
      publicationStatus: 'draft',
      remoteUpdatedAt: null,
      updatedAt: new Date().toISOString(),
    }
    const res = await saveStudioDraft(scopedDeck.id, scopedDeck, userId)
    if (res.ok) {
      decksImported += 1
      if (syncCoord) {
        await syncCoord.enqueueOperation({
          userId,
          entityType: 'presentation',
          recordId: scopedDeck.id,
          operationType: 'upsert',
          baseUpdatedAt: null,
          payload: scopedDeck as unknown as Record<string, unknown>,
        })
      }
    }
  }

  const existingNotes = (await getBibleLocalKV<Array<{ id?: string; refKey?: string; text?: string }>>(`notes:${userId}`)) ?? []
  const incomingNotes = (d.bibleNotes ?? []).filter(isPlainObject) as Array<{ id?: string; refKey?: string; text?: string }>
  if (incomingNotes.length > 0) {
    await setBibleLocalKV(`notes:${userId}`, mergeById(existingNotes, incomingNotes))
    if (syncCoord) {
      for (const n of incomingNotes) {
        if (typeof n.id === 'string' && typeof n.refKey === 'string' && typeof n.text === 'string') {
          const [bId, ch, vs] = n.refKey.split(':').map(Number)
          if (bId && ch) {
            await syncCoord.enqueueOperation({
              userId,
              entityType: 'bible_note',
              recordId: n.id,
              operationType: 'upsert',
              baseUpdatedAt: null,
              payload: {
                translationCode: 'KJV',
                bookId: bId,
                chapter: ch,
                verseStart: vs || 1,
                noteText: n.text,
              },
            })
          }
        }
      }
    }
  }

  const existingHl = (await getBibleLocalKV<Record<string, string>>(`highlights:${userId}`)) ?? {}
  const incomingHl = d.bibleHighlights ?? {}
  const hlCount = Object.keys(incomingHl).length
  if (hlCount > 0) {
    await setBibleLocalKV(`highlights:${userId}`, { ...existingHl, ...incomingHl })
    if (syncCoord) {
      for (const [refKey, color] of Object.entries(incomingHl)) {
        const parts = refKey.split(':')
        const bId = Number(parts[0])
        const ch = Number(parts[1])
        const v = Number(parts[2])
        if (bId && ch && v) {
          await syncCoord.enqueueOperation({
            userId,
            entityType: 'bible_highlight',
            recordId: refKey,
            operationType: 'upsert',
            baseUpdatedAt: null,
            payload: { translationCode: parts[3] || 'KJV', bookId: bId, chapter: ch, verse: v, color },
          })
        }
      }
    }
  }

  const existingBm = (await getBibleLocalKV<string[]>(`bookmarks:${userId}`)) ?? []
  const incomingBm = d.bibleBookmarks ?? []
  if (incomingBm.length > 0) {
    await setBibleLocalKV(`bookmarks:${userId}`, Array.from(new Set([...existingBm, ...incomingBm])))
    if (syncCoord) {
      for (const refKey of incomingBm) {
        const parts = refKey.split(':')
        const bId = Number(parts[0])
        const ch = Number(parts[1])
        const v = Number(parts[2])
        if (bId && ch && v) {
          await syncCoord.enqueueOperation({
            userId,
            entityType: 'bible_bookmark',
            recordId: refKey,
            operationType: 'upsert',
            baseUpdatedAt: null,
            payload: { translationCode: parts[3] || 'KJV', bookId: bId, chapter: ch, verse: v, label: '' },
          })
        }
      }
    }
  }

  const existingHistory = (await getBibleLocalKV<unknown[]>(`history:${userId}`)) ?? []
  if (Array.isArray(d.bibleReadingHistory) && d.bibleReadingHistory.length > 0) {
    await setBibleLocalKV(`history:${userId}`, [...d.bibleReadingHistory, ...existingHistory].slice(0, 30))
  }

  const existingPlans = (await getBibleLocalKV<string[]>(`plans:${userId}`)) ?? []
  if (Array.isArray(d.bibleProgressCompleted) && d.bibleProgressCompleted.length > 0) {
    await setBibleLocalKV(
      `plans:${userId}`,
      Array.from(new Set([...existingPlans, ...d.bibleProgressCompleted]))
    )
  }

  if (typeof d.bibleSharePref === 'boolean') {
    await setBibleLocalKV(`bible_share_pref:${userId}`, d.bibleSharePref)
  }

  if (d.bibleProgressPosition && isPlainObject(d.bibleProgressPosition)) {
    await setBibleLocalKV(`bible_progress:${userId}`, d.bibleProgressPosition)
  }

  if (Array.isArray(d.bibleCompletedChapters) && d.bibleCompletedChapters.length > 0) {
    const existingComp = (await getBibleLocalKV<string[]>(`bible_completed:${userId}`)) ?? []
    await setBibleLocalKV(
      `bible_completed:${userId}`,
      Array.from(new Set([...existingComp, ...d.bibleCompletedChapters]))
    )
  }

  let fontsImported = 0
  if (Array.isArray(d.customFonts) && d.customFonts.length > 0) {
    const validFonts = d.customFonts.filter(
      (f): f is { family: string; dataUrl: string } =>
        isPlainObject(f) && typeof f.family === 'string' && typeof f.dataUrl === 'string' && f.dataUrl.startsWith('data:')
    )
    if (validFonts.length > 0) {
      const existingFonts = (await getBibleLocalKV<Array<{ family: string; dataUrl: string }>>(`lyricalchurch:${userId}:custom_fonts`)) ?? []
      const mergedMap = new Map<string, { family: string; dataUrl: string }>()
      for (const f of [...existingFonts, ...validFonts]) {
        if (f?.family) mergedMap.set(f.family, f)
      }
      await setBibleLocalKV(`lyricalchurch:${userId}:custom_fonts`, Array.from(mergedMap.values()).slice(0, 12))
      fontsImported = validFonts.length
    }
  }

  if (Array.isArray(d.favouriteFonts) && d.favouriteFonts.length > 0) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const key = `lc-fav-fonts:${userId}`
        const existingFav = JSON.parse(window.localStorage.getItem(key) || '[]') as string[]
        window.localStorage.setItem(key, JSON.stringify(Array.from(new Set([...existingFav, ...d.favouriteFonts]))))
      }
    } catch {
      // Ignore storage error
    }
  }

  if (d.studioBackdrop && isPlainObject(d.studioBackdrop)) {
    await setBibleLocalKV(`lyricalchurch:${userId}:studio_backdrop`, d.studioBackdrop)
  }

  const existingJournal = (await getBibleLocalKV<Array<{ id?: string }>>(`journal:${userId}`)) ?? []
  const incomingJournal = (d.journalEntries ?? []).filter(isPlainObject) as Array<Record<string, unknown> & { id?: string }>
  if (incomingJournal.length > 0) {
    const normalizedJournal: Array<Record<string, unknown> & { id?: string }> = incomingJournal.map((j) => ({
      ...j,
      remoteUpdatedAt: null,
    }))
    await setBibleLocalKV(`journal:${userId}`, mergeById(existingJournal, normalizedJournal))
    if (syncCoord) {
      for (const j of normalizedJournal) {
        if (typeof j.id === 'string') {
          await syncCoord.enqueueOperation({
            userId,
            entityType: 'journal_entry',
            recordId: j.id,
            operationType: 'upsert',
            baseUpdatedAt: null,
            payload: {
              title: typeof j.title === 'string' ? j.title : 'Restored Entry',
              body: typeof j.body === 'string' ? j.body : '',
              entryType: typeof j.entryType === 'string' ? j.entryType : 'reflection',
              tags: Array.isArray(j.tags) ? j.tags : [],
              isPrivate: j.isPrivate !== false,
            },
          })
        }
      }
    }
  }

  const existingServicePlans = (await getBibleLocalKV<Array<{ id?: string }>>(`service_plans:${userId}`)) ?? []
  const incomingServicePlans = (d.servicePlans ?? []).filter(isPlainObject) as Array<Record<string, unknown> & { id?: string }>
  if (incomingServicePlans.length > 0) {
    const normalizedPlans: Array<Record<string, unknown> & { id?: string }> = incomingServicePlans.map((p) => ({
      ...p,
      remoteUpdatedAt: null,
    }))
    await setBibleLocalKV(`service_plans:${userId}`, mergeById(existingServicePlans, normalizedPlans))
    if (syncCoord) {
      for (const p of normalizedPlans) {
        if (typeof p.id === 'string') {
          await syncCoord.enqueueOperation({
            userId,
            entityType: 'service_plan',
            recordId: p.id,
            operationType: 'upsert',
            baseUpdatedAt: null,
            payload: {
              title: typeof p.title === 'string' ? p.title : 'Worship Service Plan',
              serviceDate: typeof p.serviceDate === 'string' ? p.serviceDate : null,
              occasion: typeof p.occasion === 'string' ? p.occasion : 'Sunday Worship',
              items: Array.isArray(p.items) ? p.items : [],
            },
          })
        }
      }
    }
  }

  const existingSongs = (await getBibleLocalKV<Song[]>(`lyricalchurch:${userId}:local_songs`)) ?? []
  const incomingSongs = (d.localSongs ?? []).map((s) => ({
    ...s,
    created_by: userId,
    is_public: false,
    moderation_status: 'unpublished' as const,
  }))
  if (incomingSongs.length > 0) {
    await setBibleLocalKV(`lyricalchurch:${userId}:local_songs`, mergeById(existingSongs, incomingSongs))
    if (syncCoord) {
      for (const s of incomingSongs) {
        if (typeof s.id === 'string' && /^[0-9a-f-]{36}$/i.test(s.id)) {
          await syncCoord.enqueueOperation({
            userId,
            entityType: 'song',
            recordId: s.id,
            operationType: 'upsert',
            baseUpdatedAt: null,
            payload: s as unknown as Record<string, unknown>,
          })
        }
      }
    }
  }

  const existingTpls = (await getBibleLocalKV<Template[]>(`lyricalchurch:${userId}:local_templates`)) ?? []
  const incomingTpls = (d.localTemplates ?? []).map((t) => ({ ...t, creator_id: userId, is_public: false }))
  if (incomingTpls.length > 0) {
    await setBibleLocalKV(`lyricalchurch:${userId}:local_templates`, mergeById(existingTpls, incomingTpls))
    if (syncCoord) {
      for (const t of incomingTpls) {
        if (typeof t.id === 'string' && /^[0-9a-f-]{36}$/i.test(t.id)) {
          await syncCoord.enqueueOperation({
            userId,
            entityType: 'template',
            recordId: t.id,
            operationType: 'upsert',
            baseUpdatedAt: null,
            payload: t as unknown as Record<string, unknown>,
          })
        }
      }
    }
  }

  const existingArr = (await getBibleLocalKV<Record<string, string[]>>(`lyricalchurch:${userId}:local_arrangements`)) ?? {}
  if (d.localArrangements && Object.keys(d.localArrangements).length > 0) {
    await setBibleLocalKV(`lyricalchurch:${userId}:local_arrangements`, { ...existingArr, ...d.localArrangements })
  }

  return {
    ok: true,
    summary: {
      decksImported,
      notesImported: incomingNotes.length,
      highlightsImported: hlCount,
      bookmarksImported: incomingBm.length,
      journalsImported: incomingJournal.length,
      plansImported: incomingServicePlans.length,
      songsImported: incomingSongs.length,
      templatesImported: incomingTpls.length,
      fontsImported,
    },
  }
}
