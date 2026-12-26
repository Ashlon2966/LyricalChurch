import { useState, type FormEvent } from 'react'
import { Check, Image as ImageIcon, Loader2, PlayCircle, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { getSupabaseErrorMessage, supabase } from '../../lib/supabase'
import {
  collectYouTubeThumbnailCandidates,
  extractYouTubeVideoId,
  getYouTubeEmbedUrl,
  getYouTubeThumbnailUrl,
  normalizeYouTubeUrl,
  type YouTubeThumbnailCandidate,
} from '../../lib/youtube'
import { getBibleLocalKV, setBibleLocalKV } from '../../services/localCache'
import type { Song, YoutubeVideoRef } from '../../types/database'

const VERSION_LABELS: YoutubeVideoRef['label'][] = [
  'Original',
  'Live Worship',
  'Acoustic',
  'Instrumental',
]

export function YouTubeIntegration({
  songId,
  primaryUrl,
  videos,
  canEdit,
  currentCoverUrl = '',
  onUpdated,
  onApplyCoverThumbnail,
}: {
  songId: string
  primaryUrl: string
  videos: YoutubeVideoRef[]
  canEdit: boolean
  currentCoverUrl?: string
  onUpdated: (primaryUrl: string, videos: YoutubeVideoRef[]) => void
  onApplyCoverThumbnail?: (
    thumbUrl: string,
    attribution: string,
    preservedFields?: Partial<Pick<Song, 'youtube_url' | 'youtube_videos'>>
  ) => Promise<void> | void
}) {
  const { user } = useAuth()
  const combinedVideos: YoutubeVideoRef[] =
    videos.length > 0
      ? videos
      : primaryUrl
        ? [{ label: 'Original', url: primaryUrl }]
        : []

  const [selectedIdx, setSelectedIdx] = useState(0)
  const [newLabel, setNewLabel] = useState<string>('Live Worship')
  const [newUrl, setNewUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [thumbPromptCandidates, setThumbPromptCandidates] = useState<YouTubeThumbnailCandidate[] | null>(null)
  const [applyingThumb, setApplyingThumb] = useState(false)

  const activeVideo = combinedVideos[selectedIdx] ?? combinedVideos[0]
  const embedUrl = activeVideo ? getYouTubeEmbedUrl(activeVideo.url) : null

  const saveVideos = async (nextVideos: YoutubeVideoRef[]): Promise<boolean> => {
    setSaving(true)
    setError(null)
    try {
      const nextPrimary = nextVideos[0]?.url || ''
      if (user?.id) {
        const ytKey = `lyricalchurch:${user.id}:local_yt`
        const localYts = (await getBibleLocalKV<Record<string, YoutubeVideoRef[]>>(ytKey)) ?? {}
        localYts[songId] = nextVideos
        await setBibleLocalKV(ytKey, localYts)

        // Keep offline/local song snapshot aligned with the latest YouTube references.
        const localSongsKey = `lyricalchurch:${user.id}:local_songs`
        const localSongs = (await getBibleLocalKV<Song[]>(localSongsKey)) ?? []
        const localIdx = localSongs.findIndex((item) => item.id === songId)
        if (localIdx >= 0) {
          localSongs[localIdx] = {
            ...localSongs[localIdx],
            youtube_url: nextPrimary,
            youtube_videos: nextVideos,
            updated_at: new Date().toISOString(),
          }
          await setBibleLocalKV(localSongsKey, localSongs)
        }
      }

      const isUuid = /^[0-9a-f-]{36}$/i.test(songId)
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false
      if (supabase && isOnline && isUuid) {
        const { error: updErr } = await supabase
          .from('songs')
          .update({
            youtube_url: nextPrimary,
            youtube_videos: nextVideos,
          })
          .eq('id', songId)
        if (updErr) throw updErr
      }
      onUpdated(nextPrimary, nextVideos)
      return true
    } catch (err) {
      setError(getSupabaseErrorMessage(err, 'Could not save YouTube video reference.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const normalizedUrl = normalizeYouTubeUrl(newUrl)
    const videoId = extractYouTubeVideoId(normalizedUrl)
    if (!videoId || !getYouTubeEmbedUrl(normalizedUrl)) {
      setError('Please enter a valid YouTube URL (e.g. https://www.youtube.com/watch?v=... or youtu.be/...).')
      return
    }
    const existingIdx = combinedVideos.findIndex((v) => extractYouTubeVideoId(v.url) === videoId)
    if (existingIdx >= 0) {
      setSelectedIdx(existingIdx)
      setError('That YouTube video is already attached to this song.')
      return
    }
    const nextPrimary = combinedVideos[0]?.url || normalizedUrl
    const next = [...combinedVideos, { label: newLabel, url: normalizedUrl }]
    const ok = await saveVideos(next)
    if (!ok) return
    setNewUrl('')
    setSelectedIdx(next.length - 1)

    if (onApplyCoverThumbnail) {
      const addedThumb = getYouTubeThumbnailUrl(normalizedUrl)
      if (addedThumb) {
        if (!currentCoverUrl.trim()) {
          await onApplyCoverThumbnail(addedThumb, `YouTube Thumbnail (${newLabel})`, {
            youtube_url: nextPrimary,
            youtube_videos: next,
          })
        } else {
          const allCandidates = collectYouTubeThumbnailCandidates(next)
          if (allCandidates.length > 0) {
            setThumbPromptCandidates(allCandidates)
          }
        }
      }
    }
  }

  const handleRemove = async (idx: number) => {
    const next = combinedVideos.filter((_, i) => i !== idx)
    setSelectedIdx(0)
    await saveVideos(next)
  }

  return (
    <div className="lc-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-base flex items-center gap-2">
          <PlayCircle className="h-5 w-5 text-red-400" />
          Reference Worship Videos
        </h2>
        {combinedVideos.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {combinedVideos.map((v, idx) => (
              <div key={`${v.url}-${idx}`} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                    selectedIdx === idx
                      ? 'bg-[#7041A5] text-white'
                      : 'border border-[var(--lc-border)] hover:border-[#8B5CF6]'
                  }`}
                >
                  {v.label}
                </button>
                {canEdit ? (
                  <button
                    type="button"
                    onClick={() => handleRemove(idx)}
                    title="Remove video reference"
                    className="ml-1 p-1 text-red-400 hover:bg-red-500/15 rounded"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {embedUrl ? (
        <div className="aspect-video w-full overflow-hidden rounded-2xl border border-[var(--lc-border)] bg-black">
          <iframe
            src={embedUrl}
            title={`YouTube worship reference (${activeVideo?.label})`}
            className="h-full w-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-[var(--lc-border)] p-6 text-center text-xs text-[var(--lc-text-muted)]">
          No YouTube reference video linked yet. Worship leaders can attach Original, Live Worship, Acoustic, or
          Instrumental YouTube links below (embedded directly, never downloaded).
        </div>
      )}

      {error ? (
        <p className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>
      ) : null}

      {thumbPromptCandidates && currentCoverUrl && onApplyCoverThumbnail ? (
        <div className="rounded-2xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-bold text-sm flex items-center gap-1.5">
                <ImageIcon className="h-4 w-4 text-[#C4A5FF]" />
                Update Song Cover Image from YouTube?
              </p>
              <p className="text-[11px] text-[var(--lc-text-muted)]">
                This song already has artwork. Keep your existing picture or select a thumbnail from one of the attached YouTube videos.
              </p>
            </div>
            <button
              type="button"
              disabled={applyingThumb}
              onClick={() => setThumbPromptCandidates(null)}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold"
            >
              Keep Existing Image
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-emerald-500/40 bg-[var(--lc-bg)] p-2 space-y-1.5">
              <img
                src={currentCoverUrl}
                alt="Existing song cover"
                className="w-full h-24 rounded-lg object-cover border border-white/10"
              />
              <button
                type="button"
                disabled={applyingThumb}
                onClick={() => setThumbPromptCandidates(null)}
                className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600/25 border border-emerald-500/40 text-emerald-200 py-1 font-semibold"
              >
                <Check className="h-3 w-3" /> Keep Existing
              </button>
            </div>
            {thumbPromptCandidates.map((cand) => (
              <div key={cand.videoId} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2 space-y-1.5">
                <img
                  src={cand.thumbUrl}
                  alt={cand.label}
                  className="w-full h-24 rounded-lg object-cover border border-white/10"
                />
                <button
                  type="button"
                  disabled={applyingThumb}
                  onClick={async () => {
                    setApplyingThumb(true)
                    try {
                      await onApplyCoverThumbnail(cand.thumbUrl, `YouTube Thumbnail (${cand.label})`)
                      setThumbPromptCandidates(null)
                    } finally {
                      setApplyingThumb(false)
                    }
                  }}
                  className="w-full rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white py-1 font-semibold truncate px-2"
                >
                  Use {cand.label} Thumbnail
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {canEdit ? (
        <form onSubmit={handleAdd} className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <select
            aria-label="Video version"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs font-medium"
          >
            {VERSION_LABELS.map((lbl) => (
              <option key={lbl} value={lbl}>
                {lbl} Version
              </option>
            ))}
          </select>
          <input
            type="text"
            inputMode="url"
            value={newUrl}
            onChange={(e) => {
              setNewUrl(e.target.value)
              if (error) setError(null)
            }}
            placeholder="Paste YouTube URL (e.g. https://youtu.be/...)"
            aria-label="YouTube video URL"
            className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={saving}
            title="Attach YouTube reference video to this song"
            aria-label="Attach YouTube Video"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Attach Video
          </button>
        </form>
      ) : null}
    </div>
  )
}
