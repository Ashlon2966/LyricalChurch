import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  FolderPlus,
  Guitar,
  Heart,
  ListPlus,
  Loader2,
  MessageSquarePlus,
  Minus,
  Plus,
  Presentation,
  Settings2,
  Share2,
  X,
} from 'lucide-react'
import { ChordEditor, ChordSheetDisplay } from '../components/songs/ChordEditor'
import { LyricsEditor } from '../components/songs/LyricsEditor'
import { YouTubeIntegration } from '../components/songs/YouTubeIntegration'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { ALL_MUSICAL_KEYS, getSemitoneDiff, transposeChordPro } from '../lib/chords'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import {
  createLocalOrCloudCollection,
  createSongUnified,
  getFavouriteSongIds,
  getSongDetailUnified,
  listCollectionsUnified,
  toggleFavouriteSongUnified,
  updateSongDetailsUnified,
} from '../services/songStore'
import type { Collection, LyricSection, Song, Workspace, YoutubeVideoRef } from '../types/database'

type SongTab = 'lyrics' | 'chords' | 'edit_lyrics' | 'edit_chords'

export function SongDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAuth()
  const navigate = useNavigate()

  const [song, setSong] = useState<Song | null>(null)
  const [sections, setSections] = useState<LyricSection[]>([])
  const [chordPro, setChordPro] = useState<string>('')
  const [chordBaseKey, setChordBaseKey] = useState<string>('C')
  const [displayKey, setDisplayKey] = useState<string>('C')
  const [activeTab, setActiveTab] = useState<SongTab>('lyrics')
  const [isFavourite, setIsFavourite] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Action Modals
  const [editMetaModal, setEditMetaModal] = useState(false)
  const [workspaceModal, setWorkspaceModal] = useState(false)
  const [collectionModal, setCollectionModal] = useState(false)
  const [suggestModal, setSuggestModal] = useState(false)

  const [metaDraft, setMetaDraft] = useState({
    title: '',
    artist_name: '',
    worship_band: '',
    original_key: 'C',
    tempo_bpm: '72',
    time_signature: '4/4',
    language: 'English',
    category_name: 'Contemporary Worship',
    bible_references: '',
    description: '',
    credits: '',
    copyright_info: '',
  })

  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [collections, setCollections] = useState<Collection[]>([])
  const [newCollectionTitle, setNewCollectionTitle] = useState('')
  const [suggestSummary, setSuggestSummary] = useState('')
  const [suggestDetails, setSuggestDetails] = useState('')
  const [actionBusy, setActionBusy] = useState(false)

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500)
  }

  const loadSong = useCallback(async () => {
    if (!id) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const detail = await getSongDetailUnified(id, user?.id)
      if (!detail.song) {
        setSong(null)
        setLoading(false)
        return
      }
      const s = detail.song
      setSong(s)
      setSections(detail.sections)
      setChordPro(detail.chordPro)
      setChordBaseKey(detail.chordKey)
      setDisplayKey(detail.chordKey || s.original_key || 'C')
      setMetaDraft({
        title: s.title,
        artist_name: s.artist_name,
        worship_band: s.worship_band,
        original_key: s.original_key || 'C',
        tempo_bpm: s.tempo_bpm ? String(s.tempo_bpm) : '',
        time_signature: s.time_signature || '4/4',
        language: s.language || 'English',
        category_name: s.category_name || 'Contemporary Worship',
        bible_references: s.bible_references || '',
        description: s.description || '',
        credits: s.credits || '',
        copyright_info: s.copyright_info || '',
      })

      const favs = await getFavouriteSongIds(user?.id)
      setIsFavourite(favs.has(s.id))
    } catch (err) {
      setError(getSupabaseErrorMessage(err, 'Unable to load song details.'))
    } finally {
      setLoading(false)
    }
  }, [id, user?.id])

  useEffect(() => {
    void loadSong()
  }, [loadSong])

  const canEditSong = true

  const toggleFavourite = async () => {
    if (!song) return
    const next = await toggleFavouriteSongUnified(song.id, user?.id)
    setIsFavourite(next)
    showToast(next ? 'Saved to favourites.' : 'Removed from favourites.')
  }

  const handleTransposeStep = (delta: -1 | 1) => {
    const idx = ALL_MUSICAL_KEYS.indexOf(displayKey)
    const cur = idx === -1 ? 0 : idx
    const next = ALL_MUSICAL_KEYS[(cur + delta + ALL_MUSICAL_KEYS.length) % ALL_MUSICAL_KEYS.length]
    setDisplayKey(next)
  }

  const handleSaveMetadata = async (e: FormEvent) => {
    e.preventDefault()
    if (!song) return
    setActionBusy(true)
    try {
      const updated = await updateSongDetailsUnified(song, {
        title: metaDraft.title.trim(),
        artist_name: metaDraft.artist_name.trim(),
        worship_band: metaDraft.worship_band.trim(),
        original_key: metaDraft.original_key,
        tempo_bpm: metaDraft.tempo_bpm ? Number(metaDraft.tempo_bpm) : null,
        time_signature: metaDraft.time_signature,
        language: metaDraft.language,
        category_name: metaDraft.category_name,
        bible_references: metaDraft.bible_references.trim(),
        description: metaDraft.description.trim(),
        credits: metaDraft.credits.trim(),
        copyright_info: metaDraft.copyright_info.trim(),
      }, user?.id)
      setSong(updated)
      setDisplayKey(updated.original_key || 'C')
      setEditMetaModal(false)
      showToast('Song details & musical key updated.')
    } finally {
      setActionBusy(false)
    }
  }

  const handleDuplicateSong = async () => {
    if (!song) return
    setActionBusy(true)
    try {
      const lyricsText = sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
      const duplicated = await createSongUnified(
        {
          title: `${song.title} (Copy)`,
          artist_name: song.artist_name,
          worship_band: song.worship_band,
          original_key: displayKey || song.original_key,
          tempo_bpm: song.tempo_bpm,
          time_signature: song.time_signature,
          language: song.language,
          category_name: song.category_name,
          bible_references: song.bible_references,
          description: song.description,
          youtube_url: song.youtube_url,
          lyricsText,
          chordProText: chordPro,
          credits: song.credits,
          copyright_info: song.copyright_info,
        },
        user?.id
      )
      setWorkspaceModal(false)
      showToast('Duplicated song to your editable library.')
      navigate(`/songs/${duplicated.slug}`)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not duplicate song.'))
    } finally {
      setActionBusy(false)
    }
  }

  const openWorkspacePicker = async () => {
    setWorkspaceModal(true)
    if (!supabase || !user) return
    const { data } = await supabase.from('workspaces').select('*').eq('is_archived', false).order('name')
    if (data) setWorkspaces(data as Workspace[])
  }

  const openCollectionPicker = async () => {
    setCollectionModal(true)
    setCollections(await listCollectionsUnified(user?.id))
  }

  const handleAddToCollection = async (collectionId: string) => {
    if (!song) return
    setActionBusy(true)
    try {
      if (supabase && user) {
        await supabase.from('collection_songs').insert({
          collection_id: collectionId,
          song_id: song.id,
          chosen_key: displayKey,
          added_by: user.id,
        })
      }
      setCollectionModal(false)
      showToast('Added song to Worship Collection.')
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not add to collection.'))
    } finally {
      setActionBusy(false)
    }
  }

  const handleCreateCollectionAndAdd = async (e: FormEvent) => {
    e.preventDefault()
    if (!newCollectionTitle.trim()) return
    setActionBusy(true)
    try {
      const col = await createLocalOrCloudCollection(newCollectionTitle, 'Sunday Worship', user?.id)
      setNewCollectionTitle('')
      await handleAddToCollection(col.id)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not create collection.'))
      setActionBusy(false)
    }
  }

  const handleSuggestEdit = async (e: FormEvent) => {
    e.preventDefault()
    if (!song) return
    setActionBusy(true)
    try {
      if (supabase && user) {
        await supabase.from('song_edit_suggestions').insert({
          song_id: song.id,
          suggested_by: user.id,
          summary: suggestSummary.trim(),
          proposed_payload: { details: suggestDetails.trim() },
        })
      }
      setSuggestModal(false)
      setSuggestSummary('')
      setSuggestDetails('')
      showToast('Edit suggestion recorded.')
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not submit suggestion.'))
    } finally {
      setActionBusy(false)
    }
  }

  const handleDownload = (format: 'txt' | 'cho') => {
    if (!song) return
    let content = ''
    if (format === 'cho' && chordPro.trim()) {
      const diff = getSemitoneDiff(chordBaseKey, displayKey)
      content = `{title: ${song.title}}\n{artist: ${song.artist_name}}\n{key: ${displayKey}}\n\n${transposeChordPro(
        chordPro,
        diff,
        displayKey
      )}`
    } else {
      const body = sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
      content = `${song.title}\n${song.artist_name}\nKey: ${displayKey}\n\n${
        body || 'No lyrics stored yet. Add licensed lyrics in LyricalChurch.'
      }`
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${song.slug || 'song'}.${format}`
    a.click()
    URL.revokeObjectURL(url)
    showToast(`Downloaded ${song.slug}.${format}`)
  }

  const handleShare = async () => {
    if (!song) return
    if (supabase && user) {
      try {
        const { data } = await supabase
          .from('shared_links')
          .insert({
            resource_type: 'song',
            resource_id: song.id,
            permission: 'view',
            created_by: user.id,
          })
          .select('token')
          .single()
        if (data?.token) {
          await navigator.clipboard?.writeText(`${window.location.origin}/share/${data.token}`)
          showToast('Permanent share link copied to clipboard!')
          return
        }
      } catch {
        // fallback to URL
      }
    }
    await navigator.clipboard?.writeText(window.location.href)
    showToast('Song link copied to clipboard.')
  }

  if (loading) return <LoadingState label="Loading song details..." />
  if (error) return <ErrorState message={error} onRetry={loadSong} />
  if (!song) {
    return (
      <EmptyState
        title="Song not found"
        description="This worship song was not found in the catalogue."
        action={
          <Link to="/songs" className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold">
            Back to Song Library
          </Link>
        }
      />
    )
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Link to="/songs" className="inline-flex items-center gap-1.5 text-xs text-[#C4A5FF] hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Song Library
        </Link>
        {toast ? (
          <div className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 px-3 py-1.5 text-xs text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{toast}</span>
          </div>
        ) : null}
      </div>

      <div className="lc-card p-6 sm:p-8 space-y-6">
        {/* Header & Primary Actions */}
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-lg bg-[#7041A5]/20 text-[#C4A5FF] px-2.5 py-0.5 font-semibold">
                {song.category_name}
              </span>
              <span className="rounded-lg border border-[var(--lc-border)] px-2.5 py-0.5">{song.language}</span>
              {song.is_public_domain ? (
                <span className="rounded-lg bg-emerald-500/15 text-emerald-400 px-2.5 py-0.5 font-medium">
                  Public Domain
                </span>
              ) : null}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold">{song.title}</h1>
            <p className="text-sm text-[var(--lc-text-muted)]">
              {song.artist_name}
              {song.worship_band && song.worship_band !== song.artist_name ? ` • ${song.worship_band}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/studio?song=${encodeURIComponent(song.slug || song.id)}`}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold shadow"
            >
              <Presentation className="h-4 w-4" />
              Open in Presentation Studio
            </Link>

            <button
              type="button"
              onClick={() => setEditMetaModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Edit Song Info / Key
            </button>

            <button
              type="button"
              onClick={toggleFavourite}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                isFavourite
                  ? 'border-pink-500/40 bg-pink-500/15 text-pink-300'
                  : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${isFavourite ? 'fill-current' : ''}`} />
              {isFavourite ? 'Saved' : 'Favourite'}
            </button>

            <button
              type="button"
              onClick={openWorkspacePicker}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Workspace
            </button>

            <button
              type="button"
              onClick={openCollectionPicker}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <ListPlus className="h-3.5 w-3.5" />
              Collection
            </button>

            <button
              type="button"
              onClick={handleDuplicateSong}
              disabled={actionBusy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <Copy className="h-3.5 w-3.5" />
              Duplicate
            </button>

            <button
              type="button"
              onClick={() => setSuggestModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              Suggest Edit
            </button>

            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <Share2 className="h-3.5 w-3.5" />
              Share
            </button>

            <button
              type="button"
              onClick={() => handleDownload(chordPro.trim() ? 'cho' : 'txt')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" />
              Download {chordPro.trim() ? '.cho' : '.txt'}
            </button>
          </div>
        </div>

        {/* Metadata */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[var(--lc-border)] text-xs">
          <div className="rounded-xl bg-[var(--lc-bg)] p-3">
            <p className="text-[var(--lc-text-muted)]">Original Key</p>
            <p className="font-bold text-sm mt-0.5">{song.original_key || '—'}</p>
          </div>
          <div className="rounded-xl bg-[var(--lc-bg)] p-3">
            <p className="text-[var(--lc-text-muted)]">Tempo</p>
            <p className="font-bold text-sm mt-0.5">{song.tempo_bpm ? `${song.tempo_bpm} BPM` : '—'}</p>
          </div>
          <div className="rounded-xl bg-[var(--lc-bg)] p-3">
            <p className="text-[var(--lc-text-muted)]">Time Signature</p>
            <p className="font-bold text-sm mt-0.5">{song.time_signature || '4/4'}</p>
          </div>
          <div className="rounded-xl bg-[var(--lc-bg)] p-3">
            <p className="text-[var(--lc-text-muted)]">Scripture</p>
            <p className="font-semibold text-xs mt-0.5 flex items-center gap-1">
              <BookOpen className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span className="truncate">{song.bible_references || '—'}</span>
            </p>
          </div>
        </div>

        {song.description ? (
          <p className="text-sm text-[var(--lc-text-muted)] leading-relaxed">{song.description}</p>
        ) : null}

        {/* Mode Tabs + Key Transposition */}
        <div className="space-y-4 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap rounded-xl bg-[var(--lc-bg)] p-1 border border-[var(--lc-border)] gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('lyrics')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  activeTab === 'lyrics' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                }`}
              >
                Lyrics
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('chords')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                  activeTab === 'chords' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                }`}
              >
                <Guitar className="h-3.5 w-3.5" />
                Lyrics & Chords
              </button>
              {canEditSong ? (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('edit_lyrics')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                      activeTab === 'edit_lyrics' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                    }`}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Add / Edit Lyrics
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('edit_chords')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                      activeTab === 'edit_chords' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                    }`}
                  >
                    <Guitar className="h-3.5 w-3.5" />
                    Add / Edit Chords
                  </button>
                </>
              ) : null}
            </div>

            {activeTab === 'chords' && chordPro.trim() ? (
              <div className="flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1 text-xs">
                <span className="text-[var(--lc-text-muted)]">Transpose:</span>
                <button
                  type="button"
                  onClick={() => handleTransposeStep(-1)}
                  title="Transpose down 1 semitone"
                  className="p-1 rounded hover:bg-[#7041A5]/20"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <select
                  aria-label="Transpose target key"
                  value={displayKey}
                  onChange={(e) => setDisplayKey(e.target.value)}
                  className="bg-transparent font-bold text-[#C4A5FF] focus:outline-none"
                >
                  {ALL_MUSICAL_KEYS.map((k) => (
                    <option key={k} value={k} className="bg-[#191920]">
                      {k}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleTransposeStep(1)}
                  title="Transpose up 1 semitone"
                  className="p-1 rounded hover:bg-[#7041A5]/20"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}
          </div>

          {activeTab === 'lyrics' ? (
            sections.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--lc-border)] p-8 text-center space-y-3">
                <p className="text-sm font-semibold">No lyrics added yet</p>
                <p className="text-xs text-[var(--lc-text-muted)] max-w-md mx-auto">
                  {song.copyright_info ||
                    'Click "Add / Edit Lyrics" above to enter your church-licensed verses, chorus, and bridge.'}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('edit_lyrics')}
                  className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
                >
                  Add Lyrics Now
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {sections.map((sec) => (
                  <div
                    key={sec.id}
                    className="rounded-2xl bg-[var(--lc-bg)] p-5 border border-[var(--lc-border)] space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-[#C4A5FF]">
                        {sec.section_label}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(sec.content)
                          showToast(`Copied ${sec.section_label}`)
                        }}
                        className="text-[11px] text-[var(--lc-text-muted)] hover:text-white inline-flex items-center gap-1"
                      >
                        <Copy className="h-3 w-3" /> Copy
                      </button>
                    </div>
                    <p className="whitespace-pre-line text-sm sm:text-base leading-relaxed">{sec.content}</p>
                  </div>
                ))}
              </div>
            )
          ) : null}

          {activeTab === 'chords' ? (
            chordPro.trim() ? (
              <ChordSheetDisplay chordProText={chordPro} baseKey={chordBaseKey} displayKey={displayKey} />
            ) : (
              <div className="rounded-2xl border border-dashed border-[var(--lc-border)] p-8 text-center space-y-3 text-xs text-[var(--lc-text-muted)]">
                <p>No chord sheet saved yet.</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('edit_chords')}
                  className="rounded-xl bg-[#7041A5] text-white px-4 py-2 font-semibold"
                >
                  Add Chords & Key
                </button>
              </div>
            )
          ) : null}

          {activeTab === 'edit_lyrics' ? (
            <LyricsEditor
              songId={song.id}
              language={song.language}
              initialSections={sections}
              userId={user?.id || 'local'}
              onSaved={(saved) => {
                setSections(saved)
                setSong((prev) => (prev ? { ...prev, has_lyrics: saved.length > 0 } : prev))
              }}
            />
          ) : null}

          {activeTab === 'edit_chords' ? (
            <ChordEditor
              songId={song.id}
              initialKey={chordBaseKey}
              initialChordPro={chordPro}
              userId={user?.id || 'local'}
              onSaved={(savedText, savedKey) => {
                setChordPro(savedText)
                setChordBaseKey(savedKey)
                setDisplayKey(savedKey)
                setSong((prev) => (prev ? { ...prev, has_chords: true, original_key: savedKey } : prev))
              }}
            />
          ) : null}
        </div>

        <div className="pt-4 border-t border-[var(--lc-border)] text-[11px] text-[var(--lc-text-muted)] flex flex-wrap justify-between gap-2">
          <span>
            {song.credits ? `Credits: ${song.credits} • ` : ''}License: {song.license_type}
          </span>
          <span>{song.copyright_info}</span>
        </div>
      </div>

      {/* YouTube Multi-Version Player */}
      <YouTubeIntegration
        songId={song.id}
        primaryUrl={song.youtube_url}
        videos={(song.youtube_videos || []) as YoutubeVideoRef[]}
        canEdit={canEditSong}
        onUpdated={(primaryUrl, videos) =>
          setSong((prev) => (prev ? { ...prev, youtube_url: primaryUrl, youtube_videos: videos } : prev))
        }
      />

      {/* Edit Metadata / Key Modal */}
      {editMetaModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-lg w-full p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Edit Song Metadata & Key</h2>
              <button type="button" onClick={() => setEditMetaModal(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveMetadata} className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold">Title</label>
                <input
                  required
                  value={metaDraft.title}
                  onChange={(e) => setMetaDraft((d) => ({ ...d, title: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold">Artist</label>
                  <input
                    required
                    value={metaDraft.artist_name}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, artist_name: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Worship Band</label>
                  <input
                    value={metaDraft.worship_band}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, worship_band: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold">Musical Key</label>
                  <select
                    value={metaDraft.original_key}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, original_key: e.target.value }))}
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
                  <label className="font-semibold">Tempo (BPM)</label>
                  <input
                    type="number"
                    value={metaDraft.tempo_bpm}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, tempo_bpm: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Time Sig</label>
                  <input
                    value={metaDraft.time_signature}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, time_signature: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold">Language</label>
                  <input
                    value={metaDraft.language}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, language: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Category</label>
                  <input
                    value={metaDraft.category_name}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, category_name: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Bible References</label>
                <input
                  value={metaDraft.bible_references}
                  onChange={(e) => setMetaDraft((d) => ({ ...d, bible_references: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Description</label>
                <textarea
                  rows={2}
                  value={metaDraft.description}
                  onChange={(e) => setMetaDraft((d) => ({ ...d, description: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
                />
              </div>
              <button
                type="submit"
                disabled={actionBusy}
                className="w-full rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold"
              >
                Save Song Details
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {/* Add to Workspace Modal */}
      {workspaceModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Add Song to Workspace</h2>
              <button type="button" onClick={() => setWorkspaceModal(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            {workspaces.length === 0 ? (
              <div className="text-xs text-[var(--lc-text-muted)] space-y-3">
                <p>No cloud workspaces loaded yet. You can duplicate this song into your editable library or create a workspace.</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleDuplicateSong}
                    className="rounded-xl bg-[#7041A5] text-white px-4 py-2 font-semibold"
                  >
                    Duplicate Song
                  </button>
                  <Link to="/workspaces" className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold">
                    Open Workspaces
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {workspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    disabled={actionBusy}
                    onClick={handleDuplicateSong}
                    className="w-full text-left rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] p-3 text-xs font-medium flex items-center justify-between"
                  >
                    <span>{ws.name}</span>
                    <span className="text-[#C4A5FF]">Copy here →</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Add to Collection Modal */}
      {collectionModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Add Song to Worship Collection</h2>
              <button type="button" onClick={() => setCollectionModal(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            {collections.length > 0 ? (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {collections.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={actionBusy}
                    onClick={() => handleAddToCollection(c.id)}
                    className="w-full text-left rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] p-3 text-xs flex items-center justify-between"
                  >
                    <span className="font-semibold">{c.title}</span>
                    <span className="text-[var(--lc-text-muted)]">{c.occasion}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <form onSubmit={handleCreateCollectionAndAdd} className="pt-2 border-t border-[var(--lc-border)] flex gap-2">
              <input
                required
                value={newCollectionTitle}
                onChange={(e) => setNewCollectionTitle(e.target.value)}
                placeholder="Or create new collection..."
                className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={actionBusy}
                className="rounded-xl bg-[#7041A5] text-white px-3.5 py-2 text-xs font-semibold"
              >
                Create & Add
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {/* Suggest Edit Modal */}
      {suggestModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Suggest a Song Edit</h2>
              <button type="button" onClick={() => setSuggestModal(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSuggestEdit} className="space-y-3">
              <input
                required
                value={suggestSummary}
                onChange={(e) => setSuggestSummary(e.target.value)}
                placeholder="Summary (e.g. Correct tempo BPM or scripture ref)"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
              />
              <textarea
                rows={4}
                required
                value={suggestDetails}
                onChange={(e) => setSuggestDetails(e.target.value)}
                placeholder="Describe the suggested correction..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={actionBusy}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#7041A5] text-white py-2.5 text-xs font-semibold"
              >
                {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Submit Suggestion
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  )
}
