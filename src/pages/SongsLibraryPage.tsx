import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ChevronLeft, ChevronRight, GitBranch, ImagePlus, Loader2, Music2, Plus, X } from 'lucide-react'
import { SongArtworkModal } from '../components/songs/SongArtworkModal'
import { SongCard } from '../components/songs/SongCard'
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
import { SearchAutocomplete, type SearchSuggestionItem } from '../components/ui/SearchAutocomplete'
import { SmartCombobox } from '../components/ui/SmartCombobox'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { ALL_MUSICAL_KEYS, MAJOR_KEY_OPTIONS, MINOR_KEY_OPTIONS } from '../lib/chords'
import { validateNumericRange, validateRequiredText } from '../lib/formValidation'
import { fetchPublicCreatorsMap } from '../services/communityStore'
import {
  matchesCanonicalSongFilter,
  type CanonicalSongEntry,
} from '../lib/songCanonical'
import { findDuplicateSongCandidates } from '../lib/songDuplicates'
import { buildSongFilterParams, parseSortParam } from '../lib/songFilters'
import { collectYouTubeThumbnailCandidates, getYouTubeThumbnailUrl } from '../lib/youtube'
import {
  addMusicalVersionUnified,
  createSongUnified,
  listCanonicalSongsUnified,
  sortSongsList,
  uploadSongCoverImage,
  type SongSortMode,
} from '../services/songStore'
import type { PublicCreatorProfile } from '../types/database'

const PAGE_SIZE = 24

export function SongsLibraryPage() {
  const { user, isPlatformAdmin } = useAuth()
  const { showToast } = useToast()
  const songUserId = user?.id
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const [canonicalEntries, setCanonicalEntries] = useState<CanonicalSongEntry[]>([])
  const [creatorsMap, setCreatorsMap] = useState<Record<string, PublicCreatorProfile>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState(() => searchParams.get('q') || '')
  const [language, setLanguage] = useState(() => searchParams.get('lang') || 'All')
  const [category, setCategory] = useState(() => searchParams.get('cat') || 'All')
  const [keyFilter, setKeyFilter] = useState(() => searchParams.get('key') || 'All')
  const [tempoRange, setTempoRange] = useState<'all' | 'slow' | 'medium' | 'fast'>('all')
  const [page, setPage] = useState(1)
  const [libraryScope, setLibraryScope] = useState<'public' | 'mine' | 'all'>(() => {
    const scopeParam = searchParams.get('scope')
    return scopeParam === 'mine' || scopeParam === 'all' ? scopeParam : 'public'
  })
  const [sort, setSort] = useState<SongSortMode>(() => parseSortParam(searchParams.get('sort')))

  const [createOpen, setCreateOpen] = useState(false)
  const [attachCanonicalTarget, setAttachCanonicalTarget] = useState<CanonicalSongEntry | null>(null)
  const [newVersionLabel, setNewVersionLabel] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [newArtist, setNewArtist] = useState('')
  const [newBand, setNewBand] = useState('')
  const [newKey, setNewKey] = useState('C')
  const [newBpm, setNewBpm] = useState('72')
  const [newTimeSig, setNewTimeSig] = useState('4/4')
  const [newLanguage, setNewLanguage] = useState('English')
  const [newCategory, setNewCategory] = useState('Contemporary Worship')
  const [newBibleRef, setNewBibleRef] = useState('')
  const [newYoutubeUrl, setNewYoutubeUrl] = useState('')
  const [newLyricsText, setNewLyricsText] = useState('')
  const [newChordProText, setNewChordProText] = useState('')
  const [newCoverUrl, setNewCoverUrl] = useState('')
  const [newCoverAttribution, setNewCoverAttribution] = useState('')
  const [newCoverFile, setNewCoverFile] = useState<File | null>(null)
  const [newCoverPreviewDataUrl, setNewCoverPreviewDataUrl] = useState('')
  const [ytThumbPromptUrl, setYtThumbPromptUrl] = useState<string | null>(null)
  const [artworkModalOpen, setArtworkModalOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const fetchSongs = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const entries = await listCanonicalSongsUnified(songUserId)
      setCanonicalEntries(entries)
      const creatorIds = entries
        .map((e) => e.canonicalSong.created_by)
        .filter((id): id is string => Boolean(id))
      if (creatorIds.length > 0) {
        void fetchPublicCreatorsMap(creatorIds).then(setCreatorsMap)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch songs.')
    } finally {
      setLoading(false)
    }
  }, [songUserId])

  useEffect(() => {
    void fetchSongs()
  }, [fetchSongs])

  const canonicalSongs = useMemo(
    () => canonicalEntries.map((e) => e.canonicalSong),
    [canonicalEntries]
  )

  const privateCount = useMemo(
    () =>
      canonicalEntries.filter(({ canonicalSong: s, versions }) => {
        if (!songUserId) return false
        const canonPriv =
          s.created_by === songUserId && (s.is_public === false || s.moderation_status === 'unpublished')
        const hasPrivVer = versions.some(
          (v) => v.createdBy === songUserId && (v.isPublic === false || v.moderationStatus === 'unpublished')
        )
        return canonPriv || hasPrivVer
      }).length,
    [canonicalEntries, songUserId]
  )

  const filtered = useMemo(() => {
    const matchedRows: Array<{ entry: CanonicalSongEntry; matchedVersionId: string }> = []
    for (const entry of canonicalEntries) {
      const s = entry.canonicalSong
      const hasPublicVersion =
        s.is_public !== false && (!s.moderation_status || s.moderation_status === 'published')
      const hasPrivateForUser = Boolean(
        songUserId &&
          ((s.created_by === songUserId && !hasPublicVersion) ||
            entry.versions.some(
              (v) => v.createdBy === songUserId && (!v.isPublic || v.moderationStatus === 'unpublished')
            ))
      )
      if (libraryScope === 'public' && !hasPublicVersion) continue
      if (libraryScope === 'mine' && !hasPrivateForUser) continue

      const res = matchesCanonicalSongFilter(entry, {
        query,
        key: keyFilter,
        language,
        category,
        tempoRange,
      })
      if (res.matched) {
        matchedRows.push({ entry, matchedVersionId: res.matchedVersion.id })
      }
    }

    const sortedSongs = sortSongsList(
      matchedRows.map((m) => m.entry.canonicalSong),
      sort
    )
    const rowById = new Map(matchedRows.map((m) => [m.entry.canonicalSong.id, m]))
    return sortedSongs
      .map((s) => rowById.get(s.id))
      .filter((m): m is { entry: CanonicalSongEntry; matchedVersionId: string } => Boolean(m))
  }, [canonicalEntries, libraryScope, songUserId, query, language, category, keyFilter, tempoRange, sort])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const paginated = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage]
  )

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(canonicalSongs.map((s) => s.category_name).filter(Boolean)))],
    [canonicalSongs]
  )
  const languages = useMemo(
    () =>
      [
        'All',
        ...Array.from(
          new Set(canonicalEntries.flatMap((e) => e.versions.map((v) => v.language)).filter(Boolean))
        ),
      ],
    [canonicalEntries]
  )

  const duplicateCandidates = useMemo(
    () =>
      createOpen
        ? findDuplicateSongCandidates({ title: newTitle, artist_name: newArtist || newBand }, canonicalSongs)
        : [],
    [createOpen, newTitle, newArtist, newBand, canonicalSongs]
  )

  const handleCreateSong = async (e: FormEvent) => {
    e.preventDefault()
    if (creating) return
    const bpmCheck = validateNumericRange(newBpm, 'Tempo (BPM)', 20, 300, { optional: true })
    if (!bpmCheck.ok) {
      const msg = bpmCheck.error || 'Tempo (BPM) must be between 20 and 300.'
      setCreateError(msg)
      showToast(msg, 'error')
      return
    }

    if (attachCanonicalTarget) {
      if (!user?.id) {
        showToast('Sign in required to add a musical version.', 'error')
        return
      }
      setCreating(true)
      setCreateError(null)
      try {
        const targetCanon = attachCanonicalTarget.canonicalSong
        const canPublishDirectly = Boolean(isPlatformAdmin || targetCanon.created_by === user.id)
        const createdVer = await addMusicalVersionUnified({
          canonicalSong: targetCanon,
          versionLabel: newVersionLabel.trim() || `Key ${newKey}${bpmCheck.value ? ` · ${bpmCheck.value} BPM` : ''}`,
          musicalKey: newKey,
          tempoBpm: bpmCheck.value,
          timeSignature: newTimeSig,
          language: newLanguage,
          lyricsText: newLyricsText,
          chordProText: newChordProText,
          existingVersions: attachCanonicalTarget.versions,
          userId: user.id,
          isPublic: canPublishDirectly,
        })
        await fetchSongs()
        setCreateOpen(false)
        setAttachCanonicalTarget(null)
        setNewVersionLabel('')
        setNewLyricsText('')
        setNewChordProText('')
        showToast(`Added musical version to "${attachCanonicalTarget.canonicalSong.title}".`, 'success')
        navigate(`/songs/${attachCanonicalTarget.canonicalSong.slug}?version=${encodeURIComponent(createdVer.id)}`)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not add musical version.'
        setCreateError(msg)
        showToast(msg, 'error')
      } finally {
        setCreating(false)
      }
      return
    }

    const titleCheck = validateRequiredText(newTitle, 'Song title', { minLength: 1, maxLength: 160 })
    if (!titleCheck.ok) {
      const msg = titleCheck.error || 'Song title is required.'
      setCreateError(msg)
      showToast(msg, 'error')
      return
    }

    setCreating(true)
    setCreateError(null)
    try {
      const created = await createSongUnified(
        {
          title: titleCheck.value,
          artist_name: newArtist.trim(),
          worship_band: newBand.trim(),
          original_key: newKey,
          tempo_bpm: bpmCheck.value,
          time_signature: newTimeSig,
          language: newLanguage,
          category_name: newCategory,
          bible_references: newBibleRef.trim(),
          youtube_url: newYoutubeUrl.trim(),
          cover_url: newCoverUrl.trim(),
          cover_attribution: newCoverAttribution.trim(),
          lyricsText: newLyricsText,
          chordProText: newChordProText,
        },
        user?.id
      )
      if (newCoverFile && user?.id) {
        try {
          await uploadSongCoverImage(created, newCoverFile, user.id, newCoverAttribution)
        } catch (coverErr) {
          showToast(
            coverErr instanceof Error
              ? `Song saved, but artwork upload failed: ${coverErr.message}`
              : 'Song saved, but artwork upload failed.',
            'warning'
          )
        }
      }
      await fetchSongs()
      setCreateOpen(false)
      setNewTitle('')
      setNewArtist('')
      setNewBand('')
      setNewBibleRef('')
      setNewYoutubeUrl('')
      setNewLyricsText('')
      setNewChordProText('')
      setNewCoverUrl('')
      setNewCoverAttribution('')
      setNewCoverFile(null)
      setNewCoverPreviewDataUrl('')
      setYtThumbPromptUrl(null)
      showToast(`Song "${created.title}" created.`, 'success')
      navigate(`/songs/${created.slug}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create song.'
      setCreateError(msg)
      showToast(msg, 'error')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Worship Song Library</h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Canonical worship songs with selectable musical keys, BPMs, lyrics, and chords ({canonicalEntries.length} canonical songs).
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setAttachCanonicalTarget(null)
            setCreateError(null)
            setCreateOpen(true)
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2.5 text-xs font-semibold shadow-md self-start"
        >
          <Plus className="h-4 w-4" />
          Add Worship Song + Lyrics + Chords
        </button>
      </div>

      {/* Filters */}
      {user ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              setLibraryScope('public')
              setPage(1)
            }}
            className={`rounded-xl px-3.5 py-2 font-semibold border transition ${
              libraryScope === 'public'
                ? 'bg-[#7041A5] text-white border-[#8B5CF6]'
                : 'border-[var(--lc-border)] hover:border-[#8B5CF6]/50 text-[var(--lc-text-muted)]'
            }`}
          >
            Public Song Library
          </button>
          <button
            type="button"
            onClick={() => {
              setLibraryScope('mine')
              setPage(1)
            }}
            className={`rounded-xl px-3.5 py-2 font-semibold border transition ${
              libraryScope === 'mine'
                ? 'bg-[#7041A5] text-white border-[#8B5CF6]'
                : 'border-[var(--lc-border)] hover:border-[#8B5CF6]/50 text-[var(--lc-text-muted)]'
            }`}
          >
            My Private Library & Review ({privateCount})
          </button>
          <button
            type="button"
            onClick={() => {
              setLibraryScope('all')
              setPage(1)
            }}
            className={`rounded-xl px-3.5 py-2 font-semibold border transition ${
              libraryScope === 'all'
                ? 'bg-[#7041A5] text-white border-[#8B5CF6]'
                : 'border-[var(--lc-border)] hover:border-[#8B5CF6]/50 text-[var(--lc-text-muted)]'
            }`}
          >
            All Accessible ({canonicalEntries.length})
          </button>
        </div>
      ) : null}

      <div className="lc-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
        <SearchAutocomplete
          className="lg:col-span-2"
          ariaLabel="Search worship songs"
          value={query}
          onChange={(nextQ) => {
            setQuery(nextQ)
            setPage(1)
            setSearchParams(buildSongFilterParams(searchParams, { q: nextQ }), { replace: true })
          }}
          suggestions={canonicalEntries.map((entry): SearchSuggestionItem => ({
            id: entry.canonicalSong.slug || entry.canonicalSong.id,
            label: entry.canonicalSong.title,
            sublabel: `${entry.canonicalSong.artist_name} • ${entry.versions.map((v) => v.musicalKey).join(', ')}`,
            badge: entry.canonicalSong.language,
            keywords: `${entry.canonicalSong.category_name} ${entry.canonicalSong.bible_references}`,
          }))}
          onSelectSuggestion={(item) => navigate(`/songs/${encodeURIComponent(item.id)}`)}
          emptySuggestionText="No songs found in the library."
          emptyActionLabel="Add Missing Song"
          onEmptyAction={(missingTitle) => {
            setAttachCanonicalTarget(null)
            setNewTitle(missingTitle)
            setCreateOpen(true)
          }}
          inputClassName="py-2 text-xs"
          placeholder="Search title, artist, key, BPM, Bible ref..."
        />
        <select
          aria-label="Filter language"
          value={language}
          onChange={(e) => {
            setLanguage(e.target.value)
            setPage(1)
            setSearchParams(buildSongFilterParams(searchParams, { lang: e.target.value }), { replace: true })
          }}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
        >
          {languages.map((l) => (
            <option key={l} value={l}>
              {l === 'All' ? 'All Languages' : l}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter category"
          value={category}
          onChange={(e) => {
            setCategory(e.target.value)
            setPage(1)
            setSearchParams(buildSongFilterParams(searchParams, { cat: e.target.value }), { replace: true })
          }}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
        >
          {categories.map((c) => (
            <option key={c} value={c}>
              {c === 'All' ? 'All Categories' : c}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter key"
          value={keyFilter}
          onChange={(e) => {
            setKeyFilter(e.target.value)
            setPage(1)
            setSearchParams(buildSongFilterParams(searchParams, { key: e.target.value }), { replace: true })
          }}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
        >
          {['All', ...ALL_MUSICAL_KEYS].map((k) => (
            <option key={k} value={k}>
              {k === 'All' ? 'All Keys' : `Key ${k}`}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter BPM tempo"
          value={tempoRange}
          onChange={(e) => {
            setTempoRange(e.target.value as 'all' | 'slow' | 'medium' | 'fast')
            setPage(1)
          }}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
        >
          <option value="all">All Tempos (BPM)</option>
          <option value="slow">Slow (&lt; 70 BPM)</option>
          <option value="medium">Medium (70–95 BPM)</option>
          <option value="fast">Upbeat (96+ BPM)</option>
        </select>
        <select
          aria-label="Sort songs"
          value={sort}
          onChange={(e) => {
            const nextSort = e.target.value as SongSortMode
            setSort(nextSort)
            setPage(1)
            setSearchParams(buildSongFilterParams(searchParams, { sort: nextSort }), { replace: true })
          }}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
        >
          <option value="popularity">Popularity</option>
          <option value="recent">Recently Added</option>
          <option value="updated">Recently Updated</option>
          <option value="title_asc">Alphabetical (A–Z)</option>
          <option value="title_desc">Alphabetical (Z–A)</option>
        </select>
      </div>

      {error ? <ErrorState message={error} onRetry={fetchSongs} /> : null}

      {loading ? (
        <LoadingState label="Loading song catalogue..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Music2 className="h-6 w-6" />}
          title="No songs found in the library."
          description="Try clearing your search filters, or add this Christian worship song to the library."
          action={
            user ? (
              <button
                type="button"
                onClick={() => {
                  setAttachCanonicalTarget(null)
                  setNewTitle(query.trim())
                  setCreateOpen(true)
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Add Worship Song
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {paginated.map(({ entry, matchedVersionId }, idx) => (
              <SongCard
                key={entry.canonicalSong.id}
                song={entry.canonicalSong}
                index={idx}
                creator={entry.canonicalSong.created_by ? creatorsMap[entry.canonicalSong.created_by] : undefined}
                versions={entry.versions}
                initialVersionId={matchedVersionId}
                canonicalSlug={entry.canonicalSong.slug}
              />
            ))}
          </div>

          {totalPages > 1 ? (
            <div className="flex items-center justify-between gap-3 pt-2 text-xs">
              <span className="text-[var(--lc-text-muted)]">
                Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of{' '}
                {filtered.length} canonical songs
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-semibold disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <span className="font-semibold">
                  Page {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-semibold disabled:opacity-40"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Full Add Song + Lyrics + Chords + Key Modal */}
      {createOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-lg">Add Worship Song, Lyrics & Chords</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 rounded-lg hover:bg-[#7041A5]/15"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {createError ? (
              <p className="rounded-xl bg-red-500/15 border border-red-500/30 p-3 text-xs text-red-300">
                {createError}
              </p>
            ) : null}
            <form onSubmit={handleCreateSong} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-medium">Song Title *</label>
                  <input
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. Praise Adonai"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Artist / Songwriter *</label>
                  <input
                    required
                    value={newArtist}
                    onChange={(e) => setNewArtist(e.target.value)}
                    placeholder="e.g. Paul Baloche"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {attachCanonicalTarget ? (
                <div className="rounded-xl border border-[#8B5CF6]/55 bg-[#7041A5]/15 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <p className="font-bold text-[#E2D4FF] flex items-center gap-1.5">
                      <GitBranch className="h-3.5 w-3.5" />
                      Adding Musical Version to Canonical Song: {attachCanonicalTarget.canonicalSong.title}
                    </p>
                    <p className="text-[11px] text-[var(--lc-text-muted)]">
                      No duplicate card will be created — this key/BPM/chords setup attaches cleanly to the existing song.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachCanonicalTarget(null)}
                    className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 text-[11px] font-semibold"
                  >
                    Create Separate Song Instead
                  </button>
                </div>
              ) : null}

              {attachCanonicalTarget ? (
                <div className="space-y-1">
                  <label className="font-medium">Version Label (optional)</label>
                  <input
                    value={newVersionLabel}
                    onChange={(e) => setNewVersionLabel(e.target.value)}
                    placeholder={`e.g. Key ${newKey} • ${newBpm || '72'} BPM or Acoustic Live`}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                  />
                </div>
              ) : null}

              {!attachCanonicalTarget && duplicateCandidates.length > 0 ? (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs">
                  <div className="flex items-start gap-2 text-amber-200 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-300" />
                    <span>
                      Matching canonical song{duplicateCandidates.length > 1 ? 's' : ''} already exist{duplicateCandidates.length === 1 ? 's' : ''}. Add this as a Musical Version instead of creating a duplicate card:
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {duplicateCandidates.map((m) => {
                      const entry = canonicalEntries.find((e) => e.canonicalSong.id === m.song.id) ?? null
                      return (
                        <div
                          key={m.song.id}
                          className="rounded-lg border border-amber-500/25 bg-black/25 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-white truncate">
                              {m.song.title} • {entry ? `${entry.versions.length} version(s)` : `Key ${m.song.original_key || 'C'}`}
                            </p>
                            <p className="text-[11px] text-amber-100/80 truncate">
                              {m.song.artist_name || 'Catalog'} — {m.reason}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {entry ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setAttachCanonicalTarget(entry)
                                  setNewVersionLabel(`Key ${newKey}${newBpm ? ` · ${newBpm} BPM` : ''}`)
                                }}
                                className="rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-2.5 py-1 text-[11px] font-semibold"
                              >
                                + Add as Musical Version
                              </button>
                            ) : null}
                            <Link
                              to={`/songs/${m.song.slug}`}
                              onClick={() => setCreateOpen(false)}
                              className="rounded-lg border border-amber-400/40 px-2 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20"
                            >
                              Inspect
                            </Link>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ) : null}

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="space-y-1">
                  <label className="font-medium">Key</label>
                  <select
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  >
                    <optgroup label="Major Keys">
                      {MAJOR_KEY_OPTIONS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {k.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Minor Keys">
                      {MINOR_KEY_OPTIONS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {k.label}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium">BPM</label>
                  <input
                    type="number"
                    min={30}
                    max={240}
                    value={newBpm}
                    onChange={(e) => setNewBpm(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Time Sig</label>
                  <select
                    value={newTimeSig}
                    onChange={(e) => setNewTimeSig(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  >
                    <option value="4/4">4/4</option>
                    <option value="3/4">3/4</option>
                    <option value="6/8">6/8</option>
                    <option value="2/4">2/4</option>
                    <option value="9/8">9/8</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Language</label>
                  <SmartCombobox
                    id="song-create-lang"
                    ariaLabel="Song language"
                    value={newLanguage}
                    onChange={setNewLanguage}
                    options={['English', 'Hindi', 'Konkani', 'Marathi', 'Spanish', 'Portuguese', 'French', 'Tamil', 'Malayalam']}
                    placeholder="Select or enter language..."
                    inputClassName="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Category</label>
                  <SmartCombobox
                    id="song-create-cat"
                    ariaLabel="Song category"
                    value={newCategory}
                    onChange={setNewCategory}
                    options={[
                      'Contemporary Worship',
                      'Praise & Celebration',
                      'Adoration & Reflection',
                      'Gospel Anthem',
                      'Traditional Hymn',
                      'Modern Hymn',
                      'Liturgical & Mass',
                    ]}
                    placeholder="Select or enter category..."
                    inputClassName="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-medium">Bible References</label>
                  <input
                    value={newBibleRef}
                    onChange={(e) => setNewBibleRef(e.target.value)}
                    placeholder="e.g. Psalm 103:1-5"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">YouTube Reference URL (optional)</label>
                  <input
                    type="url"
                    value={newYoutubeUrl}
                    onChange={(e) => {
                      const nextUrl = e.target.value
                      setNewYoutubeUrl(nextUrl)
                      const thumb = getYouTubeThumbnailUrl(nextUrl)
                      if (!thumb) {
                        setYtThumbPromptUrl(null)
                        return
                      }
                      const hasExistingCover = Boolean(
                        newCoverPreviewDataUrl ||
                          (newCoverUrl.trim() && newCoverAttribution !== 'YouTube Video Thumbnail')
                      )
                      if (!hasExistingCover) {
                        setNewCoverUrl(thumb)
                        setNewCoverAttribution('YouTube Video Thumbnail')
                        setYtThumbPromptUrl(null)
                      } else if (newCoverUrl.trim() !== thumb) {
                        setYtThumbPromptUrl(thumb)
                      }
                    }}
                    placeholder="https://youtu.be/..."
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              </div>

              {ytThumbPromptUrl ? (
                <div className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 p-3 space-y-2 text-xs">
                  <p className="font-semibold">
                    You already have artwork selected. Keep existing image or use this YouTube thumbnail?
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2">
                      <img
                        src={newCoverPreviewDataUrl || newCoverUrl}
                        alt="Existing artwork"
                        className="h-12 w-12 rounded-lg object-cover border border-white/15"
                      />
                      <button
                        type="button"
                        onClick={() => setYtThumbPromptUrl(null)}
                        className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5 font-semibold"
                      >
                        Keep Existing Image
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <img
                        src={ytThumbPromptUrl}
                        alt="YouTube thumbnail"
                        className="h-12 w-16 rounded-lg object-cover border border-white/15"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setNewCoverUrl(ytThumbPromptUrl)
                          setNewCoverAttribution('YouTube Video Thumbnail')
                          setNewCoverFile(null)
                          setNewCoverPreviewDataUrl('')
                          setYtThumbPromptUrl(null)
                          showToast('Using YouTube video thumbnail as song cover.', 'success')
                        }}
                        className="rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 font-semibold"
                      >
                        Use YouTube Thumbnail
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <label className="font-medium">Lyrics ([Intro], [Verse 1], [Chorus], [Instrumental], [Bridge])</label>
                    <div className="flex flex-wrap gap-1">
                      {['Intro', 'Verse 1', 'Chorus', 'Instrumental', 'Bridge', 'Outro'].map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() =>
                            setNewLyricsText((prev) =>
                              prev.trim() ? `${prev.trimEnd()}\n\n[${tag}]\n` : `[${tag}]\n`
                            )
                          }
                          className="rounded border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-1.5 py-0.5 text-[10px] font-medium text-[#C4A5FF]"
                        >
                          +{tag}
                        </button>
                      ))}
                    </div>
                  </div>
                  <AutoResizeTextarea
                    minRows={5}
                    value={newLyricsText}
                    onChange={(e) => setNewLyricsText(e.target.value)}
                    placeholder={`[Intro]\n(Instrumental cues)\n\n[Verse 1]\nEnter worship lyrics...\n\n[Chorus]\n...`}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Chords (ChordPro format: [G]Word [C]Word)</label>
                  <AutoResizeTextarea
                    minRows={5}
                    value={newChordProText}
                    onChange={(e) => setNewChordProText(e.target.value)}
                    placeholder={`[G]Amazing [C]grace how [D]sweet`}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 font-mono"
                  />
                </div>
              </div>

              {/* Optional Song Cover Artwork */}
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {newCoverPreviewDataUrl || newCoverUrl ? (
                    <img
                      src={newCoverPreviewDataUrl || newCoverUrl}
                      alt="Selected cover preview"
                      className="h-12 w-12 rounded-lg object-cover border border-[var(--lc-border)]"
                    />
                  ) : (
                    <div className="h-12 w-12 rounded-lg bg-[#7041A5]/20 flex items-center justify-center text-[#C4A5FF]">
                      <Music2 className="h-5 w-5" />
                    </div>
                  )}
                  <div>
                    <p className="font-semibold">Cover Artwork (Optional)</p>
                    <p className="text-[11px] text-[var(--lc-text-muted)] truncate max-w-[260px]">
                      {newCoverAttribution || newCoverUrl || (newCoverFile ? newCoverFile.name : 'Search open-licensed art, paste URL, or upload & crop')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setArtworkModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-3 py-1.5 font-semibold text-[#C4A5FF]"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  {newCoverPreviewDataUrl || newCoverUrl ? 'Change Artwork' : 'Choose Artwork'}
                </button>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-5 py-2 font-semibold"
                >
                  {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {attachCanonicalTarget ? 'Save Musical Version to Song' : 'Create Song & Open Page'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {artworkModalOpen ? (
        <SongArtworkModal
          songTitle={newTitle || 'Christian worship light'}
          artistName={newArtist}
          currentCoverUrl={newCoverPreviewDataUrl || newCoverUrl}
          currentAttribution={newCoverAttribution}
          youtubeThumbnails={collectYouTubeThumbnailCandidates(
            newYoutubeUrl ? [{ label: 'YouTube Video', url: newYoutubeUrl }] : []
          )}
          onClose={() => setArtworkModalOpen(false)}
          onSelectUrl={(url, attribution) => {
            setNewCoverUrl(url)
            setNewCoverAttribution(attribution)
            setNewCoverFile(null)
            setNewCoverPreviewDataUrl('')
            setArtworkModalOpen(false)
            showToast('Artwork selected for new song.', 'success')
          }}
          onUploadCroppedFile={(file, attribution) => {
            setNewCoverFile(file)
            setNewCoverAttribution(attribution)
            setNewCoverUrl('')
            const reader = new FileReader()
            reader.onload = () => {
              if (typeof reader.result === 'string') setNewCoverPreviewDataUrl(reader.result)
            }
            reader.readAsDataURL(file)
            setArtworkModalOpen(false)
            showToast('Cropped artwork ready — will upload when song is created.', 'success')
          }}
          onRemoveArtwork={() => {
            setNewCoverUrl('')
            setNewCoverAttribution('')
            setNewCoverFile(null)
            setNewCoverPreviewDataUrl('')
            setArtworkModalOpen(false)
          }}
        />
      ) : null}
    </div>
  )
}
