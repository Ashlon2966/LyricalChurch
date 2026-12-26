import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { parseAndSanitizeBackupPayload } from '../src/lib/backupRestore.ts'

const root = process.cwd()

test('Phase 4 (1): parseAndSanitizeBackupPayload strips dangerous keys and caps imported arrays safely', () => {
  const raw = JSON.stringify({
    __proto__: { polluted: true },
    exportedAt: '2026-12-17T00:00:00Z',
    presentationDrafts: [{ id: 'd1', title: 'Sunday Deck', slides: [] }],
    bibleNotes: [{ id: 'n1', label: 'John 3:16', text: 'For God so loved...' }],
    bibleHighlights: { '1:1:1': '#8B5CF6', bad: 123 },
    bibleBookmarks: ['1:1:1', 42],
    journalEntries: [{ id: 'j1', title: 'Morning Prayer', body: 'Amen' }],
    servicePlans: [{ id: 'p1', title: 'Sunday Service', items: [] }],
  })

  const res = parseAndSanitizeBackupPayload(raw)
  assert.equal(res.ok, true)
  assert.ok(res.data)
  assert.equal(res.data.presentationDrafts?.length, 1)
  assert.equal(res.data.bibleNotes?.length, 1)
  assert.deepEqual(res.data.bibleHighlights, { '1:1:1': '#8B5CF6' })
  assert.deepEqual(res.data.bibleBookmarks, ['1:1:1'])
  assert.equal(Object.prototype.hasOwnProperty.call(res.data, '__proto__'), false)

  assert.equal(parseAndSanitizeBackupPayload('not json').ok, false)
  assert.equal(parseAndSanitizeBackupPayload('[]').ok, false)
})

test('Phase 4 (2): PWA Service Worker v4 refreshes HTML navigations & mutable files cleanly and skips auth & pdf bytes', () => {
  const swSrc = readFileSync(path.join(root, 'public/sw.js'), 'utf8')
  assert.match(swSrc, /lyricalchurch-shell-v4/)
  assert.match(swSrc, /url\.pathname\.startsWith\('\/auth'\)/)
  assert.match(swSrc, /url\.pathname\.startsWith\('\/assets\/'\)/)
  assert.match(swSrc, /SKIP_WAITING/)

  const mainSrc = readFileSync(path.join(root, 'src/main.tsx'), 'utf8')
  assert.match(mainSrc, /isTauriRuntime\(\)/)
  assert.match(mainSrc, /lc:sw-update-available/)
})

test('Phase 4 (3): SongDetailPage desktop header uses clean separated grid + action toolbar strip', () => {
  const songPageSrc = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')
  assert.match(songPageSrc, /grid grid-cols-1 md:grid-cols-12 gap-5 lg:gap-7 items-center/)
  assert.match(songPageSrc, /Dedicated Clean Action Toolbar Strip/)
})

test('Phase 4 (4): Tauri v2 desktop config aligns v2.0.0 NSIS+MSI settings & permits open Wikimedia artwork CDN', () => {
  const tauriConf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
    version: string
    app: { security: { csp: string } }
    bundle: { targets: string[] }
  }
  assert.equal(tauriConf.version, '2.0.0')
  assert.ok(tauriConf.bundle.targets.includes('nsis'))
  assert.match(tauriConf.app.security.csp, /https:\/\/upload\.wikimedia\.org/)
})
