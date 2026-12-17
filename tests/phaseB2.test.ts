import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { SEED_TEMPLATES } from '../src/data/seedSongs.ts'
import {
  buildDeckProjectSummaries,
  canToggleGlobalVisibility,
  createDuplicatedDeck,
  filterAndSortDeckSummaries,
  validateDeckRename,
} from '../src/lib/deckManager.ts'
import {
  applyStudioEdit,
  beginStudioHydration,
  createBlankDeck,
  createBlankSlide,
  createInitialStudioSession,
  discardStudioChanges,
  finishStudioHydration,
  undoStudioEdit,
} from '../src/lib/studioLifecycle.ts'
import {
  applyTemplateToDeck,
  deckHasMeaningfulContent,
  templateToPreviewDeck,
} from '../src/lib/templateLibrary.ts'
import type { SyncOperationRecord } from '../src/services/localCache.ts'
import {
  deleteDeckExplicit,
  duplicateDeckExplicit,
  listDeckProjectsUnified,
  renameDeckExplicit,
} from '../src/services/studioStore.ts'
import { createDefaultTextStyle, type PresentationDeck, type SlideLayer } from '../src/types/studio.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

function makeLayer(id: string, text: string): SlideLayer {
  return {
    id,
    type: 'text',
    name: 'Lyric',
    zIndex: 2,
    x: 100,
    y: 200,
    width: 1000,
    height: 300,
    rotation: 0,
    locked: false,
    visible: true,
    content: text,
    textStyle: createDefaultTextStyle(),
    animation: { type: 'fade-in', phase: 'entry', startMs: 0, durationMs: 400, delayMs: 0, easing: 'ease-out', order: 1 },
  }
}

test('Phase B2 (1-3): Presentation duplication creates unique IDs, preserves original, and rename rejects whitespace', async () => {
  const original: PresentationDeck = {
    ...createBlankDeck({ id: 'deck-orig-1', title: 'Sunday Evening' }),
    isPublic: true,
    createdBy: 'user-a',
    remoteUpdatedAt: '2026-06-01T12:00:00.000Z',
    slides: [{ ...createBlankSlide('Verse 1'), layers: [makeLayer('layer-orig-1', 'Blessed Assurance')] }],
  }

  const copy = createDuplicatedDeck(original, 'user-a')
  assert.notEqual(copy.id, original.id)
  assert.equal(copy.title, 'Sunday Evening (Copy)')
  assert.equal(copy.isPublic, false)
  assert.equal(copy.remoteUpdatedAt, null)
  assert.notEqual(copy.slides[0].id, original.slides[0].id)
  assert.notEqual(copy.slides[0].layers[0].id, original.slides[0].layers[0].id)

  // Mutating copy never mutates original
  copy.slides[0].layers[0].content = 'Modified Copy Only'
  assert.equal(original.slides[0].layers[0].content, 'Blessed Assurance')

  // Whitespace rename fails validation cleanly without persisting
  assert.equal(validateDeckRename('   ').ok, false)
  const badRename = await renameDeckExplicit(original, '   ', 'user-a')
  assert.equal(badRename.ok, false)
  assert.match(badRename.error || '', /empty|whitespace/i)

  const okValidation = validateDeckRename('  Easter Morning  ')
  assert.equal(okValidation.ok, true)
  if (okValidation.ok) assert.equal(okValidation.title, 'Easter Morning')
})

test('Phase B2 (4-6): User-scoped isolation, delete scoping, search & sort, and offline status fidelity', async () => {
  assert.deepEqual(await listDeckProjectsUnified(null), [])
  assert.equal((await duplicateDeckExplicit(createBlankDeck(), null)).ok, false)

  const deletedIds: string[] = []
  const delRes = await deleteDeckExplicit(
    { ...createBlankDeck({ id: 'deck-del-1' }), remoteUpdatedAt: null },
    'user-a',
    {
      deleteDraft: async (id, uid) => {
        deletedIds.push(`${uid}:${id}`)
        return { ok: true }
      },
      enqueueDelete: async () => ({ op: null, syncedImmediately: false, conflict: false }),
    }
  )
  assert.equal(delRes.ok, true)
  assert.equal(delRes.deletedLocally, true)
  assert.deepEqual(deletedIds, ['user-a:deck-del-1'])

  const localDecks: PresentationDeck[] = [
    createBlankDeck({ id: 'd-local', title: 'Beta Chorus' }),
    { ...createBlankDeck({ id: 'd-synced', title: 'Alpha Hymn' }), remoteUpdatedAt: '2026-05-02T10:00:00.000Z', updatedAt: '2026-05-02T10:00:00.000Z' },
    { ...createBlankDeck({ id: 'd-pending', title: 'Gamma Prayer' }), remoteUpdatedAt: '2026-05-01T10:00:00.000Z', updatedAt: '2026-05-03T10:00:00.000Z' },
  ]
  const remoteOtherUser: PresentationDeck = {
    ...createBlankDeck({ id: 'd-other', title: 'Other User Private' }),
    createdBy: 'user-b',
  }
  const queue: SyncOperationRecord[] = [
    {
      operationId: 'op-pending',
      userId: 'user-a',
      entityType: 'presentation',
      recordId: 'd-pending',
      operationType: 'upsert',
      payload: {},
      baseUpdatedAt: '2026-05-01T10:00:00.000Z',
      localUpdatedAt: '2026-05-03T10:00:00.000Z',
      createdAt: '2026-05-03T10:00:00.000Z',
      lastAttemptedAt: null,
      nextRetryAt: null,
      retryCount: 0,
      status: 'pending',
      errorMessage: null,
    },
  ]

  const summaries = buildDeckProjectSummaries(localDecks, [remoteOtherUser], queue, 'user-a')
  assert.equal(summaries.some((s) => s.deck.id === 'd-other'), false)
  assert.equal(summaries.find((s) => s.deck.id === 'd-local')?.syncStatus, 'local_only')
  assert.equal(summaries.find((s) => s.deck.id === 'd-synced')?.syncStatus, 'cloud_synced')
  assert.equal(summaries.find((s) => s.deck.id === 'd-pending')?.syncStatus, 'pending_sync')

  // Search and sorting
  assert.deepEqual(
    filterAndSortDeckSummaries(summaries, '', 'title_asc').map((s) => s.deck.title),
    ['Alpha Hymn', 'Beta Chorus', 'Gamma Prayer']
  )
  assert.deepEqual(
    filterAndSortDeckSummaries(summaries, '', 'title_desc').map((s) => s.deck.title),
    ['Gamma Prayer', 'Beta Chorus', 'Alpha Hymn']
  )
  assert.deepEqual(
    filterAndSortDeckSummaries(summaries, 'hymn', 'updated_desc').map((s) => s.deck.title),
    ['Alpha Hymn']
  )
})

test('Phase B2 (7-10): Template preview, curated catalog, cancel safety, apply onto intended deck, and undo/discard recovery', () => {
  assert.ok(SEED_TEMPLATES.length >= 8)
  const tpl = SEED_TEMPLATES.find((t) => t.id === 'tpl-scripture-parchment')!
  assert.ok(tpl)

  const originalDeck: PresentationDeck = {
    ...createBlankDeck({ id: 'deck-active-1', title: 'My Sunday Deck' }),
    isPublic: false,
    slides: [{ ...createBlankSlide('Existing'), layers: [makeLayer('l-keep', 'Original Text Line')] }],
  }
  let state = finishStudioHydration(
    beginStudioHydration(createInitialStudioSession(originalDeck, true), 'user-a'),
    1,
    originalDeck
  )

  // Generating preview leaves active deck completely untouched
  const preview = templateToPreviewDeck(tpl)
  assert.equal(preview.slides.length, 2)
  assert.equal(state.deck.id, 'deck-active-1')
  assert.equal(state.deck.slides[0].layers[0].content, 'Original Text Line')
  assert.equal(state.isDirty, false)

  // Confirm content warning triggers on meaningful deck
  assert.equal(deckHasMeaningfulContent(state.deck), true)
  assert.equal(deckHasMeaningfulContent(createBlankDeck()), false)

  // Applying template updates only target deck while preserving identity and Undo capability
  state = applyStudioEdit(state, (prev) => applyTemplateToDeck(prev, tpl), {
    pushUndo: true,
    nextSlideIdx: 0,
    nextSelectedLayerId: null,
  })
  assert.equal(state.deck.id, 'deck-active-1')
  assert.equal(state.deck.title, 'My Sunday Deck')
  assert.equal(state.isDirty, true)
  assert.equal(state.deck.slides.length, 2)
  assert.match(state.deck.slides[0].layers[0].content, /shepherd/i)

  // Undo restores exact prior slides and layers cleanly
  state = undoStudioEdit(state)
  assert.equal(state.deck.slides.length, 1)
  assert.equal(state.deck.slides[0].layers[0].content, 'Original Text Line')
  assert.equal(state.isDirty, false)

  // Apply again and test Discard restores saved state
  state = applyStudioEdit(state, (prev) => applyTemplateToDeck(prev, tpl))
  assert.equal(state.isDirty, true)
  state = discardStudioChanges(state)
  assert.equal(state.isDirty, false)
  assert.equal(state.deck.slides[0].layers[0].content, 'Original Text Line')
})

test('Phase B2 (11-13): Global visibility permission checks block offline, suspended, unauthenticated, and non-creators', () => {
  assert.equal(canToggleGlobalVisibility({ userId: null, isOnline: true, isSuspended: false }).allowed, false)
  assert.equal(canToggleGlobalVisibility({ userId: 'u1', isOnline: false, isSuspended: false }).allowed, false)
  assert.equal(canToggleGlobalVisibility({ userId: 'u1', isOnline: true, isSuspended: true }).allowed, false)
  assert.equal(
    canToggleGlobalVisibility({ userId: 'u2', isOnline: true, isSuspended: false, deckCreatedBy: 'u1' }).allowed,
    false
  )
  assert.equal(
    canToggleGlobalVisibility({ userId: 'u1', isOnline: true, isSuspended: false, deckCreatedBy: 'u1' }).allowed,
    false
  )

  const syncSrc = readFileSync(path.join(root, 'src/services/syncEngine.ts'), 'utf8')
  // Phase 1 / Migration 017: ordinary sync must NOT write is_public or publication columns
  assert.doesNotMatch(syncSrc, /fields\.is_public\s*=/)
  assert.match(syncSrc, /under_review.*published|publication_status/)

  const studioSrc = readFileSync(path.join(root, 'src/pages/PresentationStudioPage.tsx'), 'utf8')
  assert.match(studioSrc, /Delete presentation permanently\?/)
  assert.match(studioSrc, /StudioTemplateGalleryModal/)
  assert.match(studioSrc, /canToggleGlobalVisibility/)

  const sectionSrc = readFileSync(path.join(root, 'src/pages/SectionPages.tsx'), 'utf8')
  assert.match(sectionSrc, /TemplatePreviewModal/)
  assert.match(sectionSrc, /TemplateThumbnail/)
})
