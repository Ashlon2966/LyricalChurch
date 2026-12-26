import { isApprovedHeroImageUrl } from './heroBranding.ts'
import { supabase } from './supabase.ts'

function sanitizeContactImageUrl(raw: unknown, allowHttpsAvatar = false): string {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 1000) return ''
  if (isApprovedHeroImageUrl(trimmed)) return trimmed
  if (!allowHttpsAvatar) return ''
  if (/[\s<>'"\\;\u0000-\u001F]/.test(trimmed)) return ''
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? trimmed : ''
  } catch {
    return ''
  }
}

export interface PlatformUiConfig {
  libraryHoverGlow: boolean
  analyticsBaselineIso: string | null
  analyticsBaselineLabel: string
}

export interface LeadershipSpotInfo {
  id: string
  level: 'owner' | 'superadmin' | 'admin'
  slotNumber?: number
  seatTitle: string
  occupied: boolean
  displayName: string
  username: string
  roleTitle: string
  churchName: string
  bio: string
  avatarUrl?: string
  note?: string
}

export interface ContactSectionVisualStyle {
  mode: 'default' | 'solid' | 'gradient' | 'image'
  solidColor: string
  gradientCss: string
  imageUrl: string
  focalPoint: 'center' | 'top' | 'bottom' | 'left' | 'right'
  scalePct: number
  blurPx: number
  overlayColor: string
  overlayOpacity: number
  borderColor: string
  shadowLevel: 'none' | 'soft' | 'glow'
  animation: 'none' | 'fade' | 'float'
}

export interface ContactPageConfig {
  ownerUserId: string
  ownerName: string
  ownerUsername: string
  ownerRoleTitle: string
  ownerAvatarUrl: string
  ownerContactImageUrl: string
  ownerDescription: string
  ownerQuote: string
  whyBuilt: string
  motto: string
  contactEmailNote: string
  rightsStatement: string
  superadminCapacity: number
  adminCapacity: number
  heroStyle: ContactSectionVisualStyle
  storyStyle: ContactSectionVisualStyle
  quoteStyle: ContactSectionVisualStyle
  treeStyle: ContactSectionVisualStyle
  customSeats: LeadershipSpotInfo[]
}

export const DEFAULT_CONTACT_SECTION_STYLE: ContactSectionVisualStyle = {
  mode: 'default',
  solidColor: '#161421',
  gradientCss: 'linear-gradient(135deg, #1B1230 0%, #171522 50%, #121118 100%)',
  imageUrl: '',
  focalPoint: 'center',
  scalePct: 100,
  blurPx: 0,
  overlayColor: '#0F0A1A',
  overlayOpacity: 0.55,
  borderColor: '#8B5CF6',
  shadowLevel: 'soft',
  animation: 'none',
}

export const DEFAULT_PLATFORM_UI_CONFIG: PlatformUiConfig = {
  libraryHoverGlow: true,
  analyticsBaselineIso: null,
  analyticsBaselineLabel: 'All Recorded Activity',
}

export const DEFAULT_CONTACT_PAGE_CONFIG: ContactPageConfig = {
  ownerUserId: '',
  ownerName: 'Ashlon Bragança',
  ownerUsername: 'ashlon-braganca',
  ownerRoleTitle: 'Founder & Permanent Platform Owner',
  ownerAvatarUrl: '',
  ownerContactImageUrl: '',
  ownerDescription:
    'Building unified, zero-cost worship tools so churches, choirs, musicians, dancers, and media teams can serve together seamlessly in spirit and truth.',
  ownerQuote: '"Sing to the LORD a new song; sing to the LORD, all the earth." — Psalm 96:1',
  whyBuilt:
    'Many churches juggle disconnected apps for lyrics, chords, Bible reading, setlists, and sanctuary projection slides. LyricalChurch brings every worship ministry workflow into one clean, offline-ready platform.',
  motto: 'Built with reverence, clarity, and unity for the local church.',
  contactEmailNote:
    'Use a creator profile message/contact card or reach out through your church workspace administrator for support & ministry partnerships.',
  rightsStatement:
    '© 2026 LyricalChurch. All rights reserved. Built exclusively for Christian church worship, lyric ministry, scripture reading, and sanctuary media teams. Public-domain hymns and scripture texts retain their respective open/public-domain attributions.',
  superadminCapacity: 5,
  adminCapacity: 3,
  heroStyle: { ...DEFAULT_CONTACT_SECTION_STYLE },
  storyStyle: { ...DEFAULT_CONTACT_SECTION_STYLE },
  quoteStyle: { ...DEFAULT_CONTACT_SECTION_STYLE },
  treeStyle: { ...DEFAULT_CONTACT_SECTION_STYLE },
  customSeats: [],
}

const LOCAL_UI_CACHE_KEY = 'lyricalchurch:platform_ui_config'
const LOCAL_CONTACT_CACHE_KEY = 'lyricalchurch:contact_page_config'

function cleanText(raw: unknown, fallback: string, maxLen: number, allowEmpty = false): string {
  if (typeof raw !== 'string') return fallback
  const sanitized = raw.replace(/[<>]/g, '').trim()
  if (!sanitized) return allowEmpty ? '' : fallback
  return sanitized.slice(0, maxLen)
}

function cleanHandle(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 60)
}

function cleanHexColor(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim()) ? raw.trim() : fallback
}

function resolveSectionStyle(raw: unknown): ContactSectionVisualStyle {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CONTACT_SECTION_STYLE }
  const r = raw as Partial<ContactSectionVisualStyle>
  const mode = r.mode === 'solid' || r.mode === 'gradient' || r.mode === 'image' ? r.mode : 'default'
  const focalPoint =
    r.focalPoint === 'top' || r.focalPoint === 'bottom' || r.focalPoint === 'left' || r.focalPoint === 'right'
      ? r.focalPoint
      : 'center'
  const shadowLevel = r.shadowLevel === 'none' || r.shadowLevel === 'glow' ? r.shadowLevel : 'soft'
  const animation = r.animation === 'fade' || r.animation === 'float' ? r.animation : 'none'
  return {
    mode,
    solidColor: cleanHexColor(r.solidColor, DEFAULT_CONTACT_SECTION_STYLE.solidColor),
    gradientCss: cleanText(r.gradientCss, DEFAULT_CONTACT_SECTION_STYLE.gradientCss, 240),
    imageUrl: sanitizeContactImageUrl(r.imageUrl),
    focalPoint,
    scalePct: Math.max(100, Math.min(180, Math.round(Number(r.scalePct) || 100))),
    blurPx: Math.max(0, Math.min(24, Math.round(Number(r.blurPx) || 0))),
    overlayColor: cleanHexColor(r.overlayColor, DEFAULT_CONTACT_SECTION_STYLE.overlayColor),
    overlayOpacity: Math.max(0, Math.min(0.92, Number(r.overlayOpacity ?? 0.55))),
    borderColor: cleanHexColor(r.borderColor, DEFAULT_CONTACT_SECTION_STYLE.borderColor),
    shadowLevel,
    animation,
  }
}

export function resolvePlatformUiConfig(raw?: Partial<PlatformUiConfig> | null): PlatformUiConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PLATFORM_UI_CONFIG }
  const baseline =
    typeof raw.analyticsBaselineIso === 'string' && !Number.isNaN(Date.parse(raw.analyticsBaselineIso))
      ? raw.analyticsBaselineIso
      : null
  return {
    libraryHoverGlow: typeof raw.libraryHoverGlow === 'boolean' ? raw.libraryHoverGlow : true,
    analyticsBaselineIso: baseline,
    analyticsBaselineLabel: cleanText(
      raw.analyticsBaselineLabel,
      baseline ? `From ${new Date(baseline).toLocaleDateString()}` : DEFAULT_PLATFORM_UI_CONFIG.analyticsBaselineLabel,
      80
    ),
  }
}

export function resolveContactPageConfig(raw?: Partial<ContactPageConfig> | null): ContactPageConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CONTACT_PAGE_CONFIG }
  const seats = Array.isArray(raw.customSeats)
    ? raw.customSeats
        .filter((s): s is LeadershipSpotInfo => Boolean(s && typeof s === 'object' && typeof s.id === 'string'))
        .slice(0, 48)
        .map((s) => ({
          ...s,
          username: cleanHandle(s.username),
          avatarUrl: sanitizeContactImageUrl(s.avatarUrl, true),
        }))
    : []

  const superadminCapacity = Math.max(1, Math.min(10, Math.round(Number(raw.superadminCapacity) || 5)))
  const adminCapacity = Math.max(1, Math.min(20, Math.round(Number(raw.adminCapacity ?? 10))))

  return {
    ownerUserId: cleanText(raw.ownerUserId, '', 64, true),
    ownerName: cleanText(raw.ownerName, DEFAULT_CONTACT_PAGE_CONFIG.ownerName, 100),
    ownerUsername: cleanHandle(raw.ownerUsername),
    ownerRoleTitle: cleanText(raw.ownerRoleTitle, DEFAULT_CONTACT_PAGE_CONFIG.ownerRoleTitle, 120),
    ownerAvatarUrl: sanitizeContactImageUrl(raw.ownerAvatarUrl, true),
    ownerContactImageUrl: sanitizeContactImageUrl(raw.ownerContactImageUrl),
    ownerDescription: cleanText(raw.ownerDescription, DEFAULT_CONTACT_PAGE_CONFIG.ownerDescription, 500),
    ownerQuote: cleanText(raw.ownerQuote, DEFAULT_CONTACT_PAGE_CONFIG.ownerQuote, 260, true),
    whyBuilt: cleanText(raw.whyBuilt, DEFAULT_CONTACT_PAGE_CONFIG.whyBuilt, 700),
    motto: cleanText(raw.motto, DEFAULT_CONTACT_PAGE_CONFIG.motto, 200),
    contactEmailNote: cleanText(raw.contactEmailNote, DEFAULT_CONTACT_PAGE_CONFIG.contactEmailNote, 320, true),
    rightsStatement: cleanText(raw.rightsStatement, DEFAULT_CONTACT_PAGE_CONFIG.rightsStatement, 500),
    superadminCapacity,
    adminCapacity,
    heroStyle: resolveSectionStyle(raw.heroStyle),
    storyStyle: resolveSectionStyle(raw.storyStyle),
    quoteStyle: resolveSectionStyle(raw.quoteStyle),
    treeStyle: resolveSectionStyle(raw.treeStyle),
    customSeats: seats,
  }
}

export function applyPlatformHoverGlowAttribute(enabled: boolean): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.lcHoverGlow = enabled ? 'true' : 'false'
  }
}

export function getCachedPlatformUiConfig(): PlatformUiConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_PLATFORM_UI_CONFIG }
  try {
    const raw = window.localStorage.getItem(LOCAL_UI_CACHE_KEY)
    if (!raw) return { ...DEFAULT_PLATFORM_UI_CONFIG }
    return resolvePlatformUiConfig(JSON.parse(raw) as Partial<PlatformUiConfig>)
  } catch {
    return { ...DEFAULT_PLATFORM_UI_CONFIG }
  }
}

export function cachePlatformUiConfig(config: PlatformUiConfig): void {
  applyPlatformHoverGlowAttribute(config.libraryHoverGlow)
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LOCAL_UI_CACHE_KEY, JSON.stringify(config))
  } catch {
    // Ignore storage quota errors
  }
}

export function cacheContactPageConfig(config: ContactPageConfig): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LOCAL_CONTACT_CACHE_KEY, JSON.stringify(config))
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchPlatformUiConfig(): Promise<PlatformUiConfig> {
  const cached = getCachedPlatformUiConfig()
  applyPlatformHoverGlowAttribute(cached.libraryHoverGlow)
  if (!supabase) return cached
  try {
    const { data: sessionRes } = await supabase.auth.getSession()
    if (!sessionRes.session) return cached
    const { data, error } = await supabase
      .from('platform_settings')
      .select('value')
      .eq('key', 'platform_ui_config')
      .eq('is_public', true)
      .maybeSingle()
    if (error || !data || typeof data.value !== 'object') {
      return cached
    }
    const resolved = resolvePlatformUiConfig(data.value as Partial<PlatformUiConfig>)
    cachePlatformUiConfig(resolved)
    return resolved
  } catch {
    return cached
  }
}

export async function fetchContactPageConfig(): Promise<ContactPageConfig> {
  let fallback = { ...DEFAULT_CONTACT_PAGE_CONFIG }
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(LOCAL_CONTACT_CACHE_KEY)
      if (raw) fallback = resolveContactPageConfig(JSON.parse(raw) as Partial<ContactPageConfig>)
    } catch {
      // Ignore storage errors
    }
  }
  if (!supabase) return fallback
  try {
    const { data: sessionRes } = await supabase.auth.getSession()
    if (!sessionRes.session) return fallback
    const { data, error } = await supabase
      .from('platform_settings')
      .select('value')
      .eq('key', 'contact_page_config')
      .eq('is_public', true)
      .maybeSingle()
    if (error || !data || typeof data.value !== 'object') {
      return fallback
    }
    const resolved = resolveContactPageConfig(data.value as Partial<ContactPageConfig>)
    cacheContactPageConfig(resolved)
    return resolved
  } catch {
    return fallback
  }
}

/**
 * Keeps Profile Settings as the single source of truth for the Owner's public identity
 * and ensures other users/visitors see the updated handle and avatar reliably.
 */
export async function syncOwnerIdentityToContactConfig(ownerProfile: {
  id: string
  display_name?: string | null
  full_name?: string | null
  username?: string | null
  role_title?: string | null
  avatar_url?: string | null
}): Promise<void> {
  const current = await fetchContactPageConfig()
  const next = resolveContactPageConfig({
    ...current,
    ownerUserId: ownerProfile.id,
    ownerName:
      ownerProfile.display_name?.trim() ||
      ownerProfile.full_name?.trim() ||
      current.ownerName,
    ownerUsername: cleanHandle(ownerProfile.username) || current.ownerUsername,
    ownerRoleTitle: ownerProfile.role_title?.trim() || current.ownerRoleTitle,
    ownerAvatarUrl: ownerProfile.avatar_url?.trim() || current.ownerAvatarUrl,
  })
  cacheContactPageConfig(next)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('lc:ui-config-updated'))
  }
  if (supabase) {
    try {
      await supabase.from('platform_settings').upsert({
        key: 'contact_page_config',
        value: next as unknown as Record<string, unknown>,
        description: 'Public Owner bio, motto, story, quote, leadership tree, and website rights',
        is_public: true,
        updated_by: ownerProfile.id,
      })
    } catch {
      // Cache stays updated cleanly offline
    }
  }
}

export function buildLeadershipHierarchyTree(params: {
  contactConfig: ContactPageConfig
  occupiedSlots?: Array<{
    slot_number: number
    user_id: string | null
    display_name?: string
    username?: string
    role_title?: string
    church_name?: string
    bio?: string
    avatar_url?: string
  }>
  admins?: Array<{
    id: string
    display_name: string
    username?: string | null
    role_title?: string
    church_name?: string
    bio?: string
    avatar_url?: string
    role?: 'admin' | 'moderator'
  }>
  ownerProfile?: {
    display_name?: string
    username?: string | null
    role_title?: string
    church_name?: string
    bio?: string
    avatar_url?: string
  } | null
}): {
  owner: LeadershipSpotInfo
  superadminSlots: LeadershipSpotInfo[]
  adminSeats: LeadershipSpotInfo[]
} {
  const { contactConfig, occupiedSlots = [], admins = [], ownerProfile } = params

  const owner: LeadershipSpotInfo = {
    id: 'owner-seat',
    level: 'owner',
    seatTitle: 'Permanent Owner',
    occupied: true,
    displayName: ownerProfile?.display_name || contactConfig.ownerName,
    username:
      cleanHandle(ownerProfile?.username) || cleanHandle(contactConfig.ownerUsername) || 'ashlon-braganca',
    roleTitle: ownerProfile?.role_title || contactConfig.ownerRoleTitle,
    churchName: ownerProfile?.church_name || 'LyricalChurch',
    bio: ownerProfile?.bio || contactConfig.ownerDescription,
    avatarUrl:
      contactConfig.ownerContactImageUrl ||
      ownerProfile?.avatar_url ||
      contactConfig.ownerAvatarUrl ||
      '',
  }

  const slotMap = new Map(occupiedSlots.map((s) => [s.slot_number, s]))
  const customById = new Map(contactConfig.customSeats.map((s) => [s.id, s]))

  const highestOccupiedSlot = occupiedSlots.reduce(
    (max, s) => (s.user_id && s.slot_number > max ? s.slot_number : max),
    0
  )
  const effectiveSuperCap = Math.max(contactConfig.superadminCapacity || 5, highestOccupiedSlot)

  const superadminSlots: LeadershipSpotInfo[] = Array.from({ length: effectiveSuperCap }, (_, idx) => {
    const num = idx + 1
    const live = slotMap.get(num)
    const custom = customById.get(`superadmin-slot-${num}`)
    if (live?.user_id) {
      return {
        id: `superadmin-slot-${num}`,
        level: 'superadmin',
        slotNumber: num,
        seatTitle: `Superadmin Slot ${num}`,
        occupied: true,
        displayName: live.display_name || custom?.displayName || `Superadmin #${num}`,
        username: cleanHandle(live.username) || custom?.username || '',
        roleTitle: live.role_title || custom?.roleTitle || `Platform Superadmin (Rank ${num})`,
        churchName: live.church_name || custom?.churchName || '',
        bio: live.bio || custom?.bio || 'Authorized platform governance & moderation steward.',
        avatarUrl: custom?.avatarUrl || live.avatar_url || '',
      }
    }
    if (custom?.occupied) {
      return { ...custom, id: `superadmin-slot-${num}`, level: 'superadmin', slotNumber: num }
    }
    return {
      id: `superadmin-slot-${num}`,
      level: 'superadmin',
      slotNumber: num,
      seatTitle: `Superadmin Slot ${num}`,
      occupied: false,
      displayName: custom?.displayName && !custom.occupied ? custom.displayName : 'Open Leadership Seat',
      username: '',
      roleTitle: `Available Superadmin Rank ${num}`,
      churchName: '',
      bio: `Reserved Superadmin seat (#${num} of ${effectiveSuperCap}). Only the permanent Owner may appoint a trusted steward here.`,
      avatarUrl: custom?.avatarUrl || '',
    }
  })

  const customAdmins = contactConfig.customSeats.filter((s) => s.level === 'admin')
  const mappedAdmins: LeadershipSpotInfo[] =
    admins.length > 0
      ? admins.map((a) => {
          const customMatch = customById.get(`admin-${a.id}`)
          return {
            id: `admin-${a.id}`,
            level: 'admin',
            seatTitle: a.role === 'moderator' ? 'Platform Moderator' : 'Platform Admin',
            occupied: true,
            displayName: a.display_name || 'Ministry Administrator',
            username: cleanHandle(a.username),
            roleTitle: a.role_title || (a.role === 'moderator' ? 'Content Moderator' : 'Worship Platform Admin'),
            churchName: a.church_name || '',
            bio: customMatch?.bio || a.bio || 'Supports worship content review and community moderation.',
            avatarUrl: customMatch?.avatarUrl || a.avatar_url || '',
          }
        })
      : customAdmins

  const effectiveAdminCap = Math.max(contactConfig.adminCapacity ?? 3, mappedAdmins.length)
  const adminSeats: LeadershipSpotInfo[] = [...mappedAdmins]
  for (let i = mappedAdmins.length; i < effectiveAdminCap; i += 1) {
    const customOpen = customById.get(`admin-open-${i + 1}`)
    adminSeats.push({
      id: `admin-open-${i + 1}`,
      level: 'admin',
      seatTitle: `Admin / Steward Spot #${i + 1}`,
      occupied: false,
      displayName: customOpen?.displayName || 'Open Ministry Admin Seat',
      username: '',
      roleTitle: customOpen?.roleTitle || 'Available Admin / Moderator Spot',
      churchName: '',
      bio:
        customOpen?.bio ||
        'Open administrative or content-steward seat supporting song review, community care, and presentation moderation.',
      avatarUrl: customOpen?.avatarUrl || '',
    })
  }

  return { owner, superadminSlots, adminSeats }
}
