import { useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, Guitar, Music2, Presentation, User } from 'lucide-react'
import type { PublicCreatorProfile, Song } from '../../types/database'
import { parseSongVariantMeta } from '../../lib/songVariants'
import { cn } from '../../lib/utils'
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
}: {
  song: Song
  index?: number
  creator?: PublicCreatorProfile
}) {
  const gradient = THUMB_GRADIENTS[index % THUMB_GRADIENTS.length]
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null)
  const hasValidCover = Boolean(song.cover_url && failedCoverUrl !== song.cover_url)
  const variantMeta = parseSongVariantMeta(song)

  return (
    <article className="lc-card lc-hover-card group overflow-hidden flex flex-col">
      <Link to={`/songs/${song.slug || song.id}`} className="block relative aspect-[16/9] w-full overflow-hidden">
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
        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
          <span className="rounded-lg bg-black/55 backdrop-blur-md px-2 py-0.5 text-[11px] font-medium text-white">
            {song.language}
          </span>
          {song.original_key ? (
            <span className="rounded-lg bg-[#7041A5]/85 backdrop-blur-md px-2 py-0.5 text-[11px] font-semibold text-white">
              Key {song.original_key}
            </span>
          ) : null}
        </div>
        {song.tempo_bpm ? (
          <span className="absolute bottom-2.5 right-2.5 rounded-lg bg-black/55 backdrop-blur-md px-2 py-0.5 text-[10px] font-medium text-[#C4A5FF]">
            {song.tempo_bpm} BPM
          </span>
        ) : null}
      </Link>

      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-[#8B5CF6] uppercase tracking-wide truncate">
              {song.category_name}
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              <HoverPopup
                title={song.title}
                subtitle={`${song.artist_name}${song.bible_references ? ` • ${song.bible_references}` : ''}`}
                details={[
                  `Key ${song.original_key || 'C'}`,
                  song.tempo_bpm ? `${song.tempo_bpm} BPM` : 'Free tempo',
                  song.time_signature || '4/4',
                  song.has_chords ? 'Chords included' : 'Lyrics ready',
                ]}
                align="right"
              >
                <span className="cursor-help rounded bg-[#7041A5]/15 border border-[#8B5CF6]/30 px-1.5 py-0.5 text-[10px] font-semibold text-[#C4A5FF]">
                  Quick Info
                </span>
              </HoverPopup>
              {variantMeta.reviewStatus === 'pending_review' ? (
                <span className="shrink-0 rounded-md bg-amber-500/20 text-amber-300 px-1.5 py-0.5 text-[10px] font-semibold">
                  In Review
                </span>
              ) : variantMeta.reviewStatus === 'private' ? (
                <span className="shrink-0 rounded-md bg-slate-500/20 text-slate-300 px-1.5 py-0.5 text-[10px] font-semibold">
                  My Library
                </span>
              ) : variantMeta.kind === 'variant' ? (
                <span className="shrink-0 rounded-md bg-[#7041A5]/20 text-[#C4A5FF] px-1.5 py-0.5 text-[10px] font-semibold">
                  {variantMeta.versionLabel || 'Variant'}
                </span>
              ) : variantMeta.kind === 'remix' ? (
                <span className="shrink-0 rounded-md bg-sky-500/20 text-sky-300 px-1.5 py-0.5 text-[10px] font-semibold">
                  Remix
                </span>
              ) : null}
            </div>
          </div>
          <h3 className="font-semibold text-base leading-snug">
            <Link
              to={`/songs/${song.slug || song.id}`}
              className="hover:text-[#C4A5FF] transition-colors line-clamp-1"
            >
              {song.title}
            </Link>
          </h3>
          <p className="text-xs text-[var(--lc-text-muted)] truncate">
            {song.artist_name}
            {song.worship_band && song.worship_band !== song.artist_name ? ` • ${song.worship_band}` : ''}
          </p>
        </div>

        {/* Availability Indicators */}
        <div className="pt-2 border-t border-[var(--lc-border)] flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              title={song.has_lyrics ? 'Lyrics available' : 'Add lyrics'}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium',
                song.has_lyrics
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-white/5 text-[var(--lc-text-muted)] opacity-65'
              )}
            >
              <FileText className="h-3 w-3" />
              Lyrics
            </span>
            <span
              title={song.has_chords ? 'Chords available' : 'No chords yet'}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium',
                song.has_chords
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
            {song.tempo_bpm ? (
              <span>• {song.tempo_bpm} BPM</span>
            ) : null}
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
          ) : null}
        </div>
      </div>
    </article>
  )
}
