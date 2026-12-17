import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import {
  Check,
  Crop,
  Globe,
  ImagePlus,
  Link2,
  Loader2,
  PlayCircle,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  searchWikimediaArtwork,
  validateArtworkImageUrl,
  type ArtworkCandidate,
} from '../../lib/artworkSuggestions'
import type { YouTubeThumbnailCandidate } from '../../lib/youtube'
import { ImageCropperModal } from '../media/ImageCropperModal'

type ArtworkTab = 'search' | 'upload' | 'url' | 'youtube'

export function SongArtworkModal({
  songTitle,
  artistName = '',
  currentCoverUrl = '',
  currentAttribution = '',
  youtubeThumbnails = [],
  busy = false,
  onClose,
  onSelectUrl,
  onUploadCroppedFile,
  onRemoveArtwork,
}: {
  songTitle: string
  artistName?: string
  currentCoverUrl?: string
  currentAttribution?: string
  youtubeThumbnails?: YouTubeThumbnailCandidate[]
  busy?: boolean
  onClose: () => void
  onSelectUrl: (url: string, attribution: string) => Promise<void> | void
  onUploadCroppedFile: (file: File, attribution: string) => Promise<void> | void
  onRemoveArtwork?: () => Promise<void> | void
}) {
  const [tab, setTab] = useState<ArtworkTab>('search')
  const [query, setQuery] = useState(() => `${songTitle} ${artistName}`.trim() || 'Christian worship light')
  const [searching, setSearching] = useState(false)
  const [searchNotice, setSearchNotice] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<ArtworkCandidate[]>([])
  const [selectedCandidate, setSelectedCandidate] = useState<ArtworkCandidate | null>(null)

  const [manualUrl, setManualUrl] = useState('')
  const [manualAttr, setManualAttr] = useState(currentAttribution)
  const [urlError, setUrlError] = useState<string | null>(null)
  const [previewUrlError, setPreviewUrlError] = useState(false)

  const [cropFile, setCropFile] = useState<File | null>(null)
  const [cropperOpen, setCropperOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const runSearch = async (searchTerm: string) => {
    setSearching(true)
    setSearchNotice(null)
    setActionError(null)
    try {
      const res = await searchWikimediaArtwork(searchTerm, 9)
      setCandidates(res.candidates)
      setSearchNotice(res.notice)
      if (res.candidates.length > 0 && !selectedCandidate) {
        setSelectedCandidate(res.candidates[0])
      }
    } catch (err) {
      setSearchNotice(
        err instanceof Error ? err.message : 'Unable to fetch Wikimedia Commons suggestions.'
      )
    } finally {
      setSearching(false)
    }
  }

  useEffect(() => {
    if (query.trim()) {
      void runSearch(query)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault()
    void runSearch(query)
  }

  const handleApplyCandidate = async () => {
    if (!selectedCandidate || busy) return
    setActionError(null)
    try {
      await onSelectUrl(selectedCandidate.imageUrl, selectedCandidate.attribution)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not apply selected artwork.')
    }
  }

  const handleApplyManualUrl = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const check = validateArtworkImageUrl(manualUrl)
    if (!check.ok) {
      setUrlError(check.error)
      return
    }
    setUrlError(null)
    setActionError(null)
    try {
      await onSelectUrl(check.url, manualAttr.trim())
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save artwork URL.')
    }
  }

  const handlePickUploadFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setCropFile(file)
    setCropperOpen(true)
  }

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose or Edit Song Artwork"
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-3 sm:p-4"
      >
        <div className="lc-card max-w-3xl w-full p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--lc-border)] pb-3">
            <div>
              <h2 className="font-bold text-base flex items-center gap-2">
                <ImagePlus className="h-4 w-4 text-[#C4A5FF]" />
                Song Artwork & Cover Studio
              </h2>
              <p className="text-[11px] text-[var(--lc-text-muted)]">
                Existing artwork stays protected unless you confirm a new selection or click Remove.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close artwork picker"
              className="p-1.5 rounded-lg hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Copyright & Legal Notice */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-[11px] text-emerald-200 flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" />
            <span>
              <strong>Copyright & Licensing Safe:</strong> Suggestions use Wikimedia Commons open-licensed media with attribution. Do not upload copyrighted commercial album covers without authorization.
            </span>
          </div>

          {actionError ? (
            <p className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
              {actionError}
            </p>
          ) : null}

          {/* Mode Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap rounded-xl bg-[var(--lc-bg)] p-1 border border-[var(--lc-border)] text-xs gap-1">
              <button
                type="button"
                onClick={() => setTab('search')}
                className={`rounded-lg px-3 py-1.5 font-semibold inline-flex items-center gap-1.5 ${
                  tab === 'search' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                Open-Licensed Suggestions
              </button>
              <button
                type="button"
                onClick={() => setTab('upload')}
                className={`rounded-lg px-3 py-1.5 font-semibold inline-flex items-center gap-1.5 ${
                  tab === 'upload' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload & Crop
              </button>
              <button
                type="button"
                onClick={() => setTab('url')}
                className={`rounded-lg px-3 py-1.5 font-semibold inline-flex items-center gap-1.5 ${
                  tab === 'url' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" />
                Paste Image URL
              </button>
              {youtubeThumbnails.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setTab('youtube')}
                  className={`rounded-lg px-3 py-1.5 font-semibold inline-flex items-center gap-1.5 ${
                    tab === 'youtube' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                  }`}
                >
                  <PlayCircle className="h-3.5 w-3.5" />
                  YouTube Thumbnails ({youtubeThumbnails.length})
                </button>
              ) : null}
            </div>

            {currentCoverUrl && onRemoveArtwork ? (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  try {
                    await onRemoveArtwork()
                  } catch (err) {
                    setActionError(err instanceof Error ? err.message : 'Could not remove artwork.')
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/15 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove Current Cover
              </button>
            ) : null}
          </div>

          {tab === 'youtube' && youtubeThumbnails.length > 0 ? (
            <div className="space-y-3 text-xs">
              <p className="text-[var(--lc-text-muted)]">
                Choose a thumbnail directly from any attached YouTube reference video for this song:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {youtubeThumbnails.map((cand) => (
                  <button
                    key={cand.videoId}
                    type="button"
                    disabled={busy}
                    onClick={() => void onSelectUrl(cand.thumbUrl, `YouTube Thumbnail (${cand.label})`)}
                    className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] bg-[var(--lc-bg)] p-2.5 text-left space-y-2 transition"
                  >
                    <img
                      src={cand.thumbUrl}
                      alt={cand.label}
                      className="w-full h-32 rounded-lg object-cover border border-white/10"
                    />
                    <div className="flex items-center justify-between">
                      <span className="font-semibold truncate">{cand.label}</span>
                      <span className="text-[11px] text-[#C4A5FF] font-semibold">Use Thumbnail</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {tab === 'search' ? (
            <div className="space-y-4">
              <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-2 text-xs">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search Wikimedia Commons (e.g. sunrise cross worship sky)..."
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-8 pr-3 py-2"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-50"
                >
                  {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                  Find Artwork
                </button>
              </form>

              {searchNotice ? (
                <p className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-xs text-[var(--lc-text-muted)]">
                  {searchNotice}
                </p>
              ) : null}

              {candidates.length > 0 ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pr-1">
                    {candidates.map((cand) => {
                      const active = selectedCandidate?.id === cand.id
                      return (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => setSelectedCandidate(cand)}
                          className={`group text-left rounded-xl overflow-hidden border transition ${
                            active
                              ? 'border-[#8B5CF6] ring-2 ring-[#8B5CF6]/50'
                              : 'border-[var(--lc-border)] hover:border-[#8B5CF6]/60'
                          }`}
                        >
                          <div className="aspect-square bg-[var(--lc-bg)] overflow-hidden">
                            <img
                              src={cand.thumbUrl}
                              alt={cand.title}
                              loading="lazy"
                              className="h-full w-full object-cover group-hover:scale-105 transition-transform"
                            />
                          </div>
                          <div className="p-1.5 bg-[var(--lc-surface)]">
                            <p className="text-[10px] font-semibold line-clamp-1">{cand.title}</p>
                            <p className="text-[9px] text-[#C4A5FF] truncate">{cand.license}</p>
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  {/* Live Preview before Selecting */}
                  <div className="lg:col-span-5 rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-3 text-xs flex flex-col justify-between">
                    {selectedCandidate ? (
                      <>
                        <div className="space-y-2">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-[#C4A5FF]">
                            Preview Before Applying
                          </p>
                          <div className="aspect-video sm:aspect-square rounded-xl overflow-hidden border border-[var(--lc-border)] bg-black/40">
                            <img
                              src={selectedCandidate.thumbUrl}
                              alt={selectedCandidate.title}
                              className="h-full w-full object-cover"
                            />
                          </div>
                          <p className="font-semibold line-clamp-2">{selectedCandidate.title}</p>
                          <p className="text-[11px] text-[var(--lc-text-muted)] leading-snug">
                            Attribution: {selectedCandidate.attribution}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleApplyCandidate}
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold disabled:opacity-50"
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          Apply Selected Artwork
                        </button>
                      </>
                    ) : (
                      <p className="text-[var(--lc-text-muted)] text-center py-8">
                        Click a candidate image to preview its license and attribution.
                      </p>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {tab === 'upload' ? (
            <div className="rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-6 space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-semibold">Attribution / Credit Note (optional)</label>
                <input
                  value={manualAttr}
                  onChange={(e) => setManualAttr(e.target.value)}
                  placeholder="e.g. Church Media Team or photographer credit"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2"
                />
              </div>

              <label className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--lc-border)] hover:border-[#8B5CF6] p-8 text-center cursor-pointer transition space-y-2">
                <Crop className="h-8 w-8 text-[#C4A5FF]" />
                <p className="font-bold text-sm">Upload Artwork & Open Cropper</p>
                <p className="text-[var(--lc-text-muted)] max-w-md">
                  Select a PNG, JPG, WEBP, or GIF image. You will be able to zoom, reposition, and choose Square, Landscape, Portrait, or Original framing before uploading.
                </p>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handlePickUploadFile}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  setCropFile(null)
                  setCropperOpen(true)
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3.5 py-2 font-semibold"
              >
                <Crop className="h-3.5 w-3.5 text-[#C4A5FF]" />
                Open Cropper Tool
              </button>
            </div>
          ) : null}

          {tab === 'url' ? (
            <form onSubmit={handleApplyManualUrl} className="rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-5 space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold">Direct HTTPS Image URL</label>
                <input
                  type="url"
                  required
                  value={manualUrl}
                  onChange={(e) => {
                    setManualUrl(e.target.value)
                    setUrlError(null)
                    setPreviewUrlError(false)
                  }}
                  placeholder="https://upload.wikimedia.org/..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2 text-sm"
                />
                {urlError ? <p className="text-red-300">{urlError}</p> : null}
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Source Attribution (recommended)</label>
                <input
                  value={manualAttr}
                  onChange={(e) => setManualAttr(e.target.value)}
                  placeholder="e.g. Wikimedia Commons / CC BY-SA 4.0"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2"
                />
              </div>

              {manualUrl.trim() && validateArtworkImageUrl(manualUrl).ok ? (
                <div className="space-y-1.5">
                  <p className="font-semibold text-[#C4A5FF]">Live Preview</p>
                  <div className="w-40 aspect-square rounded-xl overflow-hidden border border-[var(--lc-border)] bg-black/40 flex items-center justify-center">
                    {!previewUrlError ? (
                      <img
                        src={manualUrl.trim()}
                        alt="Manual artwork preview"
                        onError={() => setPreviewUrlError(true)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="text-[11px] text-amber-300 p-3 text-center">
                        Image failed to load in preview. Verify the direct URL allows image embedding.
                      </span>
                    )}
                  </div>
                </div>
              ) : null}

              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                Save Image URL
              </button>
            </form>
          ) : null}
        </div>
      </div>

      {cropperOpen ? (
        <ImageCropperModal
          initialFile={cropFile}
          initialAspect="square"
          title="Crop Song Cover Artwork"
          maxDimension={1280}
          onCancel={() => {
            setCropperOpen(false)
            setCropFile(null)
          }}
          onApply={async ({ file }) => {
            setCropperOpen(false)
            setCropFile(null)
            setActionError(null)
            try {
              await onUploadCroppedFile(file, manualAttr.trim())
            } catch (err) {
              setActionError(err instanceof Error ? err.message : 'Could not upload cropped artwork.')
            }
          }}
        />
      ) : null}
    </>
  )
}
