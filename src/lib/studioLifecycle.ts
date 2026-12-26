import type { AspectRatioPreset } from '../types/database.ts'
import {
  createDefaultBackground,
  type ContentCategory,
  type PresentationDeck,
  type SlideBackground,
  type SlideLayer,
  type StudioSlide,
} from '../types/studio.ts'

export function createBlankSlide(
  label = 'Slide 1',
  backgroundOverrides?: Partial<SlideBackground>
): StudioSlide {
  return {
    id: crypto.randomUUID(),
    label,
    background: createDefaultBackground(backgroundOverrides),
    transition: { type: 'crossfade', durationMs: 450, delayMs: 0, easing: 'ease-in-out' },
    speakerNotes: '',
    durationSeconds: 8,
    layers: [],
  }
}

export interface BlankDeckOptions {
  id?: string
  title?: string
  contentCategory?: ContentCategory
  aspectRatio?: AspectRatioPreset
  width?: number
  height?: number
  unit?: 'px' | 'mm' | 'in'
  workspaceId?: string | null
  headerFooter?: PresentationDeck['headerFooter']
  background?: Partial<SlideBackground>
}

export function createBlankDeck(options: BlankDeckOptions = {}): PresentationDeck {
  return {
    id: options.id ?? crypto.randomUUID(),
    title: options.title?.trim() || 'Untitled Presentation',
    contentCategory: options.contentCategory ?? 'worship_lyrics',
    aspectRatio: options.aspectRatio ?? '16:9',
    width: options.width ?? 1920,
    height: options.height ?? 1080,
    unit: options.unit ?? 'px',
    workspaceId: options.workspaceId ?? null,
    isPublic: false,
    headerFooter: options.headerFooter ?? {
      churchName: '',
      eventName: '',
      locationText: '',
      dateText: '',
      showHeader: false,
      showFooter: false,
    },
    slides: [createBlankSlide('Slide 1', options.background)],
    updatedAt: new Date().toISOString(),
  }
}

/**
 * Produces a deterministic canonical string for comparing editable presentation content,
 * ignoring volatile persistence timestamps (`updatedAt`, `remoteUpdatedAt`).
 */
export function serializeDeckForDirtyCheck(deck: PresentationDeck): string {
  return JSON.stringify({
    id: deck.id,
    title: deck.title,
    contentCategory: deck.contentCategory,
    aspectRatio: deck.aspectRatio,
    width: deck.width,
    height: deck.height,
    unit: deck.unit,
    workspaceId: deck.workspaceId ?? null,
    songId: deck.songId ?? null,
    isPublic: Boolean(deck.isPublic),
    headerFooter: {
      churchName: deck.headerFooter?.churchName ?? '',
      eventName: deck.headerFooter?.eventName ?? '',
      dateText: deck.headerFooter?.dateText ?? '',
      locationText: deck.headerFooter?.locationText ?? '',
      showHeader: Boolean(deck.headerFooter?.showHeader),
      showFooter: Boolean(deck.headerFooter?.showFooter),
    },
    slides: deck.slides,
  })
}

export interface StudioSessionState {
  hydrating: boolean
  hydrationEpoch: number
  activeUserId: string | null
  deck: PresentationDeck
  savedSnapshot: PresentationDeck
  savedDigest: string
  isDirty: boolean
  activeSlideIdx: number
  selectedLayerId: string | null
  undoStack: PresentationDeck[]
  redoStack: PresentationDeck[]
}

export function createInitialStudioSession(
  initialDeck: PresentationDeck = createBlankDeck(),
  hydrating = true
): StudioSessionState {
  const snapshot = structuredClone(initialDeck)
  return {
    hydrating,
    hydrationEpoch: 0,
    activeUserId: null,
    deck: snapshot,
    savedSnapshot: structuredClone(snapshot),
    savedDigest: serializeDeckForDirtyCheck(snapshot),
    isDirty: false,
    activeSlideIdx: 0,
    selectedLayerId: null,
    undoStack: [],
    redoStack: [],
  }
}

export function beginStudioHydration(
  state: StudioSessionState,
  userId: string | null
): StudioSessionState {
  return {
    ...state,
    hydrating: true,
    hydrationEpoch: state.hydrationEpoch + 1,
    activeUserId: userId,
    isDirty: false,
    undoStack: [],
    redoStack: [],
  }
}

export function finishStudioHydration(
  state: StudioSessionState,
  epoch: number,
  loadedDeck: PresentationDeck,
  options: { markSaved?: boolean } = {}
): StudioSessionState {
  if (epoch !== state.hydrationEpoch) return state
  const normalized = structuredClone(loadedDeck)
  const digest = serializeDeckForDirtyCheck(normalized)
  return {
    ...state,
    hydrating: false,
    deck: normalized,
    savedSnapshot: structuredClone(normalized),
    savedDigest: digest,
    isDirty: options.markSaved === false,
    activeSlideIdx: 0,
    selectedLayerId: null,
    undoStack: [],
    redoStack: [],
  }
}

export function clampSlideAndSelection(
  deck: PresentationDeck,
  desiredSlideIdx: number,
  desiredLayerId: string | null
): { activeSlideIdx: number; selectedLayerId: string | null } {
  if (deck.slides.length === 0) {
    return { activeSlideIdx: 0, selectedLayerId: null }
  }
  const activeSlideIdx = Math.max(0, Math.min(desiredSlideIdx, deck.slides.length - 1))
  const slide = deck.slides[activeSlideIdx]
  const hasLayer = desiredLayerId ? slide.layers.some((l) => l.id === desiredLayerId) : false
  return {
    activeSlideIdx,
    selectedLayerId: hasLayer ? desiredLayerId : null,
  }
}

export function applyStudioEdit(
  state: StudioSessionState,
  updater: (prev: PresentationDeck) => PresentationDeck,
  options: {
    pushUndo?: boolean
    nextSlideIdx?: number
    nextSelectedLayerId?: string | null
  } = {}
): StudioSessionState {
  if (state.hydrating) return state
  const prev = state.deck
  const next = updater(prev)
  const nextDigest = serializeDeckForDirtyCheck(next)
  const prevDigest = serializeDeckForDirtyCheck(prev)
  const changed = nextDigest !== prevDigest

  const nextSlide =
    options.nextSlideIdx !== undefined ? options.nextSlideIdx : state.activeSlideIdx
  const nextLayer =
    options.nextSelectedLayerId !== undefined ? options.nextSelectedLayerId : state.selectedLayerId
  const clamped = clampSlideAndSelection(next, nextSlide, nextLayer)

  const pushUndo = (options.pushUndo ?? true) && changed
  return {
    ...state,
    deck: next,
    isDirty: nextDigest !== state.savedDigest,
    activeSlideIdx: clamped.activeSlideIdx,
    selectedLayerId: clamped.selectedLayerId,
    undoStack: pushUndo ? [...state.undoStack.slice(-24), prev] : state.undoStack,
    redoStack: pushUndo ? [] : state.redoStack,
  }
}

export function pushStudioUndoCheckpoint(state: StudioSessionState): StudioSessionState {
  if (state.hydrating) return state
  return {
    ...state,
    undoStack: [...state.undoStack.slice(-24), structuredClone(state.deck)],
    redoStack: [],
  }
}

export function undoStudioEdit(state: StudioSessionState): StudioSessionState {
  if (state.hydrating || state.undoStack.length === 0) return state
  const prevDeck = state.undoStack[state.undoStack.length - 1]
  const clamped = clampSlideAndSelection(prevDeck, state.activeSlideIdx, state.selectedLayerId)
  return {
    ...state,
    deck: prevDeck,
    isDirty: serializeDeckForDirtyCheck(prevDeck) !== state.savedDigest,
    activeSlideIdx: clamped.activeSlideIdx,
    selectedLayerId: clamped.selectedLayerId,
    undoStack: state.undoStack.slice(0, -1),
    redoStack: [...state.redoStack.slice(-24), state.deck],
  }
}

export function redoStudioEdit(state: StudioSessionState): StudioSessionState {
  if (state.hydrating || state.redoStack.length === 0) return state
  const nextDeck = state.redoStack[state.redoStack.length - 1]
  const clamped = clampSlideAndSelection(nextDeck, state.activeSlideIdx, state.selectedLayerId)
  return {
    ...state,
    deck: nextDeck,
    isDirty: serializeDeckForDirtyCheck(nextDeck) !== state.savedDigest,
    activeSlideIdx: clamped.activeSlideIdx,
    selectedLayerId: clamped.selectedLayerId,
    undoStack: [...state.undoStack.slice(-24), state.deck],
    redoStack: state.redoStack.slice(0, -1),
  }
}

export function markStudioSaved(
  state: StudioSessionState,
  persistedDeck: PresentationDeck,
  savedContentDigest: string
): StudioSessionState {
  // Never let a delayed save from an old presentation overwrite a newly opened one
  if (state.deck.id !== persistedDeck.id) return state

  const nextSavedSnapshot = structuredClone(persistedDeck)
  const liveDigest = serializeDeckForDirtyCheck(state.deck)
  const stillDirty = !state.hydrating && liveDigest !== savedContentDigest

  return {
    ...state,
    deck: stillDirty
      ? {
          ...state.deck,
          updatedAt: persistedDeck.updatedAt,
          remoteUpdatedAt: persistedDeck.remoteUpdatedAt ?? state.deck.remoteUpdatedAt,
        }
      : structuredClone(persistedDeck),
    savedSnapshot: nextSavedSnapshot,
    savedDigest: savedContentDigest,
    isDirty: stillDirty,
  }
}

export function discardStudioChanges(state: StudioSessionState): StudioSessionState {
  if (state.hydrating) return state
  const restored = structuredClone(state.savedSnapshot)
  const clamped = clampSlideAndSelection(restored, state.activeSlideIdx, null)
  return {
    ...state,
    deck: restored,
    savedDigest: serializeDeckForDirtyCheck(restored),
    isDirty: false,
    activeSlideIdx: clamped.activeSlideIdx,
    selectedLayerId: null,
    undoStack: [],
    redoStack: [],
  }
}

export function removeLayerFromSlide(slide: StudioSlide, layerId: string): StudioSlide {
  return {
    ...slide,
    layers: slide.layers.filter((l: SlideLayer) => l.id !== layerId),
  }
}

interface EventElementLike {
  tagName?: string
  isContentEditable?: boolean
  contentEditable?: string
  getAttribute?: (name: string) => string | null
  closest?: (selector: string) => unknown
}

function isEditableElement(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  const el = node as EventElementLike
  const tag = el.tagName?.toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') {
    return true
  }
  if (el.isContentEditable) return true
  const ce = el.getAttribute?.('contenteditable') ?? el.contentEditable
  if (ce === 'true' || ce === '' || ce === 'plaintext-only') return true
  if (typeof el.closest === 'function') {
    if (el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]')) {
      return true
    }
  }
  return false
}

export function shouldHandleStudioShortcut(
  target: EventTarget | null | undefined,
  activeElement?: EventTarget | null
): boolean {
  if (isEditableElement(target) || isEditableElement(activeElement)) {
    return false
  }
  return true
}

export type StudioKeyAction =
  | 'save'
  | 'undo'
  | 'redo'
  | 'delete_layer'
  | 'escape'
  | 'nudge_up'
  | 'nudge_down'
  | 'nudge_left'
  | 'nudge_right'
  | 'none'

export function resolveStudioKeyAction(
  event: {
    key: string
    ctrlKey?: boolean
    metaKey?: boolean
    shiftKey?: boolean
    altKey?: boolean
    target?: EventTarget | null
  },
  context: {
    hasOpenModal: boolean
    selectedLayerId: string | null
    activeElement?: EventTarget | null
  }
): StudioKeyAction {
  if (event.altKey) return 'none'

  if (event.key === 'Escape') {
    if (context.hasOpenModal || context.selectedLayerId) {
      return 'escape'
    }
    return 'none'
  }

  if (!shouldHandleStudioShortcut(event.target, context.activeElement)) {
    return 'none'
  }

  if (context.hasOpenModal) {
    return 'none'
  }

  const mod = Boolean(event.ctrlKey || event.metaKey)
  const lowerKey = event.key.toLowerCase()

  if (mod && !event.shiftKey && lowerKey === 's') {
    return 'save'
  }

  if (mod && !event.shiftKey && lowerKey === 'z') {
    return 'undo'
  }
  if (mod && ((event.shiftKey && lowerKey === 'z') || (!event.shiftKey && lowerKey === 'y'))) {
    return 'redo'
  }

  if (!mod && !event.shiftKey && (event.key === 'Delete' || event.key === 'Backspace')) {
    return context.selectedLayerId ? 'delete_layer' : 'none'
  }

  if (!mod && context.selectedLayerId) {
    if (event.key === 'ArrowUp') return 'nudge_up'
    if (event.key === 'ArrowDown') return 'nudge_down'
    if (event.key === 'ArrowLeft') return 'nudge_left'
    if (event.key === 'ArrowRight') return 'nudge_right'
  }

  return 'none'
}
