# Phase 6 — Windows Desktop Installer & Auto-Updater Setup Checklist

Local application code, `src-tauri/` configuration, updater UI (`DesktopUpdaterCard.tsx`), and website Windows download CTA (`WINDOWS_INSTALLER_DOWNLOAD_URL`) are prepared. Complete the following external/system steps **with Owner approval**:

## 1. Missing Local Build Toolchain (Observed on Host)
- Verified already present: `rustc 1.100.1`, `cargo 1.100.1`, `WebView2 159.0.4402.78`.
- Missing (required only when compiling `.exe` locally on Windows):
  1. **Microsoft Visual Studio C++ Build Tools (Desktop development with C++)** (`cl.exe`, `link.exe`).
  2. **Windows 10/11 SDK** (`signtool.exe` if code-signing locally).

## 2. Required Tauri Updater Plugins & Cargo/Package Additions
- Install JS bindings & Rust crates once approved:
  - `@tauri-apps/plugin-updater`, `@tauri-apps/plugin-process`, optionally `@tauri-apps/plugin-deep-link`
  - Matching `tauri-plugin-updater`, `tauri-plugin-process` crates in `src-tauri/Cargo.toml` and register them in `src-tauri/src/lib.rs`.
- Enable updater bundle artifacts (`"createUpdaterArtifacts": true`) and set `plugins.updater.pubkey` + `endpoints` pointing to GitHub Releases `latest.json` inside `src-tauri/tauri.conf.json`.

## 3. Ed25519 Signing Key & GitHub Actions Secrets
- Generate offline signing keypair locally (NEVER commit the private key):
  - `npx tauri signer generate -w ~/.tauri/lyricalchurch.key`
- Store `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` as GitHub Repository Secrets.
- Publish release artifacts (`LyricalChurch-Setup-x64.exe`, `.sig`, and `latest.json`) via GitHub Releases so both the website `.exe` download button and signed Tauri updater work automatically.
