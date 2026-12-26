import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Music2,
  Presentation,
  Search,
  UserX,
} from 'lucide-react'
import { SongCard } from '../components/songs/SongCard'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { buildCanonicalSongCatalog } from '../lib/songCanonical'
import {
  COLLECTION_SORT_LABELS,
  paginateCollection,
  sortCreatorCollection,
  type CollectionSortMode,
} from '../lib/showcaseSort'
import { fetchContactPageConfig } from '../lib/platformUiSettings'
import { getUserPreferredSongVersions, listSongVersionsUnified } from '../services/songStore'
import {
  fetchCreatorPublicContent,
  fetchLikeSummaries,
  fetchPublicCreatorByUsername,
  fetchPublicOwnerCreatorProfile,
  type CreatorPublicContent,
} from '../services/communityStore'
import type { LikeSummary, PublicCreatorProfile, SongVersionRecord } from '../types/database'

const PAGE_SIZE = 18

export function CreatorCollectionPage({ defaultTab }: { defaultTab?: 'songs' | 'presentations' }) {
  const { user } = useAuth()
  const { username } = useParams<{ username: string }>()
  const [searchParams, setSearchParams] = useSearchParams()

  const activeTab: 'songs' | 'presentations' =
    defaultTab ?? (searchParams.get('tab') === 'presentations' ? 'presentations' : 'songs')
  const [sortMode, setSortMode] = useState<CollectionSortMode>(
    (searchParams.get('sort') as CollectionSortMode) || 'featured'
  )
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const [creator, setCreator] = useState<PublicCreatorProfile | null>(null)
  const [content, setContent] = useState<CreatorPublicContent>({
    songs: [],
    templates: [],
    quotes: [],
    presentations: [],
  })
  const [songVersions, setSongVersions] = useState<SongVersionRecord[]>([])
  const [preferredVersions, setPreferredVersions] = useState<Record<string, string>>({})
  const [songLikes, setSongLikes] = useState<Record<string, number>>({})
  const [presLikes, setPresLikes] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)

  const cleanHandle = (username || '').trim().replace(/^@+/, '')

  useEffect(() => {
    setPage(1)
  }, [activeTab, sortMode, search])

  useEffect(() => {
    if (!cleanHandle) {
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    void (async () => {
      try {
        let prof = await fetchPublicCreatorByUsername(cleanHandle)
        if (!prof) {
          const contactCfg = await fetchContactPageConfig().catch(() => null)
          const knownOwner = (contactCfg?.ownerUsername || 'ashlon-braganca').trim().replace(/^@+/, '').toLowerCase()
          if (cleanHandle.toLowerCase() === 'ashlon-braganca' || cleanHandle.toLowerCase() === knownOwner) {
            prof = await fetchPublicOwnerCreatorProfile().catch(() => null)
          }
        }
        if (!active) return
        setCreator(prof)
        if (prof && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(prof.id)) {
          const [pub, vers, prefVers] = await Promise.all([
            fetchCreatorPublicContent(prof.id),
            listSongVersionsUnified(undefined, user?.id).catch(() => [] as SongVersionRecord[]),
            getUserPreferredSongVersions(user?.id).catch(() => ({})),
          ])
          if (!active) return
          setContent(pub)
          setSongVersions(vers)
          setPreferredVersions(prefVers)

          const [sLikesMap, pLikesMap] = await Promise.all([
            pub.songs.length > 0 ? fetchLikeSummaries('song', pub.songs.map((s) => s.id)) : Promise.resolve({}),
            pub.presentations.length > 0
              ? fetchLikeSummaries('presentation', pub.presentations.map((p) => p.id))
              : Promise.resolve({}),
          ])
          if (!active) return
          const sCounts: Record<string, number> = {}
          for (const [k, v] of Object.entries(sLikesMap as Record<string, LikeSummary>)) {
            sCounts[k] = v.like_count ?? 0
          }
          const pCounts: Record<string, number> = {}
          for (const [k, v] of Object.entries(pLikesMap as Record<string, LikeSummary>)) {
            pCounts[k] = v.like_count ?? 0
          }
          setSongLikes(sCounts)
          setPresLikes(pCounts)
        }
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [cleanHandle, user?.id])

  const canonicalEntryMap = useMemo(() => {
    const entries = buildCanonicalSongCatalog(content.songs, songVersions, {
      userId: user?.id,
      preferredVersionIds: preferredVersions,
    })
    return new Map(entries.map((e) => [e.canonicalSong.id, e]))
  }, [content.songs, songVersions, preferredVersions, user?.id])

  const filteredSortedSongs = useMemo(() => {
    const q = search.trim().toLowerCase()
    const canonicalList = Array.from(canonicalEntryMap.values()).map((e) => e.canonicalSong)
    const base = q
      ? canonicalList.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.artist_name.toLowerCase().includes(q) ||
            s.category_name.toLowerCase().includes(q) ||
            s.language.toLowerCase().includes(q)
        )
      : canonicalList
    return sortCreatorCollection(base, sortMode, songLikes)
  }, [canonicalEntryMap, search, sortMode, songLikes])

  const filteredSortedPresentations = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base = (q
      ? content.presentations.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            (p.description || '').toLowerCase().includes(q) ||
            (p.aspect_ratio || '').toLowerCase().includes(q)
        )
      : content.presentations
    ).map((p) => ({
      ...p,
      is_featured: false,
      popularity_score: 0,
    }))
    return sortCreatorCollection(base, sortMode, presLikes)
  }, [content.presentations, search, sortMode, presLikes])

  const pagedSongs = useMemo(() => paginateCollection(filteredSortedSongs, page, PAGE_SIZE), [filteredSortedSongs, page])
  const pagedPres = useMemo(
    () => paginateCollection(filteredSortedPresentations, page, PAGE_SIZE),
    [filteredSortedPresentations, page]
  )

  if (loading) return <LoadingState label="Loading creator collection..." />

  if (!creator) {
    return (
      <EmptyState
        icon={<UserX className="h-6 w-6 text-amber-400" />}
        title="Creator collection not found or private"
        description="This creator profile may be private or unavailable."
        action={
          <Link to="/songs" className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold">
            Browse Song Library
          </Link>
        }
      />
    )
  }

  const activePaged = activeTab === 'songs' ? pagedSongs : pagedPres

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            to={`/creator/${creator.username || cleanHandle}`}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C4A5FF] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to @{creator.username || cleanHandle}
          </Link>
          <h1 className="text-2xl font-bold">
            {creator.display_name || creator.username} — Complete{' '}
            {activeTab === 'songs' ? 'Songs' : 'Presentations'} Collection
          </h1>
          <p className="text-xs text-[var(--lc-text-muted)]">
            Showing public authorized items only. Curated Top 9 showcase order stays independent from collection sorting.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Link
            to={`/creator/${creator.username || cleanHandle}/songs`}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold border transition ${
              activeTab === 'songs'
                ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                : 'border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6]'
            }`}
          >
            <Music2 className="h-3.5 w-3.5" /> Songs ({content.songs.length})
          </Link>
          <Link
            to={`/creator/${creator.username || cleanHandle}/presentations`}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold border transition ${
              activeTab === 'presentations'
                ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                : 'border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6]'
            }`}
          >
            <Presentation className="h-3.5 w-3.5" /> Presentations ({content.presentations.length})
          </Link>
        </div>
      </div>

      {/* Search & 6-Mode Collection Sort Controls */}
      <div className="lc-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="sm:col-span-2 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${activeTab === 'songs' ? 'songs, artists, keys' : 'presentations, aspect ratios'}...`}
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-9 pr-3 py-2"
          />
        </div>
        <select
          aria-label="Sort creator collection"
          value={sortMode}
          onChange={(e) => {
            const next = e.target.value as CollectionSortMode
            setSortMode(next)
            setSearchParams((prev) => {
              prev.set('sort', next)
              return prev
            })
          }}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-semibold"
        >
          {COLLECTION_SORT_LABELS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {activeTab === 'songs' ? (
        pagedSongs.totalItems === 0 ? (
          <EmptyState
            icon={<Music2 className="h-6 w-6" />}
            title="No public songs found"
            description="Public songs published by this creator will appear here."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {pagedSongs.pageItems.map((song, idx) => (
              <SongCard
                key={song.id}
                song={song}
                index={(pagedSongs.page - 1) * PAGE_SIZE + idx}
                creator={creator}
                versions={canonicalEntryMap.get(song.id)?.versions}
                canonicalSlug={song.slug}
              />
            ))}
          </div>
        )
      ) : pagedPres.totalItems === 0 ? (
        <EmptyState
          icon={<Presentation className="h-6 w-6" />}
          title="No public presentations found"
          description="Public presentation decks published by this creator will appear here."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {pagedPres.pageItems.map((pres) => (
            <div key={pres.id} className="lc-card lc-hover-card p-5 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <h2 className="font-bold text-sm truncate">{pres.title}</h2>
                <p className="text-[11px] text-[#C4A5FF]">
                  {pres.aspect_ratio} Public Presentation • Likes: {presLikes[pres.id] ?? 0}
                </p>
                {pres.description ? (
                  <p className="text-xs text-[var(--lc-text-muted)] line-clamp-2">{pres.description}</p>
                ) : null}
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--lc-border)] text-xs">
                <span className="text-[11px] text-[var(--lc-text-muted)]">
                  Updated {new Date(pres.updated_at || pres.created_at).toLocaleDateString()}
                </span>
                <Link
                  to={`/present/${pres.id}`}
                  className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3.5 py-1.5 font-semibold"
                >
                  Present
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {activePaged.totalPages > 1 ? (
        <div className="flex items-center justify-between gap-3 pt-2 text-xs">
          <p className="text-[var(--lc-text-muted)]">
            Showing page <strong>{activePaged.page}</strong> of <strong>{activePaged.totalPages}</strong> (
            {activePaged.totalItems} total items)
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={activePaged.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-semibold disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Previous
            </button>
            <button
              type="button"
              disabled={activePaged.page >= activePaged.totalPages}
              onClick={() => setPage((p) => Math.min(activePaged.totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-semibold disabled:opacity-40"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
