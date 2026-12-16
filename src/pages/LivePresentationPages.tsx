import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  EyeOff,
  Maximize2,
  Monitor,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react'
import { SlideStageCanvas } from '../components/studio/SlideStageCanvas'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { fetchDeckById } from '../services/studioStore'
import type { PresentationDeck } from '../types/studio'

function formatTimer(seconds: number) {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function LivePresenterPage() {
  const { id } = useParams<{ id: string }>()
  const { user, loading: authLoading } = useAuth()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()

  const [deck, setDeck] = useState<PresentationDeck | null>(null)
  const [deckResolved, setDeckResolved] = useState(false)
  const [slideIdx, setSlideIdx] = useState(() => Number(searchParams.get('slide') || 0))
  const [blackout, setBlackout] = useState(false)
  const [autoPlay, setAutoPlay] = useState(false)
  const [countdownSec, setCountdownSec] = useState(0)
  const [countdownRunning, setCountdownRunning] = useState(false)
  const [stageWidth, setStageWidth] = useState(() =>
    typeof window !== 'undefined' ? Math.min(window.innerWidth - 32, 1280) : 960
  )
  const touchStartX = useRef<number | null>(null)

  useEffect(() => {
    if (!id || authLoading) return
    let active = true
    setDeckResolved(false)
    fetchDeckById(id, user?.id)
      .then((d) => {
        if (!active) return
        setDeck(d)
        setDeckResolved(true)
      })
      .catch(() => {
        if (active) setDeckResolved(true)
      })
    return () => {
      active = false
    }
  }, [id, user?.id, authLoading])

  useEffect(() => {
    const onResize = () => setStageWidth(Math.min(window.innerWidth - 24, 1440))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // BroadcastChannel + Supabase Realtime state sync
  useEffect(() => {
    if (!id) return
    const bc = new BroadcastChannel(`lc-live:${id}`)
    bc.postMessage({ type: 'state', slideIdx, blackout, countdownSec, countdownRunning })
    bc.onmessage = (e) => {
      if (e.data?.type === 'cmd') {
        if (typeof e.data.slideIdx === 'number') setSlideIdx(e.data.slideIdx)
        if (typeof e.data.blackout === 'boolean') setBlackout(e.data.blackout)
        if (typeof e.data.countdownSec === 'number') setCountdownSec(e.data.countdownSec)
        if (typeof e.data.countdownRunning === 'boolean') setCountdownRunning(e.data.countdownRunning)
      }
    }

    let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null
    if (supabase) {
      channel = supabase
        .channel(`live:${id}`)
        .on('broadcast', { event: 'remote_cmd' }, ({ payload }) => {
          if (!payload) return
          if (typeof payload.slideIdx === 'number') setSlideIdx(payload.slideIdx)
          if (typeof payload.blackout === 'boolean') setBlackout(payload.blackout)
          if (typeof payload.countdownSec === 'number') setCountdownSec(payload.countdownSec)
          if (typeof payload.countdownRunning === 'boolean') setCountdownRunning(payload.countdownRunning)
        })
        .subscribe()
    }

    return () => {
      bc.close()
      if (channel && supabase) void supabase.removeChannel(channel)
    }
  }, [id, slideIdx, blackout, countdownSec, countdownRunning])

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!deck) return
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault()
        setSlideIdx((i) => Math.min(deck.slides.length - 1, i + 1))
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setSlideIdx((i) => Math.max(0, i - 1))
      } else if (e.key.toLowerCase() === 'b') {
        setBlackout((b) => !b)
      } else if (e.key.toLowerCase() === 'c') {
        setBlackout(false)
      } else if (e.key === 'Escape') {
        navigate(`/studio?deck=${deck.id}`)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deck, navigate])

  // Auto-play slides
  useEffect(() => {
    if (!autoPlay || !deck) return
    const timer = setInterval(() => {
      setSlideIdx((i) => (i + 1 < deck.slides.length ? i + 1 : 0))
    }, (deck.slides[slideIdx]?.durationSeconds || 6) * 1000)
    return () => clearInterval(timer)
  }, [autoPlay, deck, slideIdx])

  // Countdown timer tick
  useEffect(() => {
    if (!countdownRunning || countdownSec <= 0) return
    const t = setInterval(() => {
      setCountdownSec((s) => {
        if (s <= 1) {
          setCountdownRunning(false)
          return 0
        }
        return s - 1
      })
    }, 1000)
    return () => clearInterval(t)
  }, [countdownRunning, countdownSec])

  if (authLoading || !deckResolved) return <LoadingState label="Preparing live presentation..." />
  if (!deck) {
    return (
      <div className="min-h-screen bg-[#101014] flex items-center justify-center p-6">
        <EmptyState
          title="Presentation unavailable or private"
          description={
            user
              ? 'This presentation could not be found or you do not have permission to view it.'
              : 'Sign in with an authorised account or use a public presentation link.'
          }
          action={
            <div className="flex items-center gap-2">
              {!user ? (
                <button
                  type="button"
                  onClick={() => navigate(`/auth?redirect=${encodeURIComponent(`/present/${id || ''}`)}`)}
                  className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
                >
                  Sign In
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => navigate('/')}
                className="rounded-xl border border-white/20 text-white px-4 py-2 text-xs font-semibold"
              >
                Home
              </button>
            </div>
          }
        />
      </div>
    )
  }
  const slide = deck.slides[slideIdx] ?? deck.slides[0]

  return (
    <div
      className="fixed inset-0 z-50 bg-black flex flex-col items-center justify-center overflow-hidden"
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0].clientX
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null) return
        const dx = e.changedTouches[0].clientX - touchStartX.current
        if (dx < -50) setSlideIdx((i) => Math.min(deck.slides.length - 1, i + 1))
        else if (dx > 50) setSlideIdx((i) => Math.max(0, i - 1))
        touchStartX.current = null
      }}
    >
      {blackout ? (
        <div className="text-zinc-700 text-xs uppercase tracking-widest select-none">
          Blackout Active (Press B or C to resume)
        </div>
      ) : (
        <div className="relative">
          <SlideStageCanvas deck={deck} slide={slide} editable={false} maxWidth={stageWidth} />
          {countdownSec > 0 ? (
            <div className="absolute top-4 right-4 rounded-xl bg-black/75 border border-[#8B5CF6]/50 px-4 py-2 text-2xl font-mono font-bold text-[#C4A5FF]">
              {formatTimer(countdownSec)}
            </div>
          ) : null}
        </div>
      )}

      {/* Subtle Floating Control Bar */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 rounded-2xl bg-[#191920]/90 backdrop-blur-xl border border-white/15 px-3 py-2 flex items-center gap-2 text-xs text-white shadow-2xl">
        <button
          type="button"
          onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
          disabled={slideIdx === 0}
          className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-35"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="font-mono text-[11px] px-1">
          {slideIdx + 1} / {deck.slides.length}
        </span>
        <button
          type="button"
          onClick={() => setSlideIdx((i) => Math.min(deck.slides.length - 1, i + 1))}
          disabled={slideIdx === deck.slides.length - 1}
          className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-35"
        >
          <ChevronRight className="h-4 w-4" />
        </button>

        <div className="h-4 w-px bg-white/15 mx-1" />

        <button
          type="button"
          onClick={() => setBlackout((b) => !b)}
          className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 ${
            blackout ? 'bg-red-500/30 text-red-200' : 'hover:bg-white/10'
          }`}
        >
          <EyeOff className="h-3.5 w-3.5" />
          Blackout
        </button>

        <button
          type="button"
          onClick={() => setAutoPlay((a) => !a)}
          className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 ${
            autoPlay ? 'bg-[#7041A5]' : 'hover:bg-white/10'
          }`}
        >
          {autoPlay ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          Auto
        </button>

        <button
          type="button"
          onClick={() => {
            setCountdownSec(300)
            setCountdownRunning(true)
          }}
          className="px-2.5 py-1 rounded-lg hover:bg-white/10 inline-flex items-center gap-1"
          title="Start 5:00 service countdown"
        >
          <Clock className="h-3.5 w-3.5" /> 5m
        </button>

        <button
          type="button"
          onClick={() => document.documentElement.requestFullscreen?.()}
          className="p-1.5 rounded-lg hover:bg-white/10"
          title="Browser Fullscreen"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => navigate(`/studio?deck=${deck.id}`)}
          className="p-1.5 rounded-lg hover:bg-red-500/20 text-red-300"
          title="Exit Live Mode (Esc)"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}

export function StageDisplayPage() {
  const { id } = useParams<{ id: string }>()
  const { user, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const [deck, setDeck] = useState<PresentationDeck | null>(null)
  const [deckResolved, setDeckResolved] = useState(false)
  const [slideIdx, setSlideIdx] = useState(0)
  const [blackout, setBlackout] = useState(false)
  const [countdownSec, setCountdownSec] = useState(0)
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString())

  useEffect(() => {
    const t = setInterval(() => setClock(new Date().toLocaleTimeString()), 1000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (!id || authLoading) return
    setDeckResolved(false)
    fetchDeckById(id, user?.id)
      .then((d) => {
        setDeck(d)
        setDeckResolved(true)
      })
      .catch(() => setDeckResolved(true))
    const bc = new BroadcastChannel(`lc-live:${id}`)
    bc.onmessage = (e) => {
      if (e.data?.type === 'state' || e.data?.type === 'cmd') {
        if (typeof e.data.slideIdx === 'number') setSlideIdx(e.data.slideIdx)
        if (typeof e.data.blackout === 'boolean') setBlackout(e.data.blackout)
        if (typeof e.data.countdownSec === 'number') setCountdownSec(e.data.countdownSec)
      }
    }
    return () => bc.close()
  }, [id, user?.id, authLoading])

  const sendCmd = (patch: Record<string, unknown>) => {
    if (!id) return
    const bc = new BroadcastChannel(`lc-live:${id}`)
    bc.postMessage({ type: 'cmd', ...patch })
    bc.close()
    if (typeof patch.slideIdx === 'number') setSlideIdx(patch.slideIdx)
    if (typeof patch.blackout === 'boolean') setBlackout(patch.blackout)
  }

  if (authLoading || !deckResolved) return <LoadingState label="Loading Stage Display..." />
  if (!deck) {
    return (
      <div className="min-h-screen bg-[#0B0B0F] flex items-center justify-center p-6">
        <EmptyState
          title="Stage Display unavailable"
          description={
            user
              ? 'This presentation could not be found or you lack access.'
              : 'Sign in with an authorised account or use a public stage link.'
          }
          action={
            <button
              type="button"
              onClick={() =>
                navigate(user ? '/' : `/auth?redirect=${encodeURIComponent(`/stage/${id || ''}`)}`)
              }
              className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
            >
              {user ? 'Return Home' : 'Sign In'}
            </button>
          }
        />
      </div>
    )
  }
  const current = deck.slides[slideIdx] ?? deck.slides[0]
  const upcoming = deck.slides[slideIdx + 1]

  return (
    <div className="min-h-screen bg-[#0B0B0F] text-white p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div>
          <span className="text-[11px] uppercase tracking-widest text-[#C4A5FF] font-bold inline-flex items-center gap-1.5">
            <Monitor className="h-3.5 w-3.5" /> Worship Leader Stage Display
          </span>
          <h1 className="text-xl font-bold">{deck.title} — {current.label}</h1>
        </div>
        <div className="flex items-center gap-4 font-mono">
          {countdownSec > 0 ? (
            <span className="rounded-xl bg-[#7041A5]/35 border border-[#C4A5FF]/40 px-3 py-1.5 text-lg font-bold text-[#C4A5FF]">
              Timer {formatTimer(countdownSec)}
            </span>
          ) : null}
          <span className="text-lg text-zinc-300">{clock}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>CURRENT SLIDE ({slideIdx + 1}/{deck.slides.length})</span>
            {blackout ? <span className="text-red-400 font-bold">BLACKOUT ON AUDIENCE</span> : null}
          </div>
          <SlideStageCanvas deck={deck} slide={current} editable={false} maxWidth={680} />
        </div>

        <div className="lg:col-span-5 space-y-4">
          <div className="space-y-2">
            <span className="text-xs text-zinc-400">NEXT SLIDE</span>
            {upcoming ? (
              <div className="opacity-85">
                <SlideStageCanvas deck={deck} slide={upcoming} editable={false} maxWidth={420} />
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-white/15 p-8 text-center text-xs text-zinc-500">
                End of Presentation
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-[#191920] border border-white/10 p-4 space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[#C4A5FF]">Presenter Notes</p>
            <p className="text-sm text-zinc-200 whitespace-pre-line">
              {current.speakerNotes || 'No presenter notes attached to this slide.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => sendCmd({ slideIdx: Math.max(0, slideIdx - 1) })}
              className="rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold"
            >
              ← Prev
            </button>
            <button
              type="button"
              onClick={() => sendCmd({ slideIdx: Math.min(deck.slides.length - 1, slideIdx + 1) })}
              className="rounded-xl bg-[#7041A5] px-4 py-2 text-xs font-semibold"
            >
              Next →
            </button>
            <button
              type="button"
              onClick={() => sendCmd({ blackout: !blackout })}
              className="rounded-xl border border-red-500/40 px-4 py-2 text-xs font-semibold text-red-300"
            >
              {blackout ? 'Resume Screen' : 'Blackout'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function RemoteControlPage() {
  const { code } = useParams<{ code: string }>()
  const { user } = useAuth()
  const [searchParams] = useSearchParams()
  const deckId = searchParams.get('deck')

  const [deck, setDeck] = useState<PresentationDeck | null>(null)
  const [slideIdx, setSlideIdx] = useState(0)
  const [blackout, setBlackout] = useState(false)

  useEffect(() => {
    if (deckId) fetchDeckById(deckId, user?.id).then((d) => d && setDeck(d))
  }, [deckId, user?.id])

  const sendRemoteCmd = async (patch: Record<string, unknown>) => {
    if (typeof patch.slideIdx === 'number') setSlideIdx(patch.slideIdx)
    if (typeof patch.blackout === 'boolean') setBlackout(patch.blackout)

    if (deckId) {
      const bc = new BroadcastChannel(`lc-live:${deckId}`)
      bc.postMessage({ type: 'cmd', ...patch })
      bc.close()
      if (supabase) {
        const ch = supabase.channel(`live:${deckId}`)
        await ch.send({ type: 'broadcast', event: 'remote_cmd', payload: patch })
      }
    }
  }

  return (
    <div className="max-w-md mx-auto py-6 space-y-5">
      <div className="lc-card p-6 space-y-4">
        <div className="text-center space-y-1">
          <span className="rounded-lg bg-[#7041A5]/25 text-[#C4A5FF] px-3 py-1 text-xs font-mono font-bold">
            REMOTE CODE: {code}
          </span>
          <h1 className="text-lg font-bold pt-2">{deck?.title || 'Live Remote Controller'}</h1>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => sendRemoteCmd({ slideIdx: Math.max(0, slideIdx - 1) })}
            className="rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] py-6 text-sm font-bold flex flex-col items-center gap-1"
          >
            <ChevronLeft className="h-6 w-6" />
            Previous
          </button>
          <button
            type="button"
            onClick={() =>
              sendRemoteCmd({ slideIdx: Math.min((deck?.slides.length || 1) - 1, slideIdx + 1) })
            }
            className="rounded-2xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-6 text-sm font-bold flex flex-col items-center gap-1 shadow-lg"
          >
            <ChevronRight className="h-6 w-6" />
            Next Slide
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs">
          <button
            type="button"
            onClick={() => sendRemoteCmd({ blackout: !blackout })}
            className={`rounded-xl py-3 font-semibold border ${
              blackout ? 'bg-red-500/25 border-red-500/50 text-red-300' : 'border-[var(--lc-border)]'
            }`}
          >
            {blackout ? 'Resume' : 'Blackout'}
          </button>
          <button
            type="button"
            onClick={() => sendRemoteCmd({ countdownSec: 300, countdownRunning: true })}
            className="rounded-xl border border-[var(--lc-border)] py-3 font-semibold"
          >
            5m Timer
          </button>
          <button
            type="button"
            onClick={() => sendRemoteCmd({ countdownSec: 0, countdownRunning: false })}
            className="rounded-xl border border-[var(--lc-border)] py-3 font-semibold inline-flex items-center justify-center gap-1"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Clear
          </button>
        </div>

        {deck ? (
          <div className="space-y-1.5 pt-2 border-t border-[var(--lc-border)] max-h-64 overflow-y-auto">
            <p className="text-xs font-semibold text-[var(--lc-text-muted)]">Jump to Slide</p>
            {deck.slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => sendRemoteCmd({ slideIdx: idx })}
                className={`w-full text-left rounded-xl px-3 py-2 text-xs font-medium flex justify-between ${
                  idx === slideIdx ? 'bg-[#7041A5] text-white' : 'bg-[var(--lc-bg)]'
                }`}
              >
                <span>
                  {idx + 1}. {s.label}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
