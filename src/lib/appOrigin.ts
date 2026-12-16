import { isTauriRuntime } from './runtime.ts'

export const CANONICAL_APP_URL = 'https://lyrical-church.vercel.app'

export function getAppOrigin(): string {
  const configured = import.meta.env?.VITE_APP_URL as string | undefined
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '')
  }
  if (isTauriRuntime()) {
    return CANONICAL_APP_URL
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin.replace(/\/+$/, '')
    if (/^(https?:\/\/(localhost|127\.0\.0\.1|tauri\.localhost)(:\d+)?|tauri:\/\/localhost)$/i.test(origin)) {
      return CANONICAL_APP_URL
    }
    return origin
  }
  return CANONICAL_APP_URL
}
