import { parseSongVariantMeta } from './songVariants.ts'
import { normalizeCanonicalCompositionTitle } from './songCanonical.ts'
import type { Song } from '../types/database.ts'

export type DuplicateMatchStrength = 'exact_title_artist' | 'exact_title' | 'similar_title'
export type DuplicateClusterKind =
  | 'exact_duplicate'
  | 'musical_variation'
  | 'arrangement_variation'
  | 'language_translation'
  | 'uncertain_distinct_song'

export interface DuplicateSongMatch {
  song: Song
  strength: DuplicateMatchStrength
  score: number
  isVariantOrRemix: boolean
  versionLabel: string
  reason: string
}

export interface DuplicateSongCluster {
  clusterKey: string
  normalizedTitle: string
  clusterKind: DuplicateClusterKind
  recommendedAction: 'consolidate_version' | 'merge_duplicate' | 'manual_review_only'
  songs: Song[]
  matchReason: string
  hasLanguageMismatch: boolean
  hasDistinctSongWarning: boolean
}

export interface SongMergeReferenceCounts {
  favourites: number
  likes: number
  votes: number
  comments: number
  suggestions: number
  collections: number
  servicePlans: number
  presentations: number
  variantChildren: number
}

export interface SongMergeImpactPreview {
  primary: Song
  secondary: Song
  counts: SongMergeReferenceCounts
  attributionSummary: string
  mergedCreditsPreview: string
  willKeepPrimaryArtwork: boolean
  willAdoptSecondaryArtwork: boolean
  mergedYoutubeCount: number
  preservesLyricsFromBoth: boolean
  preservesChords: boolean
  languageMismatchWarning: boolean
  differentSongWarning: boolean
  nonDestructiveNote: string
  requiresApprovedMergeRpc: true
}

const TRAILING_VARIANT_PARENS_RE =
  /\s*[[(](?:live|acoustic|studio|remix|reprise|instrumental|chords|lyrics|hymn|version|ver\.?|arr\.?|key of [a-g][#b]?m?)[^\])]*[\])]\s*$/gi

export function normalizeSongText(value: string): string {
  if (!value) return ''
  let s = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  let prev = ''
  while (s !== prev) {
    prev = s
    s = s.replace(TRAILING_VARIANT_PARENS_RE, '')
  }
  return s
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeArtistText(value: string): string {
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

function tokenJaccard(a: string, b: string): number {
  const ta = new Set(a.split(' ').filter(Boolean))
  const tb = new Set(b.split(' ').filter(Boolean))
  if (ta.size === 0 || tb.size === 0) return 0
  let inter = 0
  for (const t of ta) {
    if (tb.has(t)) inter += 1
  }
  const union = ta.size + tb.size - inter
  return union === 0 ? 0 : inter / union
}

export function findDuplicateSongCandidates(
  input: { title: string; artist_name?: string; excludeId?: string },
  catalog: Song[]
): DuplicateSongMatch[] {
  const normTitle = normalizeSongText(input.title || '')
  if (normTitle.length < 3) return []
  const normArtist = normalizeArtistText(input.artist_name || '')

  const matches: DuplicateSongMatch[] = []

  for (const song of catalog) {
    if (input.excludeId && song.id === input.excludeId) continue
    const candTitle = normalizeSongText(song.title || '')
    if (!candTitle) continue

    const candArtist = normalizeArtistText(song.artist_name || song.worship_band || '')
    const artistOverlap =
      Boolean(normArtist && candArtist) &&
      (normArtist === candArtist ||
        normArtist.includes(candArtist) ||
        candArtist.includes(normArtist) ||
        tokenJaccard(normArtist, candArtist) >= 0.5)

    let strength: DuplicateMatchStrength | null = null
    let score = 0
    let reason = ''

    if (candTitle === normTitle) {
      if (artistOverlap) {
        strength = 'exact_title_artist'
        score = 1
        reason = 'Same normalized song title and matching artist/composer.'
      } else {
        strength = 'exact_title'
        score = 0.88
        reason = 'Exact normalized title match in catalog.'
      }
    } else {
      const sim = tokenJaccard(normTitle, candTitle)
      const containsMatch =
        normTitle.length >= 6 &&
        candTitle.length >= 6 &&
        (candTitle.includes(normTitle) || normTitle.includes(candTitle))
      const strongPrefix =
        normTitle.split(' ').length >= 2 &&
        candTitle.split(' ').length >= 2 &&
        (candTitle.startsWith(`${normTitle} `) || normTitle.startsWith(`${candTitle} `))
      if (sim >= 0.72 || (containsMatch && (artistOverlap || sim >= 0.5 || strongPrefix))) {
        strength = 'similar_title'
        score = Math.max(sim, containsMatch ? 0.74 : 0) + (artistOverlap ? 0.1 : 0)
        reason = artistOverlap
          ? 'Closely matching title and artist.'
          : 'Similar normalized song title already exists.'
      }
    }

    if (!strength) continue
    const meta = parseSongVariantMeta(song)
    matches.push({
      song,
      strength,
      score: Math.min(1, Number(score.toFixed(2))),
      isVariantOrRemix: meta.kind !== 'original',
      versionLabel: meta.versionLabel,
      reason,
    })
  }

  return matches
    .sort((a, b) => b.score - a.score || a.song.title.localeCompare(b.song.title))
    .slice(0, 6)
}

export function findDuplicateSongClusters(songs: Song[]): DuplicateSongCluster[] {
  const independentSongs = songs.filter((s) => parseSongVariantMeta(s).kind === 'original')
  const byTitle = new Map<string, Song[]>()

  for (const song of independentSongs) {
    const key = normalizeSongText(song.title || '')
    if (key.length < 3) continue
    const arr = byTitle.get(key) ?? []
    arr.push(song)
    byTitle.set(key, arr)
  }

  // Merge exact clusters + strong similar-title independent pairs cleanly without pulling linked variants or merged rows
  const activeIndependent = independentSongs.filter(
    (s) => s.moderation_status !== 'removed' && !s.merged_into_song_id
  )
  const activeByTitle = new Map<string, Song[]>()
  for (const song of activeIndependent) {
    const key = normalizeSongText(song.title || '')
    if (key.length < 3) continue
    const arr = activeByTitle.get(key) ?? []
    arr.push(song)
    activeByTitle.set(key, arr)
  }

  const classifyCluster = (list: Song[]): {
    hasLanguageMismatch: boolean
    hasDistinctSongWarning: boolean
    clusterKind: DuplicateClusterKind
    recommendedAction: 'consolidate_version' | 'merge_duplicate' | 'manual_review_only'
  } => {
    const langs = new Set(list.map((s) => (s.language || 'English').trim().toLowerCase()))
    const artists = new Set(list.map((s) => normalizeArtistText(s.artist_name || s.worship_band || '')).filter(Boolean))
    const canonicalTitles = new Set(list.map((s) => normalizeCanonicalCompositionTitle(s.title || '')))
    const musicalSigs = new Set(
      list.map(
        (s) =>
          `${(s.original_key || 'C').trim().toLowerCase()}|${s.tempo_bpm ?? 0}|${(s.time_signature || '4/4').trim().toLowerCase()}`
      )
    )
    const meters = new Set(list.map((s) => (s.time_signature || '4/4').trim().toLowerCase()))

    const hasLanguageMismatch = langs.size > 1
    const hasSubtitleDiff = canonicalTitles.size > 1

    if (hasLanguageMismatch) {
      return {
        hasLanguageMismatch,
        hasDistinctSongWarning: true,
        clusterKind: 'language_translation',
        recommendedAction: 'manual_review_only',
      }
    }
    if (hasSubtitleDiff || artists.size > 1) {
      return {
        hasLanguageMismatch: false,
        hasDistinctSongWarning: true,
        clusterKind: 'uncertain_distinct_song',
        recommendedAction: 'manual_review_only',
      }
    }
    if (musicalSigs.size > 1) {
      return {
        hasLanguageMismatch: false,
        hasDistinctSongWarning: false,
        clusterKind: meters.size > 1 ? 'arrangement_variation' : 'musical_variation',
        recommendedAction: 'consolidate_version',
      }
    }
    return {
      hasLanguageMismatch: false,
      hasDistinctSongWarning: false,
      clusterKind: 'exact_duplicate',
      recommendedAction: 'merge_duplicate',
    }
  }

  const clusters: DuplicateSongCluster[] = []
  const clusteredIds = new Set<string>()
  for (const [normTitle, list] of activeByTitle.entries()) {
    if (list.length < 2) continue
    for (const s of list) clusteredIds.add(s.id)
    const flags = classifyCluster(list)
    clusters.push({
      clusterKey: normTitle,
      normalizedTitle: normTitle,
      songs: [...list].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '')),
      matchReason: flags.hasLanguageMismatch
        ? `${list.length} songs share "${normTitle}" across different languages — review carefully so different translations or songs are not merged blindly.`
        : flags.clusterKind === 'musical_variation'
          ? `${list.length} records of "${list[0].title}" differ in musical key or BPM — safe to consolidate under ONE canonical song with selectable versions.`
          : flags.clusterKind === 'uncertain_distinct_song'
            ? `${list.length} songs have similar titles or different artists/adaptations — review manually before consolidating.`
            : `${list.length} independent songs share the normalized title "${normTitle}".`,
      ...flags,
    })
  }

  const remaining = activeIndependent.filter((s) => !clusteredIds.has(s.id))
  for (let i = 0; i < remaining.length; i++) {
    const seed = remaining[i]
    if (clusteredIds.has(seed.id)) continue
    const norm = normalizeSongText(seed.title || '')
    if (norm.length < 4) continue
    const similarMatches = findDuplicateSongCandidates(
      { title: seed.title, artist_name: seed.artist_name || seed.worship_band, excludeId: seed.id },
      remaining
    ).filter((m) => !clusteredIds.has(m.song.id) && m.score >= 0.72)
    if (similarMatches.length === 0) continue

    const group = [seed, ...similarMatches.map((m) => m.song)].sort((a, b) =>
      (a.created_at || '').localeCompare(b.created_at || '')
    )
    for (const s of group) clusteredIds.add(s.id)
    const flags = classifyCluster(group)
    clusters.push({
      clusterKey: `sim:${norm}`,
      normalizedTitle: norm,
      songs: group,
      matchReason: `${group.length} independent songs have closely similar titles/artists around "${seed.title}" — manual review required.`,
      ...flags,
      recommendedAction: 'manual_review_only',
    })
  }

  return clusters.sort((a, b) => b.songs.length - a.songs.length || a.normalizedTitle.localeCompare(b.normalizedTitle))
}

export function buildSongMergeImpactPreview(params: {
  primary: Song
  secondary: Song
  counts?: Partial<SongMergeReferenceCounts>
}): SongMergeImpactPreview {
  const { primary, secondary } = params
  const counts: SongMergeReferenceCounts = {
    favourites: params.counts?.favourites ?? 0,
    likes: params.counts?.likes ?? 0,
    votes: params.counts?.votes ?? 0,
    comments: params.counts?.comments ?? 0,
    suggestions: params.counts?.suggestions ?? 0,
    collections: params.counts?.collections ?? 0,
    servicePlans: params.counts?.servicePlans ?? 0,
    presentations: params.counts?.presentations ?? 0,
    variantChildren: params.counts?.variantChildren ?? 0,
  }

  const primaryCreator = primary.created_by || '@ashlon-braganca (Owner)'
  const secondaryCreator = secondary.created_by || '@ashlon-braganca (Owner)'
  const attributionSummary =
    primaryCreator === secondaryCreator
      ? `Both entries attributed to ${primaryCreator}.`
      : `Preserves original attribution for Primary (${primaryCreator}) and appends secondary contributor credit (${secondaryCreator}).`

  const mergedCreditsParts = [
    primary.credits?.trim(),
    secondary.credits?.trim(),
    secondary.artist_name && secondary.artist_name !== primary.artist_name ? `Merged alt artist: ${secondary.artist_name}` : '',
    secondary.created_by && secondary.created_by !== primary.created_by ? `Merged contributor ID: ${secondary.created_by}` : '',
  ].filter(Boolean)

  const ytSet = new Set<string>()
  if (primary.youtube_url?.trim()) ytSet.add(primary.youtube_url.trim())
  if (secondary.youtube_url?.trim()) ytSet.add(secondary.youtube_url.trim())
  for (const v of [...(primary.youtube_videos || []), ...(secondary.youtube_videos || [])]) {
    if (v?.url?.trim()) ytSet.add(v.url.trim())
  }

  const willKeepPrimaryArtwork = Boolean(primary.cover_url?.trim())
  const willAdoptSecondaryArtwork = !willKeepPrimaryArtwork && Boolean(secondary.cover_url?.trim())
  const priLang = (primary.language || 'English').trim().toLowerCase()
  const secLang = (secondary.language || 'English').trim().toLowerCase()
  const languageMismatchWarning = priLang !== secLang
  const normA = normalizeArtistText(primary.artist_name || primary.worship_band || '')
  const normB = normalizeArtistText(secondary.artist_name || secondary.worship_band || '')
  const differentSongWarning =
    languageMismatchWarning ||
    (Boolean(normA && normB) && normA !== normB && !normA.includes(normB) && !normB.includes(normA))

  return {
    primary,
    secondary,
    counts,
    attributionSummary,
    mergedCreditsPreview: Array.from(new Set(mergedCreditsParts)).join(' • ') || 'Combined contributor attribution preserved',
    willKeepPrimaryArtwork,
    willAdoptSecondaryArtwork,
    mergedYoutubeCount: ytSet.size,
    preservesLyricsFromBoth: Boolean(primary.has_lyrics || secondary.has_lyrics),
    preservesChords: Boolean(primary.has_chords || secondary.has_chords),
    languageMismatchWarning,
    differentSongWarning,
    nonDestructiveNote:
      'Merging moves favourites, likes, votes, comments, collections, service plans, and presentations to the canonical song and soft-archives the duplicate cleanly (recoverable from Merge History).',
    requiresApprovedMergeRpc: true,
  }
}
