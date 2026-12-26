import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Loader2,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  fetchPublicPrayerAudio,
  type PublicPrayerAudioTrack,
} from '../../services/prayerAudioStore'

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return '0:00'
  const total = Math.floor(secs)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function PrayerAudioPlayer({
  prayerId,
  prayerSlug,
  defaultLanguage = 'English',
}: {
  prayerId: string
  prayerSlug?: string
  defaultLanguage?: string
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [tracks, setTracks] = useState<PublicPrayerAudioTrack[]>([])
  const [loadingTracks, setLoadingTracks] = useState(true)
  const [selectedLang, setSelectedLang] = useState(defaultLanguage)
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)

  useEffect(() => {
    let active = true
    setLoadingTracks(true)
    setStatus('idle')
    setCurrentTime(0)
    setErrorMsg(null)

    void Promise.all([
      fetchPublicPrayerAudio(prayerId),
      prayerSlug && prayerSlug !== prayerId ? fetchPublicPrayerAudio(prayerSlug) : Promise.resolve([]),
    ])
      .then(([byId, bySlug]) => {
        if (!active) return
        const mergedMap = new Map<string, PublicPrayerAudioTrack>()
        for (const t of [...byId, ...bySlug]) {
          mergedMap.set(`${t.language.toLowerCase()}`, t)
        }
        const list = Array.from(mergedMap.values())
        setTracks(list)
        if (list.length > 0) {
          const langMatch = list.find((t) => t.language.toLowerCase() === defaultLanguage.toLowerCase())
          const chosen = langMatch || list[0]
          setSelectedLang(chosen.language)
          if (chosen.duration_seconds > 0) setDuration(chosen.duration_seconds)
        }
      })
      .finally(() => {
        if (active) setLoadingTracks(false)
      })

    return () => {
      active = false
    }
  }, [prayerId, prayerSlug, defaultLanguage])

  const activeTrack = useMemo(() => {
    if (tracks.length === 0) return null
    return (
      tracks.find((t) => t.language.toLowerCase() === selectedLang.toLowerCase()) ||
      tracks[0]
    )
  }, [tracks, selectedLang])

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.pause()
    el.currentTime = 0
    el.playbackRate = rate
    setStatus('idle')
    setCurrentTime(0)
    setDuration(activeTrack?.duration_seconds || 0)
    setErrorMsg(null)
  }, [activeTrack?.audio_url])

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = rate
    }
  }, [rate])

  const handlePlayOrResume = async () => {
    const el = audioRef.current
    if (!el || !activeTrack) return
    setErrorMsg(null)
    if (el.readyState < 2) setStatus('loading')
    try {
      await el.play()
      setStatus('playing')
    } catch {
      setStatus('error')
      setErrorMsg('Unable to play this audio recording right now. Check connection and try again.')
    }
  }

  const handlePause = () => {
    const el = audioRef.current
    if (!el) return
    el.pause()
    setStatus('paused')
  }

  const handleStop = () => {
    const el = audioRef.current
    if (!el) return
    el.pause()
    el.currentTime = 0
    setCurrentTime(0)
    setStatus('idle')
  }

  if (loadingTracks) {
    return (
      <div className="rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-surface-soft)] p-4 text-xs text-[var(--lc-text-muted)] flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-[#C4A5FF]" />
        <span>Checking prayer audio recording...</span>
      </div>
    )
  }

  if (!activeTrack) {
    return (
      <div className="rounded-2xl border border-dashed border-[#8B5CF6]/35 bg-[#161224]/70 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-[#7041A5]/20 border border-[#8B5CF6]/35 flex items-center justify-center text-[#C4A5FF] shrink-0">
            <VolumeX className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-white">Audio coming soon.</p>
            <p className="text-xs text-[var(--lc-text-muted)]">
              A studio prayer recording has not been published for this prayer yet. You can read and meditate on the text below.
            </p>
          </div>
        </div>
      </div>
    )
  }

  const maxSec = Math.max(duration || activeTrack.duration_seconds || 0, currentTime, 1)

  return (
    <div className="rounded-2xl border border-[#8B5CF6]/40 bg-gradient-to-br from-[#171225] to-[#121118] p-4 sm:p-5 text-white space-y-4">
      <audio
        ref={audioRef}
        preload="metadata"
        src={activeTrack.audio_url}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDuration(d)
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onWaiting={() => setStatus((cur) => (cur === 'playing' ? 'loading' : cur))}
        onPlaying={() => setStatus('playing')}
        onEnded={() => {
          setStatus('idle')
          setCurrentTime(0)
        }}
        onError={() => {
          setStatus('error')
          setErrorMsg('Audio stream failed to load. Please retry in a moment.')
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded-xl bg-[#7041A5]/35 border border-[#8B5CF6]/50 flex items-center justify-center text-[#C4A5FF] shrink-0">
            <Volume2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-bold truncate flex items-center gap-1.5">
              <Music2 className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              {activeTrack.title || 'Recorded Prayer Audio'}
            </p>
            <p className="text-[11px] text-zinc-400 truncate">
              {activeTrack.language}
              {activeTrack.speaker_label ? ` • Narrated by ${activeTrack.speaker_label}` : ''}
              {' • '}Duration {formatTime(duration || activeTrack.duration_seconds)}
            </p>
          </div>
        </div>

        {/* Language Selector when multiple recorded languages exist */}
        {tracks.length > 1 ? (
          <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
            <span>Audio Language:</span>
            <select
              aria-label="Select prayer audio language"
              value={activeTrack.language}
              onChange={(e) => setSelectedLang(e.target.value)}
              className="rounded-lg border border-white/15 bg-[#121118] px-2.5 py-1 text-white font-semibold"
            >
              {tracks.map((t) => (
                <option key={t.id} value={t.language}>
                  {t.language}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="rounded-full border border-[#8B5CF6]/40 bg-[#7041A5]/25 px-2.5 py-1 text-[10px] font-semibold text-[#E2D4FF]">
            {activeTrack.language} Recording
          </span>
        )}
      </div>

      {/* Controls & Seek Bar */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {status === 'playing' ? (
            <button
              type="button"
              onClick={handlePause}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] px-4 py-2 text-xs font-semibold shadow-lg hover:brightness-110"
            >
              <Pause className="h-3.5 w-3.5" /> Pause
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handlePlayOrResume()}
              disabled={status === 'loading'}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] px-4 py-2 text-xs font-semibold shadow-lg hover:brightness-110 disabled:opacity-60"
            >
              {status === 'loading' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {status === 'paused' ? 'Resume' : status === 'loading' ? 'Loading...' : 'Play Audio'}
            </button>
          )}

          <button
            type="button"
            onClick={handleStop}
            aria-label="Stop prayer audio"
            title="Stop and reset"
            className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-black/30 hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
          >
            {status === 'idle' ? <RotateCcw className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
            Stop
          </button>

          <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
            <span>Speed</span>
            <select
              aria-label="Playback speed"
              value={rate}
              onChange={(e) => setRate(Number(e.target.value))}
              className="rounded-lg border border-white/15 bg-[#121118] px-2 py-1 text-white"
            >
              <option value={0.75}>0.75x</option>
              <option value={0.9}>0.90x</option>
              <option value={1}>1.00x</option>
              <option value={1.15}>1.15x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.50x</option>
            </select>
          </label>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-zinc-300">
          <span className="font-mono w-10 text-right">{formatTime(currentTime)}</span>
          <input
            type="range"
            aria-label="Seek prayer audio"
            min={0}
            max={maxSec}
            step={0.5}
            value={Math.min(currentTime, maxSec)}
            onChange={(e) => {
              const nextSec = Number(e.target.value)
              setCurrentTime(nextSec)
              if (audioRef.current) audioRef.current.currentTime = nextSec
            }}
            className="flex-1 accent-[#8B5CF6] h-2 cursor-pointer"
          />
          <span className="font-mono w-10">{formatTime(duration || activeTrack.duration_seconds)}</span>
        </div>
      </div>

      {errorMsg ? (
        <div className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-[11px] text-red-200 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => void handlePlayOrResume()} className="underline font-semibold shrink-0">
            Retry
          </button>
        </div>
      ) : null}
    </div>
  )
}
