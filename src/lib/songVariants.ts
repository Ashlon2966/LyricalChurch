import type { Song } from '../types/database'

export type SongDuplicateKind = 'original' | 'variant' | 'remix'
export type SongReviewState = 'published' | 'private' | 'pending_review'

export interface SongVariantMeta {
  kind: SongDuplicateKind
  parentSongId: string | null
  remixOfId: string | null
  versionLabel: string
  changedAspects: string[]
  reviewStatus: SongReviewState
  visibleOccasionTags: string[]
}

export interface OrganizedSongVersion {
  song: Song
  isOriginal: boolean
  meta: SongVariantMeta
  changeGroup: string
  changeBadges: string[]
}

const SYSTEM_TAG_PREFIX = 'lc:'

export function parseSongVariantMeta(song: Pick<Song, 'occasion_tags' | 'is_public' | 'moderation_status'>): SongVariantMeta {
  const tags = Array.isArray(song.occasion_tags) ? song.occasion_tags : []
  let kind: SongDuplicateKind = 'original'
  let parentSongId: string | null = null
  let remixOfId: string | null = null
  let versionLabel = ''
  let changedAspects: string[] = []
  let reviewTag = ''
  const visibleOccasionTags: string[] = []

  for (const raw of tags) {
    if (typeof raw !== 'string') continue
    if (!raw.startsWith(SYSTEM_TAG_PREFIX)) {
      visibleOccasionTags.push(raw)
      continue
    }
    const payload = raw.slice(SYSTEM_TAG_PREFIX.length)
    const eqIdx = payload.indexOf('=')
    if (eqIdx < 0) continue
    const k = payload.slice(0, eqIdx)
    const v = payload.slice(eqIdx + 1).trim()
    if (k === 'kind' && (v === 'variant' || v === 'remix' || v === 'original')) {
      kind = v
    } else if (k === 'parent' && v) {
      parentSongId = v
    } else if (k === 'remix_of' && v) {
      remixOfId = v
    } else if (k === 'ver' && v) {
      versionLabel = v
    } else if (k === 'changes' && v) {
      changedAspects = v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    } else if (k === 'review' && v) {
      reviewTag = v
    }
  }

  let reviewStatus: SongReviewState = 'published'
  if (song.is_public === false || song.moderation_status === 'unpublished') {
    reviewStatus = reviewTag === 'pending' ? 'pending_review' : 'private'
  }

  return {
    kind,
    parentSongId,
    remixOfId,
    versionLabel,
    changedAspects,
    reviewStatus,
    visibleOccasionTags,
  }
}

export function encodeSongVariantTags(
  baseTags: string[] | undefined,
  meta: {
    kind?: SongDuplicateKind
    parentSongId?: string | null
    remixOfId?: string | null
    versionLabel?: string
    changedAspects?: string[]
    reviewPending?: boolean
  }
): string[] {
  const cleanVisible = (baseTags ?? []).filter(
    (t) => typeof t === 'string' && t.trim() && !t.startsWith(SYSTEM_TAG_PREFIX)
  )
  const out = [...cleanVisible]
  if (meta.kind && meta.kind !== 'original') {
    out.push(`lc:kind=${meta.kind}`)
  }
  if (meta.parentSongId?.trim()) {
    out.push(`lc:parent=${meta.parentSongId.trim()}`)
  }
  if (meta.remixOfId?.trim()) {
    out.push(`lc:remix_of=${meta.remixOfId.trim()}`)
  }
  if (meta.versionLabel?.trim()) {
    out.push(`lc:ver=${meta.versionLabel.trim().slice(0, 60)}`)
  }
  if (meta.changedAspects && meta.changedAspects.length > 0) {
    const cleanAspects = meta.changedAspects
      .map((a) => a.replace(/,/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 6)
    if (cleanAspects.length > 0) {
      out.push(`lc:changes=${cleanAspects.join(',')}`)
    }
  }
  if (meta.reviewPending) {
    out.push('lc:review=pending')
  }
  return out
}

export function computeVersionChangeBadges(
  original: Pick<Song, 'original_key' | 'tempo_bpm' | 'time_signature' | 'language'>,
  variant: Pick<Song, 'original_key' | 'tempo_bpm' | 'time_signature' | 'language' | 'occasion_tags' | 'is_public' | 'moderation_status'>
): { changeGroup: string; changeBadges: string[] } {
  const meta = parseSongVariantMeta(variant)
  const badges: string[] = []
  let primaryGroup = 'Custom Version'

  if (variant.original_key && original.original_key && variant.original_key !== original.original_key) {
    badges.push(`Key ${original.original_key} → ${variant.original_key}`)
    primaryGroup = 'Key Versions'
  }
  if (variant.tempo_bpm && original.tempo_bpm && variant.tempo_bpm !== original.tempo_bpm) {
    badges.push(`${variant.tempo_bpm} BPM (from ${original.tempo_bpm})`)
    if (primaryGroup === 'Custom Version') primaryGroup = 'Tempo / BPM Versions'
  } else if (variant.tempo_bpm && !original.tempo_bpm) {
    badges.push(`${variant.tempo_bpm} BPM`)
    if (primaryGroup === 'Custom Version') primaryGroup = 'Tempo / BPM Versions'
  }
  if (variant.time_signature && original.time_signature && variant.time_signature !== original.time_signature) {
    badges.push(`Time ${variant.time_signature}`)
    if (primaryGroup === 'Custom Version') primaryGroup = 'Arrangement & Meter'
  }
  if (variant.language && original.language && variant.language !== original.language) {
    badges.push(variant.language)
    if (primaryGroup === 'Custom Version') primaryGroup = 'Translated Versions'
  }

  for (const aspect of meta.changedAspects) {
    if (!badges.some((b) => b.toLowerCase().includes(aspect.toLowerCase()))) {
      badges.push(aspect)
    }
  }

  if (badges.length === 0) {
    badges.push(meta.versionLabel || 'Alternate Arrangement')
  }

  return { changeGroup: primaryGroup, changeBadges: badges }
}

const GROUP_PRIORITY: Record<string, number> = {
  Original: 0,
  'Key Versions': 1,
  'Tempo / BPM Versions': 2,
  'Arrangement & Meter': 3,
  'Translated Versions': 4,
  'Custom Version': 5,
}

export function organizeSongFamilyVersions(params: {
  currentSong: Song
  allSongs: Song[]
  userId?: string | null
}): OrganizedSongVersion[] {
  const { currentSong, allSongs, userId } = params
  const currentMeta = parseSongVariantMeta(currentSong)
  const rootId =
    currentMeta.kind === 'variant' && currentMeta.parentSongId
      ? currentMeta.parentSongId
      : currentSong.id

  const byId = new Map<string, Song>()
  for (const s of allSongs) {
    byId.set(s.id, s)
  }
  byId.set(currentSong.id, currentSong)

  const originalSong = byId.get(rootId) ?? currentSong
  const originalMeta = parseSongVariantMeta(originalSong)

  const variants = Array.from(byId.values()).filter((candidate) => {
    if (candidate.id === originalSong.id) return false
    const cMeta = parseSongVariantMeta(candidate)
    if (cMeta.kind !== 'variant' || cMeta.parentSongId !== rootId) return false
    if (candidate.moderation_status === 'hidden' || candidate.moderation_status === 'removed') {
      return Boolean(userId && candidate.created_by === userId)
    }
    if (candidate.is_public === false || candidate.moderation_status === 'unpublished') {
      return Boolean(userId && candidate.created_by === userId)
    }
    return true
  })

  const variantEntries: OrganizedSongVersion[] = variants.map((v) => {
    const vMeta = parseSongVariantMeta(v)
    const diff = computeVersionChangeBadges(originalSong, v)
    return {
      song: v,
      isOriginal: false,
      meta: vMeta,
      changeGroup: diff.changeGroup,
      changeBadges: diff.changeBadges,
    }
  })

  variantEntries.sort((a, b) => {
    const pa = GROUP_PRIORITY[a.changeGroup] ?? 9
    const pb = GROUP_PRIORITY[b.changeGroup] ?? 9
    if (pa !== pb) return pa - pb
    return (a.meta.versionLabel || a.song.title).localeCompare(b.meta.versionLabel || b.song.title)
  })

  return [
    {
      song: originalSong,
      isOriginal: true,
      meta: originalMeta,
      changeGroup: 'Original',
      changeBadges: [
        `Key ${originalSong.original_key || 'C'}`,
        ...(originalSong.tempo_bpm ? [`${originalSong.tempo_bpm} BPM`] : []),
      ],
    },
    ...variantEntries,
  ]
}
