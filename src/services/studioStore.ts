import {
  buildDeckProjectSummaries,
  createDuplicatedDeck,
  validateDeckRename,
  type PresentationProjectSummary,
} from '../lib/deckManager.ts'
import { supabase, getSupabaseErrorMessage } from '../lib/supabase.ts'
import type { PresentationReviewHistoryItem } from '../types/database.ts'
import type { PresentationDeck } from '../types/studio.ts'
import {
  deleteStudioDraft,
  getBibleLocalKV,
  getSyncQueueForUser,
  listStudioDrafts,
  loadStudioDraft,
  saveStudioDraft,
  setBibleLocalKV,
  type LocalCacheWriteResult,
} from './localCache.ts'
import { appSyncCoordinator } from './syncEngine.ts'

export interface LocalStudioVersionSnapshot {
  id: string
  deckId: string
  userId: string
  label: string
  createdAt: string
  deck: PresentationDeck
}

export interface StudioSaveResult {
  ok: boolean
  savedLocally: boolean
  syncedToCloud: boolean
  queued: boolean
  conflict: boolean
  error?: string
  savedDeck?: PresentationDeck
}

function activeDeckKey(userId: string) {
  return `lyricalchurch-active-deck-id:${userId}`
}

function localSnapshotsKey(userId: string, deckId: string) {
  return `lyricalchurch:${userId}:studio_versions:${deckId}`
}

export function setActiveDeckId(id: string, userId?: string | null) {
  if (!userId) return
  try {
    window.localStorage.setItem(activeDeckKey(userId), id)
  } catch {
    // ignore
  }
}

export function getActiveDeckId(userId?: string | null): string | null {
  if (!userId) return null
  try {
    return window.localStorage.getItem(activeDeckKey(userId))
  } catch {
    return null
  }
}

export interface SaveDeckExplicitDeps {
  saveDraft?: (id: string, payload: PresentationDeck, userId: string) => Promise<LocalCacheWriteResult>
  loadDraft?: (id: string, userId: string) => Promise<PresentationDeck | null>
  setActiveId?: (id: string, userId: string) => void
  enqueueSync?: typeof appSyncCoordinator.enqueueOperation
}

export async function saveDeckExplicit(
  deck: PresentationDeck,
  userId?: string | null,
  deps: SaveDeckExplicitDeps = {}
): Promise<StudioSaveResult> {
  if (!userId) {
    return {
      ok: false,
      savedLocally: false,
      syncedToCloud: false,
      queued: false,
      conflict: false,
      error: 'Authentication required to save presentations.',
    }
  }

  const loadDraft = deps.loadDraft ?? loadStudioDraft<PresentationDeck>
  const saveDraft = deps.saveDraft ?? saveStudioDraft
  const setActiveId = deps.setActiveId ?? setActiveDeckId
  const enqueueSync = deps.enqueueSync ?? ((input) => appSyncCoordinator.enqueueOperation(input))

  const existingCached = await loadDraft(deck.id, userId)
  const baseUpdatedAt = deck.remoteUpdatedAt ?? existingCached?.remoteUpdatedAt ?? null
  const updated: PresentationDeck = {
    ...structuredClone(deck),
    updatedAt: new Date().toISOString(),
    remoteUpdatedAt: baseUpdatedAt,
  }

  const localWrite = await saveDraft(updated.id, updated, userId)
  if (!localWrite.ok) {
    return {
      ok: false,
      savedLocally: false,
      syncedToCloud: false,
      queued: false,
      conflict: false,
      error: localWrite.error || 'Could not save presentation locally.',
    }
  }

  setActiveId(updated.id, userId)

  const res = await enqueueSync({
    userId,
    entityType: 'presentation',
    recordId: updated.id,
    operationType: 'upsert',
    baseUpdatedAt,
    payload: {
      title: updated.title,
      aspectRatio: updated.aspectRatio,
      width: updated.width,
      height: updated.height,
      unit: updated.unit,
      contentCategory: updated.contentCategory,
      workspaceId: updated.workspaceId ?? null,
      songId: updated.songId ?? null,
      headerFooter: updated.headerFooter,
      slides: updated.slides,
    },
  })

  return {
    ok: true,
    savedLocally: true,
    syncedToCloud: res.syncedImmediately,
    queued: Boolean(res.op),
    conflict: res.conflict,
    error: res.op?.errorMessage || undefined,
    savedDeck: updated,
  }
}

export async function persistDeck(
  deck: PresentationDeck,
  userId?: string | null
): Promise<{ syncedToCloud: boolean; queued?: boolean; conflict?: boolean; savedLocally?: boolean; error?: string }> {
  if (!userId) {
    return { syncedToCloud: false }
  }
  const result = await saveDeckExplicit(deck, userId)
  return {
    syncedToCloud: result.syncedToCloud,
    queued: result.queued,
    conflict: result.conflict,
    savedLocally: result.savedLocally,
    error: result.error,
  }
}

export interface SnapshotStoreResult {
  ok: boolean
  snapshots: LocalStudioVersionSnapshot[]
  error?: string
}

export async function loadLocalDeckSnapshotsResult(
  deckId: string,
  userId?: string | null,
  readKV: typeof getBibleLocalKV = getBibleLocalKV
): Promise<SnapshotStoreResult> {
  if (!userId || !deckId) {
    return { ok: false, snapshots: [], error: 'Authentication required to access local snapshots.' }
  }
  try {
    const items = await readKV<LocalStudioVersionSnapshot[]>(localSnapshotsKey(userId, deckId))
    if (!Array.isArray(items)) return { ok: true, snapshots: [] }
    return {
      ok: true,
      snapshots: items.filter((item) => item.userId === userId && item.deckId === deckId),
    }
  } catch (err) {
    return {
      ok: false,
      snapshots: [],
      error: err instanceof Error ? err.message : 'Failed to load local snapshots.',
    }
  }
}

export async function loadLocalDeckSnapshots(
  deckId: string,
  userId?: string | null
): Promise<LocalStudioVersionSnapshot[]> {
  const res = await loadLocalDeckSnapshotsResult(deckId, userId)
  return res.snapshots
}

export async function saveLocalDeckSnapshotResult(
  deck: PresentationDeck,
  userId?: string | null,
  label?: string,
  deps: {
    readKV?: typeof getBibleLocalKV
    writeKV?: typeof setBibleLocalKV
  } = {}
): Promise<SnapshotStoreResult> {
  if (!userId || !deck.id) {
    return {
      ok: false,
      snapshots: [],
      error: 'Sign in required to save local recovery snapshots.',
    }
  }
  const readKV = deps.readKV ?? getBibleLocalKV
  const writeKV = deps.writeKV ?? setBibleLocalKV

  const existingRes = await loadLocalDeckSnapshotsResult(deck.id, userId, readKV)
  const existing = existingRes.snapshots
  const snapshot: LocalStudioVersionSnapshot = {
    id: crypto.randomUUID(),
    deckId: deck.id,
    userId,
    label: label?.trim() || `Snapshot ${existing.length + 1} (${deck.slides.length} slides)`,
    createdAt: new Date().toISOString(),
    deck: structuredClone(deck),
  }
  const next = [snapshot, ...existing].slice(0, 12)
  const writeRes = await writeKV(localSnapshotsKey(userId, deck.id), next)
  if (!writeRes.ok) {
    return {
      ok: false,
      snapshots: existing,
      error: writeRes.error || 'Could not write local recovery snapshot to browser storage.',
    }
  }
  return { ok: true, snapshots: next }
}

export async function saveLocalDeckSnapshot(
  deck: PresentationDeck,
  userId?: string | null,
  label?: string
): Promise<LocalStudioVersionSnapshot[]> {
  const res = await saveLocalDeckSnapshotResult(deck, userId, label)
  return res.snapshots
}

function mapSupabaseRowToDeck(data: Record<string, unknown>): PresentationDeck {
  const snapshot = (data.theme_config as { slidesSnapshot?: PresentationDeck['slides'] } | null)?.slidesSnapshot
  const pubStatus =
    typeof data.publication_status === 'string' &&
    ['draft', 'under_review', 'published', 'rejected'].includes(data.publication_status)
      ? (data.publication_status as PresentationDeck['publicationStatus'])
      : data.is_public
        ? 'published'
        : 'draft'
  return {
    id: data.id as string,
    title: (data.title as string) || 'Untitled Presentation',
    contentCategory: (data.content_category as PresentationDeck['contentCategory']) || 'worship_lyrics',
    aspectRatio: (data.aspect_ratio as PresentationDeck['aspectRatio']) || '16:9',
    width: (data.canvas_width as number) || 1920,
    height: (data.canvas_height as number) || 1080,
    unit: (data.dimension_unit as PresentationDeck['unit']) || 'px',
    workspaceId: (data.workspace_id as string | null) ?? null,
    songId: (data.song_id as string | null) ?? null,
    isPublic: pubStatus === 'published' && Boolean(data.is_public),
    publicationStatus: pubStatus,
    reviewNote: typeof data.review_note === 'string' ? data.review_note : '',
    submittedAt: (data.submitted_at as string | null) ?? null,
    reviewedAt: (data.reviewed_at as string | null) ?? null,
    publishedAt: (data.published_at as string | null) ?? null,
    createdBy: (data.created_by as string | null) ?? null,
    headerFooter: (data.header_footer_config as PresentationDeck['headerFooter']) || {},
    slides: snapshot ?? [],
    updatedAt: (data.updated_at as string) || new Date().toISOString(),
    remoteUpdatedAt: (data.updated_at as string) || null,
  }
}

export async function fetchDeckById(id: string, userId?: string | null): Promise<PresentationDeck | null> {
  // Never read private local IndexedDB drafts unless authenticated as that user
  const local = userId ? await loadStudioDraft<PresentationDeck>(id, userId) : null
  if (local && userId) {
    const queue = await getSyncQueueForUser(userId)
    const hasPendingOrConflict = queue.some(
      (op) => op.entityType === 'presentation' && op.recordId === id
    )
    if (hasPendingOrConflict || !supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return local
    }
  }

  if (!supabase) return local
  try {
    // Enforced by Supabase RLS: unauthenticated requests only return is_public = TRUE presentations
    const { data } = await supabase.from('presentations').select('*').eq('id', id).maybeSingle()
    if (!data) return local
    const deck = mapSupabaseRowToDeck(data as Record<string, unknown>)
    if (userId) {
      await saveStudioDraft(deck.id, deck, userId)
    }
    return deck
  } catch {
    return local
  }
}

export async function listAllDecks(userId?: string | null): Promise<PresentationDeck[]> {
  if (!userId) return []
  const drafts = await listStudioDrafts(userId)
  return drafts
    .map((d) => d.payload as PresentationDeck)
    .filter((d) => Boolean(d?.id && Array.isArray(d?.slides)))
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
}

export async function listDeckProjectsUnified(
  userId?: string | null
): Promise<PresentationProjectSummary[]> {
  if (!userId) return []
  const [localDecks, queueOps] = await Promise.all([
    listAllDecks(userId),
    getSyncQueueForUser(userId),
  ])

  let remoteDecks: PresentationDeck[] = []
  if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const { data, error } = await supabase
        .from('presentations')
        .select('*')
        .eq('created_by', userId)
        .order('updated_at', { ascending: false })
        .limit(100)
      if (!error && Array.isArray(data)) {
        remoteDecks = (data as Array<Record<string, unknown>>).map(mapSupabaseRowToDeck)
      }
    } catch {
      // Offline / network fallback cleanly to local drafts
    }
  }

  return buildDeckProjectSummaries(localDecks, remoteDecks, queueOps, userId)
}

export async function duplicateDeckExplicit(
  source: PresentationDeck,
  userId?: string | null
): Promise<StudioSaveResult> {
  if (!userId) {
    return {
      ok: false,
      savedLocally: false,
      syncedToCloud: false,
      queued: false,
      conflict: false,
      error: 'Authentication required to duplicate presentations.',
    }
  }
  const duplicated = createDuplicatedDeck(source, userId)
  return saveDeckExplicit(duplicated, userId)
}

export async function renameDeckExplicit(
  target: PresentationDeck,
  nextTitle: string,
  userId?: string | null
): Promise<StudioSaveResult> {
  const validated = validateDeckRename(nextTitle)
  if (!validated.ok) {
    return {
      ok: false,
      savedLocally: false,
      syncedToCloud: false,
      queued: false,
      conflict: false,
      error: validated.error,
    }
  }
  return saveDeckExplicit({ ...structuredClone(target), title: validated.title }, userId)
}

export async function deleteDeckExplicit(
  target: PresentationDeck,
  userId?: string | null,
  deps: {
    deleteDraft?: (id: string, userId: string) => Promise<LocalCacheWriteResult>
    enqueueDelete?: typeof appSyncCoordinator.enqueueOperation
  } = {}
): Promise<{ ok: boolean; deletedLocally: boolean; syncedToCloud: boolean; error?: string }> {
  if (!userId) {
    return {
      ok: false,
      deletedLocally: false,
      syncedToCloud: false,
      error: 'Authentication required to delete presentations.',
    }
  }

  const removeDraft = deps.deleteDraft ?? deleteStudioDraft
  const enqueueDel = deps.enqueueDelete ?? ((input) => appSyncCoordinator.enqueueOperation(input))

  const localRes = await removeDraft(target.id, userId)
  if (!localRes.ok) {
    return {
      ok: false,
      deletedLocally: false,
      syncedToCloud: false,
      error: localRes.error || 'Could not delete local presentation.',
    }
  }

  if (getActiveDeckId(userId) === target.id) {
    try {
      window.localStorage.removeItem(activeDeckKey(userId))
    } catch {
      // ignore
    }
  }

  const existingQueue = await getSyncQueueForUser(userId)
  const hadCloudOrQueued = Boolean(
    target.remoteUpdatedAt ||
      existingQueue.some((op) => op.entityType === 'presentation' && op.recordId === target.id)
  )

  const res = hadCloudOrQueued
    ? await enqueueDel({
        userId,
        entityType: 'presentation',
        recordId: target.id,
        operationType: 'delete',
        baseUpdatedAt: target.remoteUpdatedAt ?? null,
        payload: {},
      })
    : { op: null, syncedImmediately: false, conflict: false }

  return {
    ok: true,
    deletedLocally: true,
    syncedToCloud: res.syncedImmediately,
    error: res.op?.errorMessage || undefined,
  }
}

export async function submitPresentationForReview(
  deck: PresentationDeck,
  userId?: string | null
): Promise<{ ok: boolean; updatedDeck?: PresentationDeck; error?: string }> {
  if (!userId) return { ok: false, error: 'Authentication required.' }
  if (!supabase) return { ok: false, error: 'Supabase not configured.' }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Submitting a presentation for review requires an internet connection.' }
  }

  let baseDeck = structuredClone(deck)
  if (!baseDeck.remoteUpdatedAt) {
    const syncRes = await saveDeckExplicit(baseDeck, userId)
    if (!syncRes.ok || !syncRes.syncedToCloud || !syncRes.savedDeck) {
      return {
        ok: false,
        error: syncRes.error || 'Could not sync this presentation to the cloud before submitting for review.',
      }
    }
    baseDeck = structuredClone(syncRes.savedDeck)
  }

  const { error } = await supabase.rpc('submit_presentation_for_review', {
    p_presentation_id: baseDeck.id,
  })
  if (error) return { ok: false, error: getSupabaseErrorMessage(error) }

  const updatedDeck: PresentationDeck = {
    ...baseDeck,
    publicationStatus: 'under_review',
    isPublic: false,
    submittedAt: new Date().toISOString(),
    reviewNote: '',
  }
  await saveStudioDraft(updatedDeck.id, updatedDeck, userId)
  return { ok: true, updatedDeck }
}

export async function withdrawPresentationPublication(
  deck: PresentationDeck,
  userId?: string | null
): Promise<{ ok: boolean; updatedDeck?: PresentationDeck; error?: string }> {
  if (!userId) return { ok: false, error: 'Authentication required.' }
  if (!supabase) return { ok: false, error: 'Supabase not configured.' }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Withdrawing a presentation requires an internet connection.' }
  }

  const { error } = await supabase.rpc('withdraw_presentation_publication', {
    p_presentation_id: deck.id,
  })
  if (error) return { ok: false, error: getSupabaseErrorMessage(error) }

  const updatedDeck: PresentationDeck = {
    ...structuredClone(deck),
    publicationStatus: 'draft',
    isPublic: false,
    submittedAt: null,
    publishedAt: null,
    reviewedAt: null,
    reviewNote: '',
  }
  await saveStudioDraft(updatedDeck.id, updatedDeck, userId)
  return { ok: true, updatedDeck }
}

export async function fetchPresentationReviewHistory(
  presentationId: string
): Promise<PresentationReviewHistoryItem[]> {
  if (!supabase || !presentationId) return []
  const { data, error } = await supabase
    .from('presentation_review_history')
    .select('*')
    .eq('presentation_id', presentationId)
    .order('created_at', { ascending: false })
  if (error || !data) return []
  return data as PresentationReviewHistoryItem[]
}
