import { useState, type FormEvent } from 'react'
import { Loader2, PlayCircle, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { getSupabaseErrorMessage, supabase } from '../../lib/supabase'
import { getYouTubeEmbedUrl } from '../../lib/youtube'
import { getBibleLocalKV, setBibleLocalKV } from '../../services/localCache'
import type { YoutubeVideoRef } from '../../types/database'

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
  onUpdated,
}: {
  songId: string
  primaryUrl: string
  videos: YoutubeVideoRef[]
  canEdit: boolean
  onUpdated: (primaryUrl: string, videos: YoutubeVideoRef[]) => void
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

  const activeVideo = combinedVideos[selectedIdx] ?? combinedVideos[0]
  const embedUrl = activeVideo ? getYouTubeEmbedUrl(activeVideo.url) : null

  const saveVideos = async (nextVideos: YoutubeVideoRef[]) => {
    setSaving(true)
    setError(null)
    try {
      const nextPrimary = nextVideos[0]?.url || ''
      if (user?.id) {
        const ytKey = `lyricalchurch:${user.id}:local_yt`
        const localYts = (await getBibleLocalKV<Record<string, YoutubeVideoRef[]>>(ytKey)) ?? {}
        localYts[songId] = nextVideos
        await setBibleLocalKV(ytKey, localYts)
      }

      const isUuid = /^[0-9a-f-]{36}$/i.test(songId)
      if (supabase && navigator.onLine && isUuid) {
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
    } catch (err) {
      setError(getSupabaseErrorMessage(err, 'Could not save YouTube video reference.'))
    } finally {
      setSaving(false)
    }
  }

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault()
    if (!getYouTubeEmbedUrl(newUrl)) {
      setError('Please enter a valid YouTube URL (e.g. https://www.youtube.com/watch?v=... or https://youtu.be/...).')
      return
    }
    const next = [...combinedVideos, { label: newLabel, url: newUrl.trim() }]
    await saveVideos(next)
    setNewUrl('')
    setSelectedIdx(next.length - 1)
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
            type="url"
            required
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="Paste YouTube URL (e.g. https://youtu.be/...)"
            className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Attach Video
          </button>
        </form>
      ) : null}
    </div>
  )
}
