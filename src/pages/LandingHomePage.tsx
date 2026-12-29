import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  CalendarHeart,
  Church,
  Compass,
  Filter,
  Flame,
  Laptop,
  LayoutTemplate,
  Music2,
  Presentation,
  Sparkles,
  Users,
} from 'lucide-react'
import { SongCard } from '../components/songs/SongCard'
import { SearchAutocomplete, type SearchSuggestionItem } from '../components/ui/SearchAutocomplete'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { WINDOWS_INSTALLER_DOWNLOAD_URL } from '../lib/desktopUpdater'
import { isTauriRuntime } from '../lib/runtime'
import { fetchPublicCreatorsMap } from '../services/communityStore'
import type { CanonicalSongEntry } from '../lib/songCanonical'
import { matchesCanonicalSongFilter } from '../lib/songCanonical'
import { listCanonicalSongsUnified, listTemplatesUnified } from '../services/songStore'
import {
  DEFAULT_HERO_BRANDING,
  DEFAULT_HOMEPAGE_COPY,
  fetchPublicHeroBranding,
  fetchPublicHomepageContent,
  hexToRgbTuple,
  type HeroBrandingConfig,
  type HomepageCopyConfig,
} from '../lib/heroBranding'
import { DEFAULT_MINISTRIES, WORSHIP_OCCASIONS } from '../lib/utils'
import type { PublicCreatorProfile, Song, Template } from '../types/database'

const MUSICAL_KEYS = ['All', 'C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

export function LandingHomePage() {
  const { user, isSuperAdmin } = useAuth()
  const navigate = useNavigate()

  const [heroSearch, setHeroSearch] = useState('')
  const [heroImgFailed, setHeroImgFailed] = useState(false)
  const [heroBranding, setHeroBranding] = useState<HeroBrandingConfig>(() => ({
    ...DEFAULT_HERO_BRANDING,
  }))
  const [heroCopy, setHeroCopy] = useState<HomepageCopyConfig>(() => ({
    ...DEFAULT_HOMEPAGE_COPY,
  }))
  const [songs, setSongs] = useState<Song[]>([])
  const [canonicalEntriesById, setCanonicalEntriesById] = useState<Record<string, CanonicalSongEntry>>({})
  const [templates, setTemplates] = useState<Template[]>([])
  const [creatorsMap, setCreatorsMap] = useState<Record<string, PublicCreatorProfile>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Explore Worship Songs filters
  const [languageFilter, setLanguageFilter] = useState<'all' | 'English' | 'Hindi' | 'other'>('all')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [artistFilter, setArtistFilter] = useState('All')
  const [keyFilter, setKeyFilter] = useState('All')
  const [tempoFilter, setTempoFilter] = useState<'all' | 'slow' | 'medium' | 'fast'>('all')
  const [sortBy, setSortBy] = useState<'popularity' | 'recent'>('recent')

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [canonicalCatalog, tList] = await Promise.all([
        listCanonicalSongsUnified(user?.id),
        listTemplatesUnified(user?.id),
      ])
      const byId: Record<string, CanonicalSongEntry> = {}
      for (const entry of canonicalCatalog) byId[entry.canonicalSong.id] = entry
      setCanonicalEntriesById(byId)
      const cSongs = canonicalCatalog.map((c) => c.canonicalSong)
      setSongs(cSongs)
      setTemplates(tList)
      const ids = [
        ...cSongs.map((s) => s.created_by),
        ...tList.map((t) => t.creator_id),
      ].filter((id): id is string => Boolean(id))
      if (ids.length > 0) {
        void fetchPublicCreatorsMap(ids).then(setCreatorsMap)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load worship catalogue.')
    } finally {
      setLoading(false)
    }
  }, [user?.id])

  useEffect(() => {
    loadData()
  }, [loadData])

  useEffect(() => {
    let active = true
    void Promise.all([fetchPublicHeroBranding(), fetchPublicHomepageContent()]).then(([cfg, copy]) => {
      if (!active) return
      setHeroImgFailed(false)
      setHeroBranding(cfg)
      setHeroCopy(copy)
    })
    return () => {
      active = false
    }
  }, [])

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(songs.map((s) => s.category_name).filter(Boolean)))],
    [songs]
  )

  const artists = useMemo(
    () => ['All', ...Array.from(new Set(songs.map((s) => s.artist_name).filter(Boolean))).slice(0, 20)],
    [songs]
  )

  const featuredSongs = useMemo(() => songs.filter((s) => s.is_featured).slice(0, 4), [songs])
  const recentSongs = useMemo(
    () => [...songs].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4),
    [songs]
  )
  const popularSongs = useMemo(
    () => [...songs].sort((a, b) => b.popularity_score - a.popularity_score).slice(0, 4),
    [songs]
  )

  const filteredSongRows = useMemo(() => {
    const matchedRows: Array<{ song: Song; matchedVersionId?: string }> = []
    for (const song of songs) {
      if (artistFilter !== 'All' && song.artist_name !== artistFilter) continue
      const entry = canonicalEntriesById[song.id]
      if (entry) {
        const res = matchesCanonicalSongFilter(entry, {
          language: languageFilter === 'all' ? 'All' : languageFilter,
          category: categoryFilter,
          key: keyFilter,
          tempoRange: tempoFilter,
        })
        if (!res.matched) continue
        matchedRows.push({ song, matchedVersionId: res.matchedVersion.id })
      } else {
        matchedRows.push({ song })
      }
    }

    if (sortBy === 'recent') {
      matchedRows.sort((a, b) => b.song.created_at.localeCompare(a.song.created_at))
    } else {
      matchedRows.sort((a, b) => b.song.popularity_score - a.song.popularity_score)
    }
    return matchedRows.slice(0, 12)
  }, [songs, canonicalEntriesById, languageFilter, categoryFilter, artistFilter, keyFilter, tempoFilter, sortBy])

  const filteredSongs = useMemo(() => filteredSongRows.map((r) => r.song), [filteredSongRows])

  const handleHeroSearch = (e: FormEvent) => {
    e.preventDefault()
    const q = heroSearch.trim()
    navigate(q ? `/songs?q=${encodeURIComponent(q)}` : '/songs')
  }

  return (
    <div className="space-y-12 pb-8">
      {/* 1. ATMOSPHERIC HERO SECTION */}
      <section className="relative overflow-hidden rounded-3xl border border-[#8B5CF6]/30 bg-gradient-to-br from-[#14111D] via-[#22143A] to-[#0D0C12] px-5 py-8 sm:px-10 sm:py-12 lg:px-14 lg:py-16 text-white shadow-2xl">
        {/* Atmospheric Sanctuary Background Asset with Subtle Blur + Contrast Gradient Overlay */}
        {!heroImgFailed ? (
          <img
            src={heroBranding.imageUrl}
            alt=""
            aria-hidden="true"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover select-none pointer-events-none scale-[1.03]"
            style={{
              filter: `blur(${heroBranding.blurPx}px)`,
              objectPosition: heroBranding.focalPoint,
            }}
          />
        ) : null}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background: `linear-gradient(105deg, rgba(${hexToRgbTuple(heroBranding.overlayColor)}, ${Math.min(0.95, heroBranding.overlayOpacity + 0.16)}) 0%, rgba(${hexToRgbTuple(heroBranding.overlayColor)}, ${heroBranding.overlayOpacity}) 54%, rgba(12, 10, 18, ${Math.max(0.55, heroBranding.overlayOpacity - 0.08)}) 100%)`,
          }}
        />
        <div className="absolute -top-28 -right-24 h-80 w-80 rounded-full bg-[#8B5CF6]/20 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-20 h-72 w-72 rounded-full bg-[#7041A5]/25 blur-3xl pointer-events-none" />

        <div className="relative z-10 max-w-3xl space-y-5 sm:space-y-6">
          {heroCopy.announcementBanner ? (
            <div className="rounded-xl border border-amber-300/35 bg-amber-500/15 backdrop-blur-sm px-3.5 py-2 text-xs font-medium text-amber-100">
              {heroCopy.announcementBanner}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#C4A5FF]/30 bg-black/30 backdrop-blur-sm px-3.5 py-1 text-xs font-medium text-[#E2D4FF]">
              <Sparkles className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>{heroCopy.badgeText}</span>
            </div>
            {isSuperAdmin ? (
              <Link
                to="/admin?tab=settings#homepage-editor"
                className="inline-flex items-center gap-1 rounded-full border border-white/25 bg-black/45 hover:bg-[#7041A5]/60 px-3 py-1 text-[11px] font-semibold text-white transition"
              >
                Edit Hero & Copy
              </Link>
            ) : null}
          </div>

          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-[1.12] drop-shadow-sm">
            {heroCopy.headingLinePrefix}{' '}
            <span className="bg-gradient-to-r from-[#DEC9FF] via-[#C4A5FF] to-[#8B5CF6] bg-clip-text text-transparent">
              {heroCopy.headingHighlight}
            </span>
            {heroCopy.headingLineSuffix ? ` ${heroCopy.headingLineSuffix}` : ''}
          </h1>

          <p className="text-sm sm:text-base text-zinc-200/90 max-w-2xl leading-relaxed">
            {heroCopy.subtitle}
          </p>

          {/* 2. SEARCH BAR FOR WORSHIP SONGS WITH INSTANT SUGGESTIONS */}
          <form onSubmit={handleHeroSearch} className="flex flex-col sm:flex-row gap-2.5 max-w-2xl">
            <SearchAutocomplete
              className="flex-1"
              ariaLabel="Search worship songs, hymns, artists, or scripture references"
              value={heroSearch}
              onChange={setHeroSearch}
              suggestions={[
                ...songs.map((s): SearchSuggestionItem => ({
                  id: `song:${s.slug || s.id}`,
                  label: s.title,
                  sublabel: `${s.artist_name} • Key ${s.original_key}`,
                  badge: 'Song',
                  keywords: `${s.category_name} ${s.bible_references} ${s.language}`,
                })),
                ...templates.map((t): SearchSuggestionItem => ({
                  id: `tpl:${t.id}`,
                  label: t.title,
                  sublabel: t.category || 'Presentation Template',
                  badge: 'Template',
                  keywords: t.description,
                })),
              ]}
              onSelectSuggestion={(item) => {
                if (item.id.startsWith('song:')) {
                  navigate(`/songs/${encodeURIComponent(item.id.slice(5))}`)
                } else if (item.id.startsWith('tpl:')) {
                  navigate(`/studio?template=${encodeURIComponent(item.id.slice(4))}`)
                }
              }}
              emptySuggestionText="No songs found in the library."
              emptyActionLabel="Add Song in Library"
              onEmptyAction={(q) => navigate(`/songs?q=${encodeURIComponent(q)}`)}
              placeholder={heroCopy.searchPlaceholder}
              inputClassName="rounded-2xl border-white/20 bg-black/45 backdrop-blur-sm pl-10 pr-9 py-3.5 text-sm text-white placeholder:text-zinc-300/75"
            />
            <button
              type="submit"
              className="rounded-2xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] hover:brightness-110 px-6 py-3.5 text-sm font-semibold text-white shadow-lg shadow-[#7041A5]/40 transition flex items-center justify-center gap-2 shrink-0"
            >
              <span>Search Songs</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to="/studio"
              className="inline-flex items-center gap-2 rounded-xl bg-white text-[#101014] px-4 py-2.5 text-xs sm:text-sm font-semibold hover:bg-[#F7F6FA] shadow transition"
            >
              <Presentation className="h-4 w-4 text-[#7041A5]" />
              {heroCopy.primaryCtaLabel}
            </Link>
            <Link
              to="/songs"
              className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-black/30 backdrop-blur-sm hover:bg-white/15 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white transition"
            >
              <Music2 className="h-4 w-4 text-[#C4A5FF]" />
              {heroCopy.secondaryCtaLabel}
            </Link>
            <Link
              to={user ? '/workspaces' : '/auth'}
              className="inline-flex items-center gap-2 rounded-xl border border-[#C4A5FF]/35 bg-[#7041A5]/25 backdrop-blur-sm hover:bg-[#7041A5]/40 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white transition"
            >
              <Users className="h-4 w-4 text-[#C4A5FF]" />
              {user ? 'Go to Workspaces' : 'Create Free Church Account'}
            </Link>
            {!isTauriRuntime() ? (
              <a
                href={WINDOWS_INSTALLER_DOWNLOAD_URL}
                download="LyricalChurch_2.0.0_x64-setup.exe"
                target="_blank"
                rel="noopener noreferrer"
                title="Download standalone Windows Desktop Installer (.exe)"
                className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-black/35 backdrop-blur-sm hover:bg-white/15 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white transition"
              >
                <Laptop className="h-4 w-4 text-[#C4A5FF]" />
                Download Windows App (.exe)
              </a>
            ) : null}
          </div>
        </div>
      </section>

      {error ? <ErrorState message={error} onRetry={loadData} /> : null}

      {/* 3. FEATURED WORSHIP SONGS */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-[#8B5CF6]" />
              {heroCopy.featuredTitle}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
              {heroCopy.featuredSubtitle}
            </p>
          </div>
          <Link to="/songs" className="text-xs font-semibold text-[#8B5CF6] hover:text-[#C4A5FF] inline-flex items-center gap-1">
            View all <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {loading ? (
          <LoadingState label="Loading featured worship songs..." />
        ) : featuredSongs.length === 0 ? (
          <EmptyState
            icon={<Music2 className="h-6 w-6" />}
            title="No songs loaded yet"
            description="Run supabase/migrations/004_seed_songs.sql in your Supabase project to populate the 50-song Christian worship catalogue, or add your first song."
            action={
              <Link to="/songs" className="inline-flex items-center gap-2 rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold">
                Go to Song Library
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {featuredSongs.map((song, idx) => (
              <SongCard
                key={song.id}
                song={song}
                index={idx}
                creator={song.created_by ? creatorsMap[song.created_by] : undefined}
                versions={canonicalEntriesById[song.id]?.versions}
                canonicalSlug={song.slug}
              />
            ))}
          </div>
        )}
      </section>

      {/* 4 & 5. RECENTLY ADDED + POPULAR SONGS */}
      {songs.length > 0 ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <section className="lc-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base flex items-center gap-2">
                <Compass className="h-4.5 w-4.5 text-[#8B5CF6]" />
                Recently Added Songs
              </h2>
              <Link to="/songs?sort=recent" className="text-xs text-[#C4A5FF] hover:underline">
                See all
              </Link>
            </div>
            <div className="divide-y divide-[var(--lc-border)]">
              {recentSongs.map((song) => (
                <Link
                  key={song.id}
                  to={`/songs/${song.slug || song.id}`}
                  className="py-3 flex items-center justify-between gap-3 hover:bg-[#7041A5]/5 -mx-2 px-2 rounded-xl transition"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-sm truncate">{song.title}</p>
                    <p className="text-xs text-[var(--lc-text-muted)] truncate">
                      {song.artist_name} • {song.category_name}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-lg bg-[#7041A5]/15 text-[#C4A5FF] px-2 py-0.5 text-xs font-medium">
                    {song.original_key || 'C'}
                  </span>
                </Link>
              ))}
            </div>
          </section>

          <section className="lc-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base flex items-center gap-2">
                <Flame className="h-4.5 w-4.5 text-[#8B5CF6]" />
                Popular Worship Songs
              </h2>
              <Link to="/songs?sort=popular" className="text-xs text-[#C4A5FF] hover:underline">
                See all
              </Link>
            </div>
            <div className="divide-y divide-[var(--lc-border)]">
              {popularSongs.map((song) => (
                <Link
                  key={song.id}
                  to={`/songs/${song.slug || song.id}`}
                  className="py-3 flex items-center justify-between gap-3 hover:bg-[#7041A5]/5 -mx-2 px-2 rounded-xl transition"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-sm truncate">{song.title}</p>
                    <p className="text-xs text-[var(--lc-text-muted)] truncate">
                      {song.artist_name} • {song.tempo_bpm ? `${song.tempo_bpm} BPM` : song.language}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-lg bg-[#8B5CF6]/15 text-[#C4A5FF] px-2 py-0.5 text-xs font-medium">
                    {song.language}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        </div>
      ) : null}

      {/* EXPLORE WORSHIP SONGS WITH FULL FILTERS */}
      <section className="space-y-5" id="explore-worship-songs">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Explore Worship Songs</h2>
            <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
              Filter by language, artist, worship category, tempo, musical key, and popularity.
            </p>
          </div>
          <Link to="/songs" className="text-xs font-semibold text-[#8B5CF6] hover:text-[#C4A5FF] inline-flex items-center gap-1">
            Open full library <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="lc-card p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#C4A5FF]">
            <Filter className="h-3.5 w-3.5" />
            Song Filters
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <select
              aria-label="Filter by language"
              value={languageFilter}
              onChange={(e) => setLanguageFilter(e.target.value as 'all' | 'English' | 'Hindi' | 'other')}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
            >
              <option value="all">All Languages</option>
              <option value="English">English</option>
              <option value="Hindi">Hindi</option>
              <option value="other">Other Languages</option>
            </select>

            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'All' ? 'All Categories' : cat}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by artist"
              value={artistFilter}
              onChange={(e) => setArtistFilter(e.target.value)}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
            >
              {artists.map((art) => (
                <option key={art} value={art}>
                  {art === 'All' ? 'All Artists' : art}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by musical key"
              value={keyFilter}
              onChange={(e) => setKeyFilter(e.target.value)}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
            >
              {MUSICAL_KEYS.map((k) => (
                <option key={k} value={k}>
                  {k === 'All' ? 'All Keys' : `Key: ${k}`}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by tempo"
              value={tempoFilter}
              onChange={(e) => setTempoFilter(e.target.value as 'all' | 'slow' | 'medium' | 'fast')}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
            >
              <option value="all">All Tempos</option>
              <option value="slow">Slow (&lt; 70 BPM)</option>
              <option value="medium">Medium (70–95 BPM)</option>
              <option value="fast">Upbeat (&gt; 95 BPM)</option>
            </select>

            <select
              aria-label="Sort songs"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'popularity' | 'recent')}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
            >
              <option value="recent">Sort: Recently Added</option>
              <option value="popularity">Sort: Popularity</option>
            </select>
          </div>
        </div>

        {!loading && filteredSongs.length === 0 ? (
          <EmptyState
            title="No songs found in the library."
            description="Adjust your language, key, tempo, or category filters to explore more songs, or add a new song."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredSongRows.map(({ song, matchedVersionId }, idx) => (
              <SongCard
                key={song.id}
                song={song}
                index={idx}
                creator={song.created_by ? creatorsMap[song.created_by] : undefined}
                versions={canonicalEntriesById[song.id]?.versions}
                initialVersionId={matchedVersionId}
                canonicalSlug={song.slug}
              />
            ))}
          </div>
        )}
      </section>

      {/* 6 & 9. FEATURED PRESENTATION & COMMUNITY TEMPLATES */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2">
              <LayoutTemplate className="h-5 w-5 text-[#8B5CF6]" />
              Featured & Community Presentation Templates
            </h2>
            <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
              Duplicate any church slide design independently into your workspace without altering the original.
            </p>
          </div>
          <Link to="/templates" className="text-xs font-semibold text-[#8B5CF6] hover:text-[#C4A5FF] inline-flex items-center gap-1">
            Browse templates <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {templates.length === 0 ? (
          <EmptyState
            icon={<LayoutTemplate className="h-6 w-6" />}
            title="Templates await your database seed"
            description="Once Supabase migrations are applied, featured and community-shared templates appear here."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {templates.slice(0, 8).map((tpl) => {
              const creator = tpl.creator_id ? creatorsMap[tpl.creator_id] : undefined
              return (
              <Link
                key={tpl.id}
                to={`/studio?template=${tpl.id}`}
                className="lc-card lc-hover-card p-4 flex flex-col justify-between gap-3 hover:border-[#8B5CF6]/55 transition"
              >
                <div className="space-y-2">
                  <div className="h-28 rounded-xl bg-gradient-to-br from-[#7041A5]/60 via-[#24163b] to-[#101014] flex items-center justify-center p-3 text-center">
                    <span className="text-sm font-semibold text-white line-clamp-2">{tpl.title}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--lc-text-muted)]">
                    <span className="text-[#C4A5FF] font-medium">{tpl.category}</span>
                    <span>{tpl.slide_count} slides</span>
                  </div>
                  <p className="text-xs text-[var(--lc-text-muted)] line-clamp-2">{tpl.description}</p>
                  <p className="text-[11px] text-[var(--lc-text-muted)] truncate">
                    By {creator?.username ? `@${creator.username}` : !tpl.creator_id ? '@ashlon-braganca' : 'Platform Catalog'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {tpl.tags.slice(0, 3).map((tag) => (
                    <span key={tag} className="rounded-md bg-[#7041A5]/15 px-2 py-0.5 text-[10px] text-[#C4A5FF]">
                      {tag}
                    </span>
                  ))}
                </div>
              </Link>
              )
            })}
          </div>
        )}
      </section>

      {/* 7. EXPLORE DIFFERENT MINISTRIES */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2">
              <Church className="h-5 w-5 text-[#8B5CF6]" />
              Explore Church Ministries
            </h2>
            <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
              Dedicated spaces for Song, Dance, Media, Music, Youth, Prayer & Adoration, Liturgy, and Events.
            </p>
          </div>
          <Link to="/ministries" className="text-xs font-semibold text-[#8B5CF6] hover:text-[#C4A5FF] inline-flex items-center gap-1">
            Open Ministries <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {DEFAULT_MINISTRIES.map((min) => (
            <Link
              key={min.type}
              to={`/ministries?type=${min.type}`}
              className="lc-card p-4 space-y-2 hover:border-[#8B5CF6]/50 transition group"
            >
              <div
                className="h-9 w-9 rounded-xl flex items-center justify-center text-white text-xs font-bold"
                style={{ backgroundColor: min.color }}
              >
                {min.name[0]}
              </div>
              <h3 className="font-semibold text-sm group-hover:text-[#C4A5FF] transition">{min.name}</h3>
              <p className="text-xs text-[var(--lc-text-muted)] leading-relaxed">{min.description}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* 8. SUGGESTED WORSHIP COLLECTIONS */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2">
              <CalendarHeart className="h-5 w-5 text-[#8B5CF6]" />
              Suggested Worship Sets & Occasions
            </h2>
            <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
              Build smart setlists tailored for Holy Mass, Adoration, Youth Retreats, Easter, and Sunday Worship.
            </p>
          </div>
          <Link to="/discover" className="text-xs font-semibold text-[#8B5CF6] hover:text-[#C4A5FF] inline-flex items-center gap-1">
            Launch Worship Sets <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="flex flex-wrap gap-2">
          {WORSHIP_OCCASIONS.map((occ) => (
            <Link
              key={occ}
              to={`/discover?occasion=${encodeURIComponent(occ)}`}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3.5 py-2 text-xs font-medium hover:border-[#8B5CF6] hover:text-[#C4A5FF] transition"
            >
              {occ}
            </Link>
          ))}
        </div>
      </section>

      {/* 10. CALL TO ACTION FOR CREATING AN ACCOUNT */}
      {!user ? (
        <section className="rounded-3xl border border-[#8B5CF6]/30 bg-gradient-to-r from-[#7041A5]/25 via-[#191920] to-[#8B5CF6]/20 p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <h2 className="text-xl sm:text-2xl font-bold">Equip your entire church media & worship team</h2>
            <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
              Create your free LyricalChurch account to design unlimited presentations, collaborate in real time,
              and export high-resolution PNG, JPG, SVG, and print-ready PDFs.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Link
              to="/auth?mode=signup"
              className="rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-5 py-3 text-sm font-semibold shadow-lg shadow-[#7041A5]/30 hover:brightness-110 transition"
            >
              Create Free Account
            </Link>
            <Link
              to="/auth"
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-4 py-3 text-sm font-semibold hover:border-[#8B5CF6] transition"
            >
              Sign In
            </Link>
          </div>
        </section>
      ) : null}
    </div>
  )
}
