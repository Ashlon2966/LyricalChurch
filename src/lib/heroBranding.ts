import { supabase } from './supabase.ts'

export const DEFAULT_HERO_IMAGE_URL = '/hero-sanctuary.svg'

export type HeroFocalPoint = 'center' | 'top' | 'bottom' | 'left' | 'right'

export interface HeroBrandingConfig {
  imageUrl: string
  overlayOpacity: number
  blurPx: number
  overlayColor: string
  focalPoint: HeroFocalPoint
  altText: string
  source: 'default_local' | 'platform_approved'
  updatedAt?: string | null
}

export const DEFAULT_HERO_BRANDING: HeroBrandingConfig = {
  imageUrl: DEFAULT_HERO_IMAGE_URL,
  overlayOpacity: 0.72,
  blurPx: 2,
  overlayColor: '#0F0A1A',
  focalPoint: 'center',
  altText: 'Sanctuary worship backdrop with stained-glass light rays and warm altar glow',
  source: 'default_local',
  updatedAt: null,
}

const LOCAL_HERO_REGEX = /^\/hero-[A-Za-z0-9][A-Za-z0-9._-]*\.(svg|png|webp|jpe?g|avif)$/i
const SUPABASE_BRANDING_REGEX =
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/platform-branding\/[A-Za-z0-9][A-Za-z0-9._/-]*\.(png|webp|jpe?g|avif)$/i

export function isApprovedHeroImageUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false
  const trimmed = url.trim()
  if (!trimmed || trimmed.length > 1000) return false
  if (/[\s<>'"\\?#@;]/.test(trimmed) || trimmed.includes('..') || trimmed.startsWith('//')) {
    return false
  }
  if (/%2e|%2f|%3f|%23|%40|%5c|%00/i.test(trimmed)) return false

  if (LOCAL_HERO_REGEX.test(trimmed)) return true

  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' || parsed.port !== '' || parsed.username || parsed.password) {
      return false
    }
    if (parsed.search || parsed.hash || parsed.pathname.includes('//') || /(^|\/)\./.test(parsed.pathname)) {
      return false
    }
    return SUPABASE_BRANDING_REGEX.test(`${parsed.origin}${parsed.pathname}`)
  } catch {
    return false
  }
}

export function normalizeHexColor(value: string | null | undefined, fallback = '#0F0A1A'): string {
  if (!value || typeof value !== 'string') return fallback
  const trimmed = value.trim().toUpperCase()
  return /^#[0-9A-F]{6}$/.test(trimmed) ? trimmed : fallback
}

export function hexToRgbTuple(hex: string): string {
  const clean = normalizeHexColor(hex).slice(1)
  const r = Number.parseInt(clean.slice(0, 2), 16)
  const g = Number.parseInt(clean.slice(2, 4), 16)
  const b = Number.parseInt(clean.slice(4, 6), 16)
  return `${r}, ${g}, ${b}`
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
  const focalPoint: HeroFocalPoint =
    raw.focalPoint === 'top' ||
    raw.focalPoint === 'bottom' ||
    raw.focalPoint === 'left' ||
    raw.focalPoint === 'right' ||
    raw.focalPoint === 'center'
      ? raw.focalPoint
      : DEFAULT_HERO_BRANDING.focalPoint

  return {
    imageUrl: useProvided ? raw.imageUrl!.trim() : DEFAULT_HERO_IMAGE_URL,
    overlayOpacity,
    blurPx,
    overlayColor: normalizeHexColor(raw.overlayColor, DEFAULT_HERO_BRANDING.overlayColor),
    focalPoint,
    altText:
      typeof raw.altText === 'string' && raw.altText.trim()
        ? raw.altText.trim().slice(0, 200)
        : DEFAULT_HERO_BRANDING.altText,
    source: useProvided && raw.imageUrl?.trim() !== DEFAULT_HERO_IMAGE_URL ? 'platform_approved' : 'default_local',
    updatedAt: raw.updatedAt ?? null,
  }
}

export interface HomepageCopyConfig {
  badgeText: string
  headingLinePrefix: string
  headingHighlight: string
  headingLineSuffix: string
  subtitle: string
  searchPlaceholder: string
  primaryCtaLabel: string
  secondaryCtaLabel: string
  announcementBanner: string
  featuredTitle: string
  featuredSubtitle: string
}

export const DEFAULT_HOMEPAGE_COPY: HomepageCopyConfig = {
  badgeText: 'Built exclusively for Christian church worship teams & ministries',
  headingLinePrefix: 'Worship Lyrics, Chords &',
  headingHighlight: 'Presentation Studio',
  headingLineSuffix: 'in One Place.',
  subtitle:
    'Discover worship anthems and hymns, transpose aligned chord sheets across 24 major & minor keys, project scripture from the 66-book Bible reader, and design sanctuary slides with your ministry team.',
  searchPlaceholder: 'Search worship songs, hymns, artists, or scripture references...',
  primaryCtaLabel: 'Open Presentation Studio',
  secondaryCtaLabel: 'Browse Song Library',
  announcementBanner: '',
  featuredTitle: 'Featured Worship Songs',
  featuredSubtitle: 'Curated worship anthems and public-domain hymns ready for Sunday service.',
}

function sanitizeCopyText(raw: unknown, fallback: string, maxLen: number, allowEmpty = false): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.replace(/[<>]/g, '').trim()
  if (!trimmed) return allowEmpty ? '' : fallback
  return trimmed.slice(0, maxLen)
}

export function resolveHomepageCopyConfig(raw?: Partial<HomepageCopyConfig> | null): HomepageCopyConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_HOMEPAGE_COPY }
  return {
    badgeText: sanitizeCopyText(raw.badgeText, DEFAULT_HOMEPAGE_COPY.badgeText, 120),
    headingLinePrefix: sanitizeCopyText(raw.headingLinePrefix, DEFAULT_HOMEPAGE_COPY.headingLinePrefix, 100),
    headingHighlight: sanitizeCopyText(raw.headingHighlight, DEFAULT_HOMEPAGE_COPY.headingHighlight, 80),
    headingLineSuffix: sanitizeCopyText(raw.headingLineSuffix, DEFAULT_HOMEPAGE_COPY.headingLineSuffix, 80, true),
    subtitle: sanitizeCopyText(raw.subtitle, DEFAULT_HOMEPAGE_COPY.subtitle, 420),
    searchPlaceholder: sanitizeCopyText(raw.searchPlaceholder, DEFAULT_HOMEPAGE_COPY.searchPlaceholder, 140),
    primaryCtaLabel: sanitizeCopyText(raw.primaryCtaLabel, DEFAULT_HOMEPAGE_COPY.primaryCtaLabel, 60),
    secondaryCtaLabel: sanitizeCopyText(raw.secondaryCtaLabel, DEFAULT_HOMEPAGE_COPY.secondaryCtaLabel, 60),
    announcementBanner: sanitizeCopyText(raw.announcementBanner, '', 240, true),
    featuredTitle: sanitizeCopyText(raw.featuredTitle, DEFAULT_HOMEPAGE_COPY.featuredTitle, 90),
    featuredSubtitle: sanitizeCopyText(raw.featuredSubtitle, DEFAULT_HOMEPAGE_COPY.featuredSubtitle, 200),
  }
}

export async function fetchPublicHeroBranding(): Promise<HeroBrandingConfig> {
  if (!supabase) return { ...DEFAULT_HERO_BRANDING }
  try {
    const { data, error } = await supabase.rpc('get_public_platform_branding')
    if (error || !data || typeof data !== 'object') {
      return { ...DEFAULT_HERO_BRANDING }
    }
    return resolveHeroBrandingConfig(data as Partial<HeroBrandingConfig>)
  } catch {
    return { ...DEFAULT_HERO_BRANDING }
  }
}

export async function fetchPublicHomepageContent(): Promise<HomepageCopyConfig> {
  if (!supabase) return { ...DEFAULT_HOMEPAGE_COPY }
  try {
    const { data: sessionRes } = await supabase.auth.getSession()
    if (!sessionRes.session) return { ...DEFAULT_HOMEPAGE_COPY }
    const { data, error } = await supabase
      .from('platform_settings')
      .select('value')
      .eq('key', 'homepage_content')
      .eq('is_public', true)
      .maybeSingle()
    if (error || !data || typeof data.value !== 'object') {
      return { ...DEFAULT_HOMEPAGE_COPY }
    }
    return resolveHomepageCopyConfig(data.value as Partial<HomepageCopyConfig>)
  } catch {
    return { ...DEFAULT_HOMEPAGE_COPY }
  }
}
