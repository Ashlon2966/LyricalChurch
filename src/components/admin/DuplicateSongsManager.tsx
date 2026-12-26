import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  FileDiff,
  GitMerge,
  History,
  Loader2,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react'
import type { PublicCreatorProfile, Song } from '../../types/database'
import {
  buildSongMergeImpactPreview,
  findDuplicateSongClusters,
  type SongMergeImpactPreview,
} from '../../lib/songDuplicates'
import { parseSongVariantMeta } from '../../lib/songVariants'
import {
  adminConsolidateSongAsVersion,
  adminMergeDuplicateSongs,
  adminRestoreMergedSong,
  fetchSongMergeHistory,
  fetchSongMergeReferenceCounts,
  type AdminUserRecord,
  type SongMergeHistoryRecord,
} from '../../services/adminStore'

export function DuplicateSongsManager({
  songs,
  users,
  ownerProfile,
  onClose,
  onMergedOrRestored,
  onToast,
}: {
  songs: Song[]
  users: AdminUserRecord[]
  ownerProfile: PublicCreatorProfile | null
  onClose: () => void
  onMergedOrRestored: () => Promise<void>
  onToast: (msg: string) => void
}) {
  const clusters = useMemo(() => findDuplicateSongClusters(songs), [songs])
  const userById = useMemo(() => new Map(users.map((u) => [u.profile.id, u.profile])), [users])

  const [preview, setPreview] = useState<SongMergeImpactPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [confirmChecked, setConfirmChecked] = useState(false)
  const [confirmPhrase, setConfirmPhrase] = useState('')
  const [mergeReason, setMergeReason] = useState('')
  const [consolidateLabel, setConsolidateLabel] = useState('')
  const [executing, setExecuting] = useState(false)

  const [history, setHistory] = useState<SongMergeHistoryRecord[]>([])
  const [historyReady, setHistoryReady] = useState(true)
  const [restoringId, setRestoringId] = useState<string | null>(null)

  const loadHistory = useCallback(async () => {
    const res = await fetchSongMergeHistory()
    setHistory(res.history)
    setHistoryReady(res.backendReady)
  }, [])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  const formatAttribution = (song: Song): string => {
    if (!song.created_by) {
      return ownerProfile?.username ? `@${ownerProfile.username} (Owner)` : '@ashlon-braganca (Owner)'
    }
    const p = userById.get(song.created_by)
    if (p) {
      const handle = p.username ? `@${p.username}` : p.display_name || p.email
      return p.id === ownerProfile?.id ? `${handle} (Owner)` : handle
    }
    if (song.created_by === ownerProfile?.id) {
      return `@${ownerProfile.username || 'ashlon-braganca'} (Owner)`
    }
    return song.created_by
  }

  const openComparison = async (primary: Song, secondary: Song) => {
    setPreviewLoading(true)
    setConfirmChecked(false)
    setConfirmPhrase('')
    setMergeReason('')
    setConsolidateLabel(
      `Key ${secondary.original_key || 'C'}${secondary.tempo_bpm ? ` · ${secondary.tempo_bpm} BPM` : ''}`
    )
    try {
      const counts = await fetchSongMergeReferenceCounts(secondary.id, songs)
      setPreview(buildSongMergeImpactPreview({ primary, secondary, counts }))
    } finally {
      setPreviewLoading(false)
    }
  }

  const handleConsolidateAsVersion = async () => {
    if (!preview) return
    if (!confirmChecked || confirmPhrase.trim().toUpperCase() !== 'MERGE') {
      onToast('Confirm checkbox and type MERGE before consolidating into a musical version.')
      return
    }
    setExecuting(true)
    try {
      const res = await adminConsolidateSongAsVersion({
        canonicalSongId: preview.primary.id,
        variantSongId: preview.secondary.id,
        versionLabel: consolidateLabel,
        reason: mergeReason || 'Consolidated separate key/BPM record as musical version',
      })
      if (res.error) {
        onToast(res.error)
      } else {
        onToast(
          `Consolidated "${preview.secondary.title}" (${consolidateLabel}) into canonical "${preview.primary.title}".`
        )
        setPreview(null)
        await Promise.all([onMergedOrRestored(), loadHistory()])
      }
    } finally {
      setExecuting(false)
    }
  }

  const handleExecuteMerge = async () => {
    if (!preview) return
    if (!confirmChecked || confirmPhrase.trim().toUpperCase() !== 'MERGE') {
      onToast('Confirm checkbox and type MERGE before merging duplicate songs.')
      return
    }
    setExecuting(true)
    try {
      const res = await adminMergeDuplicateSongs({
        primarySongId: preview.primary.id,
        secondarySongId: preview.secondary.id,
        reason: mergeReason,
      })
      if (res.error) {
        onToast(res.error)
      } else {
        onToast(`Merged "${preview.secondary.title}" safely into canonical "${preview.primary.title}".`)
        setPreview(null)
        await Promise.all([onMergedOrRestored(), loadHistory()])
      }
    } finally {
      setExecuting(false)
    }
  }

  const handleRestore = async (mergeId: string) => {
    setRestoringId(mergeId)
    try {
      const res = await adminRestoreMergedSong(mergeId)
      if (res.error) {
        onToast(res.error)
      } else {
        onToast('Merged duplicate restored cleanly to previous status and references.')
        await Promise.all([onMergedOrRestored(), loadHistory()])
      }
    } finally {
      setRestoringId(null)
    }
  }

  return (
    <div className="lc-card p-5 space-y-5 border-amber-500/40 bg-amber-500/5 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-base flex items-center gap-2 text-amber-200">
            <FileDiff className="h-4 w-4" />
            Duplicate Song Detection, Comparison &amp; Safe Merge ({clusters.length} cluster{clusters.length === 1 ? '' : 's'})
          </h3>
          <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5 leading-relaxed">
            Compares normalized titles, languages, artists/bands, lyrics, chords, and creator attribution. Distinct-language translations or different songs are flagged so they are never accidentally merged.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-semibold"
        >
          <X className="h-3.5 w-3.5" /> Close
        </button>
      </div>

      {/* Clusters List */}
      {clusters.length === 0 ? (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>No independent duplicate song clusters detected across the current catalog.</span>
        </div>
      ) : (
        <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
          {clusters.map((cluster) => {
            const suggestedCanonical = cluster.songs[0]
            return (
              <div
                key={cluster.clusterKey}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-amber-200">{cluster.matchReason}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {cluster.clusterKind === 'musical_variation' || cluster.clusterKind === 'arrangement_variation' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 px-2.5 py-0.5 text-[10px] font-bold">
                        Recommended: Consolidate as Musical Version
                      </span>
                    ) : cluster.recommendedAction === 'manual_review_only' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-200 px-2.5 py-0.5 text-[10px] font-bold">
                        <AlertTriangle className="h-3 w-3" /> Uncertain Match — Manual Review Only
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-200 px-2.5 py-0.5 text-[10px] font-bold">
                        Exact Duplicate Candidate
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  {cluster.songs.map((cand, idx) => {
                    const meta = parseSongVariantMeta(cand)
                    return (
                      <div
                        key={cand.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-semibold truncate">
                            {cand.title}{' '}
                            <span className="font-normal text-[var(--lc-text-muted)]">
                              • {cand.artist_name} • {cand.language} • Key {cand.original_key}
                            </span>
                          </p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            Attribution: <strong className="text-[#C4A5FF]">{formatAttribution(cand)}</strong> •{' '}
                            {cand.has_lyrics ? 'Lyrics ✓' : 'No Lyrics'} • {cand.has_chords ? 'Chords ✓' : 'No Chords'} •{' '}
                            {meta.kind === 'original' ? 'Original' : meta.versionLabel}
                          </p>
                        </div>

                        {idx > 0 ? (
                          <button
                            type="button"
                            disabled={previewLoading}
                            onClick={() => void openComparison(suggestedCanonical, cand)}
                            className="rounded-lg border border-[#8B5CF6]/45 bg-[#7041A5]/25 px-3 py-1.5 font-semibold text-white hover:bg-[#7041A5]/45 shrink-0"
                          >
                            {previewLoading ? 'Loading Counts...' : 'Compare & Review Merge'}
                          </button>
                        ) : (
                          <span className="rounded-md bg-emerald-500/20 text-emerald-300 px-2.5 py-1 text-[10px] font-bold">
                            Suggested Canonical
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Side-by-Side Comparison + Canonical Selector + Explicit Merge Confirmation */}
      {preview ? (
        <div className="rounded-2xl border-2 border-[#8B5CF6]/55 bg-[#161322] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="font-bold text-sm text-white flex items-center gap-2">
                <GitMerge className="h-4 w-4 text-[#C4A5FF]" />
                Side-by-Side Comparison &amp; Safe Merge Preview
              </h4>
              <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5">{preview.nonDestructiveNote}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void openComparison(preview.secondary, preview.primary)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-[#C4A5FF]" /> Swap Canonical
              </button>
              <button type="button" onClick={() => setPreview(null)} className="p-1 rounded-lg hover:bg-white/10">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {preview.differentSongWarning ? (
            <div className="rounded-xl border border-rose-500/45 bg-rose-500/15 p-3 text-rose-200 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <strong>Caution — Possible Different Songs / Translations:</strong>{' '}
                {preview.languageMismatchWarning
                  ? `Canonical is ${preview.primary.language} while Duplicate candidate is ${preview.secondary.language}.`
                  : `Artists differ (${preview.primary.artist_name} vs ${preview.secondary.artist_name}).`}{' '}
                Verify lyrics match before merging!
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              { role: 'Keep as Canonical Song', badgeCls: 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10', song: preview.primary },
              { role: 'Duplicate Source (Archive & Re-point Refs)', badgeCls: 'text-amber-200 border-amber-500/35 bg-amber-500/10', song: preview.secondary },
            ].map((side) => (
              <div key={side.role} className={`rounded-xl border p-3.5 space-y-1.5 ${side.badgeCls}`}>
                <p className="text-[10px] font-bold uppercase tracking-wider">{side.role}</p>
                <p className="font-bold text-sm text-white">{side.song.title}</p>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-zinc-300 pt-1">
                  <span>Artist: <strong>{side.song.artist_name}</strong></span>
                  <span>Language: <strong>{side.song.language}</strong></span>
                  <span>Key / BPM: <strong>{side.song.original_key} / {side.song.tempo_bpm || '—'}</strong></span>
                  <span>Category: <strong>{side.song.category_name}</strong></span>
                  <span>Lyrics: <strong>{side.song.has_lyrics ? 'Present' : 'Missing'}</strong></span>
                  <span>Chords: <strong>{side.song.has_chords ? 'Present' : 'Missing'}</strong></span>
                  <span className="col-span-2">Attribution: <strong className="text-[#C4A5FF]">{formatAttribution(side.song)}</strong></span>
                  <span className="col-span-2 truncate">Credits: {side.song.credits || '—'}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Linked Reference Counts from get_song_merge_reference_counts_admin */}
          <div className="space-y-1.5">
            <p className="font-semibold text-[11px] text-[#C4A5FF]">
              Linked References on Duplicate Source to Migrate Automatically:
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">Favourites: <strong>{preview.counts.favourites}</strong></div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">Likes: <strong>{preview.counts.likes}</strong></div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">Votes: <strong>{preview.counts.votes}</strong></div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">Comments: <strong>{preview.counts.comments}</strong></div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">Suggestions: <strong>{preview.counts.suggestions}</strong></div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">Collections: <strong>{preview.counts.collections}</strong></div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">Service Plans: <strong>{preview.counts.servicePlans}</strong></div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">Presentations: <strong>{preview.counts.presentations}</strong></div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">Linked Variants: <strong>{preview.counts.variantChildren}</strong></div>
              <div className="rounded-lg bg-black/35 border border-white/10 p-2">YouTube Links: <strong>{preview.mergedYoutubeCount}</strong></div>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-black/25 p-3 space-y-1 text-[11px] text-zinc-300">
            <p><strong>Attribution Plan:</strong> {preview.attributionSummary}</p>
            <p><strong>Merged Credits:</strong> {preview.mergedCreditsPreview}</p>
            <p>
              <strong>Artwork &amp; Content:</strong>{' '}
              {preview.willAdoptSecondaryArtwork
                ? 'Canonical adopts duplicate artwork cleanly'
                : preview.willKeepPrimaryArtwork
                  ? 'Keeps canonical artwork'
                  : 'No artwork set'}{' '}
              • Lyrics preserved: {preview.preservesLyricsFromBoth ? 'Yes' : 'Metadata only'} • Chords preserved: {preview.preservesChords ? 'Yes' : 'Metadata only'}
            </p>
          </div>

          {/* Explicit Confirmation Gate */}
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                value={mergeReason}
                onChange={(e) => setMergeReason(e.target.value)}
                placeholder="Audit reason (e.g. Same worship song in different Key/BPM)"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs text-white"
              />
              <input
                value={consolidateLabel}
                onChange={(e) => setConsolidateLabel(e.target.value)}
                placeholder="Musical Version label (e.g. Key D · 68 BPM)"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs text-white"
              />
            </div>
            <label className="flex items-start gap-2 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="accent-[#8B5CF6] mt-0.5"
              />
              <span>
                I have compared both songs side-by-side and confirm I want to consolidate/merge <strong>{preview.secondary.title}</strong> into canonical <strong>{preview.primary.title}</strong> (recoverable from Merge History).
              </span>
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                value={confirmPhrase}
                onChange={(e) => setConfirmPhrase(e.target.value)}
                placeholder='Type "MERGE" to unlock'
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs font-mono uppercase w-48 text-white"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={executing || !confirmChecked || confirmPhrase.trim().toUpperCase() !== 'MERGE'}
                  onClick={() => void handleConsolidateAsVersion()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 font-semibold disabled:opacity-45"
                >
                  {executing ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitMerge className="h-4 w-4" />}
                  Consolidate as Musical Version
                </button>
                <button
                  type="button"
                  disabled={executing || !confirmChecked || confirmPhrase.trim().toUpperCase() !== 'MERGE'}
                  onClick={() => void handleExecuteMerge()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-45"
                >
                  {executing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                  {executing ? 'Merging Atomically...' : 'Execute Recoverable Merge'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Merge History & Recoverability */}
      <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-bold text-xs flex items-center gap-1.5">
            <History className="h-3.5 w-3.5 text-[#C4A5FF]" />
            Duplicate Merge Audit History &amp; Recovery ({history.length})
          </h4>
          {!historyReady ? (
            <span className="text-[10px] text-amber-300">Requires Migration 027 in Supabase SQL Editor</span>
          ) : null}
        </div>
        {history.length === 0 ? (
          <p className="text-[11px] text-[var(--lc-text-muted)]">No executed song merges recorded yet.</p>
        ) : (
          <div className="space-y-2 max-h-52 overflow-y-auto">
            {history.map((h) => (
              <div
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[var(--lc-surface)] px-3 py-2 text-[11px]"
              >
                <div className="min-w-0">
                  <p className="font-semibold truncate">
                    Merged &ldquo;{h.merged_song_title}&rdquo; → &ldquo;{h.canonical_song_title}&rdquo;
                  </p>
                  <p className="text-[var(--lc-text-muted)]">
                    {new Date(h.created_at).toLocaleString()} {h.merge_reason ? `• ${h.merge_reason}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      h.merge_status === 'reverted'
                        ? 'bg-sky-500/15 text-sky-300'
                        : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    {h.merge_status}
                  </span>
                  {h.merge_status === 'merged' ? (
                    <button
                      type="button"
                      disabled={restoringId === h.id}
                      onClick={() => void handleRestore(h.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200 px-2.5 py-1 font-semibold"
                    >
                      <RotateCcw className="h-3 w-3" />
                      {restoringId === h.id ? 'Restoring...' : 'Restore Merge'}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
