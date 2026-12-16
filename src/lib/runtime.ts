import { isTauri } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'

export type AppRuntime = 'tauri' | 'pwa' | 'web'

const SAFE_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:'])

/**
 * Safely detects whether the app is running inside the Tauri v2 WebView.
 * Uses the official @tauri-apps/api/core `isTauri()` check with SSR/Node safety.
 */
export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return isTauri() || Boolean((window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  } catch {
    return Boolean((window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  }
}

/**
 * Detects whether the app is running as an installed Progressive Web App.
 * Always returns false inside the native Tauri desktop wrapper.
 */
export function isInstalledPwa(): boolean {
  if (typeof window === 'undefined' || isTauriRuntime()) return false
  try {
    return (
      window.matchMedia?.('(display-mode: standalone)').matches === true ||
      (window.navigator as { standalone?: boolean }).standalone === true
    )
  } catch {
    return false
  }
}

/**
 * Distinguishes between 'tauri' desktop, 'pwa' installed web app, and 'web' browser.
 */
export function getAppRuntime(): AppRuntime {
  if (isTauriRuntime()) return 'tauri'
  if (isInstalledPwa()) return 'pwa'
  return 'web'
}

/**
 * Validates external URLs strictly against http:, https:, and mailto:.
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol)
  } catch {
    return false
  }
}

/**
 * Opens an external URL cleanly: via the Tauri opener plugin on desktop,
 * or via window.open(..., '_blank', 'noopener,noreferrer') in web/PWA.
 */
export async function openExternalUrl(rawUrl: string): Promise<boolean> {
  if (!isSafeExternalUrl(rawUrl)) return false

  if (isTauriRuntime()) {
    try {
      await openUrl(rawUrl)
      return true
    } catch {
      return false
    }
  }

  if (typeof window !== 'undefined') {
    window.open(rawUrl, '_blank', 'noopener,noreferrer')
    return true
  }
  return false
}

let desktopLinkHandlerInstalled = false

/**
 * Intercepts external link clicks inside Tauri desktop so untrusted URLs
 * open in the OS default browser rather than navigating the WebView window.
 */
export function installDesktopExternalLinkHandler(): void {
  if (desktopLinkHandlerInstalled || typeof document === 'undefined' || !isTauriRuntime()) {
    return
  }
  desktopLinkHandlerInstalled = true

  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!anchor) return

    const href = anchor.getAttribute('href')?.trim()
    if (!href || href.startsWith('#') || href.startsWith('/')) return

    try {
      const parsed = new URL(href, window.location.origin)
      const isMailto = parsed.protocol === 'mailto:'
      const isDifferentOrigin = parsed.origin !== window.location.origin
      if ((isMailto || isDifferentOrigin) && SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
        event.preventDefault()
        void openExternalUrl(parsed.toString())
      }
    } catch {
      // Ignore malformed relative hrefs
    }
  })
}
