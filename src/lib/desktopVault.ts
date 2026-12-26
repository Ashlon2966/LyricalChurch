import {
  exportFullUserBackupPayload,
  importUserBackupPayload,
  parseAndSanitizeBackupPayload,
  type BackupImportSummary,
} from './backupRestore.ts'
import { isTauriRuntime } from './runtime.ts'
import { buildUserScopedKey, getBibleLocalKV, listStudioDrafts } from '../services/localCache.ts'

export interface DesktopVaultStatus {
  appDataDir: string
  vaultDir: string
  filePath: string
  exists: boolean
  byteSize: number
  modifiedMs: number | null
}

export interface DesktopVaultSaveResult {
  ok: boolean
  filePath: string
  backupPath: string
  byteSize: number
  savedMs: number
}

export interface DesktopVaultLoadResult {
  exists: boolean
  filePath: string
  jsonPayload: string | null
  byteSize: number
  modifiedMs: number | null
  recoveredFromBackup?: boolean
}

interface TauriInvokeLike {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>
}

function getInvoke(): TauriInvokeLike['invoke'] | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInvokeLike }
  return typeof w.__TAURI_INTERNALS__?.invoke === 'function' ? w.__TAURI_INTERNALS__.invoke : null
}

export function isDesktopVaultAvailable(): boolean {
  return isTauriRuntime() && Boolean(getInvoke())
}

export function verifyVaultPayloadOwnership(rawJson: string, expectedUserId: string): {
  ok: boolean
  error?: string
} {
  if (!expectedUserId) return { ok: false, error: 'Missing authenticated user ID.' }
  let parsedRoot: unknown
  try {
    parsedRoot = JSON.parse(rawJson)
  } catch {
    return { ok: false, error: 'Vault snapshot JSON is malformed.' }
  }
  if (!parsedRoot || typeof parsedRoot !== 'object' || Array.isArray(parsedRoot)) {
    return { ok: false, error: 'Vault snapshot root must be an object.' }
  }
  const ownerId = (parsedRoot as Record<string, unknown>).accountId
  if (typeof ownerId !== 'string' || !ownerId.trim()) {
    return { ok: false, error: 'Vault snapshot is missing account attribution.' }
  }
  if (ownerId.trim() !== expectedUserId) {
    return { ok: false, error: 'Cross-account vault restoration blocked.' }
  }
  return { ok: true }
}

export async function getDesktopVaultStatus(accountId: string): Promise<DesktopVaultStatus | null> {
  const invoke = getInvoke()
  if (!isDesktopVaultAvailable() || !invoke || !accountId) return null
  try {
    return await invoke<DesktopVaultStatus>('get_desktop_vault_status', { accountId })
  } catch {
    return null
  }
}

export async function saveDesktopVaultSnapshot(
  accountId: string,
  jsonPayload: string
): Promise<DesktopVaultSaveResult | null> {
  const invoke = getInvoke()
  if (!isDesktopVaultAvailable() || !invoke || !accountId || !jsonPayload) return null
  return invoke<DesktopVaultSaveResult>('save_desktop_vault_snapshot', {
    accountId,
    jsonPayload,
  })
}

export async function loadDesktopVaultSnapshot(accountId: string): Promise<DesktopVaultLoadResult | null> {
  const invoke = getInvoke()
  if (!isDesktopVaultAvailable() || !invoke || !accountId) return null
  try {
    return await invoke<DesktopVaultLoadResult>('load_desktop_vault_snapshot', { accountId })
  } catch {
    return null
  }
}

export async function openDesktopVaultFolder(): Promise<{ ok: boolean; path?: string; error?: string }> {
  const invoke = getInvoke()
  if (!isDesktopVaultAvailable() || !invoke) {
    return { ok: false, error: 'Native AppData folder is only available inside the Windows desktop app.' }
  }
  try {
    const path = await invoke<string>('open_desktop_vault_folder')
    return { ok: true, path }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to open AppData vault folder.',
    }
  }
}

export function hasRestorableVaultItems(rawJson: string): boolean {
  const parsed = parseAndSanitizeBackupPayload(rawJson)
  if (!parsed.ok || !parsed.data) return false
  const d = parsed.data
  return Boolean(
    (d.presentationDrafts && d.presentationDrafts.length > 0) ||
      (d.bibleNotes && d.bibleNotes.length > 0) ||
      (d.bibleHighlights && Object.keys(d.bibleHighlights).length > 0) ||
      (d.bibleBookmarks && d.bibleBookmarks.length > 0) ||
      (d.bibleReadingHistory && d.bibleReadingHistory.length > 0) ||
      (d.bibleProgressCompleted && d.bibleProgressCompleted.length > 0) ||
      (d.bibleCompletedChapters && d.bibleCompletedChapters.length > 0) ||
      (d.journalEntries && d.journalEntries.length > 0) ||
      (d.servicePlans && d.servicePlans.length > 0) ||
      (d.localSongs && d.localSongs.length > 0) ||
      (d.localTemplates && d.localTemplates.length > 0) ||
      (d.customFonts && d.customFonts.length > 0)
  )
}

/**
 * Exports all account-scoped local state (drafts, Bible notes/highlights/bookmarks/progress,
 * journals, service plans, custom songs/templates/fonts, settings) and atomically writes
 * an OS-level mirror snapshot to %APPDATA%\app.lyricalchurch.desktop\vault\.
 * Never overwrites an already-populated vault with an empty snapshot unless forceOverwrite is true.
 */
export async function backupAccountToDesktopVault(params: {
  userId: string
  profile: Record<string, unknown> | null
  appSettings?: Record<string, unknown>
  forceOverwrite?: boolean
}): Promise<DesktopVaultSaveResult | null> {
  if (!isDesktopVaultAvailable() || !params.userId) return null
  try {
    let resolvedSettings = params.appSettings
    if (!resolvedSettings) {
      const settingsKey = buildUserScopedKey(params.userId, 'app_settings')
      resolvedSettings = settingsKey
        ? ((await getBibleLocalKV<Record<string, unknown>>(settingsKey)) ?? {})
        : {}
    }

    const payload = await exportFullUserBackupPayload({
      userId: params.userId,
      profile: params.profile,
      appSettings: resolvedSettings,
    })
    const serialized = JSON.stringify(payload)

    if (!params.forceOverwrite && !hasRestorableVaultItems(serialized)) {
      const existing = await loadDesktopVaultSnapshot(params.userId)
      if (existing?.exists && existing.jsonPayload && hasRestorableVaultItems(existing.jsonPayload)) {
        return null
      }
    }

    return await saveDesktopVaultSnapshot(params.userId, serialized)
  } catch {
    return null
  }
}

async function hasExistingLocalUserData(userId: string): Promise<boolean> {
  const [drafts, notes, highlights, bookmarks, completed, journals, plans, songs, templates] =
    await Promise.all([
      listStudioDrafts(userId),
      getBibleLocalKV<unknown[]>(`notes:${userId}`),
      getBibleLocalKV<Record<string, string>>(`highlights:${userId}`),
      getBibleLocalKV<string[]>(`bookmarks:${userId}`),
      getBibleLocalKV<string[]>(`bible_completed:${userId}`),
      getBibleLocalKV<unknown[]>(`journal:${userId}`),
      getBibleLocalKV<unknown[]>(`service_plans:${userId}`),
      getBibleLocalKV<unknown[]>(`lyricalchurch:${userId}:local_songs`),
      getBibleLocalKV<unknown[]>(`lyricalchurch:${userId}:local_templates`),
    ])

  return Boolean(
    drafts.length > 0 ||
      (notes && notes.length > 0) ||
      (highlights && Object.keys(highlights).length > 0) ||
      (bookmarks && bookmarks.length > 0) ||
      (completed && completed.length > 0) ||
      (journals && journals.length > 0) ||
      (plans && plans.length > 0) ||
      (songs && songs.length > 0) ||
      (templates && templates.length > 0)
  )
}

/**
 * Restores account data automatically from %APPDATA% vault if WebView2 IndexedDB is empty
 * (for example after reinstalling or switching Windows user profiles while preserving AppData).
 */
export async function restoreAccountFromDesktopVaultIfNeeded(userId: string): Promise<{
  restored: boolean
  recoveredFromBackup?: boolean
  summary?: BackupImportSummary
}> {
  if (!isDesktopVaultAvailable() || !userId) return { restored: false }
  const alreadyPopulated = await hasExistingLocalUserData(userId)
  if (alreadyPopulated) return { restored: false }

  const loaded = await loadDesktopVaultSnapshot(userId)
  if (!loaded?.exists || !loaded.jsonPayload) {
    return { restored: false }
  }

  const ownerCheck = verifyVaultPayloadOwnership(loaded.jsonPayload, userId)
  if (!ownerCheck.ok || !hasRestorableVaultItems(loaded.jsonPayload)) {
    return { restored: false }
  }

  const res = await importUserBackupPayload(loaded.jsonPayload, userId)
  return {
    restored: res.ok,
    recoveredFromBackup: loaded.recoveredFromBackup,
    summary: res.summary,
  }
}

export async function restoreAccountFromDesktopVaultNow(userId: string): Promise<{
  ok: boolean
  recoveredFromBackup?: boolean
  summary?: BackupImportSummary
  error?: string
}> {
  if (!isDesktopVaultAvailable() || !userId) {
    return { ok: false, error: 'Native AppData vault is only available in the Windows desktop app.' }
  }
  const loaded = await loadDesktopVaultSnapshot(userId)
  if (!loaded?.exists || !loaded.jsonPayload) {
    return { ok: false, error: 'No Windows AppData vault snapshot was found for this account yet.' }
  }

  const ownerCheck = verifyVaultPayloadOwnership(loaded.jsonPayload, userId)
  if (!ownerCheck.ok) {
    return { ok: false, error: ownerCheck.error || 'Vault ownership mismatch.' }
  }

  const res = await importUserBackupPayload(loaded.jsonPayload, userId)
  return {
    ...res,
    recoveredFromBackup: loaded.recoveredFromBackup,
  }
}
