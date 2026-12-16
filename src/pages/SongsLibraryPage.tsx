import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2, Music2, Plus, Search, X } from 'lucide-react'
import { SongCard } from '../components/songs/SongCard'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { ALL_MUSICAL_KEYS } from '../lib/chords'
import { fetchPublicCreatorsMap } from '../services/communityStore'
import { createSongUnified, listSongsUnified } from '../services/songStore'
import type { PublicCreatorProfile, Song } from '../types/database'

export function SongsLibraryPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const initialQuery = searchParams.get('q') || ''

  const [songs, setSongs] = useState<Song[]>([])
  const [creatorsMap, setCreatorsMap] = useState<Record<string, PublicCreatorProfile>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState(initialQuery)
  const [language, setLanguage] = useState('All')
  const [category, setCategory] = useState('All')
  const [keyFilter, setKeyFilter] = useState('All')
  const [sort, setSort] = useState<'popularity' | 'recent'>(
    searchParams.get('sort') === 'recent' ? 'recent' : 'popularity'
  )

  const [createOpen, setCreateOpen] = useState(false)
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
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const fetchSongs = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listSongsUnified(user?.id)
      if (sort === 'recent') {
        list.sort((a, b) => b.created_at.localeCompare(a.created_at))
      }
      setSongs(list)
      const creatorIds = list.map((s) => s.created_by).filter((id): id is string => Boolean(id))
      if (creatorIds.length > 0) {
        void fetchPublicCreatorsMap(creatorIds).then(setCreatorsMap)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch songs.')
    } finally {
      setLoading(false)
    }
  }, [sort, user?.id])

  useEffect(() => {
    void fetchSongs()
  }, [fetchSongs])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return songs.filter((s) => {
      if (language !== 'All' && s.language !== language) return false
      if (category !== 'All' && s.category_name !== category) return false
      if (keyFilter !== 'All' && s.original_key !== keyFilter) return false
      if (!q) return true
      return (
        s.title.toLowerCase().includes(q) ||
        s.artist_name.toLowerCase().includes(q) ||
        s.worship_band.toLowerCase().includes(q) ||
        s.bible_references.toLowerCase().includes(q) ||
        s.category_name.toLowerCase().includes(q)
      )
    })
  }, [songs, query, language, category, keyFilter])

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(songs.map((s) => s.category_name).filter(Boolean)))],
    [songs]
  )
  const languages = useMemo(
    () => ['All', ...Array.from(new Set(songs.map((s) => s.language).filter(Boolean)))],
    [songs]
  )

  const handleCreateSong = async (e: FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) return
    setCreating(true)
    setCreateError(null)
    try {
      const created = await createSongUnified(
        {
          title: newTitle,
          artist_name: newArtist,
          worship_band: newBand,
          original_key: newKey,
          tempo_bpm: newBpm ? Number(newBpm) : null,
          time_signature: newTimeSig,
          language: newLanguage,
          category_name: newCategory,
          bible_references: newBibleRef,
          youtube_url: newYoutubeUrl,
          lyricsText: newLyricsText,
          chordProText: newChordProText,
        },
        user?.id
      )
      setSongs((prev) => [created, ...prev])
      setCreateOpen(false)
      setNewTitle('')
      setNewArtist('')
      setNewBand('')
      setNewBibleRef('')
      setNewYoutubeUrl('')
      setNewLyricsText('')
      setNewChordProText('')
      navigate(`/songs/${created.slug}`)
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not create song.')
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
            Add Christian worship songs, lyrics, chords, musical keys, and YouTube references ({songs.length} songs).
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2.5 text-xs font-semibold shadow-md self-start"
        >
          <Plus className="h-4 w-4" />
          Add Worship Song + Lyrics + Chords
        </button>
      </div>

      {/* Filters */}
      <div className="lc-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--lc-text-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSearchParams(e.target.value ? { q: e.target.value } : {})
            }}
            placeholder="Filter by title, artist, Bible ref..."
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-9 pr-3 py-2 text-xs"
          />
        </div>
        <select
          aria-label="Filter language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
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
          onChange={(e) => setCategory(e.target.value)}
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
          onChange={(e) => setKeyFilter(e.target.value)}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
        >
          {['All', ...ALL_MUSICAL_KEYS].map((k) => (
            <option key={k} value={k}>
              {k === 'All' ? 'All Keys' : `Key ${k}`}
            </option>
          ))}
        </select>
        <select
          aria-label="Sort songs"
          value={sort}
          onChange={(e) => setSort(e.target.value as 'popularity' | 'recent')}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
        >
          <option value="popularity">Popularity</option>
          <option value="recent">Recently Added</option>
        </select>
      </div>

      {error ? <ErrorState message={error} onRetry={fetchSongs} /> : null}

      {loading ? (
        <LoadingState label="Loading song catalogue..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Music2 className="h-6 w-6" />}
          title="No songs found"
          description="Try clearing your search filters, or add a new Christian worship song above."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((song, idx) => (
            <SongCard
              key={song.id}
              song={song}
              index={idx}
              creator={song.created_by ? creatorsMap[song.created_by] : undefined}
            />
          ))}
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

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="space-y-1">
                  <label className="font-medium">Key</label>
                  <select
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  >
                    {[...ALL_MUSICAL_KEYS, 'Am', 'Bm', 'Cm', 'Dm', 'Em', 'Fm', 'Gm'].map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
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
                  <select
                    value={newLanguage}
                    onChange={(e) => setNewLanguage(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  >
                    {['English', 'Hindi', 'Konkani', 'Marathi', 'Spanish', 'Portuguese', 'French', 'Other'].map(
                      (l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      )
                    )}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Category</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-2"
                  >
                    <option>Contemporary Worship</option>
                    <option>Praise & Celebration</option>
                    <option>Adoration & Reflection</option>
                    <option>Gospel Anthem</option>
                    <option>Traditional Hymn</option>
                    <option>Modern Hymn</option>
                    <option>Liturgical & Mass</option>
                  </select>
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
                    onChange={(e) => setNewYoutubeUrl(e.target.value)}
                    placeholder="https://youtu.be/..."
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-medium">Lyrics (use [Verse 1], [Chorus], [Bridge])</label>
                  <textarea
                    rows={5}
                    value={newLyricsText}
                    onChange={(e) => setNewLyricsText(e.target.value)}
                    placeholder={`[Verse 1]\nEnter worship lyrics...\n\n[Chorus]\n...`}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Chords (ChordPro format: [G]Word [C]Word)</label>
                  <textarea
                    rows={5}
                    value={newChordProText}
                    onChange={(e) => setNewChordProText(e.target.value)}
                    placeholder={`[G]Amazing [C]grace how [D]sweet`}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 font-mono"
                  />
                </div>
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
                  Create Song & Open Page
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  )
}
