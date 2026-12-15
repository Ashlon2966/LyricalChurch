import { supabase } from '../lib/supabase'
import type { PresentationDeck } from '../types/studio'
import { listStudioDrafts, loadStudioDraft, saveStudioDraft } from './localCache'

const ACTIVE_DECK_KEY = 'lyricalchurch-active-deck-id'

export function setActiveDeckId(id: string) {
  try {
    window.localStorage.setItem(ACTIVE_DECK_KEY, id)
  } catch {
    // ignore
  }
}

export function getActiveDeckId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_DECK_KEY)
  } catch {
    return null
  }
}

export async function persistDeck(deck: PresentationDeck, userId?: string | null): Promise<{ syncedToCloud: boolean }> {
  const updated: PresentationDeck = { ...deck, updatedAt: new Date().toISOString() }
  await saveStudioDraft(updated.id, updated)
  setActiveDeckId(updated.id)

  if (!supabase || !userId) {
    return { syncedToCloud: false }
  }

  try {
    const { error: presErr } = await supabase.from('presentations').upsert({
      id: updated.id,
      title: updated.title,
      aspect_ratio: updated.aspectRatio,
      canvas_width: updated.width,
      canvas_height: updated.height,
      dimension_unit: updated.unit,
      content_category: updated.contentCategory,
      workspace_id: updated.workspaceId ?? null,
      song_id: updated.songId ?? null,
      header_footer_config: updated.headerFooter,
      theme_config: { slidesSnapshot: updated.slides },
      created_by: userId,
      updated_by: userId,
    })

    if (presErr) return { syncedToCloud: false }
    return { syncedToCloud: true }
  } catch {
    return { syncedToCloud: false }
  }
}

export async function fetchDeckById(id: string): Promise<PresentationDeck | null> {
  const local = await loadStudioDraft<PresentationDeck>(id)
  if (local) return local

  if (!supabase) return null
  try {
    const { data } = await supabase.from('presentations').select('*').eq('id', id).maybeSingle()
    if (!data) return null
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
    }
    await saveStudioDraft(deck.id, deck)
    return deck
  } catch {
    return null
  }
}

export async function listAllDecks(): Promise<PresentationDeck[]> {
  const drafts = await listStudioDrafts()
  const localDecks = drafts
    .map((d) => d.payload as PresentationDeck)
    .filter((d) => Boolean(d?.id && Array.isArray(d?.slides)))
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))

  return localDecks
}
