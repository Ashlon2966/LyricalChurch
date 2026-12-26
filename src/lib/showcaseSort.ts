export type CollectionSortMode =
  | 'featured'
  | 'popularity'
  | 'recently_added'
  | 'recently_updated'
  | 'alpha_asc'
  | 'alpha_desc'

export const COLLECTION_SORT_LABELS: Array<{ value: CollectionSortMode; label: string }> = [
  { value: 'featured', label: 'Most Featured' },
  { value: 'popularity', label: 'Popularity (Likes & Engagement)' },
  { value: 'recently_added', label: 'Recently Added' },
  { value: 'recently_updated', label: 'Recently Updated' },
  { value: 'alpha_asc', label: 'Alphabetical (A–Z • #/Symbols First)' },
  { value: 'alpha_desc', label: 'Alphabetical (Z–A • #/Symbols Last)' },
]

const STARTS_WITH_LETTER_RE = /^\p{L}/u

/**
 * Custom alphabetical comparator:
 * - A-Z: numbers & special characters first, followed by A-Z.
 * - Z-A: Z-A first, followed by numbers & special characters.
 */
export function compareTitleWithSymbolsRule(
  aTitle: string,
  bTitle: string,
  direction: 'asc' | 'desc'
): number {
  const a = (aTitle || '').trim()
  const b = (bTitle || '').trim()
  const aIsLetter = STARTS_WITH_LETTER_RE.test(a)
  const bIsLetter = STARTS_WITH_LETTER_RE.test(b)

  if (aIsLetter !== bIsLetter) {
    if (direction === 'asc') {
      return aIsLetter ? 1 : -1
    }
    return aIsLetter ? -1 : 1
  }

  const cmp = a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  return direction === 'asc' ? cmp : -cmp
}

/**
 * Selects up to `maxCount` (default 9) public items for a Creator Profile Showcase.
 * - Strictly honors curator's selected order (`selectedIds`) among eligible `publicItems`.
 * - If no curated selection is stored yet (or fewer than `maxCount` curated), fills from
 *   featured/recent public items ONLY when `selectedIds` is empty (so deliberate curation
 *   of < 9 items stays exact, while unconfigured profiles default cleanly up to 9).
 */
export function selectShowcaseItems<T extends { id: string; is_featured?: boolean; created_at?: string }>(params: {
  publicItems: T[]
  selectedIds?: string[] | null
  maxCount?: number
}): T[] {
  const maxCount = Math.max(1, Math.min(9, params.maxCount ?? 9))
  const byId = new Map(params.publicItems.map((item) => [item.id, item]))
  const cleanSelected = Array.isArray(params.selectedIds)
    ? params.selectedIds.filter((id, idx, arr) => Boolean(id) && arr.indexOf(id) === idx && byId.has(id))
    : []

  if (cleanSelected.length > 0) {
    return cleanSelected
      .slice(0, maxCount)
      .map((id) => byId.get(id)!)
  }

  return [...params.publicItems]
    .sort((a, b) => {
      const fa = a.is_featured ? 1 : 0
      const fb = b.is_featured ? 1 : 0
      if (fb !== fa) return fb - fa
      return (b.created_at || '').localeCompare(a.created_at || '')
    })
    .slice(0, maxCount)
}

export interface SortableCollectionEntry {
  id: string
  title: string
  is_featured?: boolean
  popularity_score?: number
  created_at?: string
  updated_at?: string
}

/**
 * Consistent collection sorting for Creator "View All" pages.
 * Popularity uses documented `content_likes` count + stored `popularity_score` (no invented metrics).
 */
export function sortCreatorCollection<T extends SortableCollectionEntry>(
  items: T[],
  mode: CollectionSortMode,
  likeCountsById: Record<string, number> = {}
): T[] {
  const list = [...items]
  const getLikes = (item: T) => Number(likeCountsById[item.id] ?? 0)
  const getPopularity = (item: T) => getLikes(item) * 10 + Number(item.popularity_score ?? 0)

  list.sort((a, b) => {
    switch (mode) {
      case 'featured': {
        const fa = a.is_featured ? 1 : 0
        const fb = b.is_featured ? 1 : 0
        if (fb !== fa) return fb - fa
        const pa = getPopularity(a)
        const pb = getPopularity(b)
        if (pb !== pa) return pb - pa
        return (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || '')
      }
      case 'popularity': {
        const pa = getPopularity(a)
        const pb = getPopularity(b)
        if (pb !== pa) return pb - pa
        return (b.created_at || '').localeCompare(a.created_at || '')
      }
      case 'recently_added':
        return (b.created_at || '').localeCompare(a.created_at || '')
      case 'recently_updated':
        return (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || '')
      case 'alpha_asc':
        return compareTitleWithSymbolsRule(a.title, b.title, 'asc')
      case 'alpha_desc':
        return compareTitleWithSymbolsRule(a.title, b.title, 'desc')
      default:
        return 0
    }
  })

  return list
}

export function paginateCollection<T>(
  items: T[],
  requestedPage: number,
  pageSize = 18
): {
  pageItems: T[]
  page: number
  totalPages: number
  totalItems: number
} {
  const totalItems = items.length
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)))
  const page = Math.max(1, Math.min(totalPages, Math.floor(requestedPage || 1)))
  const start = (page - 1) * pageSize
  return {
    pageItems: items.slice(start, start + pageSize),
    page,
    totalPages,
    totalItems,
  }
}
