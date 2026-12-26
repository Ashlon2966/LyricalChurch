import { DEFAULT_MINISTRIES, slugify } from './utils.ts'

export type ServiceItemType =
  | 'welcome'
  | 'opening_prayer'
  | 'praise_song'
  | 'worship_song'
  | 'bible_reading'
  | 'sermon_slides'
  | 'announcements'
  | 'closing_prayer'
  | 'custom'

export interface ServiceSectionTemplate {
  id: string
  itemType: ServiceItemType
  label: string
  defaultDuration: number
  isActive: boolean
  isBuiltIn?: boolean
  order: number
}

export interface PlatformMinistryConfig {
  id: string
  slug: string
  name: string
  ministryType: string
  description: string
  color: string
  isActive: boolean
  isDefault?: boolean
  order: number
}

export const DEFAULT_SERVICE_SECTIONS: ServiceSectionTemplate[] = [
  { id: 'sec-welcome', itemType: 'welcome', label: 'Welcome', defaultDuration: 5, isActive: true, isBuiltIn: true, order: 1 },
  { id: 'sec-opening-prayer', itemType: 'opening_prayer', label: 'Opening Prayer', defaultDuration: 3, isActive: true, isBuiltIn: true, order: 2 },
  { id: 'sec-praise-song', itemType: 'praise_song', label: 'Praise & Worship Song', defaultDuration: 6, isActive: true, isBuiltIn: true, order: 3 },
  { id: 'sec-worship-song', itemType: 'worship_song', label: 'Adoration / Worship Song', defaultDuration: 6, isActive: true, isBuiltIn: true, order: 4 },
  { id: 'sec-bible-reading', itemType: 'bible_reading', label: 'Bible Reading', defaultDuration: 5, isActive: true, isBuiltIn: true, order: 5 },
  { id: 'sec-sermon-slides', itemType: 'sermon_slides', label: 'Sermon / Reflection', defaultDuration: 30, isActive: true, isBuiltIn: true, order: 6 },
  { id: 'sec-announcements', itemType: 'announcements', label: 'Church Announcements', defaultDuration: 5, isActive: true, isBuiltIn: true, order: 7 },
  { id: 'sec-closing-prayer', itemType: 'closing_prayer', label: 'Closing Prayer', defaultDuration: 4, isActive: true, isBuiltIn: true, order: 8 },
  { id: 'sec-custom', itemType: 'custom', label: 'Custom Section', defaultDuration: 5, isActive: true, isBuiltIn: true, order: 9 },
]

export const DEFAULT_PLATFORM_MINISTRIES: PlatformMinistryConfig[] = DEFAULT_MINISTRIES.map((m, idx) => ({
  id: `min-${m.type}`,
  slug: slugify(m.name),
  name: m.name,
  ministryType: m.type,
  description: m.description,
  color: m.color,
  isActive: true,
  isDefault: true,
  order: idx + 1,
}))

const VALID_DB_ITEM_TYPES = new Set<ServiceItemType>([
  'welcome',
  'opening_prayer',
  'praise_song',
  'worship_song',
  'bible_reading',
  'sermon_slides',
  'announcements',
  'closing_prayer',
  'custom',
])

export function resolveConfiguredServiceSections(raw: unknown): ServiceSectionTemplate[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_SERVICE_SECTIONS.map((s) => ({ ...s }))
  }
  const seen = new Set<string>()
  const parsed: ServiceSectionTemplate[] = []
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i]
    if (!row || typeof row !== 'object') continue
    const r = row as Record<string, unknown>
    const label = typeof r.label === 'string' ? r.label.replace(/[<>]/g, '').trim().slice(0, 60) : ''
    if (!label) continue
    const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 64) : `sec-${slugify(label) || i}`
    if (seen.has(id)) continue
    seen.add(id)
    const rawType = typeof r.itemType === 'string' ? (r.itemType as ServiceItemType) : 'custom'
    const itemType: ServiceItemType = VALID_DB_ITEM_TYPES.has(rawType) ? rawType : 'custom'
    const defaultDuration = Math.max(1, Math.min(180, Math.round(Number(r.defaultDuration) || 5)))
    parsed.push({
      id,
      itemType,
      label,
      defaultDuration,
      isActive: typeof r.isActive === 'boolean' ? r.isActive : true,
      isBuiltIn: Boolean(r.isBuiltIn),
      order: Number.isFinite(Number(r.order)) ? Number(r.order) : i + 1,
    })
  }
  return parsed.length > 0
    ? parsed.sort((a, b) => a.order - b.order)
    : DEFAULT_SERVICE_SECTIONS.map((s) => ({ ...s }))
}

export function resolveConfiguredMinistries(raw: unknown): PlatformMinistryConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_PLATFORM_MINISTRIES.map((m) => ({ ...m }))
  }
  const seen = new Set<string>()
  const parsed: PlatformMinistryConfig[] = []
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i]
    if (!row || typeof row !== 'object') continue
    const r = row as Record<string, unknown>
    const name = typeof r.name === 'string' ? r.name.replace(/[<>]/g, '').trim().slice(0, 80) : ''
    if (!name) continue
    const slug = typeof r.slug === 'string' && r.slug.trim() ? slugify(r.slug) : slugify(name)
    const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 64) : `min-${slug || i}`
    if (seen.has(id)) continue
    seen.add(id)
    const rawColor = typeof r.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.color.trim()) ? r.color.trim() : '#7041A5'
    parsed.push({
      id,
      slug,
      name,
      ministryType: typeof r.ministryType === 'string' && r.ministryType.trim() ? r.ministryType.trim() : 'custom',
      description:
        typeof r.description === 'string'
          ? r.description.replace(/[<>]/g, '').trim().slice(0, 240)
          : 'Church ministry workspace & team.',
      color: rawColor,
      isActive: typeof r.isActive === 'boolean' ? r.isActive : true,
      isDefault: Boolean(r.isDefault),
      order: Number.isFinite(Number(r.order)) ? Number(r.order) : i + 1,
    })
  }
  return parsed.length > 0
    ? parsed.sort((a, b) => a.order - b.order)
    : DEFAULT_PLATFORM_MINISTRIES.map((m) => ({ ...m }))
}

// Structured metadata envelope stored backward-compatibly inside service_plan_items.notes
const META_START = '[[LC_META:'
const META_END = ']]'

export interface DecodedServiceItemMeta {
  songName: string
  hymnNumber: string
  sectionLabel: string
  songVersionId: string
  songVersionLabel: string
  plainNotes: string
}

export function encodeServiceItemMeta(input: {
  songName?: string
  hymnNumber?: string
  sectionLabel?: string
  songVersionId?: string | null
  songVersionLabel?: string | null
  plainNotes?: string
}): string {
  const songName = (input.songName ?? '').trim().slice(0, 140)
  const hymnNumber = (input.hymnNumber ?? '').trim().slice(0, 32)
  const sectionLabel = (input.sectionLabel ?? '').trim().slice(0, 60)
  const songVersionId = (input.songVersionId ?? '').trim().slice(0, 80)
  const songVersionLabel = (input.songVersionLabel ?? '').trim().slice(0, 80)
  const plainNotes = (input.plainNotes ?? '').trim()

  if (!songName && !hymnNumber && !sectionLabel && !songVersionId && !songVersionLabel) {
    return plainNotes
  }
  const payload = JSON.stringify({
    ...(songName ? { songName } : {}),
    ...(hymnNumber ? { hymnNumber } : {}),
    ...(sectionLabel ? { sectionLabel } : {}),
    ...(songVersionId ? { songVersionId } : {}),
    ...(songVersionLabel ? { songVersionLabel } : {}),
  })
  return plainNotes
    ? `${META_START}${payload}${META_END}\n${plainNotes}`
    : `${META_START}${payload}${META_END}`
}

export function decodeServiceItemMeta(rawNotes?: string | null): DecodedServiceItemMeta {
  const notes = typeof rawNotes === 'string' ? rawNotes : ''
  if (!notes.startsWith(META_START)) {
    return {
      songName: '',
      hymnNumber: '',
      sectionLabel: '',
      songVersionId: '',
      songVersionLabel: '',
      plainNotes: notes,
    }
  }
  const endIdx = notes.indexOf(META_END, META_START.length)
  if (endIdx < 0) {
    return {
      songName: '',
      hymnNumber: '',
      sectionLabel: '',
      songVersionId: '',
      songVersionLabel: '',
      plainNotes: notes,
    }
  }
  const jsonText = notes.slice(META_START.length, endIdx)
  const rest = notes.slice(endIdx + META_END.length).replace(/^\r?\n/, '')
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>
    return {
      songName: typeof parsed.songName === 'string' ? parsed.songName : '',
      hymnNumber: typeof parsed.hymnNumber === 'string' ? parsed.hymnNumber : '',
      sectionLabel: typeof parsed.sectionLabel === 'string' ? parsed.sectionLabel : '',
      songVersionId: typeof parsed.songVersionId === 'string' ? parsed.songVersionId : '',
      songVersionLabel: typeof parsed.songVersionLabel === 'string' ? parsed.songVersionLabel : '',
      plainNotes: rest,
    }
  } catch {
    return {
      songName: '',
      hymnNumber: '',
      sectionLabel: '',
      songVersionId: '',
      songVersionLabel: '',
      plainNotes: notes,
    }
  }
}
