import { getAppRuntime, isTauriRuntime } from './runtime.ts'

export const DESKTOP_APP_VERSION = '1.0.0'
export const WINDOWS_INSTALLER_DOWNLOAD_URL =
  'https://github.com/Ashlon2966/LyricalChurch/releases/latest'

export type DesktopUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'ready_to_restart'
  | 'unsupported'
  | 'error'

export interface DesktopUpdateMetadata {
  version: string
  currentVersion: string
  notes: string
  pubDate?: string
  rid?: number
}

export interface DesktopUpdateState {
  status: DesktopUpdateStatus
  currentVersion: string
  update: DesktopUpdateMetadata | null
  progressPct: number
  downloadedBytes: number
  totalBytes: number | null
  errorMessage: string | null
  lastCheckedAt: string | null
}

interface TauriInternals {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>, opts?: unknown) => Promise<T>
}

function getTauriInvoke(): TauriInternals['invoke'] | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals }
  return typeof w.__TAURI_INTERNALS__?.invoke === 'function' ? w.__TAURI_INTERNALS__.invoke : null
}

export function isDesktopUpdaterAvailable(): boolean {
  return (isTauriRuntime() || getAppRuntime() === 'tauri') && Boolean(getTauriInvoke())
}

export async function getDesktopAppVersion(): Promise<string> {
  const invoke = getTauriInvoke()
  if (!invoke) return DESKTOP_APP_VERSION
  try {
    const v = await invoke<string>('plugin:app|version')
    return typeof v === 'string' && v.trim() ? v.trim() : DESKTOP_APP_VERSION
  } catch {
    return DESKTOP_APP_VERSION
  }
}

export async function checkDesktopUpdate(): Promise<DesktopUpdateState> {
  const currentVersion = await getDesktopAppVersion()
  const invoke = getTauriInvoke()
  const nowIso = new Date().toISOString()

  if (!isDesktopUpdaterAvailable() || !invoke) {
    return {
      status: 'unsupported',
      currentVersion,
      update: null,
      progressPct: 0,
      downloadedBytes: 0,
      totalBytes: null,
      errorMessage: 'Automatic Windows updates activate inside the packaged Tauri desktop installer.',
      lastCheckedAt: nowIso,
    }
  }

  try {
    const result = await invoke<{
      rid?: number
      available?: boolean
      version?: string
      currentVersion?: string
      body?: string
      date?: string
    } | null>('plugin:updater|check')

    if (!result || !result.version || result.available === false) {
      return {
        status: 'up_to_date',
        currentVersion,
        update: null,
        progressPct: 100,
        downloadedBytes: 0,
        totalBytes: null,
        errorMessage: null,
        lastCheckedAt: nowIso,
      }
    }

    return {
      status: 'available',
      currentVersion: result.currentVersion || currentVersion,
      update: {
        version: result.version,
        currentVersion: result.currentVersion || currentVersion,
        notes: result.body || 'Bug fixes, security hardening, and performance improvements.',
        pubDate: result.date,
        rid: result.rid,
      },
      progressPct: 0,
      downloadedBytes: 0,
      totalBytes: null,
      errorMessage: null,
      lastCheckedAt: nowIso,
    }
  } catch (err) {
    return {
      status: 'error',
      currentVersion,
      update: null,
      progressPct: 0,
      downloadedBytes: 0,
      totalBytes: null,
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Could not reach signed update manifest. Check internet connectivity or retry later.',
      lastCheckedAt: nowIso,
    }
  }
}

export async function downloadAndInstallDesktopUpdate(
  update: DesktopUpdateMetadata
): Promise<{ ok: boolean; error?: string }> {
  const invoke = getTauriInvoke()
  if (!invoke || typeof update.rid !== 'number') {
    return { ok: false, error: 'Updater download handle unavailable outside packaged desktop runtime.' }
  }
  try {
    await invoke('plugin:updater|download_and_install', { rid: update.rid })
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Signed update package download or signature verification failed.',
    }
  }
}

export async function relaunchDesktopApp(): Promise<{ ok: boolean; error?: string }> {
  const invoke = getTauriInvoke()
  if (!invoke) return { ok: false, error: 'Desktop runtime unavailable.' }
  try {
    await invoke('plugin:process|restart')
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Please close and reopen LyricalChurch to complete the update.',
    }
  }
}
