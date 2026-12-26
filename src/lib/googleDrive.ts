/**
 * Official Google Identity Services (GIS) OAuth2 + Google Drive API v3 client
 * Minimal scope: `https://www.googleapis.com/auth/drive.file`
 * - Only accesses files explicitly uploaded by or opened for LyricalChurch.
 * - Tokens stay per-user in memory / sessionStorage (never persisted in public tables
 *   or leaked across account switches).
 * - Never exposes private Bible journal notes via public Drive permissions.
 */

export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'

export type DriveConnectionStatus = 'not_configured' | 'disconnected' | 'connected' | 'revoked'

export interface DriveConnectionState {
  status: DriveConnectionStatus
  userId: string | null
  accountEmail?: string
  expiresAtMs?: number
  errorMessage?: string
}

export interface DriveVideoItem {
  id: string
  name: string
  mimeType: string
  size?: string
  thumbnailLink?: string
  webViewLink?: string
  modifiedTime?: string
}

interface GoogleTokenResponse {
  access_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

interface GoogleWindow {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (cfg: {
          client_id: string
          scope: string
          callback: (resp: GoogleTokenResponse) => void
          error_callback?: (err: { type?: string; message?: string }) => void
        }) => { requestAccessToken: (opts?: { prompt?: string }) => void }
        revoke: (token: string, done?: () => void) => void
      }
    }
  }
}

const TOKEN_SESSION_PREFIX = 'lc_gdrive_token:'

interface CachedToken {
  accessToken: string
  expiresAtMs: number
  accountEmail?: string
}

export function getGoogleDriveClientId(): string {
  const meta = import.meta as unknown as { env?: Record<string, string | undefined> }
  return (meta.env?.VITE_GOOGLE_CLIENT_ID || '').trim()
}

export function isGoogleDriveConfigured(): boolean {
  return Boolean(getGoogleDriveClientId())
}

function getStoredToken(userId: string): CachedToken | null {
  try {
    const raw = window.sessionStorage.getItem(`${TOKEN_SESSION_PREFIX}${userId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as CachedToken
    if (!parsed.accessToken || Date.now() >= parsed.expiresAtMs - 15_000) {
      window.sessionStorage.removeItem(`${TOKEN_SESSION_PREFIX}${userId}`)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function setStoredToken(userId: string, token: CachedToken | null): void {
  try {
    const key = `${TOKEN_SESSION_PREFIX}${userId}`
    if (!token) {
      window.sessionStorage.removeItem(key)
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(token))
    }
  } catch {
    // Ignore sessionStorage unavailable
  }
}

export function getDriveConnectionState(userId: string | null | undefined): DriveConnectionState {
  if (!isGoogleDriveConfigured()) {
    return { status: 'not_configured', userId: userId ?? null }
  }
  if (!userId) {
    return { status: 'disconnected', userId: null }
  }
  const tok = getStoredToken(userId)
  if (!tok) {
    return { status: 'disconnected', userId }
  }
  return {
    status: 'connected',
    userId,
    accountEmail: tok.accountEmail,
    expiresAtMs: tok.expiresAtMs,
  }
}

async function ensureGisLoaded(): Promise<void> {
  const w = window as unknown as GoogleWindow
  if (w.google?.accounts?.oauth2) return

  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-lc-gis="true"]')
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => reject(new Error('Could not load Google OAuth library.')), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.dataset.lcGis = 'true'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Could not load Google OAuth library (check internet connection).'))
    document.head.appendChild(script)
  })
}

export async function connectGoogleDrive(userId: string): Promise<DriveConnectionState> {
  const clientId = getGoogleDriveClientId()
  if (!clientId) {
    console.debug('[LyricalChurch Drive] Google Drive OAuth client ID is not configured in environment.')
    return {
      status: 'not_configured',
      userId,
      errorMessage:
        'Google Drive is currently unavailable. You can still write your testimony or attach a video link.',
    }
  }
  await ensureGisLoaded()
  const w = window as unknown as GoogleWindow
  const oauth2 = w.google?.accounts?.oauth2
  if (!oauth2) {
    console.debug('[LyricalChurch Drive] Google Identity Services failed to initialize.')
    return {
      status: 'disconnected',
      userId,
      errorMessage:
        'Google Drive could not start right now. Please try again, or attach a video link instead.',
    }
  }

  return new Promise((resolve) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          console.debug('[LyricalChurch Drive] OAuth token response error:', resp.error, resp.error_description)
          const isRevoked = /access_denied|invalid_grant/i.test(resp.error || '')
          resolve({
            status: isRevoked ? 'revoked' : 'disconnected',
            userId,
            errorMessage: isRevoked
              ? 'Google Drive sign-in was cancelled or permission was denied.'
              : 'Could not connect to Google Drive. Please try again.',
          })
          return
        }
        const expiresAtMs = Date.now() + Math.max(60, Number(resp.expires_in || 3600)) * 1000
        setStoredToken(userId, { accessToken: resp.access_token, expiresAtMs })
        resolve({ status: 'connected', userId, expiresAtMs })
      },
      error_callback: (err) => {
        console.debug('[LyricalChurch Drive] OAuth popup error:', err.type, err.message)
        resolve({
          status: 'disconnected',
          userId,
          errorMessage: 'The Google sign-in window closed before connecting. Please try again.',
        })
      },
    })
    client.requestAccessToken({ prompt: 'consent' })
  })
}

export function disconnectGoogleDrive(userId: string): DriveConnectionState {
  const existing = getStoredToken(userId)
  setStoredToken(userId, null)
  const w = window as unknown as GoogleWindow
  if (existing?.accessToken && w.google?.accounts?.oauth2?.revoke) {
    try {
      w.google.accounts.oauth2.revoke(existing.accessToken)
    } catch {
      // Ignore revoke callback errors cleanly
    }
  }
  return {
    status: isGoogleDriveConfigured() ? 'disconnected' : 'not_configured',
    userId,
  }
}

export function clearAllGoogleDriveTokens(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return
  try {
    const keys: string[] = []
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i)
      if (k && k.startsWith(TOKEN_SESSION_PREFIX)) {
        keys.push(k)
      }
    }
    for (const k of keys) {
      window.sessionStorage.removeItem(k)
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
}

export async function listDriveVideos(userId: string): Promise<{
  files: DriveVideoItem[]
  status: DriveConnectionStatus
  error?: string
}> {
  const tok = getStoredToken(userId)
  if (!tok) {
    return {
      files: [],
      status: isGoogleDriveConfigured() ? 'disconnected' : 'not_configured',
      error: 'Connect your Google Drive account to browse authorized videos.',
    }
  }

  const q = encodeURIComponent("trashed = false and mimeType contains 'video/'")
  const fields = encodeURIComponent('files(id,name,mimeType,size,thumbnailLink,webViewLink,modifiedTime)')
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=modifiedTime desc&pageSize=25`,
    { headers: { Authorization: `Bearer ${tok.accessToken}` } }
  )

  if (res.status === 401 || res.status === 403) {
    setStoredToken(userId, null)
    return {
      files: [],
      status: 'revoked',
      error: 'Google Drive permission expired or was revoked. Please reconnect Google Drive.',
    }
  }
  if (!res.ok) {
    console.debug(`[LyricalChurch Drive] Drive file listing failed with HTTP ${res.status}`)
    return {
      files: [],
      status: 'connected',
      error: 'Could not load your Google Drive videos right now. Please try again in a moment.',
    }
  }

  const payload = (await res.json()) as { files?: DriveVideoItem[] }
  return { files: payload.files ?? [], status: 'connected' }
}

/**
 * Uploads a testimony video strictly into the user's own Google Drive.
 * Never sets public link-sharing permissions (`permissions` untouched -> private by default).
 */
export async function uploadVideoToDrive(
  userId: string,
  file: File,
  description = 'LyricalChurch Testimony Video Draft'
): Promise<{ file: DriveVideoItem | null; status: DriveConnectionStatus; error?: string }> {
  const tok = getStoredToken(userId)
  if (!tok) {
    return {
      file: null,
      status: isGoogleDriveConfigured() ? 'disconnected' : 'not_configured',
      error: 'Connect your Google Drive account before uploading video.',
    }
  }
  if (!file.type.startsWith('video/')) {
    return { file: null, status: 'connected', error: 'Please choose a valid video file (MP4, WebM, MOV).' }
  }
  if (file.size > 250 * 1024 * 1024) {
    return { file: null, status: 'connected', error: 'Video exceeds 250 MB browser upload limit.' }
  }

  const metadata = {
    name: file.name,
    mimeType: file.type,
    description,
  }
  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
  form.append('file', file)

  const fields = encodeURIComponent('id,name,mimeType,size,thumbnailLink,webViewLink,modifiedTime')
  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=${fields}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok.accessToken}` },
      body: form,
    }
  )

  if (res.status === 401 || res.status === 403) {
    setStoredToken(userId, null)
    return {
      file: null,
      status: 'revoked',
      error: 'Google Drive access was revoked or expired. Reconnect and try again.',
    }
  }
  if (!res.ok) {
    console.debug(`[LyricalChurch Drive] Drive upload failed with HTTP ${res.status}`)
    return {
      file: null,
      status: 'connected',
      error: 'We could not upload that video to Google Drive. You can try again or paste a video link instead.',
    }
  }

  const uploaded = (await res.json()) as DriveVideoItem
  return { file: uploaded, status: 'connected' }
}

/**
 * Uploads an encrypted-safe JSON account backup strictly into the user's own Google Drive (`drive.file` scope).
 */
export async function uploadBackupToDrive(
  userId: string,
  filename: string,
  jsonContent: string
): Promise<{ file: DriveVideoItem | null; status: DriveConnectionStatus; error?: string }> {
  const tok = getStoredToken(userId)
  if (!tok) {
    return {
      file: null,
      status: isGoogleDriveConfigured() ? 'disconnected' : 'not_configured',
      error: 'Connect your Google Drive account before saving a cloud backup.',
    }
  }
  const metadata = {
    name: filename,
    mimeType: 'application/json',
    description: 'LyricalChurch Personal Backup Archive (credentials stripped)',
  }
  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
  form.append('file', new Blob([jsonContent], { type: 'application/json' }), filename)

  const fields = encodeURIComponent('id,name,mimeType,size,modifiedTime')
  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=${fields}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok.accessToken}` },
      body: form,
    }
  )

  if (res.status === 401 || res.status === 403) {
    setStoredToken(userId, null)
    return {
      file: null,
      status: 'revoked',
      error: 'Google Drive authorization expired or revoked. Please reconnect.',
    }
  }
  if (!res.ok) {
    return {
      file: null,
      status: 'connected',
      error: `Google Drive backup upload failed (HTTP ${res.status}).`,
    }
  }
  const uploaded = (await res.json()) as DriveVideoItem
  return { file: uploaded, status: 'connected' }
}

export async function listDriveBackups(userId: string): Promise<{
  files: DriveVideoItem[]
  status: DriveConnectionStatus
  error?: string
}> {
  const tok = getStoredToken(userId)
  if (!tok) {
    return {
      files: [],
      status: isGoogleDriveConfigured() ? 'disconnected' : 'not_configured',
      error: 'Connect Google Drive to view saved backups.',
    }
  }
  const q = encodeURIComponent("trashed = false and mimeType = 'application/json' and name contains 'lyricalchurch-backup-'")
  const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime)')
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=modifiedTime desc&pageSize=15`,
    { headers: { Authorization: `Bearer ${tok.accessToken}` } }
  )
  if (res.status === 401 || res.status === 403) {
    setStoredToken(userId, null)
    return {
      files: [],
      status: 'revoked',
      error: 'Google Drive authorization expired or revoked.',
    }
  }
  if (!res.ok) {
    return {
      files: [],
      status: 'connected',
      error: `Could not list Google Drive backups (HTTP ${res.status}).`,
    }
  }
  const payload = (await res.json()) as { files?: DriveVideoItem[] }
  return { files: payload.files ?? [], status: 'connected' }
}

export async function downloadDriveBackupContent(
  userId: string,
  fileId: string
): Promise<{ json: string | null; status: DriveConnectionStatus; error?: string }> {
  const tok = getStoredToken(userId)
  if (!tok) {
    return {
      json: null,
      status: isGoogleDriveConfigured() ? 'disconnected' : 'not_configured',
      error: 'Connect Google Drive to restore a backup.',
    }
  }
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${tok.accessToken}` } }
  )
  if (res.status === 401 || res.status === 403) {
    setStoredToken(userId, null)
    return { json: null, status: 'revoked', error: 'Google Drive session expired. Please reconnect.' }
  }
  if (!res.ok) {
    return { json: null, status: 'connected', error: `Failed to download backup (HTTP ${res.status}).` }
  }
  return { json: await res.text(), status: 'connected' }
}

export function isValidSafeDriveOrVideoUrl(url: string): boolean {
  const trimmed = (url || '').trim()
  if (!trimmed || /[\s<>'"\\]/.test(trimmed)) return false
  try {
    const u = new URL(trimmed)
    return u.protocol === 'https:'
  } catch {
    return false
  }
}

export interface ParsedGoogleDriveShareUrl {
  valid: boolean
  kind?: 'file' | 'folder'
  id?: string
  canonicalUrl?: string
  error?: string
}

/**
 * Parses and validates user-pasted Google Drive file or folder links:
 * - https://drive.google.com/file/d/<ID>/view...
 * - https://drive.google.com/open?id=<ID>
 * - https://drive.google.com/uc?id=<ID>
 * - https://drive.google.com/drive/folders/<ID>
 * - https://drive.google.com/drive/u/0/folders/<ID>
 */
export function parseGoogleDriveShareUrl(rawUrl: string): ParsedGoogleDriveShareUrl {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) {
    return { valid: false, error: 'Enter a Google Drive file or folder link.' }
  }
  if (/[\s<>'"\\]/.test(trimmed)) {
    return { valid: false, error: 'Link contains invalid characters or spaces.' }
  }
  let parsed: URL
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  } catch {
    return { valid: false, error: 'Please enter a valid Google Drive URL.' }
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Google Drive link must use https://.' }
  }
  const host = parsed.hostname.toLowerCase()
  if (host !== 'drive.google.com' && host !== 'docs.google.com') {
    return { valid: false, error: 'Link must point to drive.google.com (file or folder link).' }
  }

  const folderMatch = /^\/drive(?:\/u\/\d+)?\/folders\/([a-zA-Z0-9_-]{10,})/i.exec(parsed.pathname)
  if (folderMatch?.[1]) {
    const id = folderMatch[1]
    return {
      valid: true,
      kind: 'folder',
      id,
      canonicalUrl: `https://drive.google.com/drive/folders/${id}`,
    }
  }

  const fileMatch = /^\/file\/d\/([a-zA-Z0-9_-]{10,})/i.exec(parsed.pathname)
  if (fileMatch?.[1]) {
    const id = fileMatch[1]
    return {
      valid: true,
      kind: 'file',
      id,
      canonicalUrl: `https://drive.google.com/file/d/${id}/view`,
    }
  }

  const queryId = parsed.searchParams.get('id')?.trim()
  if (queryId && /^[a-zA-Z0-9_-]{10,}$/.test(queryId)) {
    return {
      valid: true,
      kind: 'file',
      id: queryId,
      canonicalUrl: `https://drive.google.com/file/d/${queryId}/view`,
    }
  }

  return {
    valid: false,
    error: 'Unrecognized Google Drive file or folder link format (expected /file/d/... or /drive/folders/...).',
  }
}
