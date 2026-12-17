import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import { Bookmark, ChevronLeft, ChevronRight, Volume2, VolumeX, Zap } from 'lucide-react'
import { computeFlipLeafIndices, paginateBibleVerses } from '../../lib/bibleProgress'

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
  const [soundEnabled, setSoundEnabled] = useState(false) // Disabled by default per spec
  const [spreadIndex, setSpreadIndex] = useState(0)
  const [flipState, setFlipState] = useState<'idle' | 'next' | 'prev'>('idle')
  const [flippingFrom, setFlippingFrom] = useState(0)

  const flipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)

  // Paginate verses cleanly (~9 verses per page so left+right spread holds ~18 verses comfortably)
  const pages = useMemo(() => paginateBibleVerses(verses, 9), [verses])

  const totalSpreads = Math.max(1, Math.ceil(pages.length / 2))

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
    if (spreadIndex + 1 >= totalSpreads) {
      onNextChapter()
      return
    }
    if (soundEnabled) playSoftPageTurnSound()
    if (lightweight) {
      setSpreadIndex((s) => Math.min(totalSpreads - 1, s + 1))
      return
    }
    setFlippingFrom(spreadIndex)
    setFlipState('next')
    flipTimerRef.current = setTimeout(() => {
      setSpreadIndex((s) => Math.min(totalSpreads - 1, s + 1))
      setFlipState('idle')
      flipTimerRef.current = null
    }, 520)
  }, [flipState, spreadIndex, totalSpreads, onNextChapter, soundEnabled, lightweight])

  const turnPrev = useCallback(() => {
    if (flipState !== 'idle') return
    if (spreadIndex <= 0) {
      onPrevChapter()
      return
    }
    if (soundEnabled) playSoftPageTurnSound()
    if (lightweight) {
      setSpreadIndex((s) => Math.max(0, s - 1))
      return
    }
    setFlippingFrom(spreadIndex)
    setFlipState('prev')
    flipTimerRef.current = setTimeout(() => {
      setSpreadIndex((s) => Math.max(0, s - 1))
      setFlipState('idle')
      flipTimerRef.current = null
    }, 520)
  }, [flipState, spreadIndex, onPrevChapter, soundEnabled, lightweight])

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

  const leftPageIdx = spreadIndex * 2
  const rightPageIdx = spreadIndex * 2 + 1
  const leftVerses = pages[leftPageIdx] ?? []
  const rightVerses = pages[rightPageIdx] ?? []
  const flipLeaf = computeFlipLeafIndices(flippingFrom, flipState)

  const renderPageContent = (pageVerses: VerseEntry[], pageNumber: number) => (
    <div className="h-full flex flex-col justify-between p-5 sm:p-7 text-[#2A2118] select-text">
      <div>
        <div className="flex items-center justify-between border-b border-[#D8CBB4] pb-2 mb-4 text-[11px] uppercase tracking-widest text-[#7A6852] font-serif">
          <span>{bookName} {chapter}</span>
          <span>{translationCode}</span>
        </div>

        <div className="space-y-2.5 font-serif text-[14.5px] sm:text-[15.5px] leading-[1.68]">
          {pageVerses.map((v) => {
            const hl = highlights[v.verse]
            const isSel = selectedVerses.has(v.verse)
            const isBm = bookmarkedVerses.has(v.verse)
            return (
              <p
                key={v.verse}
                onClick={() => onToggleSelectVerse(v.verse)}
                className={`cursor-pointer rounded px-1.5 py-0.5 transition ${
                  isSel ? 'ring-2 ring-[#7041A5] bg-[#7041A5]/10' : 'hover:bg-[#E7DAC0]/45'
                }`}
                style={hl ? { backgroundColor: `${hl}33` } : undefined}
              >
                <sup className="font-sans text-[10px] font-bold text-[#7041A5] mr-1.5">{v.verse}</sup>
                <span>{v.text}</span>
                {isBm ? <Bookmark className="inline h-3 w-3 ml-1.5 text-[#7041A5] fill-current" /> : null}
              </p>
            )
          })}
          {pageVerses.length === 0 ? (
            <p className="italic text-xs text-[#8A7B68] pt-8 text-center">End of {bookName} {chapter}</p>
          ) : null}
        </div>
      </div>

      <div className="pt-3 border-t border-[#E6DAC4] flex items-center justify-between text-[11px] font-serif text-[#7A6852]">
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
            Spread {spreadIndex + 1} of {totalSpreads} • Click any verse to select for slides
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

        <div className="relative grid grid-cols-1 md:grid-cols-2 rounded-2xl overflow-hidden shadow-[0_18px_45px_rgba(0,0,0,0.65)] bg-[#F7EEDB]">
          {/* Left Page */}
          <div
            className="relative min-h-[440px] sm:min-h-[540px] border-b md:border-b-0 md:border-r border-[#D2C2A6]"
            style={{
              background:
                'radial-gradient(circle at 20% 20%, #FCF7EC 0%, #F4E9D2 100%)',
              boxShadow: 'inset -20px 0 32px rgba(92, 68, 42, 0.14)',
            }}
          >
            {renderPageContent(leftVerses, leftPageIdx + 1)}
            <button
              type="button"
              onClick={turnPrev}
              aria-label="Previous page"
              className="absolute left-2 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-[#2C1B18]/10 hover:bg-[#7041A5]/25 text-[#3B2A1E] flex items-center justify-center transition"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          </div>

          {/* Right Page */}
          <div
            className="relative min-h-[440px] sm:min-h-[540px]"
            style={{
              background:
                'radial-gradient(circle at 80% 20%, #FCF7EC 0%, #F4E9D2 100%)',
              boxShadow: 'inset 20px 0 32px rgba(92, 68, 42, 0.14)',
            }}
          >
            {renderPageContent(rightVerses, rightPageIdx + 1)}
            <button
              type="button"
              onClick={turnNext}
              aria-label="Next page"
              className="absolute right-2 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-[#2C1B18]/10 hover:bg-[#7041A5]/25 text-[#3B2A1E] flex items-center justify-center transition"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          {/* 3D Turning Page Leaf Animation */}
          {!lightweight && flipState !== 'idle' ? (
            <div
              className="hidden md:block absolute top-0 right-0 w-1/2 h-full origin-left z-30 pointer-events-none"
              style={{
                transformStyle: 'preserve-3d',
                animation:
                  flipState === 'next'
                    ? 'lcFlipNext 0.52s cubic-bezier(0.45, 0.05, 0.25, 1) forwards'
                    : 'lcFlipPrev 0.52s cubic-bezier(0.45, 0.05, 0.25, 1) forwards',
              }}
            >
              <div
                className="absolute inset-0 bg-[#F7EEDB] border-l border-[#C9B796] shadow-2xl"
                style={{
                  backfaceVisibility: 'hidden',
                  boxShadow: '-12px 0 35px rgba(0,0,0,0.3)',
                }}
              >
                {renderPageContent(pages[flipLeaf.frontPageIdx] ?? [], flipLeaf.frontPageIdx + 1)}
              </div>
              <div
                className="absolute inset-0 bg-[#F3E6CE] border-r border-[#C9B796]"
                style={{
                  backfaceVisibility: 'hidden',
                  transform: 'rotateY(180deg)',
                  boxShadow: '12px 0 35px rgba(0,0,0,0.28)',
                }}
              >
                {renderPageContent(pages[flipLeaf.backPageIdx] ?? [], flipLeaf.backPageIdx + 1)}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <style>{`
        @keyframes lcFlipNext {
          0% { transform: rotateY(0deg); }
          100% { transform: rotateY(-180deg); }
        }
        @keyframes lcFlipPrev {
          0% { transform: rotateY(-180deg); }
          100% { transform: rotateY(0deg); }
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
          {spreadIndex === 0 ? 'Previous Chapter' : 'Previous Page'}
        </button>

        <div className="flex items-center gap-1.5">
          {Array.from({ length: totalSpreads }, (_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setSpreadIndex(idx)}
              className={`h-2.5 rounded-full transition-all ${
                spreadIndex === idx ? 'w-7 bg-[#8B5CF6]' : 'w-2.5 bg-[var(--lc-border)]'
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
          {spreadIndex + 1 >= totalSpreads ? 'Next Chapter' : 'Next Page'}
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
