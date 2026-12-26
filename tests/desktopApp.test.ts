import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import test from 'node:test'
import { resolveBiblePdfCandidates } from '../src/lib/biblePdfLoader.ts'
import {
  DESKTOP_APP_VERSION,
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

test('Tauri desktop manifest, plugins, capabilities, Rust vault, and CI release workflow are aligned at v2.0.0', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(pkg.version, '2.0.0')
  assert.ok(pkg.dependencies['@tauri-apps/plugin-updater'])
  assert.ok(pkg.dependencies['@tauri-apps/plugin-process'])

  const cargoToml = readFileSync('src-tauri/Cargo.toml', 'utf8')
  assert.match(cargoToml, /^version\s*=\s*"2\.0\.0"/m)
  for (const crate of [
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
  const pubkey = tauriConf.plugins?.updater?.pubkey
  assert.equal(typeof pubkey, 'string')
  assert.ok(pubkey.length > 40 && !pubkey.includes('REPLACE_WITH_PUBLIC'))
  const endpoints = tauriConf.plugins?.updater?.endpoints
  assert.ok(Array.isArray(endpoints) && endpoints.some((u: string) => u.startsWith('https://')))

  const caps = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8'))
  assert.ok(caps.permissions.includes('updater:default'))
  assert.ok(caps.permissions.includes('process:default'))
  assert.ok(caps.permissions.includes('window-state:default'))

  const libRs = readFileSync('src-tauri/src/lib.rs', 'utf8')
  for (const symbol of [
    'get_desktop_vault_status',
    'save_desktop_vault_snapshot',
    'load_desktop_vault_snapshot',
    'open_desktop_vault_folder',
    'read_verified_json_file',
    'recovered_from_backup',
    'validate_account_id',
    'tauri_plugin_single_instance',
    'tauri_plugin_window_state',
    'tauri_plugin_updater',
    'tauri_plugin_process',
  ]) {
    assert.ok(libRs.includes(symbol), `Missing symbol ${symbol} in src-tauri/src/lib.rs`)
  }

  assert.equal(existsSync('.github/workflows/desktop-release.yml'), true)
  const workflow = readFileSync('.github/workflows/desktop-release.yml', 'utf8')
  assert.ok(workflow.includes('windows-latest'))
  assert.ok(workflow.includes('tauri-apps/tauri-action@v0'))
  assert.ok(workflow.includes('TAURI_SIGNING_PRIVATE_KEY'))
  assert.ok(workflow.includes('includeUpdaterJson: true'))
  assert.ok(!workflow.includes('untrusted comment:'))
})
