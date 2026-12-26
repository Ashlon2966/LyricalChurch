import type { SongSortMode } from '../services/songStore.ts'

const VALID_SORTS = new Set<SongSortMode>(['popularity', 'recent', 'updated', 'title_asc', 'title_desc'])

export function parseSortParam(raw: string | null): SongSortMode {
  if (raw === 'popular') return 'popularity'
  return raw && VALID_SORTS.has(raw as SongSortMode) ? (raw as SongSortMode) : 'recent'
}

export function buildSongFilterParams(
  current: URLSearchParams,
  patch: { q?: string; sort?: SongSortMode; lang?: string; cat?: string; key?: string }
): URLSearchParams {
  const next = new URLSearchParams(current)
  if ('q' in patch) {
    if (patch.q) next.set('q', patch.q)
    else next.delete('q')
  }
  if ('sort' in patch) {
    if (patch.sort && patch.sort !== 'recent') next.set('sort', patch.sort)
    else next.delete('sort')
  }
  if ('lang' in patch) {
    if (patch.lang && patch.lang !== 'All') next.set('lang', patch.lang)
    else next.delete('lang')
  }
  if ('cat' in patch) {
    if (patch.cat && patch.cat !== 'All') next.set('cat', patch.cat)
    else next.delete('cat')
  }
  if ('key' in patch) {
    if (patch.key && patch.key !== 'All') next.set('key', patch.key)
    else next.delete('key')
  }
  return next
}
