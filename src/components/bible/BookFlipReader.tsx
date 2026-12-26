import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import { Bookmark, ChevronLeft, ChevronRight, Volume2, VolumeX, Zap } from 'lucide-react'
import { computeFlipLeafIndices, paginateBibleVersesByLayout } from '../../lib/bibleProgress'

interface VerseEntry {
  verse: number
  text: string
}

function playSoftPageTurnSound() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const duration = 0.22
    const bufferSize = Math.floor(ctx.sampleRate * duration)
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < bufferSize; i++) {
      const env = Math.sin((i / bufferSize) * Math.PI) * 0.14
      data[i] = (Math.random() * 2 - 1) * env
    }
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = 1100
    filter.Q.value = 0.9
    source.connect(filter)
    filter.connect(ctx.destination)
    source.start()
  } catch {
    // Ignore audio context restrictions
  }
}

export function BookFlipReader({
  bookName,
  chapter,
  translationCode,
  verses,
  bookmarkedVerses,
  highlights,
  selectedVerses,
  onToggleSelectVerse,
  onPrevChapter,
  onNextChapter,
}: {
  bookName: string
  chapter: number
  translationCode: string
  verses: VerseEntry[]
  bookmarkedVerses: Set<number>
  highlights: Record<number, string>
  selectedVerses: Set<number>
  onToggleSelectVerse: (verse: number) => void
  onPrevChapter: () => void
  onNextChapter: () => void
}) {
  const [lightweight, setLightweight] = useState(false)
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(false) // Disabled by default per spec
  const [spreadIndex, setSpreadIndex] = useState(0)
  const [flipState, setFlipState] = useState<'idle' | 'next' | 'prev'>('idle')
  const [flippingFrom, setFlippingFrom] = useState(0)
  const [spreadSize, setSpreadSize] = useState<{ width: number; height: number }>({
    width: 820,
    height: 615,
  })

  const spreadRef = useRef<HTMLDivElement | null>(null)
  const flipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setPrefersReducedMotion(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  useEffect(() => {
    const el = spreadRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const updateSize = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setSpreadSize({ width: rect.width, height: rect.height })
      }
    }
    updateSize()
    const obs = new ResizeObserver(updateSize)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  const isCompactLayout = spreadSize.width < 600
  const bodyFontSizePx = spreadSize.width < 520 ? 11 : spreadSize.width < 880 ? 12.6 : 13.8

  // Layout-aware continuous pagination fills both Normal and Extend book views cleanly without bottom gaps or inner scrollbars
  const pages = useMemo(
    () =>
      paginateBibleVersesByLayout(verses, {
        pageWidthPx: spreadSize.width / 2,
        pageHeightPx: spreadSize.height,
        fontSizePx: bodyFontSizePx,
        lineHeightRatio: isCompactLayout ? 1.42 : 1.5,
      }),
    [verses, spreadSize.width, spreadSize.height, bodyFontSizePx, isCompactLayout]
  )

  const totalSpreads = Math.max(1, Math.ceil(pages.length / 2))
  const safeSpreadIndex = Math.min(spreadIndex, totalSpreads - 1)
  const reduceMotionActive = lightweight || prefersReducedMotion

  useEffect(() => {
    if (flipTimerRef.current) {
      clearTimeout(flipTimerRef.current)
      flipTimerRef.current = null
    }
    setSpreadIndex(0)
    setFlipState('idle')
  }, [bookName, chapter, translationCode])

  useEffect(() => {
    return () => {
      if (flipTimerRef.current) {
        clearTimeout(flipTimerRef.current)
      }
    }
  }, [])

  const turnNext = useCallback(() => {
    if (flipState !== 'idle') return
    if (safeSpreadIndex + 1 >= totalSpreads) {
      onNextChapter()
      return
    }
    if (soundEnabled) playSoftPageTurnSound()
    if (reduceMotionActive) {
      setSpreadIndex((s) => Math.min(totalSpreads - 1, Math.min(s, totalSpreads - 1) + 1))
      return
    }
    setFlippingFrom(safeSpreadIndex)
    setFlipState('next')
    flipTimerRef.current = setTimeout(() => {
      setSpreadIndex((s) => Math.min(totalSpreads - 1, Math.min(s, totalSpreads - 1) + 1))
      setFlipState('idle')
      flipTimerRef.current = null
    }, 560)
  }, [flipState, safeSpreadIndex, totalSpreads, onNextChapter, soundEnabled, reduceMotionActive])

  const turnPrev = useCallback(() => {
    if (flipState !== 'idle') return
    if (safeSpreadIndex <= 0) {
      onPrevChapter()
      return
    }
    if (soundEnabled) playSoftPageTurnSound()
    if (reduceMotionActive) {
      setSpreadIndex((s) => Math.max(0, Math.min(s, totalSpreads - 1) - 1))
      return
    }
    setFlippingFrom(safeSpreadIndex)
    setFlipState('prev')
    flipTimerRef.current = setTimeout(() => {
      setSpreadIndex((s) => Math.max(0, Math.min(s, totalSpreads - 1) - 1))
      setFlipState('idle')
      flipTimerRef.current = null
    }, 560)
  }, [flipState, safeSpreadIndex, totalSpreads, onPrevChapter, soundEnabled, reduceMotionActive])

  // Keyboard navigation (Left/Right arrow keys when not typing in an input)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        turnNext()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        turnPrev()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [turnNext, turnPrev])

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0]
    if (t) touchStartRef.current = { x: t.clientX, y: t.clientY }
  }

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current
    touchStartRef.current = null
    const t = e.changedTouches[0]
    if (!start || !t) return
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) turnNext()
      else turnPrev()
    }
  }

  const leftPageIdx =
    flipState === 'prev' ? Math.max(0, (flippingFrom - 1) * 2) : safeSpreadIndex * 2
  const rightPageIdx =
    flipState === 'next' ? Math.min(totalSpreads * 2 - 1, (flippingFrom + 1) * 2 + 1) : safeSpreadIndex * 2 + 1
  const leftVerses = pages[leftPageIdx] ?? []
  const rightVerses = pages[rightPageIdx] ?? []
  const flipLeaf = computeFlipLeafIndices(flippingFrom, flipState)

  const renderPageContent = (pageVerses: VerseEntry[], pageNumber: number) => (
    <div className="h-full flex flex-col justify-between p-2.5 sm:p-4 lg:p-6 text-[#2A2118] select-text overflow-hidden">
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#D8CBB4] pb-1.5 mb-2.5 text-[9px] sm:text-[10.5px] uppercase tracking-widest text-[#7A6852] font-serif">
          <span>{bookName} {chapter}</span>
          <span>{translationCode}</span>
        </div>

        <div
          className="space-y-1.5 sm:space-y-2 font-serif"
          style={{
            fontSize: `${bodyFontSizePx}px`,
            lineHeight: isCompactLayout ? 1.42 : 1.5,
          }}
        >
          {pageVerses.map((v) => {
            const hl = highlights[v.verse]
            const isSel = selectedVerses.has(v.verse)
            const isBm = bookmarkedVerses.has(v.verse)
            return (
              <p
                key={v.verse}
                onClick={() => onToggleSelectVerse(v.verse)}
                className={`cursor-pointer rounded px-1 py-0.5 transition ${
                  isSel ? 'ring-2 ring-[#7041A5] bg-[#7041A5]/10' : 'hover:bg-[#E7DAC0]/45'
                }`}
                style={hl ? { backgroundColor: `${hl}33` } : undefined}
              >
                <sup className="font-sans text-[8.5px] sm:text-[9.5px] font-bold text-[#7041A5] mr-1">{v.verse}</sup>
                <span>{v.text}</span>
                {isBm ? <Bookmark className="inline h-2.5 w-2.5 sm:h-3 sm:w-3 ml-1 text-[#7041A5] fill-current" /> : null}
              </p>
            )
          })}
          {pageVerses.length === 0 ? (
            <p className="italic text-[11px] text-[#8A7B68] pt-6 text-center">End of {bookName} {chapter}</p>
          ) : null}
        </div>
      </div>

      <div className="pt-2 border-t border-[#E6DAC4] flex items-center justify-between text-[9.5px] sm:text-[10.5px] font-serif text-[#7A6852] shrink-0">
        <span>LyricalChurch Study Edition</span>
        <span>Page {pageNumber}</span>
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      {/* Book Mode Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[var(--lc-text-muted)]">
          <span>
            Spread {safeSpreadIndex + 1} of {totalSpreads} • Click any verse to select for slides
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSoundEnabled((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 text-xs font-medium hover:border-[#8B5CF6]"
            title="Toggle optional page-turn sound"
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5 text-[#C4A5FF]" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span>{soundEnabled ? 'Sound On' : 'Sound Off'}</span>
          </button>

          <button
            type="button"
            onClick={() => setLightweight((l) => !l)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              lightweight ? 'border-[#8B5CF6] bg-[#7041A5]/20 text-[#C4A5FF]' : 'border-[var(--lc-border)]'
            }`}
            title="Use lightweight transition for low-powered devices"
          >
            <Zap className="h-3.5 w-3.5" />
            <span>{lightweight ? 'Lightweight Mode' : '3D Page Flip'}</span>
          </button>
        </div>
      </div>

      {/* Leather Cover + Two-Page 3D Spread */}
      <div
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        tabIndex={0}
        aria-label={`${bookName} chapter ${chapter} book spread, use left and right arrows or swipe to turn pages`}
        className="relative rounded-3xl p-3 sm:p-5 shadow-2xl border border-[#4A2E20] focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
        style={{
          background: 'linear-gradient(135deg, #2C1B18 0%, #3F2620 45%, #231412 100%)',
          perspective: '2200px',
        }}
      >
        {/* Ribbon Bookmark */}
        <div className="hidden sm:block absolute top-0 right-12 w-4 h-12 bg-gradient-to-b from-[#7041A5] to-[#4C1D95] rounded-b-sm shadow-md z-20" />

        <div
          ref={spreadRef}
          className="relative grid grid-cols-2 grid-rows-[minmax(0,1fr)] min-h-[340px] sm:min-h-0 sm:aspect-[4/3] w-full max-w-[1280px] mx-auto rounded-2xl shadow-[0_18px_45px_rgba(0,0,0,0.65)] bg-[#F7EEDB]"
          style={{ transformStyle: 'preserve-3d' }}
        >
          {/* Center Spine Gutter Shading */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-8 z-20"
            style={{
              background:
                'linear-gradient(90deg, rgba(66,46,28,0) 0%, rgba(66,46,28,0.16) 46%, rgba(44,27,24,0.28) 50%, rgba(66,46,28,0.16) 54%, rgba(66,46,28,0) 100%)',
            }}
          />

          {/* Left Page */}
          <div
            className="relative h-full min-h-0 overflow-hidden rounded-l-2xl border-r border-[#D2C2A6]"
            style={{
              background:
                'linear-gradient(90deg, #EFE1C6 0%, #FAF3E3 14%, #FCF7EC 88%, #EFE2C8 100%)',
              boxShadow: 'inset -22px 0 34px rgba(92, 68, 42, 0.16)',
            }}
          >
            {renderPageContent(leftVerses, leftPageIdx + 1)}
            <button
              type="button"
              onClick={turnPrev}
              aria-label="Previous page"
              className="absolute left-1.5 sm:left-2 top-1/2 -translate-y-1/2 h-8 w-8 sm:h-9 sm:w-9 rounded-full bg-[#2C1B18]/10 hover:bg-[#7041A5]/25 text-[#3B2A1E] flex items-center justify-center transition z-10"
            >
              <ChevronLeft className="h-4 w-4 sm:h-5 sm:w-5" />
            </button>
          </div>

          {/* Right Page */}
          <div
            className="relative h-full min-h-0 overflow-hidden rounded-r-2xl"
            style={{
              background:
                'linear-gradient(90deg, #EFE2C8 0%, #FCF7EC 12%, #FAF3E3 86%, #EFE1C6 100%)',
              boxShadow: 'inset 22px 0 34px rgba(92, 68, 42, 0.16)',
            }}
          >
            {renderPageContent(rightVerses, rightPageIdx + 1)}
            <button
              type="button"
              onClick={turnNext}
              aria-label="Next page"
              className="absolute right-1.5 sm:right-2 top-1/2 -translate-y-1/2 h-8 w-8 sm:h-9 sm:w-9 rounded-full bg-[#2C1B18]/10 hover:bg-[#7041A5]/25 text-[#3B2A1E] flex items-center justify-center transition z-10"
            >
              <ChevronRight className="h-4 w-4 sm:h-5 sm:w-5" />
            </button>
          </div>

          {/* Realistic Dynamic 3D Page-Curl Leaf Animation */}
          {!reduceMotionActive && flipState !== 'idle' ? (
            <div
              className="block absolute top-0 right-0 w-1/2 h-full origin-left z-30 pointer-events-none"
              style={{
                transformStyle: 'preserve-3d',
                willChange: 'transform',
                animation:
                  flipState === 'next'
                    ? 'lcFlipNext 0.56s cubic-bezier(0.42, 0.08, 0.22, 1) forwards'
                    : 'lcFlipPrev 0.56s cubic-bezier(0.42, 0.08, 0.22, 1) forwards',
              }}
            >
              <div
                className="absolute inset-0 bg-[#F7EEDB] rounded-r-2xl border-l border-[#C9B796] shadow-2xl overflow-hidden"
                style={{
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  transform: 'rotateY(0deg) translateZ(2px)',
                  background:
                    'linear-gradient(90deg, #E8D8B9 0%, #FDF8EE 14%, #F7EEDB 88%, #EADBC0 100%)',
                  boxShadow: '-14px 0 38px rgba(0,0,0,0.28)',
                }}
              >
                {renderPageContent(pages[flipLeaf.frontPageIdx] ?? [], flipLeaf.frontPageIdx + 1)}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(90deg, rgba(44,27,24,0.16) 0%, rgba(255,255,255,0.18) 28%, rgba(44,27,24,0.06) 100%)',
                  }}
                />
              </div>
              <div
                className="absolute inset-0 bg-[#F3E6CE] rounded-l-2xl border-r border-[#C9B796] overflow-hidden"
                style={{
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  transform: 'rotateY(180deg) translateZ(2px)',
                  background:
                    'linear-gradient(90deg, #EADBC0 0%, #F7EEDB 12%, #FDF8EE 86%, #E8D8B9 100%)',
                  boxShadow: '14px 0 38px rgba(0,0,0,0.26)',
                }}
              >
                {renderPageContent(pages[flipLeaf.backPageIdx] ?? [], flipLeaf.backPageIdx + 1)}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(270deg, rgba(44,27,24,0.16) 0%, rgba(255,255,255,0.18) 28%, rgba(44,27,24,0.06) 100%)',
                  }}
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <style>{`
        @keyframes lcFlipNext {
          0% { transform: rotateY(0deg); filter: brightness(1); }
          50% { transform: rotateY(-90deg) skewY(-1.5deg); filter: brightness(0.95); }
          100% { transform: rotateY(-180deg); filter: brightness(1); }
        }
        @keyframes lcFlipPrev {
          0% { transform: rotateY(-180deg); filter: brightness(1); }
          50% { transform: rotateY(-90deg) skewY(1.5deg); filter: brightness(0.95); }
          100% { transform: rotateY(0deg); filter: brightness(1); }
        }
      `}</style>

      {/* Bottom Pagination Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={turnPrev}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-4 py-2 text-xs font-semibold hover:border-[#8B5CF6]"
        >
          <ChevronLeft className="h-4 w-4" />
          {safeSpreadIndex === 0 ? 'Previous Chapter' : 'Previous Page'}
        </button>

        <div className="flex items-center gap-1.5">
          {Array.from({ length: totalSpreads }, (_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setSpreadIndex(idx)}
              className={`h-2.5 rounded-full transition-all ${
                safeSpreadIndex === idx ? 'w-7 bg-[#8B5CF6]' : 'w-2.5 bg-[var(--lc-border)]'
              }`}
              aria-label={`Go to spread ${idx + 1}`}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={turnNext}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-4 py-2 text-xs font-semibold hover:border-[#8B5CF6]"
        >
          {safeSpreadIndex + 1 >= totalSpreads ? 'Next Chapter' : 'Next Page'}
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
