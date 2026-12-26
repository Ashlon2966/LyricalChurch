import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, Guitar, Music2, Presentation, SlidersHorizontal, User } from 'lucide-react'
import type { SongMusicalVersion } from '../../lib/songCanonical'
import { parseSongVariantMeta } from '../../lib/songVariants'
import { cn } from '../../lib/utils'
import type { PublicCreatorProfile, Song } from '../../types/database'
import { HoverPopup } from '../ui/HoverPopup'

const THUMB_GRADIENTS = [
  'from-[#7041A5]/80 via-[#3B1D63] to-[#191920]',
  'from-[#8B5CF6]/75 via-[#432475] to-[#191920]',
  'from-[#5B21B6]/80 via-[#2B194D] to-[#191920]',
  'from-[#6D28D9]/75 via-[#311A5A] to-[#191920]',
]

export function SongCard({
  song,
  index = 0,
  creator,
  versions,
  initialVersionId,
  canonicalSlug,
}: {
  song: Song
  index?: number
  creator?: PublicCreatorProfile
  versions?: SongMusicalVersion[]
  initialVersionId?: string | null
  canonicalSlug?: string
}) {
  const gradient = THUMB_GRADIENTS[index % THUMB_GRADIENTS.length]
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null)
  const hasValidCover = Boolean(song.cover_url && failedCoverUrl !== song.cover_url)
  const variantMeta = parseSongVariantMeta(song)
  const versionList = versions && versions.length > 0 ? versions : []
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    initialVersionId ??
      versionList.find((v) => v.isUserPreferred)?.id ??
      versionList.find((v) => v.isDefault)?.id ??
      versionList[0]?.id ??
      null
  )

  useEffect(() => {
    if (initialVersionId) {
      setSelectedVersionId(initialVersionId)
    }
  }, [initialVersionId])

  const activeVersion =
    versionList.find((v) => v.id === selectedVersionId) ??
    versionList.find((v) => v.isDefault) ??
    versionList[0] ??
    null

  const displayedKey = activeVersion?.musicalKey || song.original_key || 'C'
  const displayedBpm = activeVersion?.tempoBpm ?? song.tempo_bpm
  const displayedLanguage = activeVersion?.language || song.language
  const displayedTimeSig = activeVersion?.timeSignature || song.time_signature || '4/4'
  const targetSlug = canonicalSlug || song.slug || song.id
  const targetHref =
    activeVersion && versionList.length > 1
      ? `/songs/${targetSlug}?version=${encodeURIComponent(activeVersion.id)}`
      : `/songs/${targetSlug}`

  return (
    <article className="lc-card lc-hover-card group overflow-hidden flex flex-col">
      <Link to={targetHref} className="block relative aspect-[16/9] w-full overflow-hidden">
        {hasValidCover ? (
          <img
            key={song.cover_url}
            src={song.cover_url}
            alt={song.title}
            loading="lazy"
            onError={() => setFailedCoverUrl(song.cover_url || null)}
            className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className={cn('h-full w-full bg-gradient-to-br flex items-center justify-center relative', gradient)}>
            <Music2 className="h-9 w-9 text-[#C4A5FF]/70 group-hover:scale-110 transition-transform" />
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(196,165,255,0.22),transparent_60%)]" />
          </div>
        )}
        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 flex-wrap pr-2">
          <span className="rounded-lg bg-black/55 backdrop-blur-md px-2 py-0.5 text-[11px] font-medium text-white">
            {displayedLanguage}
          </span>
          {displayedKey ? (
            <span className="rounded-lg bg-[#7041A5]/85 backdrop-blur-md px-2 py-0.5 text-[11px] font-semibold text-white">
              Key {displayedKey}
            </span>
          ) : null}
          {versionList.length > 1 ? (
            <span className="rounded-lg bg-black/65 border border-[#C4A5FF]/40 backdrop-blur-md px-2 py-0.5 text-[10px] font-semibold text-[#DEC9FF]">
              {versionList.length} Versions
            </span>
          ) : null}
        </div>
        {displayedBpm ? (
          <span className="absolute bottom-2.5 right-2.5 rounded-lg bg-black/55 backdrop-blur-md px-2 py-0.5 text-[10px] font-medium text-[#C4A5FF]">
            {displayedBpm} BPM
          </span>
        ) : null}
      </Link>

      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-[#8B5CF6] uppercase tracking-wide truncate">
              {song.category_name}
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              <HoverPopup
                title={song.title}
                subtitle={`${song.artist_name}${song.bible_references ? ` • ${song.bible_references}` : ''}`}
                details={[
                  `Key ${displayedKey}`,
                  displayedBpm ? `${displayedBpm} BPM` : 'Free tempo',
                  displayedTimeSig,
                  song.has_chords ? 'Chords included' : 'Lyrics ready',
                ]}
                interactiveContent={
                  versionList.length > 1 ? (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-semibold text-zinc-300 flex items-center gap-1">
                        <SlidersHorizontal className="h-3 w-3 text-[#C4A5FF]" />
                        Select Musical Version ({versionList.length})
                      </p>
                      <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
                        {versionList.map((ver) => {
                          const isSel = activeVersion?.id === ver.id
                          return (
                            <button
                              key={ver.id}
                              type="button"
                              onClick={() => setSelectedVersionId(ver.id)}
                              className={cn(
                                'rounded-md px-2 py-1 text-[10px] font-semibold border transition text-left',
                                isSel
                                  ? 'bg-[#7041A5] border-[#C4A5FF] text-white'
                                  : 'bg-black/35 border-white/15 text-zinc-200 hover:border-[#8B5CF6]'
                              )}
                            >
                              Key {ver.musicalKey}
                              {ver.tempoBpm ? ` · ${ver.tempoBpm} BPM` : ''}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : undefined
                }
                align="right"
              >
                <button
                  type="button"
                  className="cursor-pointer rounded bg-[#7041A5]/15 border border-[#8B5CF6]/30 px-1.5 py-0.5 text-[10px] font-semibold text-[#C4A5FF] hover:bg-[#7041A5]/30 transition"
                >
                  {versionList.length > 1 ? 'Versions' : 'Quick Info'}
                </button>
              </HoverPopup>
              {variantMeta.reviewStatus === 'pending_review' ? (
                <span className="shrink-0 rounded-md bg-amber-500/20 text-amber-300 px-1.5 py-0.5 text-[10px] font-semibold">
                  In Review
                </span>
              ) : variantMeta.reviewStatus === 'private' ? (
                <span className="shrink-0 rounded-md bg-slate-500/20 text-slate-300 px-1.5 py-0.5 text-[10px] font-semibold">
                  My Library
                </span>
              ) : variantMeta.kind === 'remix' ? (
                <span className="shrink-0 rounded-md bg-sky-500/20 text-sky-300 px-1.5 py-0.5 text-[10px] font-semibold">
                  Remix
                </span>
              ) : null}
            </div>
          </div>
          <h3 className="font-semibold text-base leading-snug">
            <Link to={targetHref} className="hover:text-[#C4A5FF] transition-colors line-clamp-1">
              {song.title}
            </Link>
          </h3>
          <p className="text-xs text-[var(--lc-text-muted)] truncate">
            {song.artist_name}
            {song.worship_band && song.worship_band !== song.artist_name ? ` • ${song.worship_band}` : ''}
          </p>

          {versionList.length > 1 ? (
            <div className="pt-1 flex items-center gap-1 flex-wrap" aria-label={`Musical versions for ${song.title}`}>
              {versionList.slice(0, 4).map((ver) => {
                const isSel = activeVersion?.id === ver.id
                return (
                  <button
                    key={ver.id}
                    type="button"
                    aria-pressed={isSel}
                    onClick={() => setSelectedVersionId(ver.id)}
                    className={cn(
                      'rounded-md px-1.5 py-0.5 text-[10px] font-semibold border transition',
                      isSel
                        ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                        : 'border-[var(--lc-border)] bg-[var(--lc-bg)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6]/60'
                    )}
                  >
                    {ver.musicalKey}
                    {ver.tempoBpm ? `·${ver.tempoBpm}` : ''}
                  </button>
                )
              })}
              {versionList.length > 4 ? (
                <Link to={targetHref} className="text-[10px] text-[#C4A5FF] hover:underline px-1">
                  +{versionList.length - 4}
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Availability Indicators */}
        <div className="pt-2 border-t border-[var(--lc-border)] flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              title={activeVersion?.hasLyrics ?? song.has_lyrics ? 'Lyrics available' : 'Add lyrics'}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium',
                activeVersion?.hasLyrics ?? song.has_lyrics
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-white/5 text-[var(--lc-text-muted)] opacity-65'
              )}
            >
              <FileText className="h-3 w-3" />
              Lyrics
            </span>
            <span
              title={activeVersion?.hasChords ?? song.has_chords ? 'Chords available' : 'No chords yet'}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium',
                activeVersion?.hasChords ?? song.has_chords
                  ? 'bg-[#8B5CF6]/20 text-[#C4A5FF]'
                  : 'bg-white/5 text-[var(--lc-text-muted)] opacity-65'
              )}
            >
              <Guitar className="h-3 w-3" />
              Chords
            </span>
            <span
              title={song.has_presentation ? 'Presentation ready' : 'Design in Studio'}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium',
                song.has_presentation
                  ? 'bg-sky-500/15 text-sky-300'
                  : 'bg-white/5 text-[var(--lc-text-muted)] opacity-65'
              )}
            >
              <Presentation className="h-3 w-3" />
              Slides
            </span>
            {displayedBpm ? <span>• {displayedBpm} BPM</span> : null}
          </div>
          {creator?.username ? (
            <Link
              to={`/creator/${creator.username}`}
              className="inline-flex items-center gap-1 text-[11px] text-[#C4A5FF] hover:underline truncate max-w-[130px]"
              title={`View @${creator.username}`}
            >
              <User className="h-3 w-3 shrink-0" />
              <span className="truncate">{creator.display_name || creator.username}</span>
            </Link>
          ) : song.created_by === null ? (
            <Link
              to="/creator/ashlon-braganca"
              className="inline-flex items-center gap-1 text-[11px] text-[#C4A5FF] hover:underline truncate max-w-[135px]"
              title="Owner-stewarded song (@ashlon-braganca)"
            >
              <User className="h-3 w-3 shrink-0" />
              <span className="truncate">@ashlon-braganca</span>
            </Link>
          ) : null}
        </div>
      </div>
    </article>
  )
}
