import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  applyStudioEdit,
  beginStudioHydration,
  createBlankDeck,
  createBlankSlide,
  createInitialStudioSession,
  discardStudioChanges,
  finishStudioHydration,
  markStudioSaved,
  pushStudioUndoCheckpoint,
  redoStudioEdit,
  removeLayerFromSlide,
  resolveStudioKeyAction,
  serializeDeckForDirtyCheck,
  shouldHandleStudioShortcut,
  undoStudioEdit,
} from '../src/lib/studioLifecycle.ts'
import {
  computeHistoryPopDelta,
  executeGuardedTransition,
  resolveNavigationAttempt,
  type NavigationGuardEntry,
} from '../src/lib/navigationGuard.ts'
import {
  fetchDeckById,
  getActiveDeckId,
  loadLocalDeckSnapshots,
  loadLocalDeckSnapshotsResult,
  saveDeckExplicit,
  saveLocalDeckSnapshot,
  saveLocalDeckSnapshotResult,
} from '../src/services/studioStore.ts'
import { createDefaultTextStyle, type PresentationDeck, type SlideLayer } from '../src/types/studio.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

function makeTextLayer(id = 'layer-1', content = 'Amazing Grace'): SlideLayer {
  return {
    id,
    type: 'text',
    name: 'Lyric Layer',
    zIndex: 2,
    x: 100,
    y: 200,
    width: 1000,
    height: 300,
    rotation: 0,
    locked: false,
    visible: true,
    content,
    textStyle: createDefaultTextStyle(),
    animation: { type: 'fade-in', phase: 'entry', startMs: 0, durationMs: 400, delayMs: 0, easing: 'ease-out', order: 1 },
  }
}

test('Phase B1 (1): Genuine blank presentation contains no unwanted sample/demo content', () => {
  const slide = createBlankSlide()
  assert.equal(slide.layers.length, 0)
  assert.equal(slide.speakerNotes, '')

  const deck = createBlankDeck()
  assert.equal(deck.title, 'Untitled Presentation')
  assert.equal(deck.slides.length, 1)
  assert.equal(deck.slides[0].layers.length, 0)
  const serialized = JSON.stringify(deck)
  assert.doesNotMatch(serialized, /Sunday Worship|Holy, Holy, Holy|Praise the Lord|Revelation 4:8/i)
})

test('Phase B1 (2-3): Hydration does not mark dirty, rejects stale epochs, and no unconditional mount autosave exists', () => {
  let state = createInitialStudioSession(createBlankDeck(), true)
  assert.equal(state.hydrating, true)
  assert.equal(state.isDirty, false)

  // Edits attempted while hydrating must be ignored
  state = applyStudioEdit(state, (d) => ({ ...d, title: 'Premature Edit' }))
  assert.equal(state.deck.title, 'Untitled Presentation')
  assert.equal(state.isDirty, false)

  // Begin hydration for existing presentation
  state = beginStudioHydration(state, 'user-1')
  const epoch1 = state.hydrationEpoch
  const existingDeck: PresentationDeck = {
    ...createBlankDeck({ id: 'deck-existing', title: 'Existing Easter Deck' }),
    slides: [{ ...createBlankSlide('Verse 1'), layers: [makeTextLayer('l1', 'He is risen!')] }],
  }

  // Older stale epoch result must be ignored
  state = finishStudioHydration(state, epoch1 - 1, createBlankDeck({ title: 'Stale Deck' }))
  assert.equal(state.hydrating, true)

  // Valid epoch finishes cleanly with isDirty = false and preserves existing content
  state = finishStudioHydration(state, epoch1, existingDeck)
  assert.equal(state.hydrating, false)
  assert.equal(state.isDirty, false)
  assert.equal(state.deck.id, 'deck-existing')
  assert.equal(state.deck.slides[0].layers[0].content, 'He is risen!')

  // Verify PresentationStudioPage does not run an unconditional mount/debounce autosave useEffect
  const studioSrc = readFileSync(path.join(root, 'src/pages/PresentationStudioPage.tsx'), 'utf8')
  assert.doesNotMatch(studioSrc, /Auto-save with debounce/)
  assert.match(studioSrc, /handleSaveChanges/)
  assert.match(studioSrc, /handleConfirmDiscard/)
})

test('Phase B1 (4): Actual edits mark dirty, volatile timestamp differences do not, and Undo/Redo track edits accurately', () => {
  const base = createBlankDeck({ id: 'deck-1', title: 'Service Deck' })
  let state = finishStudioHydration(
    beginStudioHydration(createInitialStudioSession(base, true), 'user-1'),
    1,
    base
  )
  assert.equal(state.isDirty, false)

  // Volatile updatedAt timestamp update alone does not change canonical dirty digest
  const copyNewTs: PresentationDeck = { ...base, updatedAt: '2099-01-01T00:00:00.000Z' }
  assert.equal(serializeDeckForDirtyCheck(copyNewTs), state.savedDigest)

  // Real edit marks dirty and records undo stack
  state = applyStudioEdit(state, (d) => ({ ...d, title: 'Edited Service Deck' }))
  assert.equal(state.isDirty, true)
  assert.equal(state.undoStack.length, 1)

  // Drag checkpoint pushes 1 entry while pointermove edits skip extra entries
  state = pushStudioUndoCheckpoint(state)
  state = applyStudioEdit(
    state,
    (d) => ({
      ...d,
      slides: d.slides.map((s, idx) => (idx === 0 ? { ...s, layers: [makeTextLayer('l-drag', 'Dragged')] } : s)),
    }),
    { pushUndo: false }
  )
  assert.equal(state.undoStack.length, 2)

  // Undo restores previous edit; second undo restores clean baseline & clears dirty
  state = undoStudioEdit(state)
  assert.equal(state.deck.slides[0].layers.length, 0)
  assert.equal(state.isDirty, true)
  state = undoStudioEdit(state)
  assert.equal(state.deck.title, 'Service Deck')
  assert.equal(state.isDirty, false)

  // Redo re-applies edit and sets dirty again
  state = redoStudioEdit(state)
  assert.equal(state.deck.title, 'Edited Service Deck')
  assert.equal(state.isDirty, true)
})

test('Phase B1 (5): Save success clears dirty state unless newer edits happened mid-save, and failure preserves dirty state', async () => {
  const initial = createBlankDeck({ id: 'deck-save-1', title: 'Initial Title' })
  let state = finishStudioHydration(
    beginStudioHydration(createInitialStudioSession(initial, true), 'user-1'),
    1,
    initial
  )
  state = applyStudioEdit(state, (d) => ({ ...d, title: 'Updated Title' }))
  assert.equal(state.isDirty, true)

  // Unauthenticated save fails and never claims local or cloud success
  const unauthRes = await saveDeckExplicit(state.deck, null)
  assert.equal(unauthRes.ok, false)
  assert.equal(unauthRes.savedLocally, false)
  assert.equal(unauthRes.syncedToCloud, false)

  // Local IndexedDB/quota failure returns error and keeps isDirty = true
  const quotaFailRes = await saveDeckExplicit(state.deck, 'user-1', {
    loadDraft: async () => null,
    saveDraft: async () => ({ ok: false, error: 'QuotaExceededError: storage full' }),
    setActiveId: () => {},
  })
  assert.equal(quotaFailRes.ok, false)
  assert.equal(quotaFailRes.savedLocally, false)
  assert.match(quotaFailRes.error || '', /QuotaExceededError/)
  assert.equal(state.isDirty, true)

  // Offline local save succeeds locally and reports queued cloud sync honestly
  const snapshotBeforeSave = structuredClone(state.deck)
  const digestBeforeSave = serializeDeckForDirtyCheck(snapshotBeforeSave)
  const offlineRes = await saveDeckExplicit(snapshotBeforeSave, 'user-1', {
    loadDraft: async () => null,
    saveDraft: async () => ({ ok: true }),
    setActiveId: () => {},
    enqueueSync: async () => ({ op: null, conflict: false, syncedImmediately: false }),
  })
  assert.equal(offlineRes.ok, true)
  assert.equal(offlineRes.savedLocally, true)
  assert.equal(offlineRes.syncedToCloud, false)
  assert.ok(offlineRes.savedDeck)

  // Simulate another edit occurring DURING the async save
  state = applyStudioEdit(state, (d) => ({ ...d, title: 'Even Newer Rapid Edit' }))
  state = markStudioSaved(state, offlineRes.savedDeck!, digestBeforeSave)
  assert.equal(state.isDirty, true)
  assert.equal(state.savedSnapshot.title, 'Updated Title')

  // Save the latest edit and verify dirty clears cleanly
  const finalDigest = serializeDeckForDirtyCheck(state.deck)
  const cloudRes = await saveDeckExplicit(state.deck, 'user-1', {
    loadDraft: async () => null,
    saveDraft: async () => ({ ok: true }),
    setActiveId: () => {},
    enqueueSync: async () => ({ op: null, conflict: false, syncedImmediately: true }),
  })
  state = markStudioSaved(state, cloudRes.savedDeck!, finalDigest)
  assert.equal(state.isDirty, false)
  assert.equal(state.deck.title, 'Even Newer Rapid Edit')
})

test('Phase B1 (6-7): Discard restores exact last saved state and switching protects against delayed stale saves', () => {
  const deckA = createBlankDeck({ id: 'deck-a', title: 'Deck A Saved' })
  let state = finishStudioHydration(
    beginStudioHydration(createInitialStudioSession(deckA, true), 'user-1'),
    1,
    deckA
  )

  state = applyStudioEdit(state, (d) => ({
    ...d,
    title: 'Deck A Unsaved Draft',
    slides: [...d.slides, createBlankSlide('Extra Unsaved Slide')],
  }))
  assert.equal(state.isDirty, true)
  assert.equal(state.deck.slides.length, 2)

  // Discard restores last saved state without deleting deck A
  state = discardStudioChanges(state)
  assert.equal(state.isDirty, false)
  assert.equal(state.deck.id, 'deck-a')
  assert.equal(state.deck.title, 'Deck A Saved')
  assert.equal(state.deck.slides.length, 1)

  // Switch to Deck B, then ensure delayed markStudioSaved for Deck A cannot overwrite Deck B
  const deckB = createBlankDeck({ id: 'deck-b', title: 'Deck B' })
  state = beginStudioHydration(state, 'user-1')
  state = finishStudioHydration(state, state.hydrationEpoch, deckB)
  const staleSaveForA = { ...deckA, title: 'Stale Save From A' }
  state = markStudioSaved(state, staleSaveForA, serializeDeckForDirtyCheck(staleSaveForA))
  assert.equal(state.deck.id, 'deck-b')
  assert.equal(state.deck.title, 'Deck B')
  assert.equal(state.savedSnapshot.id, 'deck-b')
})

test('Phase B1 (8-9): Keyboard Delete/Backspace, Ctrl+S/Z/Y, Escape work on canvas and skip inputs/textareas/contentEditable', () => {
  // Delete and Backspace delete selected layer when canvas focused
  assert.equal(
    resolveStudioKeyAction({ key: 'Delete', target: { tagName: 'DIV' } as unknown as EventTarget }, {
      hasOpenModal: false,
      selectedLayerId: 'layer-1',
    }),
    'delete_layer'
  )
  assert.equal(
    resolveStudioKeyAction({ key: 'Backspace', target: { tagName: 'DIV' } as unknown as EventTarget }, {
      hasOpenModal: false,
      selectedLayerId: 'layer-1',
    }),
    'delete_layer'
  )

  // No deletion when nothing is selected
  assert.equal(
    resolveStudioKeyAction({ key: 'Delete', target: { tagName: 'DIV' } as unknown as EventTarget }, {
      hasOpenModal: false,
      selectedLayerId: null,
    }),
    'none'
  )

  // Ctrl+S, Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y, Escape
  assert.equal(
    resolveStudioKeyAction({ key: 's', ctrlKey: true, target: { tagName: 'DIV' } as unknown as EventTarget }, {
      hasOpenModal: false,
      selectedLayerId: null,
    }),
    'save'
  )
  assert.equal(
    resolveStudioKeyAction({ key: 'z', ctrlKey: true, target: { tagName: 'DIV' } as unknown as EventTarget }, {
      hasOpenModal: false,
      selectedLayerId: null,
    }),
    'undo'
  )
  assert.equal(
    resolveStudioKeyAction(
      { key: 'Z', ctrlKey: true, shiftKey: true, target: { tagName: 'DIV' } as unknown as EventTarget },
      { hasOpenModal: false, selectedLayerId: null }
    ),
    'redo'
  )
  assert.equal(
    resolveStudioKeyAction({ key: 'y', ctrlKey: true, target: { tagName: 'DIV' } as unknown as EventTarget }, {
      hasOpenModal: false,
      selectedLayerId: null,
    }),
    'redo'
  )
  assert.equal(
    resolveStudioKeyAction({ key: 'Escape', target: { tagName: 'DIV' } as unknown as EventTarget }, {
      hasOpenModal: false,
      selectedLayerId: 'layer-1',
    }),
    'escape'
  )

  // Exclusions for INPUT, TEXTAREA, SELECT, and contentEditable
  assert.equal(shouldHandleStudioShortcut({ tagName: 'INPUT' } as unknown as EventTarget), false)
  assert.equal(shouldHandleStudioShortcut({ tagName: 'TEXTAREA' } as unknown as EventTarget), false)
  assert.equal(shouldHandleStudioShortcut({ tagName: 'SELECT' } as unknown as EventTarget), false)
  assert.equal(
    shouldHandleStudioShortcut({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget),
    false
  )
  assert.equal(
    resolveStudioKeyAction({ key: 'Backspace', target: { tagName: 'TEXTAREA' } as unknown as EventTarget }, {
      hasOpenModal: false,
      selectedLayerId: 'layer-1',
    }),
    'none'
  )
  assert.equal(
    resolveStudioKeyAction({ key: 'Delete', target: { tagName: 'INPUT' } as unknown as EventTarget }, {
      hasOpenModal: false,
      selectedLayerId: 'layer-1',
    }),
    'none'
  )

  // Removing layer deletes only targeted layer cleanly
  const slideWithTwo = {
    ...createBlankSlide('Slide 1'),
    layers: [makeTextLayer('layer-a', 'First'), makeTextLayer('layer-b', 'Second')],
  }
  const afterRemove = removeLayerFromSlide(slideWithTwo, 'layer-a')
  assert.deepEqual(afterRemove.layers.map((l) => l.id), ['layer-b'])
})

test('Phase B1 (10): Account isolation prevents guest/cross-user snapshot & draft reads', async () => {
  assert.equal(getActiveDeckId(null), null)
  assert.equal(await fetchDeckById('deck-1', null), null)
  assert.deepEqual(await loadLocalDeckSnapshots('deck-1', null), [])
  assert.deepEqual(await saveLocalDeckSnapshot(createBlankDeck({ id: 'deck-1' }), null), [])
})

test('Phase B1.1 (11-15): Internal navigation guard handles Save & Leave, failure stay, Discard & Leave, Cancel, and Back/Forward delta', async () => {
  let dirty = true
  let discarded = false
  let navigated = false

  const guard: NavigationGuardEntry = {
    id: 'studio-guard-1',
    isDirty: () => dirty,
    onSave: async () => {
      dirty = false
      return true
    },
    onDiscard: () => {
      discarded = true
      dirty = false
    },
  }

  // Blocks leaving Studio when dirty
  assert.deepEqual(resolveNavigationAttempt(guard, '/studio?deck=d1', '/songs'), {
    allowed: false,
    reason: 'unsaved_changes',
  })
  // Allows same-URL click without redundant block
  assert.deepEqual(resolveNavigationAttempt(guard, '/studio?deck=d1', '/studio?deck=d1'), {
    allowed: true,
  })

  // Cancel keeps user in Studio without saving, discarding, or navigating
  const cancelRes = await executeGuardedTransition(guard, 'cancel', () => {
    navigated = true
  })
  assert.equal(cancelRes.completed, false)
  assert.equal(cancelRes.stayed, true)
  assert.equal(cancelRes.error, null)
  assert.equal(navigated, false)
  assert.equal(dirty, true)

  // Save failure keeps user in Studio with dirty state preserved
  const failingGuard: NavigationGuardEntry = {
    ...guard,
    onSave: async () => false,
  }
  const failRes = await executeGuardedTransition(failingGuard, 'save_and_leave', () => {
    navigated = true
  })
  assert.equal(failRes.completed, false)
  assert.equal(failRes.stayed, true)
  assert.ok(failRes.error)
  assert.equal(navigated, false)
  assert.equal(dirty, true)

  // Save throwing exception also stays safely in Studio
  const throwGuard: NavigationGuardEntry = {
    ...guard,
    onSave: async () => {
      throw new Error('QuotaExceededError')
    },
  }
  const throwRes = await executeGuardedTransition(throwGuard, 'save_and_leave', () => {
    navigated = true
  })
  assert.equal(throwRes.completed, false)
  assert.equal(throwRes.stayed, true)
  assert.match(throwRes.error || '', /QuotaExceededError/)
  assert.equal(navigated, false)

  // Save & Leave succeeds and runs proceed
  const saveLeaveRes = await executeGuardedTransition(guard, 'save_and_leave', () => {
    navigated = true
  })
  assert.equal(saveLeaveRes.completed, true)
  assert.equal(saveLeaveRes.stayed, false)
  assert.equal(navigated, true)
  assert.equal(dirty, false)
  assert.deepEqual(resolveNavigationAttempt(guard, '/studio?deck=d1', '/songs'), { allowed: true })

  // Discard & Leave restores state and navigates
  dirty = true
  discarded = false
  navigated = false
  const discardLeaveRes = await executeGuardedTransition(guard, 'discard_and_leave', () => {
    navigated = true
  })
  assert.equal(discardLeaveRes.completed, true)
  assert.equal(discarded, true)
  assert.equal(dirty, false)
  assert.equal(navigated, true)

  // Browser Back / Forward index delta calculation
  assert.equal(computeHistoryPopDelta(3, 2), -1)
  assert.equal(computeHistoryPopDelta(2, 3), 1)
  assert.equal(computeHistoryPopDelta(null, null), -1)
})

test('Phase B1.1 (16-18): Snapshot error surfacing, 12-cap enforcement, restore -> discard fidelity, modal Ctrl+S block, and wiring checks', async () => {
  const savedDeck = createBlankDeck({ id: 'deck-snap-1', title: 'Saved Original' })
  let state = finishStudioHydration(
    beginStudioHydration(createInitialStudioSession(savedDeck, true), 'user-1'),
    1,
    savedDeck
  )

  // Snapshot write error surfaces cleanly without mutating existing snapshots
  const memoryKV = new Map<string, unknown>()
  const firstOk = await saveLocalDeckSnapshotResult(savedDeck, 'user-1', 'Checkpoint 1', {
    readKV: async <T,>(k: string) => (memoryKV.get(k) as T) ?? null,
    writeKV: async (k: string, v: unknown) => {
      memoryKV.set(k, v)
      return { ok: true }
    },
  })
  assert.equal(firstOk.ok, true)
  assert.equal(firstOk.snapshots.length, 1)

  const quotaErr = await saveLocalDeckSnapshotResult(savedDeck, 'user-1', 'Checkpoint 2', {
    readKV: async <T,>(k: string) => (memoryKV.get(k) as T) ?? null,
    writeKV: async () => ({ ok: false, error: 'IndexedDB quota exceeded' }),
  })
  assert.equal(quotaErr.ok, false)
  assert.match(quotaErr.error || '', /quota exceeded/i)
  assert.equal(quotaErr.snapshots.length, 1)

  // Enforce 12-snapshot limit & user isolation
  for (let i = 2; i <= 15; i += 1) {
    const res = await saveLocalDeckSnapshotResult(
      { ...savedDeck, title: `Snap ${i}` },
      'user-1',
      `Snap ${i}`,
      {
        readKV: async <T,>(k: string) => (memoryKV.get(k) as T) ?? null,
        writeKV: async (k: string, v: unknown) => {
          memoryKV.set(k, v)
          return { ok: true }
        },
      }
    )
    assert.equal(res.ok, true)
    assert.ok(res.snapshots.length <= 12)
  }
  const user2Snaps = await loadLocalDeckSnapshotsResult('deck-snap-1', 'user-2', async <T,>(k: string) => (memoryKV.get(k) as T) ?? null)
  assert.equal(user2Snaps.ok, true)
  assert.equal(user2Snaps.snapshots.length, 0)

  // Restoring a snapshot marks dirty, and Discard still returns to the last SAVED deck
  state = applyStudioEdit(state, () => ({ ...savedDeck, title: 'Snapshot Historical Title' }))
  assert.equal(state.isDirty, true)
  state = discardStudioChanges(state)
  assert.equal(state.isDirty, false)
  assert.equal(state.deck.title, 'Saved Original')

  // Modal open blocks Ctrl+S underneath
  assert.equal(
    resolveStudioKeyAction({ key: 's', ctrlKey: true, target: { tagName: 'DIV' } as unknown as EventTarget }, {
      hasOpenModal: true,
      selectedLayerId: null,
    }),
    'none'
  )

  // Verify App, AppShell, NavigationGuardContext, SlideStageCanvas, and PresentationStudioPage wiring
  const appSrc = readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
  const shellSrc = readFileSync(path.join(root, 'src/components/layout/AppShell.tsx'), 'utf8')
  const navCtxSrc = readFileSync(path.join(root, 'src/contexts/NavigationGuardContext.tsx'), 'utf8')
  const canvasSrc = readFileSync(path.join(root, 'src/components/studio/SlideStageCanvas.tsx'), 'utf8')
  const studioSrc = readFileSync(path.join(root, 'src/pages/PresentationStudioPage.tsx'), 'utf8')

  assert.match(appSrc, /NavigationGuardProvider/)
  assert.match(shellSrc, /GuardedNavLink/)
  assert.match(shellSrc, /GuardedLink/)
  assert.match(shellSrc, /requestNavigation/)
  assert.match(navCtxSrc, /addEventListener\('popstate'.*capture:\s*true/)
  assert.match(navCtxSrc, /removeEventListener\('popstate'.*capture:\s*true/)
  assert.match(canvasSrc, /interactionCheckpointSentRef/)
  assert.match(studioSrc, /useRegisterNavigationGuard/)
  assert.match(studioSrc, /handleOpenStage/)
  assert.match(studioSrc, /snapshotError/)
})
