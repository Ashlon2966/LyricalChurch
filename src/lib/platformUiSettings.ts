import { supabase } from './supabase.ts'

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
  note?: string
}

export interface ContactPageConfig {
  ownerName: string
  ownerUsername: string
  ownerRoleTitle: string
  ownerDescription: string
  ownerQuote: string
  whyBuilt: string
  motto: string
  contactEmailNote: string
  rightsStatement: string
  customSeats: LeadershipSpotInfo[]
}

export const DEFAULT_PLATFORM_UI_CONFIG: PlatformUiConfig = {
  libraryHoverGlow: true,
  analyticsBaselineIso: null,
  analyticsBaselineLabel: 'All Recorded Activity',
}

export const DEFAULT_CONTACT_PAGE_CONFIG: ContactPageConfig = {
  ownerName: 'Ashlon',
  ownerUsername: '',
  ownerRoleTitle: 'Founder & Permanent Platform Owner',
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
        .slice(0, 24)
    : []

  return {
    ownerName: cleanText(raw.ownerName, DEFAULT_CONTACT_PAGE_CONFIG.ownerName, 100),
    ownerUsername: cleanText(raw.ownerUsername, DEFAULT_CONTACT_PAGE_CONFIG.ownerUsername, 60, true),
    ownerRoleTitle: cleanText(raw.ownerRoleTitle, DEFAULT_CONTACT_PAGE_CONFIG.ownerRoleTitle, 120),
    ownerDescription: cleanText(raw.ownerDescription, DEFAULT_CONTACT_PAGE_CONFIG.ownerDescription, 500),
    ownerQuote: cleanText(raw.ownerQuote, DEFAULT_CONTACT_PAGE_CONFIG.ownerQuote, 260, true),
    whyBuilt: cleanText(raw.whyBuilt, DEFAULT_CONTACT_PAGE_CONFIG.whyBuilt, 700),
    motto: cleanText(raw.motto, DEFAULT_CONTACT_PAGE_CONFIG.motto, 200),
    contactEmailNote: cleanText(raw.contactEmailNote, DEFAULT_CONTACT_PAGE_CONFIG.contactEmailNote, 320, true),
    rightsStatement: cleanText(raw.rightsStatement, DEFAULT_CONTACT_PAGE_CONFIG.rightsStatement, 500),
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

export async function fetchPlatformUiConfig(): Promise<PlatformUiConfig> {
  const cached = getCachedPlatformUiConfig()
  applyPlatformHoverGlowAttribute(cached.libraryHoverGlow)
  if (!supabase) return cached
  try {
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
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LOCAL_CONTACT_CACHE_KEY, JSON.stringify(resolved))
      } catch {
        // Ignore storage errors
      }
    }
    return resolved
  } catch {
    return fallback
  }
}

export function buildLeadershipHierarchyTree(params: {
  contactConfig: ContactPageConfig
  occupiedSlots?: Array<{ slot_number: number; user_id: string | null; display_name?: string; username?: string; role_title?: string; church_name?: string; bio?: string }>
  admins?: Array<{ id: string; display_name: string; username?: string | null; role_title?: string; church_name?: string; bio?: string; role?: 'admin' | 'moderator' }>
  ownerProfile?: { display_name?: string; username?: string | null; role_title?: string; church_name?: string; bio?: string } | null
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
    username: ownerProfile?.username || contactConfig.ownerUsername || '',
    roleTitle: ownerProfile?.role_title || contactConfig.ownerRoleTitle,
    churchName: ownerProfile?.church_name || 'LyricalChurch',
    bio: ownerProfile?.bio || contactConfig.ownerDescription,
  }

  const slotMap = new Map(occupiedSlots.map((s) => [s.slot_number, s]))
  const customById = new Map(contactConfig.customSeats.map((s) => [s.id, s]))

  const superadminSlots: LeadershipSpotInfo[] = [1, 2, 3, 4, 5].map((num) => {
    const live = slotMap.get(num)
    const custom = customById.get(`superadmin-slot-${num}`)
    if (live?.user_id) {
      return {
        id: `superadmin-slot-${num}`,
        level: 'superadmin',
        slotNumber: num,
        seatTitle: `Superadmin Slot ${num}`,
        occupied: true,
        displayName: live.display_name || `Superadmin #${num}`,
        username: live.username || '',
        roleTitle: live.role_title || `Platform Superadmin (Rank ${num})`,
        churchName: live.church_name || '',
        bio: live.bio || 'Authorized platform governance & moderation steward.',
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
      displayName: 'Open Leadership Seat',
      username: '',
      roleTitle: `Available Superadmin Rank ${num}`,
      churchName: '',
      bio: 'Reserved Superadmin seat in the 5-slot governance hierarchy. Only the permanent Owner may appoint a trusted steward here.',
    }
  })

  const customAdmins = contactConfig.customSeats.filter((s) => s.level === 'admin')
  const mappedAdmins: LeadershipSpotInfo[] =
    admins.length > 0
      ? admins.map((a) => ({
          id: `admin-${a.id}`,
          level: 'admin',
          seatTitle: a.role === 'moderator' ? 'Platform Moderator' : 'Platform Admin',
          occupied: true,
          displayName: a.display_name || 'Ministry Administrator',
          username: a.username || '',
          roleTitle: a.role_title || (a.role === 'moderator' ? 'Content Moderator' : 'Worship Platform Admin'),
          churchName: a.church_name || '',
          bio: a.bio || 'Supports worship content review and community moderation.',
        }))
      : customAdmins

  const minAdminSpots = Math.max(3, mappedAdmins.length + 1)
  const adminSeats: LeadershipSpotInfo[] = [...mappedAdmins]
  for (let i = mappedAdmins.length; i < minAdminSpots; i += 1) {
    adminSeats.push({
      id: `admin-open-${i + 1}`,
      level: 'admin',
      seatTitle: `Admin / Steward Spot #${i + 1}`,
      occupied: false,
      displayName: 'Open Ministry Admin Seat',
      username: '',
      roleTitle: 'Available Admin / Moderator Spot',
      churchName: '',
      bio: 'Open administrative or content-steward seat supporting song review, community care, and presentation moderation.',
    })
  }

  return { owner, superadminSlots, adminSeats }
}
