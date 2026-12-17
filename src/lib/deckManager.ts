import type { SyncOperationRecord } from '../services/localCache.ts'
import type { PresentationPublicationStatus } from '../types/database.ts'
import type { PresentationDeck } from '../types/studio.ts'

export type DeckSyncStatus = 'cloud_synced' | 'pending_sync' | 'conflict' | 'local_only'
export type DeckSortMode = 'updated_desc' | 'title_asc' | 'title_desc'

export interface PresentationProjectSummary {
  deck: PresentationDeck
  syncStatus: DeckSyncStatus
  syncError: string | null
  isPublic: boolean
  publicationStatus: PresentationPublicationStatus
}

export function buildDeckProjectSummaries(
  localDecks: PresentationDeck[],
  remoteDecks: PresentationDeck[],
  queueOps: SyncOperationRecord[],
  userId?: string | null
): PresentationProjectSummary[] {
  if (!userId) return []

  const opByDeckId = new Map<string, SyncOperationRecord>()
  for (const op of queueOps) {
    if (op.userId !== userId || op.entityType !== 'presentation') continue
    opByDeckId.set(op.recordId, op)
  }

  const byId = new Map<string, PresentationDeck>()
  for (const r of remoteDecks) {
    if (r?.id && (!r.createdBy || r.createdBy === userId)) {
      byId.set(r.id, r)
    }
  }
  for (const l of localDecks) {
    if (!l?.id) continue
    const pendingOp = opByDeckId.get(l.id)
    const remote = byId.get(l.id)
    if (!remote || pendingOp || (l.updatedAt || '') >= (remote.updatedAt || '')) {
      byId.set(l.id, l)
    }
  }

  const summaries: PresentationProjectSummary[] = []
  for (const deck of byId.values()) {
    const op = opByDeckId.get(deck.id)
    if (op?.operationType === 'delete') continue

    let syncStatus: DeckSyncStatus = 'local_only'
    if (op?.status === 'conflict') {
      syncStatus = 'conflict'
    } else if (op && (op.status === 'pending' || op.status === 'syncing' || op.status === 'failed')) {
      syncStatus = 'pending_sync'
    } else if (deck.remoteUpdatedAt) {
      syncStatus = 'cloud_synced'
    }

    const publicationStatus: PresentationPublicationStatus =
      deck.publicationStatus ?? (deck.isPublic ? 'published' : 'draft')

    summaries.push({
      deck,
      syncStatus,
      syncError: op?.errorMessage ?? null,
      isPublic: publicationStatus === 'published' && Boolean(deck.isPublic),
      publicationStatus,
    })
  }

  return summaries
}

export function filterAndSortDeckSummaries(
  items: PresentationProjectSummary[],
  query: string,
  sortMode: DeckSortMode
): PresentationProjectSummary[] {
  const q = query.trim().toLowerCase()
  const filtered = q
    ? items.filter((item) => item.deck.title.toLowerCase().includes(q))
    : [...items]

  if (sortMode === 'title_asc') {
    return filtered.sort((a, b) => a.deck.title.localeCompare(b.deck.title))
  }
  if (sortMode === 'title_desc') {
    return filtered.sort((a, b) => b.deck.title.localeCompare(a.deck.title))
  }
  return filtered.sort((a, b) => (b.deck.updatedAt || '').localeCompare(a.deck.updatedAt || ''))
}

export function createDuplicatedDeck(
  source: PresentationDeck,
  userId?: string | null
): PresentationDeck {
  const cloned = structuredClone(source)
  const cleanTitle = cloned.title?.trim() || 'Untitled Presentation'
  return {
    ...cloned,
    id: crypto.randomUUID(),
    title: `${cleanTitle} (Copy)`,
    isPublic: false,
    publicationStatus: 'draft',
    reviewNote: '',
    submittedAt: null,
    reviewedAt: null,
    publishedAt: null,
    createdBy: userId ?? null,
    remoteUpdatedAt: null,
    updatedAt: new Date().toISOString(),
    slides: cloned.slides.map((s) => ({
      ...s,
      id: crypto.randomUUID(),
      layers: s.layers.map((l) => ({
        ...l,
        id: crypto.randomUUID(),
      })),
    })),
  }
}

export function validateDeckRename(nextTitle: string): { ok: true; title: string } | { ok: false; error: string } {
  const trimmed = nextTitle.trim()
  if (!trimmed) {
    return { ok: false, error: 'Presentation title cannot be empty or whitespace.' }
  }
  if (trimmed.length > 140) {
    return { ok: false, error: 'Presentation title must be 140 characters or fewer.' }
  }
  return { ok: true, title: trimmed }
}

export function canToggleGlobalVisibility(params: {
  userId?: string | null
  isOnline: boolean
  isSuspended: boolean
  deckCreatedBy?: string | null
}): { allowed: false; reason: string } {
  if (!params.userId) {
    return { allowed: false, reason: 'Sign in required to manage presentation visibility.' }
  }
  if (params.isSuspended) {
    return { allowed: false, reason: 'Suspended accounts cannot change presentation visibility.' }
  }
  if (!params.isOnline) {
    return {
      allowed: false,
      reason: 'Offline saves remain private local drafts. Global visibility is unavailable.',
    }
  }
  if (params.deckCreatedBy && params.deckCreatedBy !== params.userId) {
    return {
      allowed: false,
      reason: 'Only the original presentation creator may request visibility changes.',
    }
  }
  return {
    allowed: false,
    reason:
      'Global presentation visibility requires creator submission and platform administrator approval (draft -> under_review -> published). Presentations stay private drafts until approved.',
  }
}

export function getPresentationPublicationStatus(deck: Pick<PresentationDeck, 'publicationStatus' | 'isPublic'>): PresentationPublicationStatus {
  if (deck.publicationStatus) return deck.publicationStatus
  return deck.isPublic ? 'published' : 'draft'
}

export function isPresentationContentLocked(params: {
  deck: Pick<PresentationDeck, 'publicationStatus' | 'isPublic' | 'createdBy'>
  userId?: string | null
}): { locked: boolean; reason: string | null } {
  const status = getPresentationPublicationStatus(params.deck)
  if (status === 'under_review') {
    return {
      locked: true,
      reason: 'Content is locked while awaiting administrator publication review. Withdraw submission to draft to make edits.',
    }
  }
  if (status === 'published') {
    return {
      locked: true,
      reason: 'Published presentation content is locked. Withdraw to draft to edit and resubmit.',
    }
  }
  if (status === 'rejected' && params.deck.createdBy && params.userId && params.deck.createdBy !== params.userId) {
    return {
      locked: true,
      reason: 'Rejected presentations can only be edited and resubmitted by the original creator.',
    }
  }
  return { locked: false, reason: null }
}

export type DeckLibraryFilter = 'all' | 'draft' | 'in_progress' | 'submitted' | PresentationPublicationStatus

export function matchesDeckLibraryFilter(
  status: PresentationPublicationStatus,
  filter: DeckLibraryFilter
): boolean {
  if (filter === 'all') return true
  if (filter === 'in_progress') return status === 'under_review' || status === 'rejected'
  if (filter === 'submitted') return status === 'published'
  return status === filter
}

export function canSubmitPresentationForReview(params: {
  deck: Pick<PresentationDeck, 'publicationStatus' | 'isPublic' | 'createdBy' | 'remoteUpdatedAt'>
  userId?: string | null
  isOnline: boolean
  isSuspended: boolean
  isDirty?: boolean
}): { allowed: boolean; reason: string | null } {
  if (!params.userId) return { allowed: false, reason: 'Sign in required.' }
  if (params.isSuspended) return { allowed: false, reason: 'Suspended accounts cannot submit presentations for review.' }
  if (!params.isOnline) return { allowed: false, reason: 'Submitting for review requires an internet connection.' }
  if (params.isDirty) return { allowed: false, reason: 'Save local changes before submitting for review.' }
  if (params.deck.createdBy && params.deck.createdBy !== params.userId) {
    return { allowed: false, reason: 'Only the original creator may submit this presentation for review.' }
  }
  const status = getPresentationPublicationStatus(params.deck)
  if (status !== 'draft' && status !== 'rejected') {
    return { allowed: false, reason: `Cannot submit from "${status}" status.` }
  }
  return { allowed: true, reason: null }
}

export function canWithdrawPresentation(params: {
  deck: Pick<PresentationDeck, 'publicationStatus' | 'isPublic' | 'createdBy'>
  userId?: string | null
  isOnline: boolean
  isSuspended: boolean
}): { allowed: boolean; reason: string | null } {
  if (!params.userId) return { allowed: false, reason: 'Sign in required.' }
  if (params.isSuspended) return { allowed: false, reason: 'Suspended accounts cannot change publication status.' }
  if (!params.isOnline) return { allowed: false, reason: 'Withdrawing a presentation requires an internet connection.' }
  if (params.deck.createdBy && params.deck.createdBy !== params.userId) {
    return { allowed: false, reason: 'Only the original creator may withdraw this presentation.' }
  }
  const status = getPresentationPublicationStatus(params.deck)
  if (status !== 'under_review' && status !== 'published' && status !== 'rejected') {
    return { allowed: false, reason: 'Presentation is already a private draft.' }
  }
  return { allowed: true, reason: null }
}
