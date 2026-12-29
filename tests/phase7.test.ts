import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getAppOrigin, CANONICAL_APP_URL } from '../src/lib/appOrigin.ts'
import {
  getAppRuntime,
  isInstalledPwa,
  isSafeExternalUrl,
  isTauriRuntime,
} from '../src/lib/runtime.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

function withMockWindow(
  overrides: Record<string, unknown>,
  fn: () => void
) {
  const prevWindow = (globalThis as { window?: unknown }).window
  const prevIsTauri = (globalThis as { isTauri?: unknown }).isTauri
  try {
    ;(globalThis as { window?: unknown }).window = overrides
    ;(globalThis as { isTauri?: unknown }).isTauri = overrides.isTauri
    fn()
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window
    } else {
      ;(globalThis as { window?: unknown }).window = prevWindow
    }
    if (prevIsTauri === undefined) {
      delete (globalThis as { isTauri?: unknown }).isTauri
    } else {
      ;(globalThis as { isTauri?: unknown }).isTauri = prevIsTauri
    }
  }
}

test('Phase 7.1 runtime detection distinguishes web, installed PWA, and Tauri desktop', () => {
  // Node / SSR default
  assert.equal(isTauriRuntime(), false)
  assert.equal(isInstalledPwa(), false)
  assert.equal(getAppRuntime(), 'web')

  // Web browser
  withMockWindow(
    {
      location: { origin: 'https://lyrical-church.vercel.app' },
      matchMedia: () => ({ matches: false }),
      navigator: {},
    },
    () => {
      assert.equal(isTauriRuntime(), false)
      assert.equal(isInstalledPwa(), false)
      assert.equal(getAppRuntime(), 'web')
    }
  )

  // Installed PWA
  withMockWindow(
    {
      location: { origin: 'https://lyrical-church.vercel.app' },
      matchMedia: (q: string) => ({ matches: q === '(display-mode: standalone)' }),
      navigator: {},
    },
    () => {
      assert.equal(isTauriRuntime(), false)
      assert.equal(isInstalledPwa(), true)
      assert.equal(getAppRuntime(), 'pwa')
    }
  )

  // Tauri Desktop (even if display-mode standalone matches, Tauri takes precedence)
  withMockWindow(
    {
      isTauri: true,
      location: { origin: 'http://tauri.localhost' },
      matchMedia: () => ({ matches: true }),
      navigator: {},
    },
    () => {
      assert.equal(isTauriRuntime(), true)
      assert.equal(isInstalledPwa(), false)
      assert.equal(getAppRuntime(), 'tauri')
      assert.equal(getAppOrigin(), CANONICAL_APP_URL)
    }
  )
})

test('Phase 7.1 safe external URL validator and desktop origin mapping', () => {
  assert.equal(isSafeExternalUrl('https://lyrical-church.vercel.app'), true)
  assert.equal(isSafeExternalUrl('http://example.org/resource'), true)
  assert.equal(isSafeExternalUrl('mailto:worship@example.org'), true)

  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false)
  assert.equal(isSafeExternalUrl('file:///C:/Windows/system32/cmd.exe'), false)
  assert.equal(isSafeExternalUrl('data:text/html,<script>alert(1)</script>'), false)
  assert.equal(isSafeExternalUrl(''), false)

  withMockWindow({ location: { origin: 'tauri://localhost' } }, () => {
    assert.equal(getAppOrigin(), CANONICAL_APP_URL)
  })
  withMockWindow({ location: { origin: 'http://tauri.localhost' } }, () => {
    assert.equal(getAppOrigin(), CANONICAL_APP_URL)
  })
})

test('Phase 7.1 Tauri v2 configuration, minimal capabilities, PWA separation, and icons exist cleanly', () => {
  const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'))
  assert.equal(conf.productName, 'LyricalChurch')
  assert.equal(conf.mainBinaryName, 'LyricalChurch')
  assert.equal(conf.build.devUrl, 'http://localhost:5173')
  assert.equal(conf.build.frontendDist, '../dist')
  assert.equal(conf.app.windows[0].fullscreen, false)
  assert.equal(conf.app.windows[0].resizable, true)
  assert.equal(conf.app.security.freezePrototype, false)

  for (const iconRel of conf.bundle.icon as string[]) {
    assert.equal(
      fs.existsSync(path.join(root, 'src-tauri', iconRel)),
      true,
      `Missing Tauri bundle icon: ${iconRel}`
    )
  }

  const cap = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/capabilities/default.json'), 'utf8'))
  const permsJson = JSON.stringify(cap.permissions)
  assert.equal(permsJson.includes('"core:default"'), true)
  assert.equal(permsJson.includes('"opener:allow-open-url"'), true)
  assert.equal(permsJson.includes('"updater:default"'), true)
  assert.equal(permsJson.includes('"process:default"'), true)
  assert.equal(permsJson.includes('"window-state:default"'), true)
  assert.equal(/fs:|shell:/.test(permsJson), false)

  const mainTsx = fs.readFileSync(path.join(root, 'src/main.tsx'), 'utf8')
  assert.equal(mainTsx.includes('isTauriRuntime()'), true)
  assert.equal(mainTsx.includes("navigator.serviceWorker.register('/sw.js')"), true)

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
  const cargoToml = fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8')
  assert.equal(pkg.version, '2.0.0')
  assert.equal(lock.version, '2.0.0')
  assert.equal(lock.packages?.['']?.version, '2.0.0')
  assert.equal(conf.version, '2.0.0')
  assert.match(cargoToml, /^version\s*=\s*"2\.0\.0"/m)
  assert.equal(pkg.scripts['desktop:dev'], 'tauri dev')
  assert.equal(pkg.scripts['desktop:build'], 'tauri build')
  assert.equal(pkg.scripts['desktop:build:windows'], 'tauri build --target x86_64-pc-windows-msvc')
  assert.equal(pkg.scripts.build, 'tsc -b && vite build')
})
