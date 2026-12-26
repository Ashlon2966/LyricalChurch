import { parseSongVariantMeta } from './songVariants.ts'
import type { ModerationStatus, Song, SongVersionRecord } from '../types/database.ts'

export type SongVersionSourceKind =
  | 'canonical_default'
  | 'db_version'
  | 'legacy_variant'
  | 'seed_variant'
  | 'local_version'

export interface SongMusicalVersion {
  id: string
  canonicalSongId: string
  canonicalSlug: string
  backingSongId: string
  backingSlug: string
  sourceKind: SongVersionSourceKind
  versionLabel: string
  musicalKey: string
  tempoBpm: number | null
  timeSignature: string
  language: string
  arrangementName: string
  lyricsText: string
  chordProText: string
  arrangementOrder: string[]
  notes: string
  hasLyrics: boolean
  hasChords: boolean
  isDefault: boolean
  isUserPreferred?: boolean
  isPublic: boolean
  moderationStatus?: ModerationStatus
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

export interface CanonicalSongEntry {
  canonicalSong: Song
  defaultVersion: SongMusicalVersion
  userPreferredVersionId?: string | null
  versions: SongMusicalVersion[]
  hasDistinctMusicalVersions: boolean
  memberSongIds: string[]
  memberSlugs: string[]
}

// Strip ONLY technical/version suffixes (key, live, acoustic, studio, v2) while keeping song subtitles like "(My Chains Are Gone)"
const TECHNICAL_SUFFIX_RE =
  /\s*[[(](?:live|acoustic|studio|instrumental|chords|lyrics|original|unplugged|standard|worship arrangement|key of [a-g][#b]?m?|[a-g][#b]?m?\s+worship arrangement|v\d+(?:\.\d+)?(?:\s+[^)\]]*)?|\d{2,3}\s*bpm)[\])]\s*$/gi

export function normalizeCanonicalCompositionTitle(value: string): string {
  if (!value) return ''
  let s = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  let prev = ''
  while (s !== prev) {
    prev = s
    s = s.replace(TECHNICAL_SUFFIX_RE, '')
  }
  return s
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeArtistIdentity(value: string): string {
  if (!value) return ''
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(?:feat\.?|ft\.?|featuring|with|and|the)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function artistsCompatible(a: string, b: string): boolean {
  const na = normalizeArtistIdentity(a)
  const nb = normalizeArtistIdentity(b)
  if (!na || !nb) return false
  if (na === nb || na.includes(nb) || nb.includes(na)) return true
  const ta = new Set(na.split(' ').filter(Boolean))
  const tb = new Set(nb.split(' ').filter(Boolean))
  let inter = 0
  for (const t of ta) if (tb.has(t)) inter += 1
  const union = ta.size + tb.size - inter
  return union > 0 && inter / union >= 0.5
}

export function formatVersionSummaryLabel(v: {
  musicalKey?: string | null
  tempoBpm?: number | null
  versionLabel?: string | null
}): string {
  const key = (v.musicalKey || 'C').trim()
  const bpm = v.tempoBpm ? ` · ${v.tempoBpm} BPM` : ''
  const custom = v.versionLabel?.trim()
  if (custom && !/^default\b/i.test(custom) && !custom.includes(key)) {
    return `${custom} (${key}${bpm})`
  }
  return `Key ${key}${bpm}`
}

function normalizeEffectiveArrangementName(raw?: string | null): string {
  const s = (raw || '').trim().toLowerCase()
  if (
    !s ||
    s === 'original' ||
    s === 'canonical original' ||
    s === 'default' ||
    /^default\s*[•·-]\s*key\s+[a-g][#b]?m?$/i.test(s) ||
    /^key\s+[a-g][#b]?m?(?:\s*[•·-]\s*\d+\s*bpm)?$/i.test(s)
  ) {
    return ''
  }
  return s
}

export function musicalSignatureKey(v: {
  musicalKey?: string | null
  tempoBpm?: number | null
  timeSignature?: string | null
  language?: string | null
  arrangementName?: string | null
}): string {
  const k = (v.musicalKey || 'C').trim().toLowerCase()
  const b = v.tempoBpm ? String(Math.round(v.tempoBpm)) : '0'
  const ts = (v.timeSignature || '4/4').trim().toLowerCase()
  const lang = (v.language || 'English').trim().toLowerCase()
  const arr = normalizeEffectiveArrangementName(v.arrangementName)
  return `${k}|${b}|${ts}|${lang}|${arr}`
}

export function isDuplicateMusicalVersion(
  candidate: {
    musicalKey?: string | null
    tempoBpm?: number | null
    timeSignature?: string | null
    language?: string | null
    arrangementName?: string | null
  },
  existing: SongMusicalVersion[]
): boolean {
  const targetStrict = musicalSignatureKey(candidate)
  const candArr = normalizeEffectiveArrangementName(candidate.arrangementName)
  const targetCore = `${(candidate.musicalKey || 'C').trim().toLowerCase()}|${candidate.tempoBpm ? Math.round(candidate.tempoBpm) : 0}|${(candidate.timeSignature || '4/4').trim().toLowerCase()}|${(candidate.language || 'English').trim().toLowerCase()}`
  return existing.some((ex) => {
    if (musicalSignatureKey(ex) === targetStrict) return true
    const exArr = normalizeEffectiveArrangementName(ex.arrangementName)
    if (!candArr && !exArr) {
      const exCore = `${ex.musicalKey.trim().toLowerCase()}|${ex.tempoBpm ?? 0}|${ex.timeSignature.trim().toLowerCase()}|${ex.language.trim().toLowerCase()}`
      return exCore === targetCore
    }
    return false
  })
}

export function songToMusicalVersion(
  song: Song,
  canonical: Song,
  options: { isDefault?: boolean; sourceKind?: SongVersionSourceKind } = {}
): SongMusicalVersion {
  const meta = parseSongVariantMeta(song)
  const isDefault = Boolean(options.isDefault ?? song.id === canonical.id)
  const sourceKind: SongVersionSourceKind =
    options.sourceKind ??
    (song.id === canonical.id
      ? 'canonical_default'
      : song.id.startsWith('00000000-0000-4000-8000-')
        ? 'seed_variant'
        : 'legacy_variant')

  const key = (song.original_key || 'C').trim()
  const bpmPart = song.tempo_bpm ? ` · ${song.tempo_bpm} BPM` : ''
  const explicitLabel = meta.versionLabel?.trim()
  const versionLabel = explicitLabel
    ? explicitLabel
    : isDefault
      ? `Key ${key}${bpmPart}`
      : `Key ${key}${bpmPart}`

  return {
    id: song.id,
    canonicalSongId: canonical.id,
    canonicalSlug: canonical.slug || canonical.id,
    backingSongId: song.id,
    backingSlug: song.slug || song.id,
    sourceKind,
    versionLabel,
    musicalKey: key,
    tempoBpm: song.tempo_bpm ?? null,
    timeSignature: song.time_signature || '4/4',
    language: song.language || 'English',
    arrangementName: explicitLabel || (isDefault ? 'Original' : ''),
    lyricsText: '',
    chordProText: '',
    arrangementOrder: Array.isArray(song.arrangement_order) ? song.arrangement_order : [],
    notes: meta.reviewNote || '',
    hasLyrics: Boolean(song.has_lyrics),
    hasChords: Boolean(song.has_chords),
    isDefault,
    isPublic: song.is_public !== false,
    moderationStatus: song.moderation_status,
    createdBy: song.created_by,
    createdAt: song.created_at,
    updatedAt: song.updated_at,
  }
}

export function dbVersionRecordToMusicalVersion(
  rec: SongVersionRecord,
  canonical: Song,
  sourceKind: SongVersionSourceKind = 'db_version'
): SongMusicalVersion {
  const key = (rec.musical_key || canonical.original_key || 'C').trim()
  const bpmPart = rec.tempo_bpm ? ` · ${rec.tempo_bpm} BPM` : ''
  const label = rec.version_label?.trim() || `Key ${key}${bpmPart}`
  return {
    id: rec.id,
    canonicalSongId: canonical.id,
    canonicalSlug: canonical.slug || canonical.id,
    backingSongId: rec.source_legacy_song_id || canonical.id,
    backingSlug: canonical.slug || canonical.id,
    sourceKind,
    versionLabel: label,
    musicalKey: key,
    tempoBpm: rec.tempo_bpm ?? null,
    timeSignature: rec.time_signature || '4/4',
    language: rec.language || canonical.language || 'English',
    arrangementName: rec.arrangement_name || label,
    lyricsText: rec.lyrics_text || '',
    chordProText: rec.chord_pro_text || '',
    arrangementOrder: Array.isArray(rec.arrangement_order) ? rec.arrangement_order : [],
    notes: rec.notes || '',
    hasLyrics: Boolean(rec.lyrics_text?.trim() || canonical.has_lyrics),
    hasChords: Boolean(rec.chord_pro_text?.trim() || canonical.has_chords),
    isDefault: Boolean(rec.is_default),
    isPublic: rec.is_public !== false,
    moderationStatus: rec.moderation_status,
    createdBy: rec.created_by,
    createdAt: rec.created_at,
    updatedAt: rec.updated_at,
  }
}

function scoreCanonicalCandidate(song: Song): number {
  let score = 0
  const meta = parseSongVariantMeta(song)
  if (meta.kind === 'original') score += 100
  if (!song.id.startsWith('00000000-0000-4000-8000-')) score += 50
  if (song.is_public !== false && (!song.moderation_status || song.moderation_status === 'published')) score += 30
  if (song.has_lyrics) score += 10
  if (song.has_chords) score += 10
  if (song.cover_url?.trim()) score += 5
  return score
}

export function isSameCanonicalComposition(a: Song, b: Song): boolean {
  if (a.id === b.id) return true
  const ma = parseSongVariantMeta(a)
  const mb = parseSongVariantMeta(b)
  if (ma.kind === 'remix' || mb.kind === 'remix') return false
  if (ma.kind === 'variant' && ma.parentSongId === b.id) return true
  if (mb.kind === 'variant' && mb.parentSongId === a.id) return true
  if (
    ma.kind === 'variant' &&
    mb.kind === 'variant' &&
    ma.parentSongId &&
    ma.parentSongId === mb.parentSongId
  ) {
    return true
  }

  const titleA = normalizeCanonicalCompositionTitle(a.title)
  const titleB = normalizeCanonicalCompositionTitle(b.title)
  if (!titleA || !titleB || titleA !== titleB) return false

  const langA = (a.language || 'English').trim().toLowerCase()
  const langB = (b.language || 'English').trim().toLowerCase()
  if (langA !== langB) return false

  return artistsCompatible(a.artist_name || a.worship_band, b.artist_name || b.worship_band)
}

export function buildCanonicalSongCatalog(
  rawSongs: Song[],
  explicitVersions: SongVersionRecord[] = [],
  options: {
    userId?: string | null
    preferredVersionIds?: Record<string, string>
    includeHidden?: boolean
  } = {}
): CanonicalSongEntry[] {
  const activeSongs = rawSongs.filter(
    (s) =>
      s.moderation_status !== 'removed' &&
      (options.includeHidden ? true : s.moderation_status !== 'hidden') &&
      !s.merged_into_song_id
  )
  const byId = new Map<string, Song>()
  for (const s of activeSongs) byId.set(s.id, s)

  const versionsByCanonicalId = new Map<string, SongVersionRecord[]>()
  for (const v of explicitVersions) {
    if (v.moderation_status === 'removed' || v.moderation_status === 'hidden') {
      if (!options.userId || v.created_by !== options.userId) continue
    }
    if (v.is_public === false || v.moderation_status === 'unpublished') {
      if (!options.userId || v.created_by !== options.userId) continue
    }
    const list = versionsByCanonicalId.get(v.canonical_song_id) ?? []
    list.push(v)
    versionsByCanonicalId.set(v.canonical_song_id, list)
  }

  // Group strictly by explicit variant parent OR same normalized composition + artist + language
  const groups: Song[][] = []
  const parentGroups = new Map<string, Song[]>()
  const ungrouped: Song[] = []

  for (const s of activeSongs) {
    const meta = parseSongVariantMeta(s)
    if (meta.kind === 'variant' && meta.parentSongId && byId.has(meta.parentSongId)) {
      const arr = parentGroups.get(meta.parentSongId) ?? []
      arr.push(s)
      parentGroups.set(meta.parentSongId, arr)
    } else {
      ungrouped.push(s)
    }
  }

  for (const s of ungrouped) {
    // Only merge private/own with public canonical if SAME composition; remixes never merge
    const meta = parseSongVariantMeta(s)
    if (meta.kind === 'remix') {
      groups.push([s])
      continue
    }
    const matchingGroup = groups.find((g) => isSameCanonicalComposition(g[0], s))
    if (matchingGroup) {
      matchingGroup.push(s)
    } else {
      groups.push([s])
    }
  }

  // Attach any explicit child variants whose parent landed in one of the canonical groups
  for (const [parentId, children] of parentGroups.entries()) {
    const host = groups.find((g) => g.some((m) => m.id === parentId))
    if (host) host.push(...children)
    else groups.push(children)
  }

  const entries: CanonicalSongEntry[] = groups.map((members) => {
    const sortedMembers = [...members].sort((a, b) => {
      const sa = scoreCanonicalCandidate(a)
      const sb = scoreCanonicalCandidate(b)
      if (sa !== sb) return sb - sa
      return (a.created_at || '').localeCompare(b.created_at || '')
    })

    const primary = sortedMembers[0]
    const bestLyricsDonor = sortedMembers.find((m) => m.has_lyrics)
    const bestChordsDonor = sortedMembers.find((m) => m.has_chords)
    const bestCoverDonor = sortedMembers.find((m) => Boolean(m.cover_url?.trim()))

    const canonicalSong: Song = {
      ...primary,
      has_lyrics: Boolean(primary.has_lyrics || bestLyricsDonor?.has_lyrics),
      has_chords: Boolean(primary.has_chords || bestChordsDonor?.has_chords),
      cover_url: primary.cover_url?.trim() ? primary.cover_url : bestCoverDonor?.cover_url || '',
      cover_attribution: primary.cover_url?.trim()
        ? primary.cover_attribution
        : bestCoverDonor?.cover_attribution || primary.cover_attribution,
    }

    const versionList: SongMusicalVersion[] = []
    const seenIds = new Set<string>()
    const seenCoreKeys = new Set<string>()
    const pushVersion = (ver: SongMusicalVersion) => {
      if (seenIds.has(ver.id)) return
      const effArr = normalizeEffectiveArrangementName(ver.arrangementName)
      const coreSig = `${ver.musicalKey.trim().toLowerCase()}|${ver.tempoBpm ?? 0}|${ver.timeSignature.trim().toLowerCase()}|${ver.language.trim().toLowerCase()}`
      const fullSig = `${coreSig}|${effArr}`
      if (seenCoreKeys.has(fullSig)) return
      if (seenCoreKeys.has(coreSig) && !effArr) return
      seenIds.add(ver.id)
      seenCoreKeys.add(fullSig)
      if (!effArr) seenCoreKeys.add(coreSig)
      versionList.push(ver)
    }

    // Prefer persisted explicit song_versions rows (especially db_version default) before synthetic canonical fallback
    const explicitForMembers: SongVersionRecord[] = []
    for (const m of sortedMembers) {
      for (const v of versionsByCanonicalId.get(m.id) ?? []) {
        explicitForMembers.push(v)
      }
    }
    explicitForMembers.sort((a, b) => Number(b.is_default) - Number(a.is_default))

    for (const v of explicitForMembers) {
      pushVersion(dbVersionRecordToMusicalVersion(v, canonicalSong, 'db_version'))
    }
    for (const m of sortedMembers) {
      pushVersion(
        songToMusicalVersion(m, canonicalSong, {
          isDefault: m.id === canonicalSong.id,
          sourceKind:
            m.id === canonicalSong.id
              ? 'canonical_default'
              : m.id.startsWith('00000000-0000-4000-8000-')
                ? 'seed_variant'
                : 'legacy_variant',
        })
      )
    }

    let preferredId: string | null = null
    if (options.preferredVersionIds) {
      for (const idCandidate of [canonicalSong.id, ...sortedMembers.map((m) => m.id)]) {
        const hit = options.preferredVersionIds[idCandidate]
        if (hit) {
          preferredId = hit
          break
        }
      }
    }

    const decoratedVersions = versionList.map((v) => ({
      ...v,
      isUserPreferred: Boolean(preferredId && v.id === preferredId),
    }))

    const userPreferredMatch = preferredId
      ? decoratedVersions.find((v) => v.id === preferredId) ?? null
      : null
    const defaultVersion =
      userPreferredMatch ?? decoratedVersions.find((v) => v.isDefault) ?? decoratedVersions[0]
    const distinctMusicalKeysOrBpms = new Set(
      decoratedVersions.map(
        (v) => `${v.musicalKey.toLowerCase()}|${v.tempoBpm ?? 0}|${v.timeSignature.toLowerCase()}|${v.language.toLowerCase()}`
      )
    )

    return {
      canonicalSong,
      defaultVersion,
      userPreferredVersionId: userPreferredMatch?.id ?? null,
      versions: decoratedVersions,
      hasDistinctMusicalVersions: decoratedVersions.length > 1 && distinctMusicalKeysOrBpms.size >= 1,
      memberSongIds: Array.from(new Set(sortedMembers.map((m) => m.id))),
      memberSlugs: Array.from(new Set(sortedMembers.map((m) => m.slug).filter(Boolean))),
    }
  })

  return entries
}

export function matchesCanonicalSongFilter(
  entry: CanonicalSongEntry,
  filters: {
    query?: string
    key?: string
    language?: string
    category?: string
    tempoRange?: 'all' | 'slow' | 'medium' | 'fast'
    lyricsBySongId?: Record<string, string>
  }
): { matched: boolean; matchedVersion: SongMusicalVersion } {
  const { canonicalSong, versions, defaultVersion } = entry
  let candidateVersions = [...versions]

  if (filters.language && filters.language !== 'All') {
    if (filters.language === 'other') {
      candidateVersions = candidateVersions.filter((v) => v.language !== 'English' && v.language !== 'Hindi')
    } else {
      candidateVersions = candidateVersions.filter((v) => v.language === filters.language)
    }
    if (candidateVersions.length === 0) return { matched: false, matchedVersion: defaultVersion }
  }

  if (filters.category && filters.category !== 'All' && canonicalSong.category_name !== filters.category) {
    return { matched: false, matchedVersion: defaultVersion }
  }

  if (filters.key && filters.key !== 'All') {
    candidateVersions = candidateVersions.filter((v) => v.musicalKey === filters.key)
    if (candidateVersions.length === 0) return { matched: false, matchedVersion: defaultVersion }
  }

  if (filters.tempoRange && filters.tempoRange !== 'all') {
    candidateVersions = candidateVersions.filter((v) => {
      const bpm = v.tempoBpm
      if (!bpm) return false
      if (filters.tempoRange === 'slow') return bpm < 70
      if (filters.tempoRange === 'medium') return bpm >= 70 && bpm <= 95
      return bpm > 95
    })
    if (candidateVersions.length === 0) return { matched: false, matchedVersion: defaultVersion }
  }

  const q = (filters.query || '').trim().toLowerCase()
  if (!q) {
    return { matched: true, matchedVersion: candidateVersions[0] ?? defaultVersion }
  }

  const canonicalFieldMatch =
    canonicalSong.title.toLowerCase().includes(q) ||
    canonicalSong.artist_name.toLowerCase().includes(q) ||
    canonicalSong.worship_band.toLowerCase().includes(q) ||
    canonicalSong.bible_references.toLowerCase().includes(q) ||
    canonicalSong.category_name.toLowerCase().includes(q)

  // Check if any version specifically matches key / BPM / label / lyrics
  const bpmNumMatch = q.match(/^(\d{2,3})(?:\s*bpm)?$/)
  const targetBpm = bpmNumMatch ? Number(bpmNumMatch[1]) : null
  const specificVersionMatch = candidateVersions.find((v) => {
    if (targetBpm !== null && v.tempoBpm === targetBpm) return true
    if (v.musicalKey.toLowerCase() === q || `key ${v.musicalKey.toLowerCase()}` === q) return true
    if (v.versionLabel.toLowerCase().includes(q)) return true
    if (v.language.toLowerCase() === q) return true
    const lyr = v.lyricsText || filters.lyricsBySongId?.[v.backingSongId] || filters.lyricsBySongId?.[canonicalSong.id] || ''
    return lyr.toLowerCase().includes(q)
  })

  if (specificVersionMatch) {
    return { matched: true, matchedVersion: specificVersionMatch }
  }

  if (canonicalFieldMatch) {
    return { matched: true, matchedVersion: candidateVersions[0] ?? defaultVersion }
  }

  return { matched: false, matchedVersion: defaultVersion }
}
