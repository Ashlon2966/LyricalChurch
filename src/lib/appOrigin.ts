import { isTauriRuntime } from './runtime.ts'

export const CANONICAL_APP_URL = 'https://lyrical-church.vercel.app'
export const CUSTOM_DOMAIN_APP_URL = 'https://www.lyricalchurch.ashy404.cv'
export const DESKTOP_OAUTH_CALLBACK_URL = 'lyricalchurch://auth/callback'

export interface AuthOriginOverrides {
  isTauri?: boolean
  origin?: string | null
  configuredAppUrl?: string | null
}

const NON_WEB_ORIGIN_REGEX = /^(https?:\/\/tauri\.localhost(:\d+)?|tauri:\/\/localhost)$/i

/**
 * Returns the canonical public share/invite/remote origin (`https://lyrical-church.vercel.app`)
 * configured via `VITE_APP_URL` or defaulting to `CANONICAL_APP_URL`.
 */
export function getShareOrigin(overrides?: AuthOriginOverrides): string {
  const configured =
    overrides?.configuredAppUrl !== undefined
      ? overrides.configuredAppUrl
      : ((import.meta.env?.VITE_APP_URL as string | undefined) ?? null)
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '')
  }

  return CANONICAL_APP_URL
}

/**
 * Alias preserved for existing share/invite/remote callers and tests.
 */
export function getAppOrigin(overrides?: AuthOriginOverrides): string {
  return getShareOrigin(overrides)
}

/**
 * Returns the active environment's origin for Supabase Auth redirects:
 * - Localhost (`http://localhost:5173`) -> `http://localhost:5173`
 * - Vercel Preview (`https://...vercel.app`) -> exact preview origin
 * - Production (`https://lyrical-church.vercel.app`) -> production origin
 * - Tauri desktop / SSR -> falls back to configured URL or `CANONICAL_APP_URL`
 */
export function getAuthRedirectOrigin(overrides?: AuthOriginOverrides): string {
  const runningInTauri = overrides?.isTauri ?? isTauriRuntime()
  const rawOrigin =
    overrides?.origin !== undefined
      ? overrides.origin
      : typeof window !== 'undefined'
        ? window.location?.origin
        : null
  const cleanOrigin = rawOrigin?.trim().replace(/\/+$/, '') ?? ''

  if (!runningInTauri && cleanOrigin && /^https?:\/\//i.test(cleanOrigin) && !NON_WEB_ORIGIN_REGEX.test(cleanOrigin)) {
    return cleanOrigin
  }

  const configured =
    overrides?.configuredAppUrl !== undefined
      ? overrides.configuredAppUrl
      : ((import.meta.env?.VITE_APP_URL as string | undefined) ?? null)
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '')
  }

  return CANONICAL_APP_URL
}

export function buildSignupCallbackUrl(overrides?: AuthOriginOverrides): string {
  return `${getAuthRedirectOrigin(overrides)}/auth/callback?flow=signup`
}

export function buildOAuthCallbackUrl(overrides?: AuthOriginOverrides): string {
  const runningInTauri = overrides?.isTauri ?? isTauriRuntime()
  if (runningInTauri) {
    return DESKTOP_OAUTH_CALLBACK_URL
  }
  return `${getAuthRedirectOrigin(overrides)}/auth/callback?flow=oauth`
}

export function buildPasswordRecoveryUrl(overrides?: AuthOriginOverrides): string {
  return `${getAuthRedirectOrigin(overrides)}/auth/callback?flow=recovery`
}

export function buildEmailChangeCallbackUrl(overrides?: AuthOriginOverrides): string {
  return `${getAuthRedirectOrigin(overrides)}/auth/callback?flow=email_change`
}
