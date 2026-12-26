import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Copy,
  EyeOff,
  Loader2,
  Maximize2,
  Monitor,
  Pause,
  Play,
  RotateCcw,
  Smartphone,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import { SlideStageCanvas } from '../components/studio/SlideStageCanvas'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import {
  buildMobileRemoteUrl,
  endLiveRemoteSession,
  lookupLiveRemoteSession,
  normalizeRemoteCode,
  startLiveRemoteSession,
} from '../services/collaborationService'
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
  const [remoteCode, setRemoteCode] = useState<string | null>(() => searchParams.get('code'))
  const [remoteBusy, setRemoteBusy] = useState(false)
  const [codeCopied, setCodeCopied] = useState(false)
  const [remoteError, setRemoteError] = useState<string | null>(null)
  const [stageWidth, setStageWidth] = useState(() =>
    typeof window !== 'undefined' ? Math.min(window.innerWidth - 32, 1280) : 960
  )
  const touchStartX = useRef<number | null>(null)
  const liveChannelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null)
  const remoteCodeRef = useRef<string | null>(remoteCode ? normalizeRemoteCode(remoteCode) : null)
  const endedRemoteCodesRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    remoteCodeRef.current = remoteCode ? normalizeRemoteCode(remoteCode) : null
  }, [remoteCode])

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

  // Persistent BroadcastChannel + Supabase Realtime listener (never torn down per slide change)
  useEffect(() => {
    if (!id) return
    const applyEndedEvent = (endedCodeRaw?: unknown) => {
      const endedCode = typeof endedCodeRaw === 'string' ? normalizeRemoteCode(endedCodeRaw) : ''
      if (endedCode) endedRemoteCodesRef.current.add(endedCode)
      if (!endedCode || !remoteCodeRef.current || endedCode === remoteCodeRef.current) {
        if (remoteCodeRef.current) endedRemoteCodesRef.current.add(remoteCodeRef.current)
        remoteCodeRef.current = null
        setRemoteCode(null)
        setCodeCopied(false)
      }
    }

    const acceptRemoteCmd = (payload: Record<string, unknown> | null | undefined) => {
      if (!payload) return
      const cmdCode = typeof payload.remoteCode === 'string' ? normalizeRemoteCode(payload.remoteCode) : ''
      if (cmdCode) {
        if (endedRemoteCodesRef.current.has(cmdCode)) return
        if (!remoteCodeRef.current || cmdCode !== remoteCodeRef.current) return
      }
      if (typeof payload.slideIdx === 'number') setSlideIdx(payload.slideIdx)
      if (typeof payload.blackout === 'boolean') setBlackout(payload.blackout)
      if (typeof payload.countdownSec === 'number') setCountdownSec(payload.countdownSec)
      if (typeof payload.countdownRunning === 'boolean') setCountdownRunning(payload.countdownRunning)
    }

    const bc = new BroadcastChannel(`lc-live:${id}`)
    bc.onmessage = (e) => {
      if (e.data?.type === 'cmd') {
        acceptRemoteCmd(e.data as Record<string, unknown>)
      } else if (e.data?.type === 'session_ended') {
        applyEndedEvent(e.data?.code)
      }
    }

    let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null
    if (supabase) {
      channel = supabase
        .channel(`live:${id}`)
        .on('broadcast', { event: 'remote_cmd' }, ({ payload }) => {
          acceptRemoteCmd(payload as Record<string, unknown> | undefined)
        })
        .on('broadcast', { event: 'session_ended' }, ({ payload }) => {
          applyEndedEvent((payload as { code?: unknown } | undefined)?.code)
        })
        .subscribe()
      liveChannelRef.current = channel
    }

    return () => {
      bc.close()
      if (channel && supabase) void supabase.removeChannel(channel)
      liveChannelRef.current = null
    }
  }, [id])

  const lastRemoteSyncRef = useRef<{ slideIdx: number; blackout: boolean; countdownRunning: boolean; at: number } | null>(null)

  // Broadcast live slide/timer state out:
  // - Local BroadcastChannel ticks immediately for same-device Stage Display (0 Supabase quota).
  // - Supabase Realtime state_sync broadcasts only when slide/blackout/running state changes,
  //   or at most once every 15s during an active countdown (saving ~93% of free-tier messages).
  useEffect(() => {
    if (!id) return
    const payload = { slideIdx, blackout, countdownSec, countdownRunning }
    const bc = new BroadcastChannel(`lc-live:${id}`)
    bc.postMessage({ type: 'state', ...payload })
    bc.close()

    if (liveChannelRef.current) {
      const now = Date.now()
      const prev = lastRemoteSyncRef.current
      const stateChanged =
        !prev ||
        prev.slideIdx !== slideIdx ||
        prev.blackout !== blackout ||
        prev.countdownRunning !== countdownRunning
      const driftDue = countdownRunning && prev && now - prev.at >= 15000
      if (stateChanged || driftDue) {
        lastRemoteSyncRef.current = { slideIdx, blackout, countdownRunning, at: now }
        void liveChannelRef.current.send({ type: 'broadcast', event: 'state_sync', payload })
      }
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

  const handleEnableRemote = async () => {
    if (!deck || !user || remoteBusy) return
    setRemoteBusy(true)
    setRemoteError(null)
    const res = await startLiveRemoteSession({
      presentationId: deck.id,
      hostUserId: user.id,
      currentSlideIndex: slideIdx,
    })
    setRemoteBusy(false)
    if (res.ok && res.code) {
      const clean = normalizeRemoteCode(res.code)
      endedRemoteCodesRef.current.delete(clean)
      remoteCodeRef.current = clean
      setRemoteCode(clean)
      await navigator.clipboard?.writeText(res.code)
      setCodeCopied(true)
      setTimeout(() => setCodeCopied(false), 2500)
    } else if (res.error) {
      setRemoteError(res.error)
    }
  }

  const handleStopRemote = async () => {
    if (!deck || !user || remoteBusy) return
    const terminatingCode = remoteCode ? normalizeRemoteCode(remoteCode) : null
    setRemoteBusy(true)
    setRemoteError(null)
    if (liveChannelRef.current) {
      await liveChannelRef.current
        .send({
          type: 'broadcast',
          event: 'session_ended',
          payload: {
            presentationId: deck.id,
            code: terminatingCode,
            endedAt: new Date().toISOString(),
          },
        })
        .catch(() => {})
    }
    const res = await endLiveRemoteSession({
      presentationId: deck.id,
      hostUserId: user.id,
      code: terminatingCode,
    })
    setRemoteBusy(false)
    if (res.ok) {
      if (terminatingCode) endedRemoteCodesRef.current.add(terminatingCode)
      remoteCodeRef.current = null
      setRemoteCode(null)
      setCodeCopied(false)
    } else {
      setRemoteError(res.error || 'Could not end live remote session.')
    }
  }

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
          <SlideStageCanvas key={slide.id} deck={deck} slide={slide} editable={false} maxWidth={stageWidth} />
          {countdownSec > 0 ? (
            <div className="absolute top-4 right-4 rounded-xl bg-black/75 border border-[#8B5CF6]/50 px-4 py-2 text-2xl font-mono font-bold text-[#C4A5FF]">
              {formatTimer(countdownSec)}
            </div>
          ) : null}
        </div>
      )}

      {remoteError ? (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 rounded-xl border border-red-500/45 bg-red-950/90 px-4 py-2 text-xs text-red-200 shadow-xl flex items-center gap-2">
          <span>{remoteError}</span>
          <button type="button" onClick={() => setRemoteError(null)} className="text-red-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Subtle Floating Control Bar */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 rounded-2xl bg-[#191920]/90 backdrop-blur-xl border border-white/15 px-3 py-2 flex flex-wrap items-center justify-center gap-2 text-xs text-white shadow-2xl max-w-[95vw]">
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

        <div className="h-4 w-px bg-white/15 mx-0.5" />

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

        {user ? (
          remoteCode ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard?.writeText(remoteCode)
                  setCodeCopied(true)
                  setTimeout(() => setCodeCopied(false), 2000)
                }}
                className="px-2.5 py-1 rounded-lg bg-[#7041A5]/35 border border-[#8B5CF6]/50 text-[#C4A5FF] inline-flex items-center gap-1 font-mono"
                title="Copy mobile remote pairing code (open /remote on mobile)"
              >
                {codeCopied ? <Check className="h-3 w-3" /> : <Smartphone className="h-3 w-3" />}
                {remoteCode}
              </button>
              <button
                type="button"
                disabled={remoteBusy}
                onClick={handleStopRemote}
                title="End active mobile remote pairing session"
                className="px-2 py-1 rounded-lg border border-red-500/40 bg-red-500/15 hover:bg-red-500/30 text-red-200 font-semibold"
              >
                End Remote
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={remoteBusy}
              onClick={handleEnableRemote}
              className="px-2.5 py-1 rounded-lg hover:bg-white/10 inline-flex items-center gap-1"
              title="Generate 6-character pairing code for mobile remote"
            >
              {remoteBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Smartphone className="h-3.5 w-3.5" />}
              Pair Mobile
            </button>
          )
        ) : null}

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
  const liveChannelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null)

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

    let ch: ReturnType<NonNullable<typeof supabase>['channel']> | null = null
    if (supabase) {
      ch = supabase
        .channel(`live:${id}`)
        .on('broadcast', { event: 'remote_cmd' }, ({ payload }) => {
          if (!payload) return
          if (typeof payload.slideIdx === 'number') setSlideIdx(payload.slideIdx)
          if (typeof payload.blackout === 'boolean') setBlackout(payload.blackout)
          if (typeof payload.countdownSec === 'number') setCountdownSec(payload.countdownSec)
        })
        .on('broadcast', { event: 'state_sync' }, ({ payload }) => {
          if (!payload) return
          if (typeof payload.slideIdx === 'number') setSlideIdx(payload.slideIdx)
          if (typeof payload.blackout === 'boolean') setBlackout(payload.blackout)
          if (typeof payload.countdownSec === 'number') setCountdownSec(payload.countdownSec)
        })
        .subscribe()
      liveChannelRef.current = ch
    }

    return () => {
      bc.close()
      if (ch && supabase) void supabase.removeChannel(ch)
      liveChannelRef.current = null
    }
  }, [id, user?.id, authLoading])

  const sendCmd = (patch: Record<string, unknown>) => {
    if (!id) return
    const bc = new BroadcastChannel(`lc-live:${id}`)
    bc.postMessage({ type: 'cmd', ...patch })
    bc.close()
    if (liveChannelRef.current) {
      void liveChannelRef.current.send({ type: 'broadcast', event: 'remote_cmd', payload: patch })
    }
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
          <SlideStageCanvas key={current.id} deck={deck} slide={current} editable={false} maxWidth={680} />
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
  const { code: routeCode } = useParams<{ code?: string }>()
  const { user, loading: authLoading } = useAuth()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const queryDeckId = searchParams.get('deck')

  const [codeInput, setCodeInput] = useState(() => normalizeRemoteCode(routeCode || ''))
  const [activeCode, setActiveCode] = useState(() => normalizeRemoteCode(routeCode || ''))
  const [resolvedDeckId, setResolvedDeckId] = useState<string | null>(queryDeckId)
  const [sessionHostId, setSessionHostId] = useState<string | null>(null)
  const [sessionEnded, setSessionEnded] = useState(false)
  const [cmdNotice, setCmdNotice] = useState<{ tone: 'error' | 'info'; message: string } | null>(null)
  const [deck, setDeck] = useState<PresentationDeck | null>(null)
  const [resolving, setResolving] = useState(false)
  const [requiresAuth, setRequiresAuth] = useState(false)
  const [pairError, setPairError] = useState<string | null>(null)
  const [slideIdx, setSlideIdx] = useState(0)
  const [blackout, setBlackout] = useState(false)
  const [realtimeReady, setRealtimeReady] = useState(false)

  const remoteChannelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null)
  const sessionEndedRef = useRef(false)

  useEffect(() => {
    sessionEndedRef.current = sessionEnded
  }, [sessionEnded])

  const terminateLocalSession = useCallback((reason: string) => {
    sessionEndedRef.current = true
    setSessionEnded(true)
    setRealtimeReady(false)
    setActiveCode('')
    setResolvedDeckId(null)
    setSessionHostId(null)
    setDeck(null)
    setCmdNotice(null)
    setPairError(reason)
    if (remoteChannelRef.current && supabase) {
      void supabase.removeChannel(remoteChannelRef.current)
      remoteChannelRef.current = null
    }
  }, [])

  const pairSession = useCallback(
    async (targetCode: string, fallbackDeckId?: string | null) => {
      const clean = normalizeRemoteCode(targetCode)
      if (!clean) {
        setPairError('Enter or paste the 6-character pairing code displayed on the host.')
        return
      }
      setResolving(true)
      setPairError(null)
      setCmdNotice(null)
      setSessionEnded(false)
      sessionEndedRef.current = false
      setRequiresAuth(false)

      const res = await lookupLiveRemoteSession({ code: clean, userId: user?.id })
      const targetDeckId = res.session?.presentation_id ?? (supabase ? null : fallbackDeckId ?? null)

      if (res.session) {
        setSlideIdx(Number(res.session.current_slide_index) || 0)
        setBlackout(Boolean(res.session.is_blackout))
        setSessionHostId(res.session.host_user_id)
      }

      if (!targetDeckId) {
        setResolving(false)
        setDeck(null)
        setActiveCode('')
        setResolvedDeckId(null)
        setSessionHostId(null)
        setRealtimeReady(false)
        setRequiresAuth(Boolean(res.requiresAuth))
        setPairError(res.error || 'Could not find an active presentation for this pairing code.')
        return
      }

      setActiveCode(clean)
      const loadedDeck = await fetchDeckById(targetDeckId, user?.id)
      if (!loadedDeck) {
        setDeck(null)
        setResolvedDeckId(null)
        setActiveCode('')
        setSessionHostId(null)
        setRealtimeReady(false)
        setRequiresAuth(!user)
        setPairError(
          user
            ? 'Paired with session, but you do not have read access to this presentation yet.'
            : 'Sign in with your worship account on mobile to load and control this private presentation.'
        )
        setResolving(false)
        return
      }
      setResolvedDeckId(targetDeckId)
      setDeck(loadedDeck)
      setResolving(false)
    },
    [user]
  )

  useEffect(() => {
    if (authLoading) return
    const nextRouteCode = normalizeRemoteCode(routeCode || '')
    if (nextRouteCode) {
      setCodeInput(nextRouteCode)
      void pairSession(nextRouteCode, queryDeckId)
    } else if (queryDeckId && !supabase) {
      setResolvedDeckId(queryDeckId)
      void fetchDeckById(queryDeckId, user?.id).then((d) => d && setDeck(d))
    }
  }, [routeCode, queryDeckId, authLoading, user?.id, pairSession])

  // Subscribe persistently to live:${resolvedDeckId} + DB session status for immediate termination notice
  useEffect(() => {
    if (!resolvedDeckId || sessionEnded) {
      setRealtimeReady(false)
      return
    }

    const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`lc-live:${resolvedDeckId}`) : null
    if (bc) {
      bc.onmessage = (e) => {
        if (e.data?.type === 'session_ended') {
          const endedCode = typeof e.data.code === 'string' ? normalizeRemoteCode(e.data.code) : ''
          if (!endedCode || !activeCode || endedCode === activeCode) {
            terminateLocalSession('This live remote session was ended by the host.')
          }
        }
      }
    }

    if (!supabase) {
      setRealtimeReady(false)
      return () => {
        bc?.close()
      }
    }

    const ch = supabase
      .channel(`live:${resolvedDeckId}`)
      .on('broadcast', { event: 'state_sync' }, ({ payload }) => {
        if (!payload || sessionEndedRef.current) return
        if (typeof payload.slideIdx === 'number') setSlideIdx(payload.slideIdx)
        if (typeof payload.blackout === 'boolean') setBlackout(payload.blackout)
      })
      .on('broadcast', { event: 'session_ended' }, ({ payload }) => {
        const endedCode =
          typeof (payload as { code?: unknown } | undefined)?.code === 'string'
            ? normalizeRemoteCode(String((payload as { code?: unknown }).code))
            : ''
        if (!endedCode || !activeCode || endedCode === activeCode) {
          terminateLocalSession('This live remote session has been ended by the host.')
        }
      })
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'live_presentation_sessions',
          filter: `presentation_id=eq.${resolvedDeckId}`,
        },
        (change) => {
          const nextRow = change.new as { remote_code?: string; is_active?: boolean } | null
          if (!nextRow) return
          const rowCode = typeof nextRow.remote_code === 'string' ? normalizeRemoteCode(nextRow.remote_code) : ''
          if ((!activeCode || rowCode === activeCode) && nextRow.is_active === false) {
            terminateLocalSession('Host deactivated this pairing code. Session disconnected.')
          }
        }
      )
      .subscribe((status) => {
        if (!sessionEndedRef.current) {
          setRealtimeReady(status === 'SUBSCRIBED')
        }
      })

    remoteChannelRef.current = ch

    const recheckLiveness = async () => {
      if (!supabase || !activeCode || sessionEndedRef.current) return
      const res = await lookupLiveRemoteSession({ code: activeCode, userId: user?.id })
      if (!res.ok || !res.session) {
        terminateLocalSession('Live remote session is no longer active.')
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void recheckLiveness()
    }
    window.addEventListener('focus', recheckLiveness)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      bc?.close()
      window.removeEventListener('focus', recheckLiveness)
      document.removeEventListener('visibilitychange', onVisibility)
      setRealtimeReady(false)
      void supabase?.removeChannel(ch)
      remoteChannelRef.current = null
    }
  }, [resolvedDeckId, activeCode, sessionEnded, user?.id, terminateLocalSession])

  const handleSubmitCode = (e: FormEvent) => {
    e.preventDefault()
    const clean = normalizeRemoteCode(codeInput)
    if (!clean) {
      setPairError('Enter or paste a 6-character code.')
      return
    }
    navigate(`/remote/${encodeURIComponent(clean)}`)
  }

  const handlePasteCode = async () => {
    try {
      const text = await navigator.clipboard?.readText()
      if (!text) return
      const clean = normalizeRemoteCode(text)
      setCodeInput(clean)
      if (clean.length >= 4) {
        navigate(`/remote/${encodeURIComponent(clean)}`)
      }
    } catch {
      setPairError('Clipboard permission blocked by browser. Paste directly into the code box.')
    }
  }

  const sendRemoteCmd = async (patch: Record<string, unknown>) => {
    if (sessionEndedRef.current || !resolvedDeckId) {
      terminateLocalSession('This remote session has ended. Re-pair with a fresh code.')
      return
    }

    setCmdNotice(null)

    if (supabase && activeCode && typeof navigator !== 'undefined' && navigator.onLine) {
      if (supabase && activeCode && user) {
        const isSessionHost = !sessionHostId || sessionHostId === user.id
        if (isSessionHost) {
          const dbPatch: Record<string, unknown> = {}
          if (typeof patch.slideIdx === 'number') dbPatch.current_slide_index = patch.slideIdx
          if (typeof patch.blackout === 'boolean') dbPatch.is_blackout = patch.blackout
          if (typeof patch.countdownSec === 'number') dbPatch.countdown_seconds_remaining = patch.countdownSec
          if (typeof patch.countdownRunning === 'boolean') dbPatch.countdown_running = patch.countdownRunning
          if (Object.keys(dbPatch).length > 0) {
            const { data: updatedRows, error: dbErr } = await supabase
              .from('live_presentation_sessions')
              .update(dbPatch)
              .eq('remote_code', activeCode)
              .eq('is_active', true)
              .select('id')
            if (dbErr) {
              setCmdNotice({
                tone: 'error',
                message: getSupabaseErrorMessage(dbErr, 'Could not sync remote command to session database.'),
              })
              return
            }
            if (!updatedRows || updatedRows.length === 0) {
              terminateLocalSession('This remote session is no longer active. Command blocked.')
              return
            }
          }
        } else {
          // Non-host collaborator: verify session is still active (013 RLS limits DB updates to host_user_id)
          const { data: activeRow, error: checkErr } = await supabase
            .from('live_presentation_sessions')
            .select('id')
            .eq('remote_code', activeCode)
            .eq('is_active', true)
            .limit(1)
            .maybeSingle()
          if (checkErr) {
            setCmdNotice({
              tone: 'error',
              message: getSupabaseErrorMessage(checkErr, 'Could not verify live session status.'),
            })
            return
          }
          if (!activeRow) {
            terminateLocalSession('This remote session has been ended by the host. Command blocked.')
            return
          }
          setCmdNotice({
            tone: 'info',
            message: 'Connected as team collaborator (commands sync live; host owns DB session record).',
          })
        }
      } else {
        const { data: activeRow, error: checkErr } = await supabase
          .from('live_presentation_sessions')
          .select('id')
          .eq('remote_code', activeCode)
          .eq('is_active', true)
          .limit(1)
          .maybeSingle()
        if (checkErr) {
          setCmdNotice({
            tone: 'error',
            message: getSupabaseErrorMessage(checkErr, 'Could not verify live session status.'),
          })
          return
        }
        if (!activeRow) {
          terminateLocalSession('This remote session has been ended by the host. Command blocked.')
          return
        }
      }
    }

    if (typeof patch.slideIdx === 'number') setSlideIdx(patch.slideIdx)
    if (typeof patch.blackout === 'boolean') setBlackout(patch.blackout)

    const enrichedPatch = { ...patch, ...(activeCode ? { remoteCode: activeCode } : {}) }
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(`lc-live:${resolvedDeckId}`)
      bc.postMessage({ type: 'cmd', ...enrichedPatch })
      bc.close()
    }

    if (remoteChannelRef.current) {
      await remoteChannelRef.current.send({ type: 'broadcast', event: 'remote_cmd', payload: enrichedPatch })
    }
  }

  const handleCopyCode = async () => {
    if (!activeCode) return
    await navigator.clipboard?.writeText(buildMobileRemoteUrl(activeCode, resolvedDeckId))
  }

  return (
    <div className="max-w-md mx-auto py-6 px-3 space-y-5">
      {/* Code Entry & Pairing Card */}
      <div className="lc-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-[#8B5CF6]" />
            <div>
              <h1 className="text-base font-bold">Mobile Remote Control</h1>
              <p className="text-[11px] text-[var(--lc-text-muted)]">
                Enter or paste the host’s 6-character pairing code
              </p>
            </div>
          </div>
          {resolvedDeckId ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                realtimeReady
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              }`}
            >
              {realtimeReady ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {realtimeReady ? 'Live Connected' : 'Local Channel'}
            </span>
          ) : null}
        </div>

        <form onSubmit={handleSubmitCode} className="flex gap-2">
          <input
            type="text"
            value={codeInput}
            onChange={(e) => setCodeInput(normalizeRemoteCode(e.target.value))}
            placeholder="Paste 6-char code (e.g. A7F9C2)"
            maxLength={12}
            className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm font-mono uppercase tracking-widest focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/50"
          />
          <button
            type="button"
            onClick={handlePasteCode}
            title="Paste code from clipboard"
            className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold inline-flex items-center gap-1"
          >
            <ClipboardPaste className="h-3.5 w-3.5 text-[#C4A5FF]" />
            Paste
          </button>
          <button
            type="submit"
            disabled={resolving}
            className="rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
          >
            {resolving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Connect'}
          </button>
        </form>

        {pairError ? (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-2">
            <p>{pairError}</p>
            {requiresAuth && activeCode ? (
              <Link
                to={`/auth?redirect=${encodeURIComponent(`/remote/${activeCode}`)}`}
                className="inline-block rounded-lg bg-[#7041A5] text-white px-3 py-1.5 font-semibold"
              >
                Sign In to Connect Remote
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Active Remote Controls */}
      {resolvedDeckId && !sessionEnded ? (
        <div className="lc-card p-6 space-y-4">
          {cmdNotice ? (
            <div
              className={`rounded-xl border px-3 py-2 text-xs ${
                cmdNotice.tone === 'error'
                  ? 'border-red-500/40 bg-red-500/10 text-red-200'
                  : 'border-[#8B5CF6]/35 bg-[#7041A5]/10 text-[#C4A5FF]'
              }`}
            >
              {cmdNotice.message}
            </div>
          ) : null}
          <div className="text-center space-y-1">
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <span className="rounded-lg bg-[#7041A5]/25 text-[#C4A5FF] px-3 py-1 text-xs font-mono font-bold">
                PAIRING CODE: {activeCode || 'DIRECT'}
              </span>
              {activeCode ? (
                <button
                  type="button"
                  onClick={handleCopyCode}
                  title="Copy pairing link"
                  className="rounded-lg border border-[var(--lc-border)] p-1.5 hover:border-[#8B5CF6]"
                >
                  <Copy className="h-3.5 w-3.5 text-[#C4A5FF]" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => terminateLocalSession('Disconnected from remote controller.')}
                className="rounded-lg border border-red-500/35 px-2.5 py-1 text-[11px] font-semibold text-red-300 hover:bg-red-500/15"
              >
                Disconnect
              </button>
            </div>
            <h2 className="text-lg font-bold pt-2">{deck?.title || 'Live Remote Controller'}</h2>
            {deck ? (
              <p className="text-xs text-[var(--lc-text-muted)]">
                Slide {slideIdx + 1} of {deck.slides.length}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => sendRemoteCmd({ slideIdx: Math.max(0, slideIdx - 1) })}
              className="rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] py-6 text-sm font-bold flex flex-col items-center gap-1 active:scale-95 transition"
            >
              <ChevronLeft className="h-6 w-6" />
              Previous
            </button>
            <button
              type="button"
              onClick={() =>
                sendRemoteCmd({ slideIdx: Math.min((deck?.slides.length || 1) - 1, slideIdx + 1) })
              }
              className="rounded-2xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-6 text-sm font-bold flex flex-col items-center gap-1 shadow-lg active:scale-95 transition"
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
      ) : null}
    </div>
  )
}
