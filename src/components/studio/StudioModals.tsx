import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { Download, Loader2, Search, Star, Upload, X } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { exportDeckAsZip, exportDeckToPdf, exportDeckToPptx, exportSingleSlideImage } from '../../lib/exporter'
import type { PptxExportReport } from '../../lib/pptxExporter'
import {
  ensureGoogleFontLoaded,
  hydrateSavedCustomFonts,
  registerCustomFontFromFile,
  WORLD_FONTS,
} from '../../lib/fonts'
import { optimizeImageForUpload } from '../../lib/imageOptimizer'
import { AutoResizeTextarea } from '../ui/AutoResizeTextarea'
import { EmptyState } from '../ui/StateViews'
import { blocksToStudioSlides, parseLyricsToBlocks } from '../../lib/lyricSplitter'
import { createBlankDeck, createBlankSlide } from '../../lib/studioLifecycle'
import { getSongDetailUnified, listSongsUnified } from '../../services/songStore'
import type { Song } from '../../types/database'
import {
  createDefaultBackground,
  createDefaultSlide,
  DIMENSION_PRESETS,
  type ContentCategory,
  type PresentationDeck,
  type SlideBackground,
  type StudioSlide,
} from '../../types/studio'

export function ExportModal({
  deck,
  currentSlide,
  onClose,
}: {
  deck: PresentationDeck
  currentSlide: StudioSlide
  onClose: () => void
}) {
  const [format, setFormat] = useState<'png' | 'jpg' | 'svg' | 'pdf' | 'pptx' | 'zip_png' | 'zip_svg'>('pdf')
  const [scope, setScope] = useState<'current' | 'all'>('all')
  const [pdfQuality, setPdfQuality] = useState<'standard' | 'high' | 'print'>('high')
  const [transparentBg, setTransparentBg] = useState(false)
  const [marginPt, setMarginPt] = useState(0)
  const [bleedMarks, setBleedMarks] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [pptxReport, setPptxReport] = useState<PptxExportReport | null>(null)

  const handleExport = async () => {
    setExportError(null)
    setPptxReport(null)
    setProgress(5)
    const slides = scope === 'current' ? [currentSlide] : deck.slides
    try {
      if (format === 'png' || format === 'jpg' || format === 'svg') {
        await exportSingleSlideImage(currentSlide, deck.title, deck.width, deck.height, format, {
          scale: 1,
          quality: 0.94,
          transparentBg,
          headerFooter: deck.headerFooter,
        })
        setProgress(100)
      } else if (format === 'pptx') {
        const res = await exportDeckToPptx(deck, slides, {
          onProgress: (p) => setProgress(p),
        })
        setProgress(null)
        setPptxReport(res.report)
        if (res.report.rasterizedFallbacks.length === 0 && res.report.unsupportedNotes.length === 0) {
          setTimeout(() => {
            onClose()
          }, 600)
        }
        return
      } else if (format === 'zip_png' || format === 'zip_svg') {
        await exportDeckAsZip(
          deck,
          slides,
          format === 'zip_svg' ? 'svg' : 'png',
          (p) => setProgress(p),
          { scale: 1, transparentBg }
        )
      } else {
        await exportDeckToPdf(deck, slides, {
          quality: pdfQuality,
          marginPt,
          bleedMarks,
          onProgress: (p) => setProgress(p),
        })
      }
      setTimeout(() => {
        setProgress(null)
        onClose()
      }, 450)
    } catch (err) {
      setProgress(null)
      setExportError(err instanceof Error ? err.message : 'Export failed. Please try another format.')
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Presentation"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="lc-card max-w-md w-full p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-base">Export Presentation</h2>
          <button type="button" onClick={onClose} aria-label="Close export modal" className="p-1">
            <X className="h-4 w-4" />
          </button>
        </div>

        {exportError ? (
          <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
            {exportError}
          </div>
        ) : null}

        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <label className="font-semibold">Format</label>
            <select
              value={format}
              onChange={(e) => {
                setFormat(e.target.value as typeof format)
                setPptxReport(null)
              }}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="pdf">PDF Document (Standard / High / Print)</option>
              <option value="pptx">PowerPoint Presentation (.pptx)</option>
              <option value="png">PNG Image (Current Slide)</option>
              <option value="jpg">JPG Image (Current Slide)</option>
              <option value="svg">Editable Vector SVG (Current Slide)</option>
              <option value="zip_png">ZIP Archive (All PNG Slides)</option>
              <option value="zip_svg">ZIP Archive (All Editable SVG Slides)</option>
            </select>
          </div>

          {format === 'pdf' || format === 'pptx' || format.startsWith('zip') ? (
            <div className="space-y-1">
              <label className="font-semibold">Slides to Export</label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as 'current' | 'all')}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              >
                <option value="all">Entire Presentation ({deck.slides.length} slides)</option>
                <option value="current">Current Slide Only</option>
              </select>
            </div>
          ) : null}

          {format === 'pdf' ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="font-semibold">PDF Quality</label>
                <select
                  value={pdfQuality}
                  onChange={(e) => setPdfQuality(e.target.value as typeof pdfQuality)}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                >
                  <option value="standard">Standard (Compact)</option>
                  <option value="high">High Quality</option>
                  <option value="print">Print Quality (300 DPI eq.)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Page Margin (pt)</label>
                <input
                  type="number"
                  min={0}
                  max={72}
                  value={marginPt}
                  onChange={(e) => setMarginPt(Number(e.target.value))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
              <label className="col-span-2 flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bleedMarks}
                  onChange={(e) => setBleedMarks(e.target.checked)}
                  className="accent-[#7041A5]"
                />
                <span>Include print trim/bleed border (when margin ≥ 10pt)</span>
              </label>
            </div>
          ) : null}

          {(format === 'png' || format === 'svg' || format === 'zip_png' || format === 'zip_svg') ? (
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={transparentBg}
                onChange={(e) => setTransparentBg(e.target.checked)}
                className="accent-[#7041A5]"
              />
              <span>Transparent background (for video switchers / overlays)</span>
            </label>
          ) : null}

          <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 text-[11px] text-[var(--lc-text-muted)] space-y-1">
            <p className="font-semibold text-[var(--lc-text)]">Export Capability Notes</p>
            <p>
              • PNG, JPG, PDF, and SVG include slide backgrounds, wrapped text, typography styles, and enabled headers/footers.
            </p>
            <p>
              • PPTX exports native text boxes, shapes, transitions, and speaker notes (rasterizing complex layered effects where PowerPoint differs). Animations play in Live Presenter.
            </p>
          </div>
        </div>

        {progress !== null ? (
          <div className="space-y-1">
            <div className="h-2 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-[#8B5CF6] transition-all" style={{ width: `${progress}%` }} />
            </div>
            <p className="text-[11px] text-center text-[#C4A5FF]">Rendering & packaging... {progress}%</p>
          </div>
        ) : null}

        {pptxReport ? (
          <div className="rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/15 p-3.5 space-y-2 text-xs">
            <p className="font-bold text-[#C4A5FF]">
              PowerPoint Export Complete ({pptxReport.slideCount} slide{pptxReport.slideCount === 1 ? '' : 's'})
            </p>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Native elements: {pptxReport.nativeTextBoxes} text boxes, {pptxReport.nativeShapes} shapes,{' '}
              {pptxReport.nativeImages} embedded images, {pptxReport.nativeTransitions} slide transitions,{' '}
              {pptxReport.speakerNotesCount} speaker notes.
            </p>
            {pptxReport.rasterizedFallbacks.length > 0 ? (
              <div className="text-[11px] text-amber-200 space-y-0.5">
                <p className="font-semibold">Rendered Fallbacks Used:</p>
                {pptxReport.rasterizedFallbacks.slice(0, 4).map((fb, idx) => (
                  <p key={idx}>• {fb.slideLabel}: {fb.reason}</p>
                ))}
              </div>
            ) : null}
            {pptxReport.unsupportedNotes.length > 0 ? (
              <div className="text-[11px] text-[var(--lc-text-muted)] space-y-0.5 max-h-24 overflow-y-auto">
                <p className="font-semibold text-[var(--lc-text)]">Compatibility Notes:</p>
                {pptxReport.unsupportedNotes.map((note, idx) => (
                  <p key={idx}>• {note}</p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          onClick={handleExport}
          disabled={progress !== null}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 text-xs font-semibold"
        >
          {progress !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          Download Free Export
        </button>
      </div>
    </div>
  )
}

export function WorldFontsModal({
  sampleText,
  onSelectFont,
  onClose,
}: {
  sampleText: string
  onSelectFont: (family: string, applyAllSlides: boolean) => void
  onClose: () => void
}) {
  const { user } = useAuth()
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('All')
  const [language, setLanguage] = useState('All')
  const favKey = user?.id ? `lc-fav-fonts:${user.id}` : 'lc-fav-fonts'
  const [favourites, setFavourites] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(favKey) || localStorage.getItem('lc-fav-fonts') || '[]')
    } catch {
      return []
    }
  })
  const [customFonts, setCustomFonts] = useState<{ family: string }[]>([])
  const [applyAll, setApplyAll] = useState(false)

  useEffect(() => {
    let active = true
    void hydrateSavedCustomFonts(user?.id).then((saved) => {
      if (!active) return
      setCustomFonts(saved.map((item) => ({ family: item.family })))
    })
    return () => {
      active = false
    }
  }, [user?.id])

  const toggleFav = (family: string) => {
    const next = favourites.includes(family)
      ? favourites.filter((f) => f !== family)
      : [...favourites, family]
    setFavourites(next)
    localStorage.setItem(favKey, JSON.stringify(next))
  }

  const handleUploadFont = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const family = await registerCustomFontFromFile(file, user?.id)
    setCustomFonts((prev) => [{ family }, ...prev.filter((f) => f.family !== family)])
    e.target.value = ''
  }

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(WORLD_FONTS.map((f) => f.category)))],
    []
  )
  const languages = useMemo(
    () => ['All', ...Array.from(new Set(WORLD_FONTS.flatMap((f) => f.languages)))],
    []
  )

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim()
    return WORLD_FONTS.filter((f) => {
      if (category !== 'All' && f.category !== category) return false
      if (language !== 'All' && !f.languages.includes(language)) return false
      if (q && !f.family.toLowerCase().includes(q) && !f.languages.join(' ').toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [search, category, language])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="lc-card max-w-3xl w-full p-6 space-y-4 max-h-[88vh] flex flex-col">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-bold text-base">World Worship Typography Library</h2>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Previewed with actual worship lyrics. Upload your own TTF, OTF, or WOFF2 font files.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
          <div className="relative sm:col-span-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search fonts or scripts (Hindi, Arabic, Greek...)"
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-8 pr-3 py-2"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c === 'All' ? 'All Categories' : c}
              </option>
            ))}
          </select>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
          >
            {languages.map((l) => (
              <option key={l} value={l}>
                {l === 'All' ? 'All Languages' : l}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2 rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/15 px-3 py-1.5 text-[#C4A5FF] cursor-pointer font-semibold">
            <Upload className="h-3.5 w-3.5" />
            <span>Upload TTF / OTF / WOFF2</span>
            <input type="file" accept=".ttf,.otf,.woff2" onChange={handleUploadFont} className="hidden" />
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={applyAll}
              onChange={(e) => setApplyAll(e.target.checked)}
              className="accent-[#7041A5]"
            />
            <span>Apply font to all slides in deck</span>
          </label>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          {customFonts.map((cf) => (
            <div
              key={cf.family}
              className="rounded-xl border border-[#8B5CF6]/45 bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-xs font-bold text-[#C4A5FF]">{cf.family} (Uploaded)</p>
                <p className="text-lg mt-1" style={{ fontFamily: `"${cf.family}", sans-serif` }}>
                  {sampleText || 'Holy, holy, holy! Lord God Almighty!'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSelectFont(cf.family, applyAll)
                  onClose()
                }}
                className="rounded-xl bg-[#7041A5] text-white px-3 py-1.5 text-xs font-semibold"
              >
                Apply
              </button>
            </div>
          ))}

          {filtered.map((font) => {
            ensureGoogleFontLoaded(font.family)
            const isFav = favourites.includes(font.family)
            const previewLine =
              font.languages.includes('English') && sampleText
                ? sampleText.split('\n')[0]
                : font.sampleLyric
            return (
              <div
                key={font.family}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-3 hover:border-[#8B5CF6]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[11px] text-[var(--lc-text-muted)]">
                    <span className="font-bold text-[var(--lc-text)]">{font.family}</span>
                    <span>• {font.category}</span>
                    <span>• {font.languages.slice(0, 3).join(', ')}</span>
                    <span className="text-emerald-400">• {font.license}</span>
                  </div>
                  <p
                    className="text-lg sm:text-xl mt-1 truncate"
                    style={{ fontFamily: `"${font.family}", sans-serif` }}
                  >
                    {previewLine}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleFav(font.family)}
                    className={`p-1.5 rounded-lg ${isFav ? 'text-amber-400' : 'text-[var(--lc-text-muted)]'}`}
                    title="Favourite font"
                  >
                    <Star className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectFont(font.family, applyAll)
                      onClose()
                    }}
                    className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 text-xs font-semibold"
                  >
                    Use
                  </button>
                </div>
              </div>
            )
          })}

          {filtered.length === 0 && customFonts.length === 0 ? (
            <EmptyState
              title="No matching worship fonts"
              description="Try another language script, font style, or upload your own TTF/OTF/WOFF2 font."
            />
          ) : null}
        </div>
      </div>
    </div>
  )
}

export function LyricImportModal({
  onImportSlides,
  onClose,
}: {
  onImportSlides: (slides: StudioSlide[], title?: string) => void
  onClose: () => void
}) {
  const { user } = useAuth()
  const [rawLyrics, setRawLyrics] = useState('')
  const [secondLangLyrics, setSecondLangLyrics] = useState('')
  const [dualLang, setDualLang] = useState(false)
  const [linesPerSlide, setLinesPerSlide] = useState(2)
  const [songQuery, setSongQuery] = useState('')
  const [songResults, setSongResults] = useState<Song[]>([])

  const searchSongs = async (q: string) => {
    setSongQuery(q)
    if (q.trim().length < 2) {
      setSongResults([])
      return
    }
    const all = await listSongsUnified(user?.id)
    const lower = q.trim().toLowerCase()
    setSongResults(
      all
        .filter(
          (s) =>
            s.title.toLowerCase().includes(lower) ||
            s.artist_name.toLowerCase().includes(lower)
        )
        .slice(0, 8)
    )
  }

  const pickSong = async (song: Song) => {
    const detail = await getSongDetailUnified(song.slug || song.id, user?.id)
    if (detail.sections.length > 0) {
      const formatted = detail.sections
        .map((s) => `[${s.section_label}]\n${s.content}`)
        .join('\n\n')
      setRawLyrics(formatted)
    } else {
      setRawLyrics(`[Title]\n${song.title}\n${song.artist_name}\n\n[Verse 1]\nAdd licensed lyrics here`)
    }
    setSongResults([])
  }

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const text = await file.text()
    setRawLyrics(text.replace(/\[[^\]]+\]/g, (m) => (m.length > 18 ? m : '')))
  }

  const handleGenerate = () => {
    const primaryBlocks = parseLyricsToBlocks(rawLyrics)
    if (primaryBlocks.length === 0) return
    const secondaryBlocks = dualLang && secondLangLyrics.trim() ? parseLyricsToBlocks(secondLangLyrics) : undefined
    const slides = blocksToStudioSlides(primaryBlocks, linesPerSlide, secondaryBlocks)
    onImportSlides(slides)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="lc-card max-w-2xl w-full p-6 space-y-4 max-h-[88vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-base">Import Song Lyrics & Auto-Slice Slides</h2>
          <button type="button" onClick={onClose} className="p-1">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2 text-xs">
          <label className="font-semibold">Search LyricalChurch Song Library</label>
          <input
            value={songQuery}
            onChange={(e) => searchSongs(e.target.value)}
            placeholder="Type song title (e.g. Amazing Grace, Holy, Holy, Holy)..."
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          {songResults.length > 0 ? (
            <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] divide-y divide-[var(--lc-border)]">
              {songResults.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => pickSong(s)}
                  className="w-full text-left px-3 py-2 hover:bg-[#7041A5]/15 flex justify-between"
                >
                  <span className="font-semibold">{s.title}</span>
                  <span className="text-[var(--lc-text-muted)]">{s.artist_name}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 cursor-pointer">
            <Upload className="h-3.5 w-3.5 text-[#C4A5FF]" />
            <span>Upload .txt / .cho lyrics file</span>
            <input type="file" accept=".txt,.cho,.pro" onChange={handleFileUpload} className="hidden" />
          </label>

          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={dualLang}
                onChange={(e) => setDualLang(e.target.checked)}
                className="accent-[#7041A5]"
              />
              <span>Dual-Language Mode</span>
            </label>
            <select
              aria-label="Lines per slide"
              value={linesPerSlide}
              onChange={(e) => setLinesPerSlide(Number(e.target.value))}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
            >
              <option value={1}>1 Line / Slide</option>
              <option value={2}>2 Lines / Slide</option>
              <option value={3}>3 Lines / Slide</option>
              <option value={4}>4 Lines / Slide</option>
            </select>
          </div>
        </div>

        <div className={dualLang ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''}>
          <AutoResizeTextarea
            minRows={8}
            value={rawLyrics}
            onChange={(e) => setRawLyrics(e.target.value)}
            placeholder={`Paste lyrics with optional section headers:\n\n[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me\n\n[Chorus]\n...`}
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-xs leading-relaxed"
          />
          {dualLang ? (
            <AutoResizeTextarea
              minRows={8}
              value={secondLangLyrics}
              onChange={(e) => setSecondLangLyrics(e.target.value)}
              placeholder="Paste matching Hindi / Konkani / Marathi translation..."
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-xs leading-relaxed"
            />
          ) : null}
        </div>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={!rawLyrics.trim()}
          className="w-full rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 text-xs font-semibold disabled:opacity-50"
        >
          Generate Worship Slides (Word-Safe Splitting)
        </button>
      </div>
    </div>
  )
}

export const BUILTIN_BG_PRESETS: Array<{ title: string; category: string; bg: Partial<SlideBackground> }> = [
  { title: 'Sanctuary Violet Aura', category: 'Sanctuary', bg: { type: 'gradient', value: 'radial-gradient(circle at 22% 20%, #7041A5 0%, #24163b 45%, #101014 100%)', overlayOpacity: 0.2 } },
  { title: 'Deep Cathedral Night', category: 'Dark', bg: { type: 'gradient', value: 'linear-gradient(135deg, #101014 0%, #26183b 55%, #191920 100%)', overlayOpacity: 0.15 } },
  { title: 'Mountain Dawn', category: 'Mountains', bg: { type: 'gradient', value: 'linear-gradient(180deg, #1e1b4b 0%, #6d28d9 52%, #31102f 100%)', overlayOpacity: 0.25 } },
  { title: 'Still Waters Ocean', category: 'Ocean', bg: { type: 'gradient', value: 'linear-gradient(160deg, #0f172a 0%, #1e3a5f 50%, #0b1120 100%)', overlayOpacity: 0.25 } },
  { title: 'Heavenly Sky Glow', category: 'Sky', bg: { type: 'gradient', value: 'radial-gradient(ellipse at top, #8b5cf6 0%, #312e81 48%, #0f1016 100%)', overlayOpacity: 0.2 } },
  { title: 'Adoration Candlelight', category: 'Light Effects', bg: { type: 'gradient', value: 'radial-gradient(circle at 50% 35%, #92400e 0%, #271711 58%, #101014 100%)', overlayOpacity: 0.25 } },
  { title: 'Clean Liturgy Parchment', category: 'Print', bg: { type: 'solid', value: '#F7F6FA', overlayOpacity: 0 } },
]

export function BackgroundGeneratorModal({
  currentBg,
  onApplyBackground,
  onClose,
}: {
  currentBg: SlideBackground
  onApplyBackground: (bg: SlideBackground, applyAll: boolean) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<SlideBackground>({ ...currentBg })
  const [gradStart, setGradStart] = useState('#7041A5')
  const [gradEnd, setGradEnd] = useState('#101014')
  const [gradAngle, setGradAngle] = useState(135)
  const [applyAll, setApplyAll] = useState(false)
  const [compressInfo, setCompressInfo] = useState<string | null>(null)

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const opt = await optimizeImageForUpload(file, 1920, 0.84)
    setDraft((prev) => ({ ...prev, type: 'image', value: opt.dataUrl }))
    setCompressInfo(
      `Optimized locally: ${(opt.originalBytes / 1024).toFixed(0)}KB → ${(opt.compressedBytes / 1024).toFixed(0)}KB`
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="lc-card max-w-2xl w-full p-6 space-y-4 max-h-[88vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-base">Worship Background Generator</h2>
          <button type="button" onClick={onClose} className="p-1">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Preview */}
        <div className="relative h-36 rounded-2xl overflow-hidden border border-[var(--lc-border)]">
          <div
            className="absolute inset-0"
            style={{
              background: draft.type === 'image' ? `url(${draft.value}) center/cover no-repeat` : draft.value,
              filter: `blur(${draft.blur}px) brightness(${draft.brightness}%) contrast(${draft.contrast}%) saturate(${draft.saturation}%)`,
            }}
          />
          <div
            className="absolute inset-0"
            style={{ backgroundColor: draft.overlayColor, opacity: draft.overlayOpacity }}
          />
          <div className="relative z-10 h-full flex items-center justify-center text-white font-bold text-lg drop-shadow">
            Sample Worship Lyric Readability
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {BUILTIN_BG_PRESETS.map((p) => (
            <button
              key={p.title}
              type="button"
              onClick={() => setDraft((prev) => ({ ...prev, ...p.bg }))}
              className="rounded-xl border border-[var(--lc-border)] p-2 text-left hover:border-[#8B5CF6] space-y-1"
            >
              <div className="h-10 rounded-lg" style={{ background: p.bg.value }} />
              <p className="font-medium truncate text-[11px]">{p.title}</p>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-2 border-t border-[var(--lc-border)]">
          <div className="space-y-2">
            <p className="font-semibold">Custom Gradient Builder</p>
            <div className="flex items-center gap-2">
              <input type="color" value={gradStart} onChange={(e) => setGradStart(e.target.value)} />
              <input type="color" value={gradEnd} onChange={(e) => setGradEnd(e.target.value)} />
              <input
                type="range"
                min={0}
                max={360}
                value={gradAngle}
                onChange={(e) => setGradAngle(Number(e.target.value))}
                className="flex-1 accent-[#7041A5]"
              />
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    type: 'gradient',
                    value: `linear-gradient(${gradAngle}deg, ${gradStart} 0%, ${gradEnd} 100%)`,
                  }))
                }
                className="rounded-lg bg-[#7041A5] text-white px-2.5 py-1 font-semibold"
              >
                Apply
              </button>
            </div>
            <label className="inline-flex items-center gap-2 rounded-xl border border-[var(--lc-border)] px-3 py-2 cursor-pointer">
              <Upload className="h-3.5 w-3.5 text-[#C4A5FF]" />
              <span>Upload Photo (Auto-Compressed)</span>
              <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
            </label>
            {compressInfo ? <p className="text-[11px] text-emerald-400">{compressInfo}</p> : null}
          </div>

          <div className="space-y-2">
            <p className="font-semibold">Readability Overlay & Filters</p>
            <label className="flex items-center justify-between gap-2">
              <span>Dark Overlay ({Math.round(draft.overlayOpacity * 100)}%)</span>
              <input
                type="range"
                min={0}
                max={85}
                value={Math.round(draft.overlayOpacity * 100)}
                onChange={(e) => setDraft((d) => ({ ...d, overlayOpacity: Number(e.target.value) / 100 }))}
                className="w-32 accent-[#7041A5]"
              />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Blur ({draft.blur}px)</span>
              <input
                type="range"
                min={0}
                max={24}
                value={draft.blur}
                onChange={(e) => setDraft((d) => ({ ...d, blur: Number(e.target.value) }))}
                className="w-32 accent-[#7041A5]"
              />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Brightness ({draft.brightness}%)</span>
              <input
                type="range"
                min={30}
                max={160}
                value={draft.brightness}
                onChange={(e) => setDraft((d) => ({ ...d, brightness: Number(e.target.value) }))}
                className="w-32 accent-[#7041A5]"
              />
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={applyAll}
              onChange={(e) => setApplyAll(e.target.checked)}
              className="accent-[#7041A5]"
            />
            <span>Apply background to all slides</span>
          </label>

          <button
            type="button"
            onClick={() => {
              onApplyBackground(draft, applyAll)
              onClose()
            }}
            className="rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-5 py-2 text-xs font-semibold"
          >
            Apply Background
          </button>
        </div>
      </div>
    </div>
  )
}

export function DimensionsModal({
  deck,
  onApply,
  onClose,
}: {
  deck: PresentationDeck
  onApply: (preset: PresentationDeck['aspectRatio'], width: number, height: number, unit: 'px' | 'mm' | 'in') => void
  onClose: () => void
}) {
  const [preset, setPreset] = useState(deck.aspectRatio)
  const [width, setWidth] = useState(deck.width)
  const [height, setHeight] = useState(deck.height)
  const [unit, setUnit] = useState<'px' | 'mm' | 'in'>(deck.unit)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="lc-card max-w-md w-full p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-base">Presentation Dimensions</h2>
          <button type="button" onClick={onClose} className="p-1">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          {DIMENSION_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setPreset(p.id)
                if (p.id !== 'custom') {
                  setWidth(p.width)
                  setHeight(p.height)
                  setUnit(p.unit)
                }
              }}
              className={`rounded-xl border p-2.5 text-left transition ${
                preset === p.id ? 'border-[#8B5CF6] bg-[#7041A5]/20 text-[#C4A5FF]' : 'border-[var(--lc-border)]'
              }`}
            >
              <p className="font-semibold">{p.label}</p>
              <p className="text-[10px] opacity-75">
                {p.width} × {p.height} {p.unit}
              </p>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="space-y-1">
            <label className="font-semibold">Width</label>
            <input
              type="number"
              min={200}
              max={6000}
              value={width}
              onChange={(e) => {
                setPreset('custom')
                setWidth(Number(e.target.value))
              }}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold">Height</label>
            <input
              type="number"
              min={200}
              max={6000}
              value={height}
              onChange={(e) => {
                setPreset('custom')
                setHeight(Number(e.target.value))
              }}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold">Unit</label>
            <select
              value={unit}
              onChange={(e) => setUnit(e.target.value as 'px' | 'mm' | 'in')}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-2"
            >
              <option value="px">px</option>
              <option value="mm">mm</option>
              <option value="in">in</option>
            </select>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            onApply(preset, width, height, unit)
            onClose()
          }}
          className="w-full rounded-xl bg-[#7041A5] text-white py-2.5 text-xs font-semibold"
        >
          Apply Canvas Dimensions
        </button>
      </div>
    </div>
  )
}

export function NewPresentationWizardModal({
  onCreateDeck,
  onClose,
}: {
  onCreateDeck: (deck: PresentationDeck) => void
  onClose: () => void
}) {
  const [title, setTitle] = useState('Untitled Presentation')
  const [category, setCategory] = useState<ContentCategory>('worship_lyrics')
  const [aspect, setAspect] = useState<PresentationDeck['aspectRatio']>('16:9')
  const [width, setWidth] = useState(1920)
  const [height, setHeight] = useState(1080)
  const [unit, setUnit] = useState<'px' | 'mm' | 'in'>('px')
  const [bgIndex, setBgIndex] = useState(0)
  const [includeTitleSlide, setIncludeTitleSlide] = useState(false)
  const [rawLyrics, setRawLyrics] = useState('')
  const [linesPerSlide, setLinesPerSlide] = useState(2)
  const [churchName, setChurchName] = useState('')
  const [eventName, setEventName] = useState('')

  const handleStartBlank = () => {
    const bgPreset = BUILTIN_BG_PRESETS[bgIndex] ?? BUILTIN_BG_PRESETS[0]
    onCreateDeck(
      createBlankDeck({
        title: title.trim() || 'Untitled Presentation',
        contentCategory: category,
        aspectRatio: aspect,
        width,
        height,
        unit,
        headerFooter: {
          churchName: churchName.trim(),
          eventName: eventName.trim(),
          showHeader: Boolean(churchName.trim() || eventName.trim()),
        },
        background: bgPreset.bg,
      })
    )
    onClose()
  }

  const handleCreate = () => {
    const bgPreset = BUILTIN_BG_PRESETS[bgIndex] ?? BUILTIN_BG_PRESETS[0]
    let slides: StudioSlide[] = []
    if (rawLyrics.trim()) {
      slides = blocksToStudioSlides(parseLyricsToBlocks(rawLyrics), linesPerSlide).map((s) => ({
        ...s,
        background: createDefaultBackground(bgPreset.bg),
      }))
    } else if (includeTitleSlide) {
      slides = [
        {
          ...createDefaultSlide('Title Slide', title.trim() || 'Untitled Presentation', eventName.trim()),
          background: createDefaultBackground(bgPreset.bg),
        },
      ]
    } else {
      slides = [createBlankSlide('Slide 1', bgPreset.bg)]
    }

    onCreateDeck({
      id: crypto.randomUUID(),
      title: title.trim() || 'Untitled Presentation',
      contentCategory: category,
      aspectRatio: aspect,
      width,
      height,
      unit,
      headerFooter: {
        churchName: churchName.trim(),
        eventName: eventName.trim(),
        showHeader: Boolean(churchName.trim() || eventName.trim()),
      },
      slides,
      updatedAt: new Date().toISOString(),
    })
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="lc-card max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-bold text-lg">Create New Presentation</h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Start with an empty blank canvas or configure dimensions, background, and initial lyrics.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1">
            <X className="h-5 w-5" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleStartBlank}
          className="w-full rounded-xl border border-[#8B5CF6]/55 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 text-[#C4A5FF] py-2.5 text-xs font-semibold transition"
        >
          Start Blank Presentation (Empty Canvas)
        </button>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1">
            <label className="font-semibold">Presentation Name</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold">Content Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ContentCategory)}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="worship_lyrics">Worship Lyrics</option>
              <option value="bible_verse">Bible Verse</option>
              <option value="bible_passage">Bible Passage</option>
              <option value="christian_quotation">Christian Quotation</option>
              <option value="prayer_slide">Prayer Slide</option>
              <option value="sermon_notes">Sermon Notes</option>
              <option value="reflection">Reflection</option>
              <option value="announcement">Church Announcement</option>
              <option value="event_info">Event Information</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5 text-xs">
          <label className="font-semibold">Dimensions Preset</label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {DIMENSION_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setAspect(p.id)
                  if (p.id !== 'custom') {
                    setWidth(p.width)
                    setHeight(p.height)
                    setUnit(p.unit)
                  }
                }}
                className={`rounded-xl border p-2 text-left transition ${
                  aspect === p.id ? 'border-[#8B5CF6] bg-[#7041A5]/20 text-[#C4A5FF]' : 'border-[var(--lc-border)]'
                }`}
              >
                <p className="font-semibold truncate">{p.label}</p>
                <p className="text-[10px] opacity-75">
                  {p.width}×{p.height} {p.unit}
                </p>
              </button>
            ))}
          </div>
          {aspect === 'custom' ? (
            <div className="grid grid-cols-3 gap-2 pt-1">
              <input
                type="number"
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
                placeholder="Width"
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
              />
              <input
                type="number"
                value={height}
                onChange={(e) => setHeight(Number(e.target.value))}
                placeholder="Height"
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
              />
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value as 'px' | 'mm' | 'in')}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
              >
                <option value="px">px</option>
                <option value="mm">mm</option>
                <option value="in">in</option>
              </select>
            </div>
          ) : null}
        </div>

        <div className="space-y-1.5 text-xs">
          <label className="font-semibold">Starting Background</label>
          <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
            {BUILTIN_BG_PRESETS.map((bg, idx) => (
              <button
                key={bg.title}
                type="button"
                onClick={() => setBgIndex(idx)}
                title={bg.title}
                className={`h-10 rounded-xl border-2 transition ${
                  bgIndex === idx ? 'border-[#C4A5FF] scale-105' : 'border-transparent'
                }`}
                style={{ background: bg.bg.value }}
              />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <input
            value={churchName}
            onChange={(e) => setChurchName(e.target.value)}
            placeholder="Church / Ministry Name (optional header)"
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          <input
            value={eventName}
            onChange={(e) => setEventName(e.target.value)}
            placeholder="Event / Service Name (optional)"
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
        </div>

        <div className="space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <label className="font-semibold">Paste Initial Lyrics / Notes (optional — auto-splits into slides)</label>
            <select
              value={linesPerSlide}
              onChange={(e) => setLinesPerSlide(Number(e.target.value))}
              className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1"
            >
              <option value={1}>1 Line / Slide</option>
              <option value={2}>2 Lines / Slide</option>
              <option value={3}>3 Lines / Slide</option>
              <option value={4}>4 Lines / Slide</option>
            </select>
          </div>
          <AutoResizeTextarea
            minRows={4}
            value={rawLyrics}
            onChange={(e) => setRawLyrics(e.target.value)}
            placeholder="Leave blank for an empty canvas, or paste [Verse 1] / [Chorus] lyrics..."
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
          />
          {!rawLyrics.trim() ? (
            <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--lc-text-muted)] pt-1">
              <input
                type="checkbox"
                checked={includeTitleSlide}
                onChange={(e) => setIncludeTitleSlide(e.target.checked)}
                className="accent-[#7041A5]"
              />
              <span>Add starter title text layer using presentation name</span>
            </label>
          ) : null}
        </div>

        <button
          type="button"
          onClick={handleCreate}
          className="w-full rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 text-xs font-semibold"
        >
          Launch Presentation in Studio
        </button>
      </div>
    </div>
  )
}

