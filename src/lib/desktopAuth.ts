import { DESKTOP_OAUTH_CALLBACK_URL } from './appOrigin.ts'
import { isTauriRuntime } from './runtime.ts'

export const DESKTOP_AUTH_CALLBACK_PREFIX = DESKTOP_OAUTH_CALLBACK_URL
export const DESKTOP_AUTH_ATTEMPT_TTL_MS = 5 * 60 * 1000
export const PENDING_DESKTOP_AUTH_STORAGE_KEY = 'lc_desktop_oauth_pending_v1'
export const CANCELLED_DESKTOP_AUTH_STORAGE_KEY = 'lc_desktop_oauth_cancelled_v1'
const CONSUMED_CODES_STORAGE_KEY = 'lc_desktop_oauth_consumed_v1'

export type DesktopOAuthProvider = 'google' | 'azure' | 'apple'

export interface PendingDesktopOAuthAttempt {
  attemptId: string
  provider: DesktopOAuthProvider
  startedAt: number
  expiresAt: number
}

export interface DesktopAuthUiState {
  pending: boolean
  provider: DesktopOAuthProvider | null
  statusMessage: string | null
  error: string | null
}

export type ParsedDesktopAuthCallback =
  | { ok: true; code: string }
  | {
      ok: false
      reason: 'invalid_url' | 'insecure_tokens' | 'provider_error'
      cancelled?: boolean
      error: string
    }

const memoryConsumedCodes = new Set<string>()
const inflightAuthCodes = new Set<string>()

function safeStorageGet(storage: Storage | undefined, key: string): string | null {
  try {
    return storage ? storage.getItem(key) : null
  } catch {
    return null
  }
}

function safeStorageSet(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value)
  } catch {
    // Ignore quota or restricted storage failures
  }
}

function safeStorageRemove(storage: Storage | undefined, key: string): void {
  try {
    storage?.removeItem(key)
  } catch {
    // Ignore restricted storage failures
  }
}

function getLocalStorageSafe(): Storage | undefined {
  return typeof window !== 'undefined' ? window.localStorage : undefined
}

function getSessionStorageSafe(): Storage | undefined {
  return typeof window !== 'undefined' ? window.sessionStorage : undefined
}

function generateAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `attempt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

export function isValidDesktopAuthCallbackUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > 4096 || /[\u0000-\u001F\u007F]/.test(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    return (
      parsed.protocol.toLowerCase() === 'lyricalchurch:' &&
      parsed.hostname.toLowerCase() === 'auth' &&
      parsed.pathname.replace(/\/+$/, '').toLowerCase() === '/callback'
    )
  } catch {
    return false
  }
}

export function parseDesktopAuthCallbackUrl(rawUrl: string): ParsedDesktopAuthCallback {
  if (!isValidDesktopAuthCallbackUrl(rawUrl)) {
    return {
      ok: false,
      reason: 'invalid_url',
      error: 'Invalid desktop authentication callback URL.',
    }
  }

  const parsed = new URL(rawUrl.trim())
  const searchParams = new URLSearchParams(parsed.search)
  const hashRaw = parsed.hash ? parsed.hash.replace(/^#/, '') : ''
  const hashParams = new URLSearchParams(hashRaw)

  if (
    searchParams.has('access_token') ||
    searchParams.has('refresh_token') ||
    hashParams.has('access_token') ||
    hashParams.has('refresh_token')
  ) {
    return {
      ok: false,
      reason: 'insecure_tokens',
      error: 'Insecure token callback rejected. Desktop authentication requires PKCE authorization code flow.',
    }
  }

  const errCode = searchParams.get('error') || hashParams.get('error')
  const errDesc = searchParams.get('error_description') || hashParams.get('error_description')
  if (errCode || errDesc) {
    const descLower = `${errCode || ''} ${errDesc || ''}`.toLowerCase()
    const isCancel =
      descLower.includes('access_denied') ||
      descLower.includes('cancel') ||
      descLower.includes('closed')
    return {
      ok: false,
      reason: 'provider_error',
      cancelled: isCancel,
      error: isCancel
        ? 'Sign-in was cancelled in your browser. You can try again anytime.'
        : (errDesc || errCode || 'Authentication failed in your browser.'),
    }
  }

  const code = (searchParams.get('code') || '').trim()
  if (!code || code.length > 1024) {
    return {
      ok: false,
      reason: 'invalid_url',
      error: 'Authentication callback was missing a valid authorization code.',
    }
  }

  return { ok: true, code }
}

export function beginDesktopOAuthAttempt(
  provider: DesktopOAuthProvider,
  now = Date.now(),
  ttlMs = DESKTOP_AUTH_ATTEMPT_TTL_MS
): PendingDesktopOAuthAttempt {
  const attempt: PendingDesktopOAuthAttempt = {
    attemptId: generateAttemptId(),
    provider,
    startedAt: now,
    expiresAt: now + ttlMs,
  }
  const ls = getLocalStorageSafe()
  safeStorageRemove(ls, CANCELLED_DESKTOP_AUTH_STORAGE_KEY)
  safeStorageSet(ls, PENDING_DESKTOP_AUTH_STORAGE_KEY, JSON.stringify(attempt))
  return attempt
}

export function getPendingDesktopOAuthAttempt(
  now = Date.now()
): {
  status: 'active' | 'expired' | 'cancelled' | 'none'
  attempt: PendingDesktopOAuthAttempt | null
} {
  const ls = getLocalStorageSafe()
  const raw = safeStorageGet(ls, PENDING_DESKTOP_AUTH_STORAGE_KEY)
  if (!raw) {
    const cancelledRaw = safeStorageGet(ls, CANCELLED_DESKTOP_AUTH_STORAGE_KEY)
    if (cancelledRaw) {
      const ts = Number(cancelledRaw)
      if (Number.isFinite(ts) && now - ts < DESKTOP_AUTH_ATTEMPT_TTL_MS) {
        return { status: 'cancelled', attempt: null }
      }
      safeStorageRemove(ls, CANCELLED_DESKTOP_AUTH_STORAGE_KEY)
    }
    return { status: 'none', attempt: null }
  }

  try {
    const parsed = JSON.parse(raw) as Partial<PendingDesktopOAuthAttempt>
    if (
      !parsed ||
      typeof parsed.attemptId !== 'string' ||
      typeof parsed.startedAt !== 'number' ||
      typeof parsed.expiresAt !== 'number'
    ) {
      safeStorageRemove(ls, PENDING_DESKTOP_AUTH_STORAGE_KEY)
      return { status: 'none', attempt: null }
    }
    const normalized: PendingDesktopOAuthAttempt = {
      attemptId: parsed.attemptId,
      provider: parsed.provider || 'google',
      startedAt: parsed.startedAt,
      expiresAt: parsed.expiresAt,
    }
    if (now > normalized.expiresAt) {
      safeStorageRemove(ls, PENDING_DESKTOP_AUTH_STORAGE_KEY)
      return { status: 'expired', attempt: normalized }
    }
    return { status: 'active', attempt: normalized }
  } catch {
    safeStorageRemove(ls, PENDING_DESKTOP_AUTH_STORAGE_KEY)
    return { status: 'none', attempt: null }
  }
}

export function cancelDesktopOAuthAttempt(now = Date.now()): void {
  const ls = getLocalStorageSafe()
  safeStorageRemove(ls, PENDING_DESKTOP_AUTH_STORAGE_KEY)
  safeStorageSet(ls, CANCELLED_DESKTOP_AUTH_STORAGE_KEY, String(now))
}

export function clearDesktopOAuthAttempt(): void {
  const ls = getLocalStorageSafe()
  safeStorageRemove(ls, PENDING_DESKTOP_AUTH_STORAGE_KEY)
  safeStorageRemove(ls, CANCELLED_DESKTOP_AUTH_STORAGE_KEY)
}

export function hasConsumedDesktopAuthCode(code: string): boolean {
  if (!code) return false
  if (memoryConsumedCodes.has(code) || inflightAuthCodes.has(code)) return true
  const raw = safeStorageGet(getSessionStorageSafe(), CONSUMED_CODES_STORAGE_KEY)
  if (!raw) return false
  try {
    const list = JSON.parse(raw) as unknown
    return Array.isArray(list) && list.includes(code)
  } catch {
    return false
  }
}

export function markDesktopAuthCodeConsumed(code: string): void {
  if (!code) return
  memoryConsumedCodes.add(code)
  const ss = getSessionStorageSafe()
  let list: string[] = []
  const raw = safeStorageGet(ss, CONSUMED_CODES_STORAGE_KEY)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        list = parsed.filter((x): x is string => typeof x === 'string')
      }
    } catch {
      list = []
    }
  }
  if (!list.includes(code)) {
    list.push(code)
  }
  safeStorageSet(ss, CONSUMED_CODES_STORAGE_KEY, JSON.stringify(list.slice(-25)))
}

export function resetDesktopAuthReplayCacheForTest(): void {
  memoryConsumedCodes.clear()
  inflightAuthCodes.clear()
}

export async function processDesktopAuthCallback(params: {
  rawUrl: string
  now?: number
  hasActiveSession?: boolean
  exchangeCode: (code: string) => Promise<{ error: string | null }>
  clearRustPending?: () => Promise<void>
}): Promise<{
  handled: boolean
  ok: boolean
  error: string | null
  cancelled?: boolean
}> {
  const now = params.now ?? Date.now()
  if (params.clearRustPending) {
    await params.clearRustPending().catch(() => {})
  }

  const parsed = parseDesktopAuthCallbackUrl(params.rawUrl)
  if (!parsed.ok) {
    clearDesktopOAuthAttempt()
    return {
      handled: true,
      ok: false,
      cancelled: parsed.cancelled,
      error: parsed.error,
    }
  }

  const code = parsed.code
  if (hasConsumedDesktopAuthCode(code)) {
    if (params.hasActiveSession) {
      return { handled: true, ok: true, error: null }
    }
    return {
      handled: true,
      ok: false,
      error: 'This authentication callback has already been used. Please sign in again.',
    }
  }

  const pendingState = getPendingDesktopOAuthAttempt(now)
  if (pendingState.status === 'expired') {
    return {
      handled: true,
      ok: false,
      error: 'Your browser sign-in attempt expired. Please click Continue with Google again.',
    }
  }
  if (pendingState.status === 'cancelled') {
    clearDesktopOAuthAttempt()
    return {
      handled: true,
      ok: false,
      cancelled: true,
      error: 'Sign-in was cancelled. Click Continue with Google to start a fresh sign-in.',
    }
  }
  if (pendingState.status === 'none') {
    return {
      handled: true,
      ok: false,
      error: 'No active desktop sign-in request matches this callback. Please sign in from LyricalChurch.',
    }
  }

  inflightAuthCodes.add(code)
  markDesktopAuthCodeConsumed(code)
  clearDesktopOAuthAttempt()

  try {
    const res = await params.exchangeCode(code)
    if (res.error) {
      return {
        handled: true,
        ok: false,
        error: res.error,
      }
    }
    return { handled: true, ok: true, error: null }
  } finally {
    inflightAuthCodes.delete(code)
  }
}

interface TauriInvokeLike {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>
}

function getInvoke(): TauriInvokeLike['invoke'] | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInvokeLike }
  return typeof w.__TAURI_INTERNALS__?.invoke === 'function' ? w.__TAURI_INTERNALS__.invoke : null
}

export async function takePendingDesktopAuthCallbackInvoke(): Promise<string | null> {
  const invoke = getInvoke()
  if (!isTauriRuntime() || !invoke) return null
  try {
    const res = await invoke<string | null>('take_pending_desktop_auth_callback')
    return typeof res === 'string' && res.trim() ? res.trim() : null
  } catch {
    return null
  }
}

export async function clearPendingDesktopAuthCallbackInvoke(): Promise<void> {
  const invoke = getInvoke()
  if (!isTauriRuntime() || !invoke) return
  try {
    await invoke('clear_pending_desktop_auth_callback')
  } catch {
    // Ignore cleanup errors
  }
}

export async function focusDesktopMainWindowInvoke(): Promise<void> {
  const invoke = getInvoke()
  if (!isTauriRuntime() || !invoke) return
  try {
    await invoke('focus_desktop_main_window')
  } catch {
    // Ignore window focus errors
  }
}

export async function getDesktopDeepLinkCurrentUrls(): Promise<string[]> {
  if (!isTauriRuntime()) return []
  try {
    const mod = await import('@tauri-apps/plugin-deep-link')
    const urls = await mod.getCurrent()
    return Array.isArray(urls) ? urls.filter((u): u is string => typeof u === 'string') : []
  } catch {
    return []
  }
}

export async function subscribeDesktopAuthCallbacks(
  onCallbackUrl: (url: string) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {}
  const unlisteners: Array<() => void> = []

  try {
    const evMod = await import('@tauri-apps/api/event')
    const unlistenCustom = await evMod.listen<string>('desktop-auth-callback', (event) => {
      if (typeof event.payload === 'string' && event.payload.trim()) {
        onCallbackUrl(event.payload.trim())
      }
    })
    unlisteners.push(unlistenCustom)
  } catch {
    // Ignore in restricted environments
  }

  try {
    const dlMod = await import('@tauri-apps/plugin-deep-link')
    const unlistenOpen = await dlMod.onOpenUrl((urls) => {
      for (const u of urls) {
        if (typeof u === 'string' && isValidDesktopAuthCallbackUrl(u)) {
          onCallbackUrl(u.trim())
          break
        }
      }
    })
    unlisteners.push(unlistenOpen)
  } catch {
    // Ignore if deep-link plugin listener unavailable
  }

  return () => {
    for (const fn of unlisteners) {
      try {
        fn()
      } catch {
        // Ignore
      }
    }
  }
}
