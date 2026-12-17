export const DEFAULT_HERO_IMAGE_URL = '/hero-sanctuary.svg'

export interface HeroBrandingConfig {
  imageUrl: string
  overlayOpacity: number
  blurPx: number
  altText: string
  source: 'default_local' | 'platform_approved'
}

export const DEFAULT_HERO_BRANDING: HeroBrandingConfig = {
  imageUrl: DEFAULT_HERO_IMAGE_URL,
  overlayOpacity: 0.72,
  blurPx: 2,
  altText: 'Sanctuary worship backdrop with stained-glass light rays and warm altar glow',
  source: 'default_local',
}

export function isApprovedHeroImageUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false
  const trimmed = url.trim()
  if (!trimmed) return false
  if (trimmed === DEFAULT_HERO_IMAGE_URL || /^\/hero-[a-z0-9._-]+\.(svg|png|webp|jpg|jpeg)$/i.test(trimmed)) {
    return true
  }
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function resolveHeroBrandingConfig(raw?: Partial<HeroBrandingConfig> | null): HeroBrandingConfig {
  if (!raw) return { ...DEFAULT_HERO_BRANDING }
  const useProvided = isApprovedHeroImageUrl(raw.imageUrl)
  const rawOpacity = Number(raw.overlayOpacity)
  const overlayOpacity = Number.isFinite(rawOpacity)
    ? Math.max(0.45, Math.min(0.92, rawOpacity))
    : DEFAULT_HERO_BRANDING.overlayOpacity
  const rawBlur = Number(raw.blurPx)
  const blurPx = Number.isFinite(rawBlur)
    ? Math.max(0, Math.min(12, rawBlur))
    : DEFAULT_HERO_BRANDING.blurPx

  return {
    imageUrl: useProvided ? raw.imageUrl!.trim() : DEFAULT_HERO_IMAGE_URL,
    overlayOpacity,
    blurPx,
    altText:
      typeof raw.altText === 'string' && raw.altText.trim()
        ? raw.altText.trim()
        : DEFAULT_HERO_BRANDING.altText,
    source: useProvided && raw.imageUrl !== DEFAULT_HERO_IMAGE_URL ? 'platform_approved' : 'default_local',
  }
}
