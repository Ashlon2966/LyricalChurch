import type { Song } from '../types/database'

export type SongDuplicateKind = 'original' | 'variant' | 'remix'
export type SongReviewState = 'published' | 'private' | 'pending_review' | 'changes_requested'

export interface SongVariantMeta {
  kind: SongDuplicateKind
  parentSongId: string | null
  prevVersionId: string | null
  remixOfId: string | null
  versionLabel: string
  versionNumber: number
  changedAspects: string[]
  reviewStatus: SongReviewState
  reviewNote: string
  reviewerId: string | null
  reviewedAt: string | null
  submittedAt: string | null
  visibleOccasionTags: string[]
}

export interface OrganizedSongVersion {
  song: Song
  isOriginal: boolean
  isLatest: boolean
  isOlderReviewed: boolean
  meta: SongVariantMeta
  changeGroup: string
  changeBadges: string[]
}

const SYSTEM_TAG_PREFIX = 'lc:'

export function parseSongVariantMeta(song: Pick<Song, 'occasion_tags' | 'is_public' | 'moderation_status'>): SongVariantMeta {
  const tags = Array.isArray(song.occasion_tags) ? song.occasion_tags : []
  let kind: SongDuplicateKind = 'original'
  let parentSongId: string | null = null
  let prevVersionId: string | null = null
  let remixOfId: string | null = null
  let versionLabel = ''
  let versionNumber = 1
  let changedAspects: string[] = []
  let reviewTag = ''
  let reviewNote = ''
  let reviewerId: string | null = null
  let reviewedAt: string | null = null
  let submittedAt: string | null = null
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
    } else if (k === 'prev' && v) {
      prevVersionId = v
    } else if (k === 'remix_of' && v) {
      remixOfId = v
    } else if (k === 'ver' && v) {
      versionLabel = v
    } else if (k === 'vnum' && /^\d+$/.test(v)) {
      versionNumber = Math.max(1, Number(v))
    } else if (k === 'changes' && v) {
      changedAspects = v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    } else if (k === 'review' && v) {
      reviewTag = v
    } else if (k === 'rnote' && v) {
      try {
        reviewNote = decodeURIComponent(v)
      } catch {
        reviewNote = v
      }
    } else if (k === 'reviewer' && v) {
      reviewerId = v
    } else if (k === 'reviewed_at' && v) {
      reviewedAt = v
    } else if (k === 'submitted_at' && v) {
      submittedAt = v
    }
  }

  let reviewStatus: SongReviewState = 'published'
  if (song.is_public === false || song.moderation_status === 'unpublished') {
    if (reviewTag === 'pending') reviewStatus = 'pending_review'
    else if (reviewTag === 'changes_requested') reviewStatus = 'changes_requested'
    else reviewStatus = 'private'
  }

  return {
    kind,
    parentSongId,
    prevVersionId,
    remixOfId,
    versionLabel,
    versionNumber,
    changedAspects,
    reviewStatus,
    reviewNote,
    reviewerId,
    reviewedAt,
    submittedAt,
    visibleOccasionTags,
  }
}

export function encodeSongVariantTags(
  baseTags: string[] | undefined,
  meta: {
    kind?: SongDuplicateKind
    parentSongId?: string | null
    prevVersionId?: string | null
    remixOfId?: string | null
    versionLabel?: string
    versionNumber?: number
    changedAspects?: string[]
    reviewPending?: boolean
    reviewStatus?: SongReviewState
    reviewNote?: string | null
    reviewerId?: string | null
    reviewedAt?: string | null
    submittedAt?: string | null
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
  if (meta.prevVersionId?.trim()) {
    out.push(`lc:prev=${meta.prevVersionId.trim()}`)
  }
  if (meta.remixOfId?.trim()) {
    out.push(`lc:remix_of=${meta.remixOfId.trim()}`)
  }
  if (meta.versionLabel?.trim()) {
    out.push(`lc:ver=${meta.versionLabel.trim().slice(0, 60)}`)
  }
  if (meta.versionNumber && meta.versionNumber > 1) {
    out.push(`lc:vnum=${Math.round(meta.versionNumber)}`)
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
  if (meta.reviewPending || meta.reviewStatus === 'pending_review') {
    out.push('lc:review=pending')
  } else if (meta.reviewStatus === 'changes_requested') {
    out.push('lc:review=changes_requested')
  }
  if (meta.reviewNote?.trim()) {
    out.push(`lc:rnote=${encodeURIComponent(meta.reviewNote.trim().slice(0, 220))}`)
  }
  if (meta.reviewerId?.trim()) {
    out.push(`lc:reviewer=${meta.reviewerId.trim()}`)
  }
  if (meta.reviewedAt?.trim()) {
    out.push(`lc:reviewed_at=${meta.reviewedAt.trim()}`)
  }
  if (meta.submittedAt?.trim()) {
    out.push(`lc:submitted_at=${meta.submittedAt.trim()}`)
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
      isLatest: false,
      isOlderReviewed: false,
      meta: vMeta,
      changeGroup: diff.changeGroup,
      changeBadges: diff.changeBadges,
    }
  })

  variantEntries.sort((a, b) => {
    const pa = GROUP_PRIORITY[a.changeGroup] ?? 9
    const pb = GROUP_PRIORITY[b.changeGroup] ?? 9
    if (pa !== pb) return pa - pb
    if (a.meta.versionNumber !== b.meta.versionNumber) {
      return b.meta.versionNumber - a.meta.versionNumber
    }
    return (a.meta.versionLabel || a.song.title).localeCompare(b.meta.versionLabel || b.song.title)
  })

  const rawList: OrganizedSongVersion[] = [
    {
      song: originalSong,
      isOriginal: true,
      isLatest: false,
      isOlderReviewed: false,
      meta: originalMeta,
      changeGroup: 'Original',
      changeBadges: [
        `Key ${originalSong.original_key || 'C'}`,
        ...(originalSong.tempo_bpm ? [`${originalSong.tempo_bpm} BPM`] : []),
      ],
    },
    ...variantEntries,
  ]

  // Distinguish latest reviewed/published version vs older reviewed versions cleanly
  const publishedOrReviewed = rawList.filter((entry) => entry.meta.reviewStatus === 'published')
  const latestPublished =
    publishedOrReviewed.length > 0
      ? publishedOrReviewed.reduce((best, item) => {
          if (item.meta.versionNumber !== best.meta.versionNumber) {
            return item.meta.versionNumber > best.meta.versionNumber ? item : best
          }
          const tBest = Date.parse(best.song.updated_at || best.song.created_at || '1970-01-01')
          const tItem = Date.parse(item.song.updated_at || item.song.created_at || '1970-01-01')
          return tItem > tBest ? item : best
        })
      : rawList[0]

  return rawList.map((entry) => {
    const isLatest = Boolean(latestPublished && entry.song.id === latestPublished.song.id)
    const isOlderReviewed =
      !isLatest &&
      (entry.meta.reviewStatus === 'published' ||
        entry.meta.reviewStatus === 'changes_requested' ||
        Boolean(entry.meta.reviewedAt))
    return {
      ...entry,
      isLatest,
      isOlderReviewed,
    }
  })
}
