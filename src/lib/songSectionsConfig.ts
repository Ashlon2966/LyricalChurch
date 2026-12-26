import type { LyricSectionType } from '../types/database.ts'
import { slugify } from './utils.ts'

export interface SongSectionPreset {
  id: string
  label: string
  sectionType: LyricSectionType
  defaultContent?: string
  isDefault?: boolean
  order: number
}

export const DEFAULT_SONG_SECTION_PRESETS: SongSectionPreset[] = [
  { id: 'intro', label: 'Intro', sectionType: 'intro', isDefault: true, order: 1 },
  { id: 'verse', label: 'Verse', sectionType: 'verse', isDefault: true, order: 2 },
  { id: 'pre_chorus', label: 'Pre-Chorus', sectionType: 'pre_chorus', isDefault: true, order: 3 },
  { id: 'chorus', label: 'Chorus', sectionType: 'chorus', isDefault: true, order: 4 },
  { id: 'bridge', label: 'Bridge', sectionType: 'bridge', isDefault: true, order: 5 },
  {
    id: 'instrumental',
    label: 'Instrumental',
    sectionType: 'interlude',
    defaultContent: '(Instrumental — chords / solo cues)',
    isDefault: true,
    order: 6,
  },
  { id: 'interlude', label: 'Interlude', sectionType: 'interlude', isDefault: true, order: 7 },
  { id: 'tag', label: 'Tag', sectionType: 'tag', isDefault: true, order: 8 },
  { id: 'outro', label: 'Outro', sectionType: 'outro', isDefault: true, order: 9 },
  { id: 'ending', label: 'Ending', sectionType: 'ending', isDefault: true, order: 10 },
]

const VALID_DB_SECTION_TYPES = new Set<LyricSectionType>([
  'intro',
  'verse',
  'pre_chorus',
  'chorus',
  'bridge',
  'tag',
  'outro',
  'ending',
  'interlude',
])

export function mapSectionLabelToDbType(label: string, preferred?: string): LyricSectionType {
  if (preferred && VALID_DB_SECTION_TYPES.has(preferred as LyricSectionType)) {
    return preferred as LyricSectionType
  }
  const clean = (label || '').trim().toLowerCase()
  if (clean.includes('pre-chorus') || clean.includes('pre chorus')) return 'pre_chorus'
  if (clean.includes('chorus') || clean.includes('refrain')) return 'chorus'
  if (clean.includes('bridge')) return 'bridge'
  if (clean.includes('intro')) return 'intro'
  if (clean.includes('outro')) return 'outro'
  if (clean.includes('ending') || clean.includes('coda')) return 'ending'
  if (clean.includes('tag') || clean.includes('vamp')) return 'tag'
  if (clean.includes('instrumental') || clean.includes('interlude') || clean.includes('solo')) return 'interlude'
  return 'verse'
}

export function resolveConfiguredSongSectionPresets(raw: unknown): SongSectionPreset[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_SONG_SECTION_PRESETS.map((p) => ({ ...p }))
  }
  const seen = new Set<string>()
  const parsed: SongSectionPreset[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (!item || typeof item !== 'object') continue
    const r = item as Partial<SongSectionPreset>
    const label = typeof r.label === 'string' ? r.label.trim().slice(0, 48) : ''
    if (!label) continue
    const normKey = label.toLowerCase()
    if (seen.has(normKey)) continue
    seen.add(normKey)
    const id =
      typeof r.id === 'string' && r.id.trim()
        ? r.id.trim()
        : slugify(label) || `sec-${i + 1}`
    parsed.push({
      id,
      label,
      sectionType: mapSectionLabelToDbType(label, r.sectionType),
      defaultContent: typeof r.defaultContent === 'string' ? r.defaultContent : undefined,
      isDefault: Boolean(r.isDefault),
      order: typeof r.order === 'number' && Number.isFinite(r.order) ? r.order : i + 1,
    })
  }
  return parsed.length > 0
    ? parsed.sort((a, b) => a.order - b.order)
    : DEFAULT_SONG_SECTION_PRESETS.map((p) => ({ ...p }))
}
