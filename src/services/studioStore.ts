import { supabase } from '../lib/supabase.ts'
import type { PresentationDeck } from '../types/studio.ts'
import { getSyncQueueForUser, listStudioDrafts, loadStudioDraft, saveStudioDraft } from './localCache.ts'
import { appSyncCoordinator } from './syncEngine.ts'

function activeDeckKey(userId: string) {
  return `lyricalchurch-active-deck-id:${userId}`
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

export async function persistDeck(
  deck: PresentationDeck,
  userId?: string | null
): Promise<{ syncedToCloud: boolean; queued?: boolean; conflict?: boolean }> {
  if (!userId) {
    return { syncedToCloud: false }
  }
  const existingCached = await loadStudioDraft<PresentationDeck>(deck.id, userId)
  const baseUpdatedAt = deck.remoteUpdatedAt ?? existingCached?.remoteUpdatedAt ?? null
  const updated: PresentationDeck = {
    ...deck,
    updatedAt: new Date().toISOString(),
    remoteUpdatedAt: baseUpdatedAt,
  }
  await saveStudioDraft(updated.id, updated, userId)
  setActiveDeckId(updated.id, userId)

  const res = await appSyncCoordinator.enqueueOperation({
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
    syncedToCloud: res.syncedImmediately,
    queued: Boolean(res.op),
    conflict: res.conflict,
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
    const snapshot = (data.theme_config as { slidesSnapshot?: PresentationDeck['slides'] } | null)?.slidesSnapshot
    const deck: PresentationDeck = {
      id: data.id as string,
      title: (data.title as string) || 'Untitled Presentation',
      contentCategory: (data.content_category as PresentationDeck['contentCategory']) || 'worship_lyrics',
      aspectRatio: (data.aspect_ratio as PresentationDeck['aspectRatio']) || '16:9',
      width: (data.canvas_width as number) || 1920,
      height: (data.canvas_height as number) || 1080,
      unit: (data.dimension_unit as PresentationDeck['unit']) || 'px',
      workspaceId: (data.workspace_id as string | null) ?? null,
      songId: (data.song_id as string | null) ?? null,
      headerFooter: (data.header_footer_config as PresentationDeck['headerFooter']) || {},
      slides: snapshot ?? [],
      updatedAt: (data.updated_at as string) || new Date().toISOString(),
      remoteUpdatedAt: (data.updated_at as string) || null,
    }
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
