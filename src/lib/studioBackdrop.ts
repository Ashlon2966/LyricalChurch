import { isApprovedHeroImageUrl } from './heroBranding.ts'

export interface StudioBackdropConfig {
  imageUrl: string
  blurPx: number
  overlayOpacity: number
  source: 'default' | 'global' | 'personal'
  updatedAt?: string | null
}

export const DEFAULT_STUDIO_BACKDROP: StudioBackdropConfig = {
  imageUrl: '',
  blurPx: 14,
  overlayOpacity: 0.62,
  source: 'default',
  updatedAt: null,
}

export function isValidStudioBackdropImageUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 650_000) return false
  if (isApprovedHeroImageUrl(trimmed)) return true
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return true
  if (/[\s<>'"\\;]/.test(trimmed) || [...trimmed].some((ch) => ch.charCodeAt(0) < 32)) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
  } catch {
    return false
  }
}

export function sanitizeStudioBackdropConfig(
  raw: unknown,
  fallbackSource: 'global' | 'personal' = 'personal'
): StudioBackdropConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_STUDIO_BACKDROP, source: 'default' }
  }
  const obj = raw as Record<string, unknown>
  const imageUrl = isValidStudioBackdropImageUrl(obj.imageUrl) ? obj.imageUrl.trim() : ''
  const rawBlur = typeof obj.blurPx === 'number' && Number.isFinite(obj.blurPx) ? obj.blurPx : DEFAULT_STUDIO_BACKDROP.blurPx
  const rawOverlay =
    typeof obj.overlayOpacity === 'number' && Number.isFinite(obj.overlayOpacity)
      ? obj.overlayOpacity
      : DEFAULT_STUDIO_BACKDROP.overlayOpacity
  return {
    imageUrl,
    blurPx: Math.max(0, Math.min(32, Math.round(rawBlur))),
    overlayOpacity: Math.max(0.1, Math.min(0.92, Number(rawOverlay.toFixed(2)))),
    source: imageUrl ? (obj.source === 'global' || obj.source === 'personal' ? obj.source : fallbackSource) : 'default',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : null,
  }
}

export function resolveEffectiveStudioBackdrop(
  personal: StudioBackdropConfig | null | undefined,
  globalDefault: StudioBackdropConfig | null | undefined
): StudioBackdropConfig | null {
  if (personal?.imageUrl) {
    return { ...personal, source: 'personal' }
  }
  if (globalDefault?.imageUrl) {
    return { ...globalDefault, source: 'global' }
  }
  return null
}
