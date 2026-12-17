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
}

const MAX_ITEMS_PER_COLLECTION = 1500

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
      journalEntries: capArray(sanitized.journalEntries),
      servicePlans: capArray(sanitized.servicePlans),
      localSongs: capArray(sanitized.localSongs) as Song[],
      localTemplates: capArray(sanitized.localTemplates) as Template[],
      localArrangements: arrangements,
      appSettings: isPlainObject(sanitized.appSettings) ? sanitized.appSettings : {},
    },
  }
}

export async function exportFullUserBackupPayload(params: {
  userId: string
  profile: Record<string, unknown> | null
  appSettings: Record<string, unknown>
}): Promise<ExportedUserBackup> {
  const uid = params.userId
  const [
    drafts,
    bibleNotes,
    bibleHighlights,
    bibleBookmarks,
    journalEntries,
    servicePlans,
    localSongs,
    localTemplates,
    localArrangements,
  ] = await Promise.all([
    listStudioDrafts(uid),
    getBibleLocalKV<unknown[]>(`notes:${uid}`),
    getBibleLocalKV<Record<string, string>>(`highlights:${uid}`),
    getBibleLocalKV<string[]>(`bookmarks:${uid}`),
    getBibleLocalKV<unknown[]>(`journal:${uid}`),
    getBibleLocalKV<unknown[]>(`service_plans:${uid}`),
    getBibleLocalKV<Song[]>(`lyricalchurch:${uid}:local_songs`),
    getBibleLocalKV<Template[]>(`lyricalchurch:${uid}:local_templates`),
    getBibleLocalKV<Record<string, string[]>>(`lyricalchurch:${uid}:local_arrangements`),
  ])

  return {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    accountId: uid,
    profile: params.profile,
    appSettings: params.appSettings,
    presentationDrafts: drafts
      .map((entry) => entry.payload as PresentationDeck)
      .filter((deck): deck is PresentationDeck => Boolean(deck && typeof deck.id === 'string')),
    bibleNotes: bibleNotes ?? [],
    bibleHighlights: bibleHighlights ?? {},
    bibleBookmarks: bibleBookmarks ?? [],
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
    if (res.ok) decksImported += 1
  }

  const existingNotes = (await getBibleLocalKV<Array<{ id?: string }>>(`notes:${userId}`)) ?? []
  const incomingNotes = (d.bibleNotes ?? []).filter(isPlainObject) as Array<{ id?: string }>
  if (incomingNotes.length > 0) {
    await setBibleLocalKV(`notes:${userId}`, mergeById(existingNotes, incomingNotes))
  }

  const existingHl = (await getBibleLocalKV<Record<string, string>>(`highlights:${userId}`)) ?? {}
  const incomingHl = d.bibleHighlights ?? {}
  const hlCount = Object.keys(incomingHl).length
  if (hlCount > 0) {
    await setBibleLocalKV(`highlights:${userId}`, { ...existingHl, ...incomingHl })
  }

  const existingBm = (await getBibleLocalKV<string[]>(`bookmarks:${userId}`)) ?? []
  const incomingBm = d.bibleBookmarks ?? []
  if (incomingBm.length > 0) {
    await setBibleLocalKV(`bookmarks:${userId}`, Array.from(new Set([...existingBm, ...incomingBm])))
  }

  const existingJournal = (await getBibleLocalKV<Array<{ id?: string }>>(`journal:${userId}`)) ?? []
  const incomingJournal = (d.journalEntries ?? []).filter(isPlainObject) as Array<{ id?: string }>
  if (incomingJournal.length > 0) {
    await setBibleLocalKV(`journal:${userId}`, mergeById(existingJournal, incomingJournal))
  }

  const existingPlans = (await getBibleLocalKV<Array<{ id?: string }>>(`service_plans:${userId}`)) ?? []
  const incomingPlans = (d.servicePlans ?? []).filter(isPlainObject) as Array<{ id?: string }>
  if (incomingPlans.length > 0) {
    await setBibleLocalKV(`service_plans:${userId}`, mergeById(existingPlans, incomingPlans))
  }

  const existingSongs = (await getBibleLocalKV<Song[]>(`lyricalchurch:${userId}:local_songs`)) ?? []
  const incomingSongs = (d.localSongs ?? []).map((s) => ({ ...s, created_by: userId }))
  if (incomingSongs.length > 0) {
    await setBibleLocalKV(`lyricalchurch:${userId}:local_songs`, mergeById(existingSongs, incomingSongs))
  }

  const existingTpls = (await getBibleLocalKV<Template[]>(`lyricalchurch:${userId}:local_templates`)) ?? []
  const incomingTpls = (d.localTemplates ?? []).map((t) => ({ ...t, creator_id: userId, is_public: false }))
  if (incomingTpls.length > 0) {
    await setBibleLocalKV(`lyricalchurch:${userId}:local_templates`, mergeById(existingTpls, incomingTpls))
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
      plansImported: incomingPlans.length,
      songsImported: incomingSongs.length,
      templatesImported: incomingTpls.length,
    },
  }
}
