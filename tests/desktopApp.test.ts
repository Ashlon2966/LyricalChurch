import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import test from 'node:test'
import { buildOAuthCallbackUrl, DESKTOP_OAUTH_CALLBACK_URL } from '../src/lib/appOrigin.ts'
import { resolveBiblePdfCandidates } from '../src/lib/biblePdfLoader.ts'
import {
  beginDesktopOAuthAttempt,
  cancelDesktopOAuthAttempt,
  clearDesktopOAuthAttempt,
  DESKTOP_AUTH_ATTEMPT_TTL_MS,
  getPendingDesktopOAuthAttempt,
  isValidDesktopAuthCallbackUrl,
  parseDesktopAuthCallbackUrl,
  processDesktopAuthCallback,
  resetDesktopAuthReplayCacheForTest,
} from '../src/lib/desktopAuth.ts'
import {
  DESKTOP_APP_VERSION,
  WINDOWS_INSTALLER_DOWNLOAD_URL,
  checkDesktopUpdate,
  isDesktopUpdaterAvailable,
  relaunchDesktopApp,
} from '../src/lib/desktopUpdater.ts'
import {
  backupAccountToDesktopVault,
  hasRestorableVaultItems,
  isDesktopVaultAvailable,
  openDesktopVaultFolder,
  restoreAccountFromDesktopVaultIfNeeded,
  verifyVaultPayloadOwnership,
} from '../src/lib/desktopVault.ts'

function createMockMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null
    },
    removeItem(k: string) {
      map.delete(k)
    },
    setItem(k: string, v: string) {
      map.set(k, v)
    },
  }
}

test('resolveBiblePdfCandidates prefers direct bundle path inside Tauri desktop', () => {
  assert.deepEqual(
    resolveBiblePdfCandidates('/bible/pdfs/povitr-pustok.pdf', true),
    ['/bible/pdfs/povitr-pustok.pdf']
  )
  assert.deepEqual(
    resolveBiblePdfCandidates('/bible/pdfs/the-holy-bible.pdf', true),
    ['/bible/pdfs/the-holy-bible.pdf']
  )
  assert.deepEqual(
    resolveBiblePdfCandidates('/bible/pdfs/povitr-pustok.pdf', false),
    ['/api/bible-pdf/povitr-pustok', '/bible/pdfs/povitr-pustok.pdf']
  )
})

test('desktopUpdater and desktopVault fail safely outside Tauri runtime', async () => {
  assert.equal(DESKTOP_APP_VERSION, '2.0.0')
  assert.equal(
    WINDOWS_INSTALLER_DOWNLOAD_URL,
    'https://github.com/Ashlon2966/LyricalChurch/releases/download/v2.0.0/LyricalChurch_2.0.0_x64-setup.exe'
  )
  assert.equal(isDesktopUpdaterAvailable(), false)
  assert.equal(isDesktopVaultAvailable(), false)

  const checkRes = await checkDesktopUpdate()
  assert.equal(checkRes.status, 'unsupported')
  assert.equal(checkRes.currentVersion, '2.0.0')

  const relaunchRes = await relaunchDesktopApp()
  assert.equal(relaunchRes.ok, false)

  const vaultBackup = await backupAccountToDesktopVault({ userId: 'user-1', profile: null })
  assert.equal(vaultBackup, null)

  const vaultRestore = await restoreAccountFromDesktopVaultIfNeeded('user-1')
  assert.equal(vaultRestore.restored, false)

  const openRes = await openDesktopVaultFolder()
  assert.equal(openRes.ok, false)
})

test('desktopVault strictly isolates per-account ownership and rejects empty or corrupt payloads', () => {
  assert.equal(verifyVaultPayloadOwnership('{bad json', 'user-a').ok, false)
  assert.equal(verifyVaultPayloadOwnership(JSON.stringify({}), 'user-a').ok, false)
  assert.equal(
    verifyVaultPayloadOwnership(JSON.stringify({ accountId: 'user-b' }), 'user-a').ok,
    false
  )
  assert.equal(
    verifyVaultPayloadOwnership(JSON.stringify({ accountId: 'user-a' }), 'user-a').ok,
    true
  )

  const emptyPayload = JSON.stringify({
    accountId: 'user-a',
    presentationDrafts: [],
    bibleNotes: [],
    bibleHighlights: {},
    bibleBookmarks: [],
    journalEntries: [],
    servicePlans: [],
    localSongs: [],
    localTemplates: [],
  })
  assert.equal(hasRestorableVaultItems(emptyPayload), false)

  const populatedPayload = JSON.stringify({
    accountId: 'user-a',
    bibleNotes: [{ id: 'n1', refKey: '43:3:16', text: 'For God so loved' }],
  })
  assert.equal(hasRestorableVaultItems(populatedPayload), true)
})

test('desktop OAuth callback parser rejects invalid schemes, insecure tokens, and preserves website OAuth URLs', () => {
  assert.equal(buildOAuthCallbackUrl({ isTauri: true }), DESKTOP_OAUTH_CALLBACK_URL)
  assert.equal(
    buildOAuthCallbackUrl({ isTauri: false, origin: 'https://www.lyricalchurch.ashy404.cv' }),
    'https://www.lyricalchurch.ashy404.cv/auth/callback?flow=oauth'
  )

  assert.equal(isValidDesktopAuthCallbackUrl('lyricalchurch://auth/callback?code=abc123'), true)
  assert.equal(isValidDesktopAuthCallbackUrl('https://evil.com/auth/callback?code=abc'), false)
  assert.equal(isValidDesktopAuthCallbackUrl('lyricalchurch://other/callback?code=abc'), false)
  assert.equal(isValidDesktopAuthCallbackUrl('lyricalchurch://auth/callback\n?code=abc'), false)

  const okParsed = parseDesktopAuthCallbackUrl('lyricalchurch://auth/callback?code=pkce-code-1')
  assert.equal(okParsed.ok, true)
  if (okParsed.ok) assert.equal(okParsed.code, 'pkce-code-1')

  const implicitHash = parseDesktopAuthCallbackUrl('lyricalchurch://auth/callback#access_token=secret&refresh_token=r')
  assert.equal(implicitHash.ok, false)
  if (!implicitHash.ok) assert.equal(implicitHash.reason, 'insecure_tokens')

  const queryToken = parseDesktopAuthCallbackUrl('lyricalchurch://auth/callback?access_token=secret')
  assert.equal(queryToken.ok, false)
  if (!queryToken.ok) assert.equal(queryToken.reason, 'insecure_tokens')

  const denied = parseDesktopAuthCallbackUrl('lyricalchurch://auth/callback?error=access_denied&error_description=User+cancelled')
  assert.equal(denied.ok, false)
  if (!denied.ok) {
    assert.equal(denied.reason, 'provider_error')
    assert.equal(denied.cancelled, true)
  }
})

test('desktop OAuth callback processor handles PKCE exchange, replay prevention, expiry, cancel, and unsolicited rejection', async () => {
  const prevWindow = (globalThis as unknown as { window?: unknown }).window
  const ls = createMockMemoryStorage()
  const ss = createMockMemoryStorage()
  ;(globalThis as unknown as { window: unknown }).window = { localStorage: ls, sessionStorage: ss }

  try {
    resetDesktopAuthReplayCacheForTest()
    clearDesktopOAuthAttempt()

    // 1. Unsolicited callback without pending attempt is rejected
    let exchangeCalls = 0
    const unsolicited = await processDesktopAuthCallback({
      rawUrl: 'lyricalchurch://auth/callback?code=unsolicited-1',
      exchangeCode: async () => {
        exchangeCalls += 1
        return { error: null }
      },
    })
    assert.equal(unsolicited.ok, false)
    assert.equal(exchangeCalls, 0)

    // 2. Valid active attempt exchanges code once, then blocks replay
    const t0 = 1_700_000_000_000
    beginDesktopOAuthAttempt('google', t0)
    assert.equal(getPendingDesktopOAuthAttempt(t0).status, 'active')

    const okRes = await processDesktopAuthCallback({
      rawUrl: 'lyricalchurch://auth/callback?code=valid-code-1',
      now: t0 + 1000,
      exchangeCode: async (code) => {
        assert.equal(code, 'valid-code-1')
        exchangeCalls += 1
        return { error: null }
      },
    })
    assert.equal(okRes.ok, true)
    assert.equal(exchangeCalls, 1)

    // Replay with no active session -> rejected cleanly without calling exchangeCode again
    const replayNoSession = await processDesktopAuthCallback({
      rawUrl: 'lyricalchurch://auth/callback?code=valid-code-1',
      now: t0 + 2000,
      hasActiveSession: false,
      exchangeCode: async () => {
        exchangeCalls += 1
        return { error: null }
      },
    })
    assert.equal(replayNoSession.ok, false)
    assert.equal(exchangeCalls, 1)

    // Duplicate callback when session already active -> no-op success, zero re-exchange
    const duplicateWithSession = await processDesktopAuthCallback({
      rawUrl: 'lyricalchurch://auth/callback?code=valid-code-1',
      now: t0 + 2500,
      hasActiveSession: true,
      exchangeCode: async () => {
        exchangeCalls += 1
        return { error: null }
      },
    })
    assert.equal(duplicateWithSession.ok, true)
    assert.equal(exchangeCalls, 1)

    // 3. Expired attempt is rejected
    beginDesktopOAuthAttempt('google', t0)
    const expiredRes = await processDesktopAuthCallback({
      rawUrl: 'lyricalchurch://auth/callback?code=expired-code-2',
      now: t0 + DESKTOP_AUTH_ATTEMPT_TTL_MS + 1000,
      exchangeCode: async () => {
        exchangeCalls += 1
        return { error: null }
      },
    })
    assert.equal(expiredRes.ok, false)
    assert.equal(exchangeCalls, 1)

    // 4. Cancelled attempt rejects late browser callback
    beginDesktopOAuthAttempt('google', t0)
    cancelDesktopOAuthAttempt(t0 + 500)
    const lateCancelled = await processDesktopAuthCallback({
      rawUrl: 'lyricalchurch://auth/callback?code=late-code-3',
      now: t0 + 1500,
      exchangeCode: async () => {
        exchangeCalls += 1
        return { error: null }
      },
    })
    assert.equal(lateCancelled.ok, false)
    assert.equal(lateCancelled.cancelled, true)
    assert.equal(exchangeCalls, 1)
  } finally {
    clearDesktopOAuthAttempt()
    resetDesktopAuthReplayCacheForTest()
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window
    } else {
      ;(globalThis as unknown as { window: unknown }).window = prevWindow
    }
  }
})

test('Tauri desktop manifest, deep-link plugin, PKCE client, Rust handler, and CI workflow are aligned at v2.0.0', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(pkg.version, '2.0.0')
  assert.ok(pkg.dependencies['@tauri-apps/plugin-updater'])
  assert.ok(pkg.dependencies['@tauri-apps/plugin-process'])
  assert.ok(pkg.dependencies['@tauri-apps/plugin-deep-link'])

  const cargoToml = readFileSync('src-tauri/Cargo.toml', 'utf8')
  assert.match(cargoToml, /^version\s*=\s*"2\.0\.0"/m)
  for (const crate of [
    'tauri-plugin-deep-link',
    'tauri-plugin-opener',
    'tauri-plugin-process',
    'tauri-plugin-single-instance',
    'tauri-plugin-updater',
    'tauri-plugin-window-state',
  ]) {
    assert.ok(cargoToml.includes(crate), `Missing crate ${crate} in src-tauri/Cargo.toml`)
  }

  const tauriConf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
  assert.equal(tauriConf.version, '2.0.0')
  assert.equal(tauriConf.bundle?.createUpdaterArtifacts, true)
  assert.deepEqual(tauriConf.bundle?.targets, ['nsis', 'msi'])
  assert.deepEqual(tauriConf.plugins?.['deep-link']?.desktop?.schemes, ['lyricalchurch'])

  const caps = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8'))
  assert.ok(caps.permissions.includes('deep-link:default'))
  assert.ok(caps.permissions.includes('updater:default'))
  assert.ok(caps.permissions.includes('process:default'))
  assert.ok(caps.permissions.includes('window-state:default'))
  const openerPerm = caps.permissions.find(
    (p: unknown) => typeof p === 'object' && p !== null && (p as { identifier?: string }).identifier === 'opener:allow-open-url'
  ) as { allow?: Array<{ url?: string }> } | undefined
  assert.ok(openerPerm?.allow?.some((entry) => entry.url === 'https://*'))
  assert.equal(openerPerm?.allow?.some((entry) => entry.url?.includes('**')), false)

  const libRs = readFileSync('src-tauri/src/lib.rs', 'utf8')
  for (const symbol of [
    'PendingDesktopAuthState',
    'extract_valid_auth_callback_url',
    'take_pending_desktop_auth_callback',
    'clear_pending_desktop_auth_callback',
    'is_desktop_auth_scheme_registered',
    'focus_desktop_main_window',
    'tauri_plugin_deep_link',
    'tauri_plugin_single_instance',
  ]) {
    assert.ok(libRs.includes(symbol), `Missing symbol ${symbol} in src-tauri/src/lib.rs`)
  }

  const supabaseTs = readFileSync('src/lib/supabase.ts', 'utf8')
  assert.match(supabaseTs, /flowType:\s*'pkce'/)

  const authCtxTsx = readFileSync('src/contexts/AuthContext.tsx', 'utf8')
  assert.match(authCtxTsx, /skipBrowserRedirect:\s*true/)
  assert.match(authCtxTsx, /openExternalUrl/)
  assert.match(authCtxTsx, /exchangeCodeForSession/)

  assert.equal(existsSync('.github/workflows/desktop-release.yml'), true)
})
