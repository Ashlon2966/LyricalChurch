import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  buildUserScopedKey,
  isOwnedDraftRecord,
  listStudioDrafts,
  loadStudioDraft,
  lockSessionLocalPointers,
} from '../src/services/localCache.ts'
import { fetchDeckById, getActiveDeckId, listAllDecks, persistDeck } from '../src/services/studioStore.ts'
import { CANONICAL_APP_URL, getAppOrigin } from '../src/lib/appOrigin.ts'

test('localCache enforces strict userId scoping for keys and draft ownership', () => {
  assert.equal(buildUserScopedKey(null, 'bookmarks'), null)
  assert.equal(buildUserScopedKey('', 'bookmarks'), null)
  assert.equal(buildUserScopedKey('user-a', ''), null)
  assert.equal(buildUserScopedKey('user-a', 'bookmarks'), 'lyricalchurch:user-a:bookmarks')
  assert.equal(buildUserScopedKey('user-b', 'bookmarks'), 'lyricalchurch:user-b:bookmarks')

  assert.equal(isOwnedDraftRecord('user-a', 'user-a'), true)
  assert.equal(isOwnedDraftRecord('user-a', 'user-b'), false)
  assert.equal(isOwnedDraftRecord(null, 'user-a'), false)
  assert.equal(isOwnedDraftRecord('user-a', null), false)
  assert.equal(isOwnedDraftRecord(undefined, undefined), false)
})

test('unauthenticated requests never return private local drafts or persist changes', async () => {
  assert.equal(getActiveDeckId(null), null)
  assert.equal(getActiveDeckId(''), null)
  assert.deepEqual(await listAllDecks(null), [])
  assert.deepEqual(await listStudioDrafts(''), [])
  assert.equal(await loadStudioDraft('deck-1', ''), null)
  assert.equal(await fetchDeckById('deck-1', null), null)

  const res = await persistDeck(
    {
      id: 'deck-1',
      title: 'Test',
      contentCategory: 'worship_lyrics',
      aspectRatio: '16:9',
      width: 1920,
      height: 1080,
      unit: 'px',
      headerFooter: {},
      slides: [],
      updatedAt: new Date().toISOString(),
    },
    null
  )
  assert.deepEqual(res, { syncedToCloud: false })
  await lockSessionLocalPointers(null)
})

test('App router protects private routes and preserves OAuth callback, share, and live routes', () => {
  const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')

  const protectedRoutes = [
    '/discover',
    '/songs',
    '/songs/:id',
    '/bible',
    '/studio',
    '/service-planner',
    '/workspaces',
    '/templates',
    '/ministries',
    '/quotes',
    '/journal',
    '/collaboration',
    '/account',
  ]
  for (const route of protectedRoutes) {
    assert.match(
      appSource,
      new RegExp(`path="${route.replace('/', '\\/')}"\\s+element=\\{<RequireAuth>`),
      `Expected ${route} to require authentication`
    )
  }

  const publicOrPermissionRoutes = [
    '/',
    '/auth',
    '/auth/callback',
    '/share/:token',
    '/present/:id',
    '/stage/:id',
    '/remote/:code',
  ]
  for (const route of publicOrPermissionRoutes) {
    assert.ok(
      appSource.includes(`path="${route}"`),
      `Expected ${route} route to exist`
    )
    assert.doesNotMatch(
      appSource,
      new RegExp(`path="${route.replace('/', '\\/')}"\\s+element=\\{[\\s\\S]{0,40}<RequireAuth>`),
      `Expected ${route} not to be unconditionally blocked by RequireAuth`
    )
  }
})

test('getAppOrigin resolves to canonical lyrical-church.vercel.app domain instead of localhost', () => {
  assert.equal(CANONICAL_APP_URL, 'https://lyrical-church.vercel.app')
  assert.equal(getAppOrigin(), 'https://lyrical-church.vercel.app')
})
