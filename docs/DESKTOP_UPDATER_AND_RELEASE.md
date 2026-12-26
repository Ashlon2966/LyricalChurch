# LyricalChurch — Phase 6 Windows Desktop Auto-Updater & Phase 7 Release Blueprint

> **Governance note:** Do not install system software or commit private signing keys (`~/.tauri/lyricalchurch.key` or `TAURI_SIGNING_PRIVATE_KEY`) into Git. Keep private keys strictly in local secure storage or GitHub Actions Encrypted Secrets.

---

## 1. Current Local Desktop Scaffold (`src-tauri/`)

- `version`: `1.0.0` (synchronized across `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`)
- `identifier`: `app.lyricalchurch.desktop`
- `target`: Windows x64 (`nsis`, `currentUser`, `downloadBootstrapper` WebView2)
- Runtime bridge already implemented in frontend:
  - `src/lib/runtime.ts` (`getAppRuntime()`)
  - `src/lib/desktopUpdater.ts` (`checkDesktopUpdate`, `downloadAndInstallDesktopUpdate`, `relaunchDesktopApp`)
  - `src/components/desktop/DesktopUpdaterCard.tsx` mounted in **Settings** (`#desktop-updater`)

---

## 2. Phase 6 Prerequisites Before Running `npm run desktop:build:windows`

1. **Install Build Toolchain (Explicit User Action)**:
   - Install **Rustup** (`rustc` + `cargo`, stable MSVC toolchain)
   - Install **Visual Studio Build Tools 2022** with *Desktop development with C++*
2. **Install Tauri Updater & Process Plugins (Explicit User Action)**:
   - NPM: `npm install @tauri-apps/plugin-updater @tauri-apps/plugin-process`
   - Rust (`src-tauri/Cargo.toml`):
     ```toml
     tauri-plugin-updater = "2"
     tauri-plugin-process = "2"
     ```
   - `src-tauri/src/lib.rs`:
     ```rust
     .plugin(tauri_plugin_updater::Builder::new().build())
     .plugin(tauri_plugin_process::init())
     ```
   - `src-tauri/capabilities/default.json`: add `"updater:default"` and `"process:default"`
   - `src-tauri/tauri.conf.json`: merge `src-tauri/updater.template.json` replacing `pubkey` with the generated **public** key.
3. **Generate Ed25519 Signing Keypair (Local / Secret Only)**:
   ```powershell
   npx tauri signer generate -w $env:USERPROFILE\.tauri\lyricalchurch.key
   ```
   - Copy ONLY the `.pub` string into `src-tauri/tauri.conf.json -> plugins.updater.pubkey`.
   - Store the private `.key` content and passphrase exclusively in environment variables / GitHub Actions Secrets (`TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`). Never commit them.

---

## 3. Signed Update Distribution & `latest.json` Manifest Format

Tauri v2 updater builds produce:
- Windows NSIS installer: `LyricalChurch_<version>_x64-setup.exe`
- Cryptographic signature: `LyricalChurch_<version>_x64-setup.exe.sig`
- Signed manifest served via HTTPS (`https://github.com/Ashlon2966/LyricalChurch/releases/latest/download/latest.json`):

```json
{
  "version": "1.0.1",
  "notes": "Worship library, prayer audio, and offline sync improvements.",
  "pub_date": "2026-12-31T12:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<CONTENTS_OF_EXE_SIG>",
      "url": "https://github.com/Ashlon2966/LyricalChurch/releases/download/v1.0.1/LyricalChurch_1.0.1_x64-setup.exe"
    }
  }
}
```

Security invariants enforced by the Tauri v2 updater:
- Downloads only over HTTPS endpoints listed in `tauri.conf.json`.
- Verifies Ed25519 signature against compiled `pubkey` before executing installer.
- Displays clear failure/retry states cleanly inside `DesktopUpdaterCard` if offline, hash-mismatched, or interrupted.

---

## 4. Phase 7 Pre-Publish Checklist (For Explicit Approval Later)

- [ ] Migrations `024`, `025`, and `026` executed & verified in Supabase SQL Editor.
- [ ] Phase 5 comprehensive QA passed across Guest, User, Admin, Superadmin, and `@ashlon-braganca` Owner accounts.
- [ ] `VITE_ENABLE_ANON_CREATOR_RPC=true` and `VITE_ENABLE_SHARE_BUNDLE_RPC=true` verified and synced to Vercel production env.
- [ ] Both `holy_books/Hymns_with_translation.pdf` and `holy_books/hymns_with_translation2.pdf` verified untouched locally and governed under `@ashlon-braganca` in DB/Storage.
- [ ] Clean Git branch audit (`git status` confirms no `.env`, private keys, or unintended binary assets staged).
- [ ] Explicit user approval granted before pushing to GitHub, deploying Vercel, or publishing signed Windows `.exe` GitHub Release.
