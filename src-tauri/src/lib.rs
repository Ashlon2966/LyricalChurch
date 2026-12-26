use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const MAX_VAULT_BYTES: usize = 25 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopVaultStatus {
    app_data_dir: String,
    vault_dir: String,
    file_path: String,
    exists: bool,
    byte_size: u64,
    modified_ms: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopVaultSaveResult {
    ok: bool,
    file_path: String,
    backup_path: String,
    byte_size: u64,
    saved_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopVaultLoadResult {
    exists: bool,
    file_path: String,
    json_payload: Option<String>,
    byte_size: u64,
    modified_ms: Option<u64>,
    recovered_from_backup: bool,
}

fn validate_account_id(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 80 {
        return Err("Invalid account identifier length.".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Account identifier contains invalid path characters.".to_string());
    }
    Ok(trimmed.to_string())
}

fn resolve_vault_dir(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve AppData directory: {e}"))?;
    let vault = app_data.join("vault");
    fs::create_dir_all(&vault)
        .map_err(|e| format!("Failed to create AppData vault directory: {e}"))?;
    Ok((app_data, vault))
}

fn now_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn file_modified_ms(path: &PathBuf) -> Option<u64> {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

/// Returns the %APPDATA% storage paths and snapshot metadata for the active account.
#[tauri::command]
fn get_desktop_vault_status(app: AppHandle, account_id: String) -> Result<DesktopVaultStatus, String> {
    let clean_id = validate_account_id(&account_id)?;
    let (app_data, vault) = resolve_vault_dir(&app)?;
    let primary = vault.join(format!("{clean_id}.vault.json"));
    let meta = fs::metadata(&primary).ok();

    Ok(DesktopVaultStatus {
        app_data_dir: app_data.to_string_lossy().into_owned(),
        vault_dir: vault.to_string_lossy().into_owned(),
        file_path: primary.to_string_lossy().into_owned(),
        exists: primary.exists(),
        byte_size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
        modified_ms: file_modified_ms(&primary),
    })
}

/// Atomically persists an account's JSON snapshot to %APPDATA%\app.lyricalchurch.desktop\vault\
/// and rotates one previous backup copy (.bak.json) so sudden exits never corrupt user data.
#[tauri::command]
fn save_desktop_vault_snapshot(
    app: AppHandle,
    account_id: String,
    json_payload: String,
) -> Result<DesktopVaultSaveResult, String> {
    let clean_id = validate_account_id(&account_id)?;
    let bytes = json_payload.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_VAULT_BYTES {
        return Err("Vault snapshot payload is empty or exceeds 25 MB.".to_string());
    }
    serde_json::from_str::<serde_json::Value>(&json_payload)
        .map_err(|_| "Vault snapshot payload must be valid JSON.".to_string())?;

    let (_app_data, vault) = resolve_vault_dir(&app)?;
    let primary = vault.join(format!("{clean_id}.vault.json"));
    let backup = vault.join(format!("{clean_id}.vault.bak.json"));
    let tmp = vault.join(format!("{clean_id}.vault.json.tmp"));

    if primary.exists() {
        let _ = fs::copy(&primary, &backup);
    }

    fs::write(&tmp, bytes).map_err(|e| format!("Failed writing vault temp file: {e}"))?;
    if primary.exists() {
        let _ = fs::remove_file(&primary);
    }
    fs::rename(&tmp, &primary).map_err(|e| format!("Failed finalizing vault snapshot: {e}"))?;

    Ok(DesktopVaultSaveResult {
        ok: true,
        file_path: primary.to_string_lossy().into_owned(),
        backup_path: backup.to_string_lossy().into_owned(),
        byte_size: bytes.len() as u64,
        saved_ms: now_epoch_ms(),
    })
}

fn read_verified_json_file(path: &PathBuf) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() == 0 || meta.len() > MAX_VAULT_BYTES as u64 {
        return None;
    }
    let content = fs::read_to_string(path).ok()?;
    if content.trim().is_empty() {
        return None;
    }
    if serde_json::from_str::<serde_json::Value>(&content).is_err() {
        return None;
    }
    Some(content)
}

/// Loads the persisted native JSON vault snapshot for an account, automatically recovering from .bak.json if primary is corrupt.
#[tauri::command]
fn load_desktop_vault_snapshot(app: AppHandle, account_id: String) -> Result<DesktopVaultLoadResult, String> {
    let clean_id = validate_account_id(&account_id)?;
    let (_app_data, vault) = resolve_vault_dir(&app)?;
    let primary = vault.join(format!("{clean_id}.vault.json"));
    let backup = vault.join(format!("{clean_id}.vault.bak.json"));

    if let Some(raw) = read_verified_json_file(&primary) {
        let meta = fs::metadata(&primary).ok();
        return Ok(DesktopVaultLoadResult {
            exists: true,
            file_path: primary.to_string_lossy().into_owned(),
            byte_size: meta.as_ref().map(|m| m.len()).unwrap_or(raw.len() as u64),
            modified_ms: file_modified_ms(&primary),
            json_payload: Some(raw),
            recovered_from_backup: false,
        });
    }

    if let Some(raw_bak) = read_verified_json_file(&backup) {
        let meta = fs::metadata(&backup).ok();
        return Ok(DesktopVaultLoadResult {
            exists: true,
            file_path: backup.to_string_lossy().into_owned(),
            byte_size: meta.as_ref().map(|m| m.len()).unwrap_or(raw_bak.len() as u64),
            modified_ms: file_modified_ms(&backup),
            json_payload: Some(raw_bak),
            recovered_from_backup: true,
        });
    }

    Ok(DesktopVaultLoadResult {
        exists: false,
        file_path: primary.to_string_lossy().into_owned(),
        json_payload: None,
        byte_size: 0,
        modified_ms: None,
        recovered_from_backup: false,
    })
}

/// Opens the local %APPDATA%\app.lyricalchurch.desktop\vault directory in the OS file explorer.
#[tauri::command]
fn open_desktop_vault_folder(app: AppHandle) -> Result<String, String> {
    let (_app_data, vault) = resolve_vault_dir(&app)?;
    let path_str = vault.to_string_lossy().into_owned();
    app.opener()
        .open_path(path_str.clone(), None::<&str>)
        .map_err(|e| format!("Could not open AppData folder: {e}"))?;
    Ok(path_str)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_desktop_vault_status,
            save_desktop_vault_snapshot,
            load_desktop_vault_snapshot,
            open_desktop_vault_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
