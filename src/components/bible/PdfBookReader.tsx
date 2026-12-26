import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  Bookmark,
  BookHeart,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  Minimize2,
  Presentation,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { probeAndLoadPdfSource } from '../../lib/biblePdfLoader'
import { getBibleLocalKV, setBibleLocalKV } from '../../services/localCache'
import { persistDeck } from '../../services/studioStore'
import { createDefaultSlide, createDefaultTextStyle, type PresentationDeck } from '../../types/studio'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString()

export function PdfBookReader({
  pdfUrl,
  editionId,
  title,
  languageLabel,
  mode,
}: {
  pdfUrl: string
  editionId: string
  title: string
  languageLabel: string
  mode: 'book' | 'digital'
}) {
  const { user } = useAuth()
  const navigate = useNavigate()

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [pageNum, setPageNum] = useState(1)
  const [jumpInput, setJumpInput] = useState('1')
  const [zoom, setZoom] = useState(1.25)
  const [loadingDoc, setLoadingDoc] = useState(true)
  const [rendering, setRendering] = useState(false)
  const [loadProgress, setLoadProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const [extractedText, setExtractedText] = useState('')
  const [bookmarks, setBookmarks] = useState<number[]>([])
  const [flipDir, setFlipDir] = useState<'idle' | 'next' | 'prev'>('idle')

  const viewerShellRef = useRef<HTMLDivElement | null>(null)
  const leftCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const rightCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const renderTasksRef = useRef<Array<{ cancel: () => void }>>([])
  const activeDocRef = useRef<(PDFDocumentProxy & { destroy?: () => Promise<void> }) | null>(null)
  const flipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const onFsChange = () => {
      if (typeof document !== 'undefined' && !document.fullscreenElement) {
        setFullscreen((cur) => (cur ? false : cur))
      }
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreen(false)
      }
    }
    document.addEventListener('fullscreenchange', onFsChange)
    window.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      window.removeEventListener('keydown', onEsc)
    }
  }, [])

  const toggleFullscreen = async () => {
    if (!fullscreen) {
      setFullscreen(true)
      try {
        if (viewerShellRef.current?.requestFullscreen) {
          await viewerShellRef.current.requestFullscreen()
        }
      } catch {
        // Fallback CSS fixed fullscreen remains active
      }
    } else {
      setFullscreen(false)
      try {
        if (typeof document !== 'undefined' && document.fullscreenElement) {
          await document.exitFullscreen()
        }
      } catch {
        // Ignore exitFullscreen errors
      }
    }
  }

  const triggerFlip = (dir: 'next' | 'prev') => {
    if (flipTimerRef.current) clearTimeout(flipTimerRef.current)
    setFlipDir(dir)
    flipTimerRef.current = setTimeout(() => {
      setFlipDir('idle')
      flipTimerRef.current = null
    }, 450)
  }

  useEffect(() => {
    return () => {
      if (flipTimerRef.current) clearTimeout(flipTimerRef.current)
    }
  }, [])

  const cancelRenderTasks = () => {
    for (const rt of renderTasksRef.current) {
      try {
        rt.cancel()
      } catch {
        // ignore cancellation cleanup errors
      }
    }
    renderTasksRef.current = []
  }

  useEffect(() => {
    let cancelled = false
    setLoadingDoc(true)
    setError(null)
    setLoadProgress(0)
    setExtractedText('')
    cancelRenderTasks()
    for (const c of [leftCanvasRef.current, rightCanvasRef.current]) {
      if (c) c.getContext('2d')?.clearRect(0, 0, c.width, c.height)
    }
    const abortCtrl = new AbortController()
    let activeTask: ReturnType<typeof pdfjsLib.getDocument> | null = null
    let activeTransport: pdfjsLib.PDFDataRangeTransport | null = null

    const safeDestroyDoc = (doc: (PDFDocumentProxy & { destroy?: () => Promise<void> }) | null) => {
      if (doc && typeof doc.destroy === 'function') {
        void doc.destroy().catch(() => {})
      }
    }

    safeDestroyDoc(activeDocRef.current)
    activeDocRef.current = null
    setPdfDoc(null)

    const formatFriendlyPdfError = (rawErr: unknown): string => {
      const msg = rawErr instanceof Error ? rawErr.message : String(rawErr || '')
      if (msg) {
        console.warn('[LyricalChurch PDF] Document load failed:', msg)
      }
      if (/204|range|network|fetch|aborted|invalid pdf|missing pdf/i.test(msg)) {
        return 'We could not open this PDF automatically. If a browser download extension intercepted the file, disable it for this site or use "Open Local Bible PDF" above.'
      }
      return 'We could not open this PDF right now. Please try again or use "Open Local Bible PDF" above.'
    }

    class BiblePdfRangeTransport extends pdfjsLib.PDFDataRangeTransport {
      private readonly streamUrl: string
      constructor(length: number, initialData: Uint8Array, streamUrl: string) {
        super(length, initialData)
        this.streamUrl = streamUrl
      }
      requestDataRange(begin: number, end: number) {
        if (cancelled || abortCtrl.signal.aborted) return
        void fetch(this.streamUrl, {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { Range: `bytes=${begin}-${Math.max(begin, end - 1)}` },
          signal: abortCtrl.signal,
        })
          .then(async (res) => {
            if (!res.ok || res.status === 204) {
              throw new Error(`HTTP ${res.status} loading PDF byte range ${begin}-${end - 1}`)
            }
            const chunk = new Uint8Array(await res.arrayBuffer())
            if (!cancelled) {
              this.onDataRange(begin, chunk)
            }
          })
          .catch((err) => {
            if (!cancelled && !abortCtrl.signal.aborted) {
              console.warn('[LyricalChurch PDF] Range chunk fetch failed:', err)
              this.onDataRange(begin, null)
            }
          })
      }
    }

    void (async () => {
      try {
        const resolved = await probeAndLoadPdfSource(pdfUrl, abortCtrl.signal, (pct) => {
          if (!cancelled) setLoadProgress(pct)
        })
        if (cancelled) return

        const docOptions =
          resolved.kind === 'range'
            ? (() => {
                const transport = new BiblePdfRangeTransport(
                  resolved.totalLength,
                  resolved.initialData,
                  resolved.url
                )
                activeTransport = transport
                return {
                  range: transport,
                  length: resolved.totalLength,
                  rangeChunkSize: 131072,
                  disableStream: true,
                  standardFontDataUrl: '/pdfjs/standard_fonts/',
                }
              })()
            : {
                data: resolved.bytes,
                disableRange: true,
                disableStream: true,
                standardFontDataUrl: '/pdfjs/standard_fonts/',
              }

        const task = pdfjsLib.getDocument(docOptions)
        activeTask = task
        task.onProgress = (p: { loaded: number; total: number }) => {
          if (p.total > 0 && !cancelled) {
            setLoadProgress(Math.min(100, Math.round((p.loaded / p.total) * 100)))
          }
        }

        const rawDoc = await task.promise
        const doc = rawDoc as PDFDocumentProxy & { destroy?: () => Promise<void> }
        if (cancelled) {
          safeDestroyDoc(doc)
          return
        }
        activeDocRef.current = doc
        setPdfDoc(doc)
        setNumPages(doc.numPages)
        const scope = user?.id ? `${editionId}:${user.id}` : editionId
        const savedPage = await getBibleLocalKV<number>(`pdf_last_page:${scope}`)
        const savedBm = await getBibleLocalKV<number[]>(`pdf_bookmarks:${scope}`)
        if (cancelled) return
        setBookmarks(savedBm ?? [])
        if (savedPage && savedPage >= 1 && savedPage <= doc.numPages) {
          setPageNum(savedPage)
          setJumpInput(String(savedPage))
        } else {
          setPageNum(1)
          setJumpInput('1')
        }
      } catch (err) {
        if (!cancelled && !abortCtrl.signal.aborted) {
          setError(formatFriendlyPdfError(err))
        }
      } finally {
        if (!cancelled) setLoadingDoc(false)
      }
    })()

    return () => {
      cancelled = true
      abortCtrl.abort()
      cancelRenderTasks()
      if (activeTransport && typeof activeTransport.abort === 'function') {
        try {
          activeTransport.abort()
        } catch {
          // ignore abort errors
        }
      }
      if (activeTask && typeof activeTask.destroy === 'function') {
        void activeTask.destroy().catch(() => {})
      }
      safeDestroyDoc(activeDocRef.current)
      activeDocRef.current = null
    }
  }, [pdfUrl, editionId, user?.id, reloadNonce])

  useEffect(() => {
    if (!pdfDoc || loadingDoc) return
    let cancelled = false
    cancelRenderTasks()
    setRendering(true)
    const scope = user?.id ? `${editionId}:${user.id}` : editionId
    void setBibleLocalKV(`pdf_last_page:${scope}`, pageNum)

    const renderPageToCanvas = async (targetPage: number, canvas: HTMLCanvasElement | null) => {
      if (!canvas || targetPage < 1 || targetPage > pdfDoc.numPages) {
        if (canvas) {
          const ctx = canvas.getContext('2d')
          ctx?.clearRect(0, 0, canvas.width, canvas.height)
        }
        return ''
      }
      const page = await pdfDoc.getPage(targetPage)
      if (cancelled) return ''
      const viewport = page.getViewport({ scale: zoom })
      const ctx = canvas.getContext('2d')
      if (!ctx) return ''
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      const renderTask = page.render({ canvasContext: ctx, viewport, canvas })
      renderTasksRef.current.push(renderTask)
      await renderTask.promise
      if (cancelled) return ''
      const textContent = await page.getTextContent()
      return textContent.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    }

    void (async () => {
      try {
        const text1 = await renderPageToCanvas(pageNum, leftCanvasRef.current)
        let text2 = ''
        if (!cancelled && mode === 'book' && pageNum + 1 <= pdfDoc.numPages) {
          text2 = await renderPageToCanvas(pageNum + 1, rightCanvasRef.current)
        }
        if (!cancelled) {
          setExtractedText([text1, text2].filter(Boolean).join('\n\n'))
        }
      } catch (err) {
        const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : ''
        if (!cancelled && name !== 'RenderingCancelledException') {
          setError(err instanceof Error ? err.message : 'Unable to render PDF page.')
        }
      } finally {
        if (!cancelled) setRendering(false)
      }
    })()

    return () => {
      cancelled = true
      cancelRenderTasks()
    }
  }, [pdfDoc, loadingDoc, pageNum, zoom, mode, editionId, user?.id])

  const step = mode === 'book' ? 2 : 1

  const goNext = () => {
    if (pageNum + step > numPages) return
    if (mode === 'book') triggerFlip('next')
    const next = Math.min(numPages, pageNum + step)
    setPageNum(next)
    setJumpInput(String(next))
  }

  const goPrev = () => {
    if (pageNum <= 1) return
    if (mode === 'book') triggerFlip('prev')
    const prev = Math.max(1, pageNum - step)
    setPageNum(prev)
    setJumpInput(String(prev))
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      if (e.key === 'ArrowRight') {
        if (pageNum + step <= numPages) {
          e.preventDefault()
          const next = Math.min(numPages, pageNum + step)
          if (mode === 'book') {
            setFlipDir('next')
            setTimeout(() => setFlipDir('idle'), 450)
          }
          setPageNum(next)
          setJumpInput(String(next))
        }
      } else if (e.key === 'ArrowLeft') {
        if (pageNum > 1) {
          e.preventDefault()
          const prev = Math.max(1, pageNum - step)
          if (mode === 'book') {
            setFlipDir('prev')
            setTimeout(() => setFlipDir('idle'), 450)
          }
          setPageNum(prev)
          setJumpInput(String(prev))
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pageNum, numPages, step, mode])

  const handleJump = (e: FormEvent) => {
    e.preventDefault()
    const target = Math.max(1, Math.min(numPages || 1, Number(jumpInput) || 1))
    setPageNum(target)
    setJumpInput(String(target))
  }

  const toggleBookmark = async () => {
    const scope = user?.id ? `${editionId}:${user.id}` : editionId
    const exists = bookmarks.includes(pageNum)
    const next = exists ? bookmarks.filter((p) => p !== pageNum) : [...bookmarks, pageNum].sort((a, b) => a - b)
    setBookmarks(next)
    await setBibleLocalKV(`pdf_bookmarks:${scope}`, next)
  }

  const sendToPresentation = async () => {
    const content =
      extractedText.trim() ||
      `${title} (${languageLabel}) — Page ${pageNum}`
    const chunks = content.match(/.{1,260}(\s|$)/g) || [content]
    const slides = chunks.slice(0, 6).map((chunk, idx) => {
      const slide = createDefaultSlide(
        `${title} p.${pageNum}${chunks.length > 1 ? ` (${idx + 1})` : ''}`,
        chunk.trim(),
        `${title} • ${languageLabel} • Page ${pageNum}`
      )
      slide.layers[0].textStyle = createDefaultTextStyle({
        fontFamily: 'Noto Sans Devanagari',
        fontSize: 48,
      })
      return slide
    })

    const deck: PresentationDeck = {
      id: crypto.randomUUID(),
      title: `${title} — Page ${pageNum}`,
      contentCategory: 'bible_passage',
      aspectRatio: '16:9',
      width: 1920,
      height: 1080,
      unit: 'px',
      headerFooter: { showFooter: true, eventName: `${title} (${languageLabel})` },
      slides,
      updatedAt: new Date().toISOString(),
    }
    await persistDeck(deck, user?.id)
    navigate(`/studio?deck=${deck.id}`)
  }

  if (loadingDoc) {
    return (
      <div className="lc-card p-10 flex flex-col items-center justify-center gap-3 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-[#8B5CF6]" />
        <p className="text-sm font-semibold">Loading {title} ({languageLabel})...</p>
        <div className="w-64 h-2 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full bg-[#8B5CF6] transition-all" style={{ width: `${loadProgress}%` }} />
        </div>
        <span className="text-xs text-[var(--lc-text-muted)]">{loadProgress}% buffered locally</span>
      </div>
    )
  }

  if (error) {
    return (
      <div className="lc-card p-6 border-red-500/35 text-xs text-red-300 space-y-3">
        <p>Could not open PDF: {error}</p>
        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3.5 py-2 font-semibold"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry Loading PDF
        </button>
      </div>
    )
  }

  const isBookmarked = bookmarks.includes(pageNum)

  return (
    <div
      ref={viewerShellRef}
      className={
        fullscreen
          ? 'fixed inset-0 z-50 bg-[var(--lc-bg)] p-3 sm:p-5 flex flex-col gap-3 overflow-hidden'
          : 'space-y-4'
      }
    >
      {/* Toolbar */}
      <div className="lc-card p-3 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg bg-[#7041A5]/25 text-[#C4A5FF] px-2.5 py-1 font-bold">
            {title} ({languageLabel})
          </span>
          <form onSubmit={handleJump} className="flex items-center gap-1.5">
            <span>Page</span>
            <input
              type="number"
              min={1}
              max={numPages}
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              className="w-16 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1 text-center font-semibold"
            />
            <span className="text-[var(--lc-text-muted)]">/ {numPages}</span>
            <button type="submit" className="rounded-lg bg-[#7041A5] text-white px-2.5 py-1 font-semibold">
              Go
            </button>
          </form>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
            className="p-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6]"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1.25)}
            className="w-12 text-center font-mono rounded-lg py-1 hover:bg-[#7041A5]/15"
            title="Reset zoom to default"
            aria-label="Reset PDF zoom"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
            className="p-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6]"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 font-semibold ${
              fullscreen ? 'border-[#8B5CF6] bg-[#7041A5] text-white' : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
            }`}
            title={fullscreen ? 'Exit PDF fullscreen (Esc)' : 'Open PDF viewer fullscreen'}
            aria-label={fullscreen ? 'Exit PDF fullscreen' : 'Enter PDF fullscreen'}
          >
            {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span>{fullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
          </button>

          <button
            type="button"
            onClick={toggleBookmark}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 font-semibold ${
              isBookmarked ? 'border-[#8B5CF6] bg-[#7041A5]/25 text-[#C4A5FF]' : 'border-[var(--lc-border)]'
            }`}
          >
            <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
            {isBookmarked ? 'Bookmarked' : 'Bookmark'}
          </button>

          <button
            type="button"
            onClick={() =>
              navigate(
                `/journal?ref=${encodeURIComponent(`${title} p.${pageNum}`)}&excerpt=${encodeURIComponent(
                  extractedText.trim().slice(0, 600)
                )}`
              )
            }
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 font-semibold"
          >
            <BookHeart className="h-3.5 w-3.5 text-[#C4A5FF]" />
            Journal Page
          </button>

          <button
            type="button"
            onClick={sendToPresentation}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-3 py-1.5 font-semibold"
          >
            <Presentation className="h-3.5 w-3.5" />
            Create Presentation from Page
          </button>
        </div>
      </div>

      {/* Saved PDF Bookmarks */}
      {bookmarks.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-[var(--lc-text-muted)]">Bookmarks:</span>
          {bookmarks.map((bm) => (
            <button
              key={bm}
              type="button"
              onClick={() => {
                setPageNum(bm)
                setJumpInput(String(bm))
              }}
              className="rounded-lg border border-[#8B5CF6]/35 bg-[#7041A5]/15 px-2 py-0.5 text-[#C4A5FF] font-medium"
            >
              p.{bm}
            </button>
          ))}
        </div>
      ) : null}

      {/* Book Spread or Single Page Canvas */}
      <div
        className={`relative rounded-3xl p-3 sm:p-5 border shadow-2xl overflow-auto ${
          fullscreen ? 'flex-1 min-h-0' : 'max-h-[76vh]'
        } ${
          mode === 'book'
            ? 'border-[#4A2E20] bg-gradient-to-br from-[#2C1B18] via-[#3B231D] to-[#201311]'
            : 'border-[var(--lc-border)] bg-[var(--lc-surface)]'
        }`}
        style={{ perspective: '2000px' }}
      >
        {rendering ? (
          <div className="absolute top-4 right-4 z-20 rounded-full bg-black/70 px-3 py-1 text-[11px] text-[#C4A5FF] flex items-center gap-1.5">
            <Loader2 className="h-3 w-3 animate-spin" /> Rendering page...
          </div>
        ) : null}

        <div
          className={`mx-auto flex flex-col md:flex-row items-start justify-center gap-3 transition-transform duration-300 ${
            flipDir === 'next' ? '[transform:rotateY(-4deg)_scale(0.99)]' : flipDir === 'prev' ? '[transform:rotateY(4deg)_scale(0.99)]' : ''
          }`}
        >
          <div className="bg-white rounded-xl shadow-2xl overflow-hidden shrink-0">
            <canvas ref={leftCanvasRef} className="block" />
          </div>
          {mode === 'book' && pageNum + 1 <= numPages ? (
            <div className="bg-white rounded-xl shadow-2xl overflow-hidden shrink-0">
              <canvas ref={rightCanvasRef} className="block" />
            </div>
          ) : null}
        </div>
      </div>

      {/* Page Controls */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={goPrev}
          disabled={pageNum <= 1}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-4 py-2 text-xs font-semibold disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4" /> Previous Page
        </button>
        <span className="text-xs text-[var(--lc-text-muted)]">
          Showing page {pageNum}
          {mode === 'book' && pageNum + 1 <= numPages ? `–${pageNum + 1}` : ''} of {numPages}
        </span>
        <button
          type="button"
          onClick={goNext}
          disabled={pageNum + step > numPages}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-4 py-2 text-xs font-semibold disabled:opacity-40"
        >
          Next Page <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* Extracted Text Preview */}
      {extractedText ? (
        <details className="lc-card p-4 text-xs">
          <summary className="cursor-pointer font-semibold text-[#C4A5FF]">
            Extracted Text on Page {pageNum} (used for Create Presentation)
          </summary>
          <p className="mt-2 whitespace-pre-line text-[var(--lc-text-muted)] leading-relaxed">{extractedText}</p>
        </details>
      ) : null}
    </div>
  )
}
