import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BookOpen,
  Bookmark,
  BookText,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Highlighter,
  History,
  Link2,
  ListChecks,
  Maximize2,
  Minimize2,
  PenLine,
  Presentation,
  Search,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { BookFlipReader } from '../components/bible/BookFlipReader'
import { BibleProgressSection } from '../components/bible/BibleProgressSection'
const PdfBookReader = lazy(() =>
  import('../components/bible/PdfBookReader').then((m) => ({ default: m.PdfBookReader }))
)
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews'
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import {
  BIBLE_BOOKS,
  BIBLE_CANONS,
  BIBLE_TRANSLATIONS,
  BUILTIN_READING_PLANS,
  getBibleBookMeta,
  getBibleBooksForCanon,
  getVerseOfTheDayRef,
  loadBibleTranslation,
  loadDeuterocanonTexts,
  parseScriptureReference,
  resolveChapterVersesForBook,
  searchBibleVerses,
  VERIFIED_CROSS_REFERENCES,
  type BibleBookData,
  type BibleCanonId,
  type BibleSearchHit,
  type DeuterocanonBookData,
} from '../lib/bible'
import {
  buildBibleProfileSummary,
  loadSavedBibleProgress,
  saveBibleProgress,
  type BibleViewMode,
} from '../lib/bibleProgress'
import { supabase } from '../lib/supabase'
import { getBibleLocalKV, getSyncQueueForUser, setBibleLocalKV } from '../services/localCache'
import { appSyncCoordinator } from '../services/syncEngine'
import { persistDeck } from '../services/studioStore'
import {
  createDefaultBackground,
  createDefaultSlide,
  createDefaultTextStyle,
  DIMENSION_PRESETS,
  type PresentationDeck,
} from '../types/studio'
import type { AspectRatioPreset } from '../types/database'

const HIGHLIGHT_COLORS = [
  { label: 'Violet', hex: '#8B5CF6' },
  { label: 'Amber', hex: '#F59E0B' },
  { label: 'Emerald', hex: '#10B981' },
  { label: 'Rose', hex: '#EC4899' },
]

interface BibleNoteItem {
  id: string
  refKey: string
  label: string
  text: string
  createdAt: string
}

interface ReadingHistoryItem {
  bookId: number
  bookName: string
  chapter: number
  translation: string
  visitedAt: string
}

export function BiblePage() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()

  const [translation, setTranslation] = useState<'KJV' | 'BBE'>('KJV')
  const [pdfEdition, setPdfEdition] = useState<'none' | 'povitr' | 'holy_bible' | 'custom'>('none')
  const [customPdfUrl, setCustomPdfUrl] = useState<string>('')
  const [customPdfName, setCustomPdfName] = useState<string>('')
  const [parallelMode, setParallelMode] = useState(false)
  const [booksData, setBooksData] = useState<BibleBookData[] | null>(null)
  const [deuterocanonMap, setDeuterocanonMap] = useState<Record<string, DeuterocanonBookData> | null>(null)
  const [parallelData, setParallelData] = useState<BibleBookData[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [translationError, setTranslationError] = useState<string | null>(null)

  // First-time users start cleanly at Genesis 1; returning users resume from saved progress.
  const [canon, setCanon] = useState<BibleCanonId>('protestant')
  const [testament, setTestament] = useState<'OT' | 'NT'>('OT')
  const [bookId, setBookId] = useState<number>(1)
  const [chapter, setChapter] = useState<number>(1)
  const [jumpVerse, setJumpVerse] = useState<number | null>(null)
  const [progressReady, setProgressReady] = useState(false)
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestProgressRef = useRef<{
    userId: string
    translation: 'KJV' | 'BBE'
    bookId: number
    chapter: number
    readingMode: 'digital' | 'book'
    viewMode: BibleViewMode
    canon: BibleCanonId
    dirty: boolean
  } | null>(null)
  const customPdfUrlRef = useRef<string>('')

  const [readingMode, setReadingMode] = useState<'digital' | 'book'>('digital')
  const [viewMode, setViewMode] = useState<BibleViewMode>('normal')
  const [digitalTheme, setDigitalTheme] = useState<'dark' | 'light' | 'sepia'>('dark')
  const [fontFamily, setFontFamily] = useState<'serif' | 'sans' | 'cormorant'>('serif')
  const [fontSize, setFontSize] = useState(18)
  const [lineHeight, setLineHeight] = useState(1.75)
  const [readingWidth, setReadingWidth] = useState<'narrow' | 'medium' | 'wide'>('medium')
  const distractionFree = viewMode === 'focus'
  const extendedView = viewMode === 'extend'

  // Tools drawer / side panel
  const [sideTab, setSideTab] = useState<'search' | 'notes' | 'plans' | 'xrefs' | 'history'>('search')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchHits, setSearchHits] = useState<BibleSearchHit[]>([])

  // Personalization state (persisted in IndexedDB + synced to Supabase when signed in)
  const [selectedVerses, setSelectedVerses] = useState<Set<number>>(new Set())
  const [bookmarks, setBookmarks] = useState<string[]>([])
  const [highlights, setHighlights] = useState<Record<string, string>>({})
  const [notes, setNotes] = useState<BibleNoteItem[]>([])
  const [completedChapters, setCompletedChapters] = useState<string[]>([])
  const [history, setHistory] = useState<ReadingHistoryItem[]>([])

  const [noteInput, setNoteInput] = useState('')
  const [noteVerseTarget, setNoteVerseTarget] = useState(1)
  const [speaking, setSpeaking] = useState(false)

  // Create Presentation modal
  const [presModalOpen, setPresModalOpen] = useState(false)
  const [presScope, setPresScope] = useState<'selected' | 'chapter' | 'range'>('selected')
  const [rangeStart, setRangeStart] = useState(1)
  const [rangeEnd, setRangeEnd] = useState(6)
  const [versesPerSlide, setVersesPerSlide] = useState(2)
  const [presAspect, setPresAspect] = useState<AspectRatioPreset>('16:9')
  const [presBgPreset, setPresBgPreset] = useState<'violet' | 'midnight' | 'parchment'>('violet')

  const loadPrimaryTranslation = useCallback(async (targetCode: 'KJV' | 'BBE') => {
    setLoading(true)
    setTranslationError(null)
    try {
      const data = await loadBibleTranslation(targetCode)
      setBooksData(data)
    } catch (err) {
      setBooksData(null)
      setTranslationError(
        err instanceof Error ? err.message : `Unable to load ${targetCode} Bible translation.`
      )
    } finally {
      setLoading(false)
    }
  }, [])

  // Load primary translation + parallel when toggled (never fabricate text if unavailable)
  useEffect(() => {
    let active = true
    setLoading(true)
    setTranslationError(null)
    loadBibleTranslation(translation)
      .then((data) => {
        if (active) setBooksData(data)
      })
      .catch((err) => {
        if (active) {
          setBooksData(null)
          setTranslationError(
            err instanceof Error
              ? err.message
              : `Unable to load ${translation} Bible translation. Connect to cache it for offline use.`
          )
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [translation])

  useEffect(() => {
    if (canon === 'protestant' && bookId <= 66) return
    if (deuterocanonMap) return
    let active = true
    void loadDeuterocanonTexts()
      .then((map) => {
        if (active) setDeuterocanonMap(map)
      })
      .catch(() => {
        // Handled cleanly if unavailable offline before first load
      })
    return () => {
      active = false
    }
  }, [canon, bookId, deuterocanonMap])

  useEffect(() => {
    if (!parallelMode) return
    let active = true
    const other: 'KJV' | 'BBE' = translation === 'KJV' ? 'BBE' : 'KJV'
    loadBibleTranslation(other)
      .then((d) => {
        if (active) setParallelData(d)
      })
      .catch(() => {
        if (active) {
          setParallelData(null)
          showToast(`${other} parallel text is unavailable offline until opened while online.`, 'warning')
        }
      })
    return () => {
      active = false
    }
  }, [parallelMode, translation, showToast])

  // Load returning user's saved Bible position (Genesis 1 for new/first-time accounts)
  useEffect(() => {
    let active = true
    setProgressReady(false)
    if (!user?.id) {
      setTestament('OT')
      setBookId(1)
      setChapter(1)
      setProgressReady(true)
      return
    }
    void loadSavedBibleProgress(user.id).then((saved) => {
      if (!active) return
      const savedCanon: BibleCanonId = saved.canon ?? 'protestant'
      const meta = getBibleBookMeta(saved.bookId, savedCanon) ?? BIBLE_BOOKS[0]
      setCanon(savedCanon)
      setTranslation(saved.translation)
      setTestament(meta.testament)
      setBookId(meta.id)
      setChapter(saved.chapter)
      setReadingMode(saved.readingMode)
      if (saved.viewMode) setViewMode(saved.viewMode)
      setProgressReady(true)
    })
    return () => {
      active = false
    }
  }, [user?.id])

  // Esc key exits Focus mode cleanly
  useEffect(() => {
    if (viewMode !== 'focus') return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setViewMode('normal')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [viewMode])

  // Debounced user-scoped reading progress persistence (never overwrites before initial hydration)
  useEffect(() => {
    if (!progressReady || !user?.id) return
    const uid = user.id
    latestProgressRef.current = {
      userId: uid,
      translation,
      bookId,
      chapter,
      readingMode,
      viewMode,
      canon,
      dirty: true,
    }
    if (progressTimerRef.current) clearTimeout(progressTimerRef.current)
    progressTimerRef.current = setTimeout(() => {
      if (latestProgressRef.current) latestProgressRef.current.dirty = false
      void saveBibleProgress(uid, {
        translation,
        bookId,
        chapter,
        readingMode,
        viewMode,
        canon,
      })
    }, 450)
    return () => {
      if (progressTimerRef.current) {
        clearTimeout(progressTimerRef.current)
        progressTimerRef.current = null
      }
    }
  }, [progressReady, user?.id, translation, bookId, chapter, readingMode, viewMode, canon])

  useEffect(() => {
    return () => {
      const pending = latestProgressRef.current
      if (pending?.dirty && pending.userId) {
        void saveBibleProgress(pending.userId, {
          translation: pending.translation,
          bookId: pending.bookId,
          chapter: pending.chapter,
          readingMode: pending.readingMode,
          viewMode: pending.viewMode,
          canon: pending.canon,
        })
      }
    }
  }, [])

  // Cancel any active speech synthesis when chapter/translation/edition switches or reader unmounts
  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    setSpeaking(false)
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel()
      }
    }
  }, [bookId, chapter, translation, pdfEdition])

  // Track and revoke custom local PDF blob URL on replacement or unmount
  useEffect(() => {
    const prev = customPdfUrlRef.current
    if (prev && prev !== customPdfUrl) {
      URL.revokeObjectURL(prev)
    }
    customPdfUrlRef.current = customPdfUrl
  }, [customPdfUrl])

  useEffect(() => {
    return () => {
      if (customPdfUrlRef.current) {
        URL.revokeObjectURL(customPdfUrlRef.current)
        customPdfUrlRef.current = ''
      }
    }
  }, [])

  // Load personal state from IndexedDB & merge remote cloud state (preserving any unsynced offline changes)
  useEffect(() => {
    if (!user?.id) return
    const scope = user.id
    let active = true
    Promise.all([
      getBibleLocalKV<string[]>(`bookmarks:${scope}`),
      getBibleLocalKV<Record<string, string>>(`highlights:${scope}`),
      getBibleLocalKV<BibleNoteItem[]>(`notes:${scope}`),
      getBibleLocalKV<string[]>(`plans:${scope}`),
      getBibleLocalKV<ReadingHistoryItem[]>(`history:${scope}`),
      getSyncQueueForUser(scope),
    ]).then(async ([bm, hl, nt, pl, hist, pendingOps]) => {
      if (!active) return
      let mergedBm = bm ?? []
      let mergedHl = hl ?? {}
      let mergedNt = nt ?? []
      let mergedCompleted = pl ?? []
      let mergedHist = hist ?? []
      if (pl) setCompletedChapters(pl)
      if (hist) setHistory(hist)

      if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
        try {
          const [bmRes, hlRes, ntRes, progRes, histRes] = await Promise.all([
            supabase.from('bible_bookmarks').select('book_id, chapter, verse').eq('user_id', scope),
            supabase.from('bible_highlights').select('book_id, chapter, verse, color').eq('user_id', scope),
            supabase
              .from('bible_notes')
              .select('id, translation_code, book_id, chapter, verse_start, note_text, created_at')
              .eq('user_id', scope)
              .order('created_at', { ascending: false }),
            supabase.from('bible_reading_progress').select('book_id, chapter').eq('user_id', scope),
            supabase
              .from('bible_reading_history')
              .select('translation_code, book_id, chapter, visited_at')
              .eq('user_id', scope)
              .order('visited_at', { ascending: false })
              .limit(20),
          ])

          if (progRes.data && progRes.data.length > 0) {
            const progSet = new Set(mergedCompleted)
            for (const r of progRes.data) {
              progSet.add(`${r.book_id}:${r.chapter}`)
            }
            mergedCompleted = Array.from(progSet)
            setCompletedChapters(mergedCompleted)
            await setBibleLocalKV(`plans:${scope}`, mergedCompleted)
          }

          if (histRes.data && histRes.data.length > 0) {
            const cloudHist: ReadingHistoryItem[] = histRes.data.map((r) => {
              const meta = BIBLE_BOOKS.find((b) => b.id === Number(r.book_id))
              return {
                bookId: Number(r.book_id),
                bookName: meta?.name || 'Book',
                chapter: Number(r.chapter),
                translation: (r.translation_code as string) || 'KJV',
                visitedAt: r.visited_at as string,
              }
            })
            const seen = new Set<string>()
            const combined: ReadingHistoryItem[] = []
            for (const h of [...mergedHist, ...cloudHist]) {
              const k = `${h.bookId}:${h.chapter}:${h.translation}`
              if (seen.has(k)) continue
              seen.add(k)
              combined.push(h)
            }
            mergedHist = combined.sort((a, b) => b.visitedAt.localeCompare(a.visitedAt)).slice(0, 20)
            setHistory(mergedHist)
            await setBibleLocalKV(`history:${scope}`, mergedHist)
          }

          if (bmRes.data) {
            const bmSet = new Set(bmRes.data.map((r) => `${r.book_id}:${r.chapter}:${r.verse}`))
            for (const op of pendingOps) {
              if (op.entityType === 'bible_bookmark') {
                if (op.operationType === 'delete') bmSet.delete(op.recordId)
                else bmSet.add(op.recordId)
              }
            }
            mergedBm = Array.from(bmSet)
            await setBibleLocalKV(`bookmarks:${scope}`, mergedBm)
          }

          if (hlRes.data) {
            const hlMap: Record<string, string> = {}
            for (const r of hlRes.data) {
              hlMap[`${r.book_id}:${r.chapter}:${r.verse}`] = r.color as string
            }
            for (const op of pendingOps) {
              if (op.entityType === 'bible_highlight') {
                if (op.operationType === 'delete') delete hlMap[op.recordId]
                else if (typeof op.payload.color === 'string') hlMap[op.recordId] = op.payload.color
              }
            }
            mergedHl = hlMap
            await setBibleLocalKV(`highlights:${scope}`, mergedHl)
          }

          if (ntRes.data) {
            const remoteNotes: BibleNoteItem[] = ntRes.data.map((r) => {
              const meta = BIBLE_BOOKS.find((b) => b.id === Number(r.book_id))
              return {
                id: r.id as string,
                refKey: `${r.book_id}:${r.chapter}:${r.verse_start}`,
                label: `${meta?.name || 'Book'} ${r.chapter}:${r.verse_start} (${r.translation_code || 'KJV'})`,
                text: r.note_text as string,
                createdAt: r.created_at as string,
              }
            })
            const pendingNoteMap = new Map<string, BibleNoteItem>()
            for (const item of mergedNt) pendingNoteMap.set(item.id, item)
            const mergedById = new Map<string, BibleNoteItem>()
            for (const r of remoteNotes) mergedById.set(r.id, r)
            for (const op of pendingOps) {
              if (op.entityType === 'bible_note') {
                if (op.operationType === 'delete') mergedById.delete(op.recordId)
                else {
                  const localItem = pendingNoteMap.get(op.recordId)
                  if (localItem) mergedById.set(op.recordId, localItem)
                }
              }
            }
            mergedNt = Array.from(mergedById.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            await setBibleLocalKV(`notes:${scope}`, mergedNt)
          }
        } catch {
          // Keep offline IndexedDB cache on transient remote read errors
        }
      }

      if (!active) return
      setBookmarks(mergedBm)
      setHighlights(mergedHl)
      setNotes(mergedNt)
    })
    return () => {
      active = false
    }
  }, [user])

  const canonMeta = useMemo(
    () => BIBLE_CANONS.find((c) => c.id === canon) ?? BIBLE_CANONS[0],
    [canon]
  )

  const canonBooks = useMemo(() => getBibleBooksForCanon(canon), [canon])

  const currentBookMeta = useMemo(
    () => getBibleBookMeta(bookId, canon) ?? canonBooks.find((b) => b.id === bookId) ?? canonBooks[0],
    [bookId, canon, canonBooks]
  )

  const resolvedChapterState = useMemo(
    () =>
      resolveChapterVersesForBook({
        bookId,
        chapter,
        canon,
        baseBooksData: booksData,
        deuterocanonMap,
      }),
    [bookId, chapter, canon, booksData, deuterocanonMap]
  )

  const chapterVerses = useMemo(
    () => resolvedChapterState.verses.map((text, idx) => ({ verse: idx + 1, text })),
    [resolvedChapterState.verses]
  )

  const parallelVerses = useMemo(() => {
    if (!parallelData || currentBookMeta.deuterocanonKey || currentBookMeta.hasOfflineText === false) return []
    const book = parallelData[bookId - 1]
    return book?.chapters?.[chapter - 1] ?? []
  }, [parallelData, bookId, chapter, currentBookMeta])

  // Track reading history (strictly scoped to authenticated user and deferred until initial progress loads)
  const lastTrackedHistRef = useRef<string>('')
  useEffect(() => {
    if (!user?.id || !progressReady) return
    const scope = user.id
    const trackKey = `${scope}:${bookId}:${chapter}:${translation}`
    if (lastTrackedHistRef.current === trackKey) {
      setSelectedVerses(new Set())
      return
    }
    lastTrackedHistRef.current = trackKey
    const entry: ReadingHistoryItem = {
      bookId,
      bookName: currentBookMeta.name,
      chapter,
      translation,
      visitedAt: new Date().toISOString(),
    }
    setHistory((prev) => {
      const next = [
        entry,
        ...prev.filter((h) => !(h.bookId === bookId && h.chapter === chapter && h.translation === translation)),
      ].slice(0, 20)
      void setBibleLocalKV(`history:${scope}`, next)
      return next
    })
    if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
      void supabase
        .from('bible_reading_history')
        .insert({
          user_id: scope,
          translation_code: translation,
          book_id: bookId,
          chapter,
        })
        .then(() => {}, () => {})
    }
    setSelectedVerses(new Set())
  }, [bookId, chapter, translation, currentBookMeta.name, user?.id, progressReady])

  const votd = useMemo(() => {
    const ref = getVerseOfTheDayRef()
    const meta = BIBLE_BOOKS.find((b) => b.id === ref.bookId)
    const text = booksData?.[ref.bookId - 1]?.chapters?.[ref.chapter - 1]?.[ref.verse - 1] || ''
    return { ...ref, bookName: meta?.name || 'John', text }
  }, [booksData])

  const navigateTo = useCallback(
    (nextBookId: number, nextChapter: number, verseNum?: number, explicitCanon?: BibleCanonId) => {
      const targetCanon = explicitCanon ?? canon
      const targetBooks = getBibleBooksForCanon(targetCanon)
      const meta =
        getBibleBookMeta(nextBookId, targetCanon) ??
        targetBooks.find((b) => b.id === nextBookId) ??
        targetBooks[0]
      setTestament(meta.testament)
      setBookId(meta.id)
      setChapter(Math.max(1, Math.min(meta.chaptersCount, nextChapter)))
      setJumpVerse(verseNum ?? null)
      if (verseNum) setNoteVerseTarget(verseNum)
    },
    [canon]
  )

  const handleSelectCanon = (nextCanon: BibleCanonId) => {
    setCanon(nextCanon)
    const nextBooks = getBibleBooksForCanon(nextCanon)
    const matched = nextBooks.find((b) => b.id === bookId)
    if (matched) {
      setBookId(matched.id)
      setTestament(matched.testament)
      setChapter((c) => Math.max(1, Math.min(matched.chaptersCount, c)))
    } else {
      const fallback = nextBooks[0]
      setBookId(fallback.id)
      setTestament(fallback.testament)
      setChapter(1)
    }
  }

  const goToAdjacentChapter = useCallback(
    (delta: -1 | 1) => {
      if (delta === -1) {
        if (chapter > 1) {
          navigateTo(bookId, chapter - 1)
          return
        }
        const curIdx = canonBooks.findIndex((b) => b.id === bookId)
        if (curIdx > 0) {
          const prevBook = canonBooks[curIdx - 1]
          navigateTo(prevBook.id, prevBook.chaptersCount)
        }
        return
      }
      if (chapter < currentBookMeta.chaptersCount) {
        navigateTo(bookId, chapter + 1)
        return
      }
      const curIdx = canonBooks.findIndex((b) => b.id === bookId)
      if (curIdx >= 0 && curIdx < canonBooks.length - 1) {
        navigateTo(canonBooks[curIdx + 1].id, 1)
      }
    },
    [chapter, bookId, currentBookMeta.chaptersCount, canonBooks, navigateTo]
  )

  const handleSearch = (e: FormEvent) => {
    e.preventDefault()
    const ref = parseScriptureReference(searchQuery, canon)
    if (ref) {
      navigateTo(ref.bookId, ref.chapter, ref.verseStart)
      setSearchHits([])
      return
    }
    if (booksData) {
      setSearchHits(searchBibleVerses(booksData, searchQuery, 60, canon, deuterocanonMap))
    }
  }

  const toggleSelectVerse = (v: number) => {
    setSelectedVerses((prev) => {
      const next = new Set(prev)
      if (next.has(v)) next.delete(v)
      else next.add(v)
      return next
    })
    setNoteVerseTarget(v)
  }

  const toggleBookmark = async (v: number) => {
    if (!user?.id) return
    const key = `${bookId}:${chapter}:${v}`
    const scope = user.id
    const exists = bookmarks.includes(key)
    const next = exists ? bookmarks.filter((b) => b !== key) : [...bookmarks, key]
    setBookmarks(next)
    await setBibleLocalKV(`bookmarks:${scope}`, next)

    await appSyncCoordinator.enqueueOperation({
      userId: user.id,
      entityType: 'bible_bookmark',
      recordId: key,
      operationType: exists ? 'delete' : 'upsert',
      payload: {
        translationCode: translation,
        bookId,
        chapter,
        verse: v,
        label: `${currentBookMeta.name} ${chapter}:${v}`,
      },
    })
  }

  const applyHighlight = async (v: number, hex: string | null) => {
    if (!user?.id) return
    const key = `${bookId}:${chapter}:${v}`
    const scope = user.id
    const next = { ...highlights }
    if (!hex) delete next[key]
    else next[key] = hex
    setHighlights(next)
    await setBibleLocalKV(`highlights:${scope}`, next)

    await appSyncCoordinator.enqueueOperation({
      userId: user.id,
      entityType: 'bible_highlight',
      recordId: key,
      operationType: !hex ? 'delete' : 'upsert',
      payload: {
        translationCode: translation,
        bookId,
        chapter,
        verse: v,
        color: hex || '',
      },
    })
  }

  const handleSaveNote = async (e: FormEvent) => {
    e.preventDefault()
    if (!noteInput.trim() || !user?.id) return
    const scope = user.id
    const item: BibleNoteItem = {
      id: crypto.randomUUID(),
      refKey: `${bookId}:${chapter}:${noteVerseTarget}`,
      label: `${currentBookMeta.name} ${chapter}:${noteVerseTarget} (${translation})`,
      text: noteInput.trim(),
      createdAt: new Date().toISOString(),
    }
    const next = [item, ...notes]
    setNotes(next)
    setNoteInput('')
    await setBibleLocalKV(`notes:${scope}`, next)

    await appSyncCoordinator.enqueueOperation({
      userId: user.id,
      entityType: 'bible_note',
      recordId: item.id,
      operationType: 'upsert',
      payload: {
        translationCode: translation,
        bookId,
        chapter,
        verseStart: noteVerseTarget,
        noteText: item.text,
        isPrivate: true,
      },
      baseUpdatedAt: null,
    })
  }

  const toggleChapterComplete = async (bId: number, chap: number) => {
    if (!user?.id) return
    const key = `${bId}:${chap}`
    const scope = user.id
    const alreadyDone = completedChapters.includes(key)
    const next = alreadyDone
      ? completedChapters.filter((k) => k !== key)
      : [...completedChapters, key]
    setCompletedChapters(next)
    await setBibleLocalKV(`plans:${scope}`, next)

    const bookMeta = BIBLE_BOOKS.find((b) => b.id === bId)
    if (bookMeta) {
      const countInBook = next.filter((k) => k.startsWith(`${bId}:`)).length
      showToast(
        alreadyDone
          ? `Unmarked ${bookMeta.name} ${chap} as read.`
          : `Marked ${bookMeta.name} ${chap} as read (${countInBook}/${bookMeta.chaptersCount} chapters).`,
        'success'
      )
    }

    if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        if (alreadyDone) {
          await supabase
            .from('bible_reading_progress')
            .delete()
            .eq('user_id', scope)
            .eq('book_id', bId)
            .eq('chapter', chap)
            .is('plan_id', null)
        } else {
          const { data: existing } = await supabase
            .from('bible_reading_progress')
            .select('id')
            .eq('user_id', scope)
            .eq('book_id', bId)
            .eq('chapter', chap)
            .is('plan_id', null)
            .maybeSingle()
          if (!existing) {
            await supabase.from('bible_reading_progress').insert({
              user_id: scope,
              plan_id: null,
              book_id: bId,
              chapter: chap,
            })
          }
        }
      } catch {
        // Keep IndexedDB progress intact offline
      }
    }
  }

  const toggleReadAloud = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    if (speaking) {
      window.speechSynthesis.cancel()
      setSpeaking(false)
      return
    }
    const text = chapterVerses.map((v) => `${v.text}`).join(' ')
    const utter = new SpeechSynthesisUtterance(`${currentBookMeta.name} chapter ${chapter}. ${text}`)
    utter.rate = 0.95
    utter.onend = () => setSpeaking(false)
    utter.onerror = () => setSpeaking(false)
    setSpeaking(true)
    window.speechSynthesis.speak(utter)
  }

  const handleCreatePresentation = async () => {
    let targetVerses = chapterVerses
    if (presScope === 'selected' && selectedVerses.size > 0) {
      targetVerses = chapterVerses.filter((v) => selectedVerses.has(v.verse))
    } else if (presScope === 'range') {
      if (rangeStart > rangeEnd) {
        showToast('Start verse cannot be greater than end verse.', 'error')
        return
      }
      targetVerses = chapterVerses.filter((v) => v.verse >= rangeStart && v.verse <= rangeEnd)
    }
    if (targetVerses.length === 0) {
      showToast('No verses matched the selected passage range.', 'error')
      return
    }

    const preset = DIMENSION_PRESETS.find((d) => d.id === presAspect) ?? DIMENSION_PRESETS[0]
    const bg =
      presBgPreset === 'midnight'
        ? createDefaultBackground({ value: 'linear-gradient(135deg, #09090D 0%, #1E1B4B 100%)' })
        : presBgPreset === 'parchment'
          ? createDefaultBackground({ type: 'solid', value: '#F7F6FA', overlayOpacity: 0 })
          : createDefaultBackground()
    const textColor = presBgPreset === 'parchment' ? '#191920' : '#FFFFFF'
    const refColor = presBgPreset === 'parchment' ? '#7041A5' : '#C4A5FF'

    const slides = []
    for (let i = 0; i < targetVerses.length; i += versesPerSlide) {
      const chunk = targetVerses.slice(i, i + versesPerSlide)
      const firstV = chunk[0].verse
      const lastV = chunk[chunk.length - 1].verse
      const refLabel =
        firstV === lastV
          ? `${currentBookMeta.name} ${chapter}:${firstV} (${translation})`
          : `${currentBookMeta.name} ${chapter}:${firstV}-${lastV} (${translation})`

      const bodyText = chunk.map((v) => `${v.verse} ${v.text}`).join('\n')
      const slide = createDefaultSlide(refLabel, bodyText, refLabel)
      slide.background = { ...bg }
      slide.layers[0].textStyle = createDefaultTextStyle({
        color: textColor,
        fontFamily: 'Playfair Display',
        fontSize: chunk.length > 2 ? 44 : 54,
        textAlign: 'center',
      })
      if (slide.layers[1]) {
        slide.layers[1].textStyle = createDefaultTextStyle({
          color: refColor,
          fontFamily: 'Inter',
          fontSize: 30,
          fontWeight: 600,
        })
      }
      slides.push(slide)
    }

    const deck: PresentationDeck = {
      id: crypto.randomUUID(),
      title: `${currentBookMeta.name} ${chapter} (${translation})`,
      contentCategory: targetVerses.length > 1 ? 'bible_passage' : 'bible_verse',
      aspectRatio: preset.id,
      width: preset.width,
      height: preset.height,
      unit: preset.unit,
      headerFooter: {
        showFooter: true,
        eventName: `${currentBookMeta.name} ${chapter} • ${translation}`,
      },
      slides,
      updatedAt: new Date().toISOString(),
    }

    await persistDeck(deck, user?.id)
    setPresModalOpen(false)
    navigate(`/studio?deck=${deck.id}`)
  }

  const chapterBookmarksSet = useMemo(() => {
    const s = new Set<number>()
    bookmarks.forEach((k) => {
      const [b, c, v] = k.split(':').map(Number)
      if (b === bookId && c === chapter) s.add(v)
    })
    return s
  }, [bookmarks, bookId, chapter])

  const chapterHighlightsMap = useMemo(() => {
    const m: Record<number, string> = {}
    Object.entries(highlights).forEach(([k, hex]) => {
      const [b, c, v] = k.split(':').map(Number)
      if (b === bookId && c === chapter) m[v] = hex
    })
    return m
  }, [highlights, bookId, chapter])

  const filteredBooks = useMemo(
    () => canonBooks.filter((b) => b.testament === testament),
    [canonBooks, testament]
  )

  const currentTranslationMeta =
    BIBLE_TRANSLATIONS.find((t) => t.code === translation) ?? BIBLE_TRANSLATIONS[0]

  const digitalSurfaceClass =
    digitalTheme === 'sepia'
      ? 'bg-gradient-to-b from-[#FBF4E4] to-[#F3E6CC] text-[#2A2016] border-[#DFCCA8]'
      : digitalTheme === 'light'
        ? 'bg-[#FCFBFD] text-[#14131B] border-zinc-200'
        : 'bg-[#191920] text-white border-[#C4A5FF]/15'

  const widthClass =
    readingWidth === 'narrow' ? 'max-w-xl' : readingWidth === 'wide' ? 'max-w-5xl' : 'max-w-3xl'

  const activeXrefs = useMemo(() => {
    const hits: Array<{ ref: string; items: (typeof VERIFIED_CROSS_REFERENCES)[string] }> = []
    chapterVerses.forEach((v) => {
      const key = `${bookId}:${chapter}:${v.verse}`
      if (VERIFIED_CROSS_REFERENCES[key]) {
        hits.push({ ref: `${currentBookMeta.name} ${chapter}:${v.verse}`, items: VERIFIED_CROSS_REFERENCES[key] })
      }
    })
    return hits
  }, [chapterVerses, bookId, chapter, currentBookMeta.name])

  return (
    <div className={distractionFree ? 'fixed inset-0 z-50 overflow-y-auto bg-[var(--lc-bg)] p-3 sm:p-6' : 'space-y-6'}>
      {distractionFree ? (
        <div
          role="region"
          aria-label="Bible fullscreen controls"
          className="max-w-6xl mx-auto mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-surface)]/95 backdrop-blur-md px-3.5 py-2.5 shadow-lg"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-sm flex items-center gap-1.5">
              <BookOpen className="h-4 w-4 text-[#C4A5FF]" />
              {currentBookMeta.name} {chapter}
            </span>
            <span className="rounded-md bg-[#7041A5]/20 px-2 py-0.5 text-[11px] font-semibold text-[#C4A5FF]">
              {translation}
            </span>
            <span className="hidden sm:inline text-[11px] text-[var(--lc-text-muted)]">
              • {readingMode === 'book' ? 'Book Mode' : 'Digital Mode'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => goToAdjacentChapter(-1)}
              aria-label="Previous chapter"
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-2.5 py-1.5 font-semibold hover:border-[#8B5CF6]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Previous</span>
            </button>

            <button
              type="button"
              onClick={() => void toggleChapterComplete(bookId, chapter)}
              className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 font-semibold transition ${
                completedChapters.includes(`${bookId}:${chapter}`)
                  ? 'border-emerald-500/45 bg-emerald-500/20 text-emerald-300'
                  : 'border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 text-[#C4A5FF]'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{completedChapters.includes(`${bookId}:${chapter}`) ? 'Chapter Read ✓' : 'Mark as Read'}</span>
            </button>

            <button
              type="button"
              onClick={() => goToAdjacentChapter(1)}
              aria-label="Next chapter"
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-2.5 py-1.5 font-semibold hover:border-[#8B5CF6]"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>

            <div className="inline-flex rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-0.5 mr-1">
              {(['normal', 'extend', 'focus'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setViewMode(m)}
                  title={
                    m === 'normal'
                      ? 'Normal view with study sidebar'
                      : m === 'extend'
                        ? 'Extend view (hides sidebar, keeps controls)'
                        : 'Focus fullscreen view (Esc to exit)'
                  }
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize ${
                    viewMode === m ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setViewMode('normal')}
              aria-label="Exit Fullscreen"
              title="Exit Focus / Fullscreen (Esc)"
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 font-semibold hover:border-[#8B5CF6]"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span>Exit</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Top Header + Verse of the Day */}
      {!distractionFree ? (
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold flex items-center gap-2">
                <BookOpen className="h-6 w-6 text-[#8B5CF6]" />
                The Holy Bible ({canonMeta.totalCountLabel})
              </h1>
              <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
                Switch between Protestant (66), Catholic (73), and Eastern Orthodox (76–78) canons in Digital or 3D Book Mode.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-[var(--lc-surface)] p-1 border border-[var(--lc-border)]">
                <button
                  type="button"
                  onClick={() => setReadingMode('digital')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                    readingMode === 'digital' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                  }`}
                >
                  <BookText className="h-3.5 w-3.5" />
                  Digital Mode
                </button>
                <button
                  type="button"
                  onClick={() => setReadingMode('book')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                    readingMode === 'book' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Realistic Book Mode
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setPresScope(selectedVerses.size > 0 ? 'selected' : 'chapter')
                  setPresModalOpen(true)
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold shadow"
              >
                <Presentation className="h-4 w-4" />
                Create Presentation {selectedVerses.size > 0 ? `(${selectedVerses.size})` : ''}
              </button>
            </div>
          </div>

          {/* Edition Quick Switcher (includes Povitr Pustok Konkani, Holy Bible PDF & local PDF loader) */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'kjv', label: 'KJV (English Text)', active: pdfEdition === 'none' && translation === 'KJV', onClick: () => { setPdfEdition('none'); setTranslation('KJV') } },
              { id: 'bbe', label: 'BBE (US Public Domain)', active: pdfEdition === 'none' && translation === 'BBE', onClick: () => { setPdfEdition('none'); setTranslation('BBE') } },
              { id: 'povitr', label: 'Povitr Pustok (Konkani Catholic PDF)', active: pdfEdition === 'povitr', onClick: () => setPdfEdition('povitr') },
              { id: 'holy_pdf', label: 'The Holy Bible (66-Book KJV PDF)', active: pdfEdition === 'holy_bible', onClick: () => setPdfEdition('holy_bible') },
            ].map((ed) => (
              <button
                key={ed.id}
                type="button"
                onClick={ed.onClick}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold border transition ${
                  ed.active
                    ? 'bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] border-[#8B5CF6] text-white shadow'
                    : 'border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6]'
                }`}
              >
                {ed.label}
              </button>
            ))}
            <label className="rounded-xl px-3.5 py-2 text-xs font-semibold border border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6] cursor-pointer">
              Open Local Bible PDF
              <input
                type="file"
                accept=".pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  if (customPdfUrl) URL.revokeObjectURL(customPdfUrl)
                  setCustomPdfUrl(URL.createObjectURL(file))
                  setCustomPdfName(file.name.replace(/\.pdf$/i, ''))
                  setPdfEdition('custom')
                  e.target.value = ''
                }}
              />
            </label>
          </div>

          {/* Bible Canon Tradition Selector + Honest Scope Banner */}
          {pdfEdition === 'none' ? (
            <div className="lc-card p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[var(--lc-text-muted)]">Biblical Canon:</span>
                <div className="inline-flex flex-wrap rounded-xl bg-[var(--lc-bg)] p-0.5 border border-[var(--lc-border)]">
                  {BIBLE_CANONS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleSelectCanon(c.id)}
                      className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                        canon === c.id ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)] hover:text-[var(--lc-text)]'
                      }`}
                    >
                      {c.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-[var(--lc-text-muted)] leading-relaxed lg:text-right max-w-2xl">
                <strong className="text-[var(--lc-text)]">{canonMeta.otCountLabel} + {canonMeta.ntCount} NT:</strong> {canonMeta.traditionNotes}
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3.5 py-2 text-[11px] text-[var(--lc-text-muted)]">
              <strong className="text-[var(--lc-text)]">Standalone PDF Scope:</strong>{' '}
              {pdfEdition === 'povitr'
                ? 'Povitr Pustok is a standalone Konkani Catholic Bible PDF.'
                : pdfEdition === 'holy_bible'
                  ? 'The Holy Bible PDF is a standalone 66-book Protestant KJV edition (does not contain Deuterocanonical/Orthodox-only books).'
                  : 'Local user-selected PDF file.'}
            </div>
          )}

          {/* Verse of the Day */}
          {votd.text ? (
            <div className="rounded-2xl border border-[#8B5CF6]/30 bg-gradient-to-r from-[#7041A5]/20 via-[#191920] to-[#8B5CF6]/15 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#C4A5FF]">
                  <Sparkles className="h-3.5 w-3.5" />
                  Verse of the Day — {votd.bookName} {votd.chapter}:{votd.verse} ({translation})
                </span>
                <p className="text-xs sm:text-sm italic leading-relaxed">“{votd.text}”</p>
              </div>
              <button
                type="button"
                onClick={() => navigateTo(votd.bookId, votd.chapter, votd.verse)}
                className="shrink-0 rounded-xl border border-[#C4A5FF]/35 px-3 py-1.5 text-xs font-semibold text-[#C4A5FF] hover:bg-[#7041A5]/25"
              >
                Read Chapter
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Navigation Bar: Testament / Book / Chapter / Translation / Audio / Distraction-Free */}
      {pdfEdition === 'none' && !distractionFree ? (
      <div className="lc-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-[var(--lc-bg)] p-0.5 border border-[var(--lc-border)]">
            {(['OT', 'NT'] as const).map((t) => {
              const countInCanon = canonBooks.filter((b) => b.testament === t).length
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTestament(t)
                    const first = canonBooks.find((b) => b.testament === t) ?? canonBooks[0]
                    setBookId(first.id)
                    setChapter(1)
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    testament === t ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                  }`}
                >
                  {t === 'OT'
                    ? `Old Testament (${canon === 'orthodox' ? `49–51 • ${countInCanon}` : countInCanon})`
                    : `New Testament (${countInCanon})`}
                </button>
              )
            })}
          </div>

          <select
            aria-label="Bible book"
            value={bookId}
            onChange={(e) => navigateTo(Number(e.target.value), 1)}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 text-xs font-semibold"
          >
            {filteredBooks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Bible chapter"
            value={chapter}
            onChange={(e) => navigateTo(bookId, Number(e.target.value))}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 text-xs font-semibold"
          >
            {Array.from({ length: currentBookMeta.chaptersCount }, (_, i) => i + 1).map((c) => (
              <option key={c} value={c}>
                Chapter {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Bible translation"
            value={translation}
            onChange={(e) => setTranslation(e.target.value as 'KJV' | 'BBE')}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 text-xs font-semibold text-[#C4A5FF]"
          >
            {BIBLE_TRANSLATIONS.map((t) => (
              <option key={t.code} value={t.code}>
                {t.code} — {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void toggleChapterComplete(bookId, chapter)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              completedChapters.includes(`${bookId}:${chapter}`)
                ? 'border-emerald-500/45 bg-emerald-500/20 text-emerald-300'
                : 'border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 text-[#C4A5FF]'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {completedChapters.includes(`${bookId}:${chapter}`) ? 'Chapter Read ✓' : 'Mark as Read'}
          </button>

          <button
            type="button"
            onClick={() => setParallelMode((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${
              parallelMode ? 'border-[#8B5CF6] bg-[#7041A5]/20 text-[#C4A5FF]' : 'border-[var(--lc-border)]'
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
            Parallel
          </button>

          <button
            type="button"
            onClick={toggleReadAloud}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${
              speaking ? 'border-[#8B5CF6] bg-[#7041A5]/20 text-[#C4A5FF]' : 'border-[var(--lc-border)]'
            }`}
            title="Read chapter aloud using browser speech synthesis"
          >
            {speaking ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {speaking ? 'Stop Audio' : 'Listen'}
          </button>

          <div className="inline-flex rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-0.5" role="group" aria-label="Bible reading view mode">
            {([
              { id: 'normal', label: 'Normal', icon: Columns2, title: 'Normal view with study tools panel' },
              { id: 'extend', label: 'Extend', icon: Maximize2, title: 'Wide reading view hiding sidebar while keeping controls' },
              { id: 'focus', label: 'Focus', icon: Maximize2, title: 'Distraction-free fullscreen focus mode' },
            ] as const).map((modeOpt) => {
              const Icon = modeOpt.icon
              return (
                <button
                  key={modeOpt.id}
                  type="button"
                  onClick={() => setViewMode(modeOpt.id)}
                  title={modeOpt.title}
                  aria-label={`${modeOpt.label} Bible view`}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    viewMode === modeOpt.id
                      ? 'bg-[#7041A5] text-white'
                      : 'text-[var(--lc-text-muted)] hover:text-[var(--lc-text)]'
                  }`}
                >
                  {modeOpt.id !== 'normal' ? <Icon className="h-3 w-3" /> : null}
                  {modeOpt.label}
                </button>
              )
            })}
          </div>
        </div>
      </div>
      ) : null}

      {/* Main Layout: Reader + Study Tools */}
      {pdfEdition !== 'none' ? (
        <Suspense fallback={<LoadingState label="Loading PDF Reader module..." />}>
          <PdfBookReader
            pdfUrl={
              pdfEdition === 'custom'
                ? customPdfUrl
                : pdfEdition === 'povitr'
                  ? '/bible/pdfs/povitr-pustok.pdf'
                  : '/bible/pdfs/the-holy-bible.pdf'
            }
            editionId={pdfEdition === 'custom' ? `custom:${customPdfName}` : pdfEdition}
            title={
              pdfEdition === 'custom'
                ? customPdfName || 'Local Bible PDF'
                : pdfEdition === 'povitr'
                  ? 'Povitr Pustok'
                  : 'The Holy Bible'
            }
            languageLabel={pdfEdition === 'povitr' ? 'Konkani' : pdfEdition === 'custom' ? 'Local File' : 'English PDF'}
            mode={readingMode}
          />
        </Suspense>
      ) : (
      <div
        className={`grid gap-6 ${
          distractionFree
            ? 'grid-cols-1 max-w-6xl mx-auto'
            : extendedView
              ? 'grid-cols-1 max-w-7xl mx-auto'
              : 'grid-cols-1 xl:grid-cols-12'
        }`}
      >
        <div className={distractionFree || extendedView ? 'w-full space-y-4' : 'xl:col-span-8 space-y-4'}>
          {loading || (!deuterocanonMap && (Boolean(currentBookMeta.deuterocanonKey) || (canon === 'orthodox' && bookId === 19 && chapter === 151))) ? (
            <LoadingState label={`Loading ${currentBookMeta.deuterocanonKey ? `${currentBookMeta.name}` : currentTranslationMeta.name}...`} />
          ) : translationError || !booksData ? (
            <ErrorState
              message={
                translationError ||
                `${currentTranslationMeta.name} text is currently unavailable offline.`
              }
              onRetry={() => void loadPrimaryTranslation(translation)}
            />
          ) : resolvedChapterState.unavailableNotice ? (
            <div className="lc-card p-8 space-y-4 text-center">
              <p className="text-base font-bold text-[#C4A5FF]">
                {currentBookMeta.name} — Chapter {chapter} of {currentBookMeta.chaptersCount}
              </p>
              <p className="text-xs sm:text-sm text-[var(--lc-text-muted)] max-w-xl mx-auto leading-relaxed">
                {resolvedChapterState.unavailableNotice} LyricalChurch preserves accurate canonical structure and never fabricates missing scripture text.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2 text-xs">
                <button
                  type="button"
                  onClick={() => goToAdjacentChapter(-1)}
                  className="rounded-xl border border-[var(--lc-border)] px-3.5 py-2 font-semibold hover:border-[#8B5CF6]"
                >
                  ← Previous Chapter
                </button>
                <button
                  type="button"
                  onClick={() => void toggleChapterComplete(bookId, chapter)}
                  className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-3.5 py-2 font-semibold text-[#C4A5FF]"
                >
                  {completedChapters.includes(`${bookId}:${chapter}`) ? 'Chapter Marked Read ✓' : 'Mark Chapter as Read'}
                </button>
                <button
                  type="button"
                  onClick={() => goToAdjacentChapter(1)}
                  className="rounded-xl border border-[var(--lc-border)] px-3.5 py-2 font-semibold hover:border-[#8B5CF6]"
                >
                  Next Chapter →
                </button>
              </div>
            </div>
          ) : readingMode === 'book' ? (
            <BookFlipReader
              bookName={currentBookMeta.name}
              chapter={chapter}
              translationCode={resolvedChapterState.usingDeutFallback ? 'KJV1611/DRC' : translation}
              verses={chapterVerses}
              bookmarkedVerses={chapterBookmarksSet}
              highlights={chapterHighlightsMap}
              selectedVerses={selectedVerses}
              onToggleSelectVerse={toggleSelectVerse}
              onPrevChapter={() => goToAdjacentChapter(-1)}
              onNextChapter={() => goToAdjacentChapter(1)}
            />
          ) : (
            <div className={`rounded-3xl border p-5 sm:p-8 shadow-xl space-y-5 ${digitalSurfaceClass}`}>
              {/* Digital Reading Controls (hidden in distraction-free mode to preserve reading space) */}
              {!distractionFree ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-current/10 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {(['dark', 'light', 'sepia'] as const).map((th) => (
                    <button
                      key={th}
                      type="button"
                      onClick={() => setDigitalTheme(th)}
                      className={`rounded-lg px-2.5 py-1 capitalize border ${
                        digitalTheme === th ? 'border-[#8B5CF6] bg-[#7041A5] text-white' : 'border-current/20'
                      }`}
                    >
                      {th}
                    </button>
                  ))}
                  <select
                    aria-label="Font family"
                    value={fontFamily}
                    onChange={(e) => setFontFamily(e.target.value as 'serif' | 'sans' | 'cormorant')}
                    className="rounded-lg border border-current/20 bg-transparent px-2 py-1"
                  >
                    <option value="serif" className="text-black">Playfair Serif</option>
                    <option value="cormorant" className="text-black">Cormorant Classic</option>
                    <option value="sans" className="text-black">Inter Sans</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFontSize((s) => Math.max(14, s - 1))}
                    className="rounded border border-current/20 px-2 py-0.5"
                  >
                    A-
                  </button>
                  <span>{fontSize}px</span>
                  <button
                    type="button"
                    onClick={() => setFontSize((s) => Math.min(28, s + 1))}
                    className="rounded border border-current/20 px-2 py-0.5"
                  >
                    A+
                  </button>
                  <select
                    aria-label="Line spacing"
                    value={lineHeight}
                    onChange={(e) => setLineHeight(Number(e.target.value))}
                    className="rounded-lg border border-current/20 bg-transparent px-2 py-1"
                  >
                    <option value={1.5} className="text-black">Compact</option>
                    <option value={1.75} className="text-black">Comfortable</option>
                    <option value={2.1} className="text-black">Relaxed</option>
                  </select>
                  <select
                    aria-label="Reading width"
                    value={readingWidth}
                    onChange={(e) => setReadingWidth(e.target.value as 'narrow' | 'medium' | 'wide')}
                    className="rounded-lg border border-current/20 bg-transparent px-2 py-1"
                  >
                    <option value="narrow" className="text-black">Narrow</option>
                    <option value="medium" className="text-black">Medium</option>
                    <option value="wide" className="text-black">Wide</option>
                  </select>
                </div>
              </div>
              ) : null}

              {/* Verses Container */}
              <div
                className={`mx-auto space-y-3 ${widthClass}`}
                style={{
                  fontFamily:
                    fontFamily === 'sans'
                      ? '"Inter", sans-serif'
                      : fontFamily === 'cormorant'
                        ? '"Cormorant Garamond", serif'
                        : '"Playfair Display", Georgia, serif',
                  fontSize: `${fontSize}px`,
                  lineHeight,
                }}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-current/10">
                  <div>
                    <p className="text-[11px] font-sans uppercase tracking-[0.2em] opacity-65">
                      {currentBookMeta.testament === 'OT' ? 'Old Testament' : 'New Testament'} • {translation}
                    </p>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mt-0.5">
                      {currentBookMeta.name} {chapter}
                    </h2>
                  </div>
                  {!distractionFree ? (
                  <button
                    type="button"
                    onClick={() => toggleChapterComplete(bookId, chapter)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-sans font-semibold border ${
                      completedChapters.includes(`${bookId}:${chapter}`)
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                        : 'border-current/20 opacity-80'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {completedChapters.includes(`${bookId}:${chapter}`) ? 'Chapter Read' : 'Mark Read'}
                  </button>
                  ) : null}
                </div>

                {chapterVerses.map((v, idx) => {
                  const hl = chapterHighlightsMap[v.verse]
                  const isSel = selectedVerses.has(v.verse)
                  const isBm = chapterBookmarksSet.has(v.verse)
                  const isJump = jumpVerse === v.verse
                  return (
                    <div
                      key={v.verse}
                      onClick={() => toggleSelectVerse(v.verse)}
                      className={`group rounded-xl px-3 py-2 cursor-pointer transition ${
                        isSel
                          ? 'ring-2 ring-[#8B5CF6] bg-[#7041A5]/15'
                          : isJump
                            ? 'ring-1 ring-[#C4A5FF]/60 bg-[#7041A5]/10'
                            : 'hover:bg-current/5'
                      }`}
                      style={hl ? { backgroundColor: `${hl}2E` } : undefined}
                    >
                      <div className={parallelMode ? 'grid grid-cols-1 md:grid-cols-2 gap-4' : ''}>
                        <p>
                          <sup className="font-sans text-xs font-bold text-[#8B5CF6] mr-2">{v.verse}</sup>
                          <span>{v.text}</span>
                          {isBm ? (
                            <Bookmark className="inline h-3.5 w-3.5 ml-2 text-[#8B5CF6] fill-current" />
                          ) : null}
                        </p>
                        {parallelMode && parallelVerses[idx] ? (
                          <p className="opacity-85 border-t md:border-t-0 md:border-l border-current/15 pt-2 md:pt-0 md:pl-4 text-[0.92em]">
                            <span className="font-sans text-[10px] uppercase tracking-wider text-[#C4A5FF] mr-2">
                              {translation === 'KJV' ? 'BBE' : 'KJV'}
                            </span>
                            {parallelVerses[idx]}
                          </p>
                        ) : null}
                      </div>

                      {/* Quick inline verse actions on select */}
                      {isSel ? (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="mt-2 pt-2 border-t border-current/10 flex flex-wrap items-center gap-2 font-sans text-xs"
                        >
                          <span className="text-[11px] opacity-70 flex items-center gap-1">
                            <Highlighter className="h-3 w-3" /> Highlight:
                          </span>
                          {HIGHLIGHT_COLORS.map((c) => (
                            <button
                              key={c.hex}
                              type="button"
                              onClick={() => applyHighlight(v.verse, c.hex)}
                              title={`Highlight ${c.label}`}
                              className="h-4 w-4 rounded-full border border-white/40"
                              style={{ backgroundColor: c.hex }}
                            />
                          ))}
                          {hl ? (
                            <button
                              type="button"
                              onClick={() => applyHighlight(v.verse, null)}
                              className="text-[11px] underline opacity-75"
                            >
                              Clear
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/journal?ref=${encodeURIComponent(`${currentBookMeta.name} ${chapter}:${v.verse}`)}&excerpt=${encodeURIComponent(v.text)}`
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-current/20 px-2 py-0.5 text-[11px] hover:border-[#8B5CF6]"
                          >
                            <PenLine className="h-3 w-3" />
                            Journal
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleBookmark(v.verse)}
                            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-current/20 px-2 py-0.5 text-[11px]"
                          >
                            <Bookmark className="h-3 w-3" />
                            {isBm ? 'Bookmarked' : 'Bookmark'}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>

              {!distractionFree ? (
              <div className="pt-4 border-t border-current/10 flex flex-wrap items-center justify-between gap-2 text-xs font-sans">
                <button
                  type="button"
                  onClick={() => goToAdjacentChapter(-1)}
                  className="rounded-xl border border-current/20 px-4 py-2 font-semibold"
                >
                  ← Previous Chapter
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void toggleChapterComplete(bookId, chapter)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 font-semibold transition ${
                      completedChapters.includes(`${bookId}:${chapter}`)
                        ? 'border-emerald-500/45 bg-emerald-500/20 text-emerald-300'
                        : 'border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 text-[#C4A5FF]'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {completedChapters.includes(`${bookId}:${chapter}`) ? 'Marked as Read ✓' : 'Mark Chapter as Read'}
                  </button>
                  <span className="text-[11px] opacity-70">
                    {resolvedChapterState.usingDeutFallback && currentBookMeta.textNotice
                      ? currentBookMeta.textNotice
                      : currentTranslationMeta.attribution}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => goToAdjacentChapter(1)}
                  className="rounded-xl border border-current/20 px-4 py-2 font-semibold"
                >
                  Next Chapter →
                </button>
              </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Study Sidebar: Search, Notes, Plans, Cross-Refs, History */}
        {!distractionFree ? (
          <aside className="xl:col-span-4 space-y-4">
            <div className="lc-card p-4 space-y-4">
              <div className="grid grid-cols-5 gap-1 rounded-xl bg-[var(--lc-bg)] p-1 border border-[var(--lc-border)] text-[11px]">
                {[
                  { id: 'search', label: 'Search', icon: Search },
                  { id: 'notes', label: 'Notes', icon: PenLine },
                  { id: 'plans', label: 'Plans', icon: ListChecks },
                  { id: 'xrefs', label: 'Refs', icon: Link2 },
                  { id: 'history', label: 'History', icon: History },
                ].map((t) => {
                  const Icon = t.icon
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSideTab(t.id as typeof sideTab)}
                      className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 font-medium ${
                        sideTab === t.id ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{t.label}</span>
                    </button>
                  )
                })}
              </div>

              {sideTab === 'search' ? (
                <div className="space-y-3">
                  <form onSubmit={handleSearch} className="flex gap-2">
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder='e.g. "John 3:16" or "shepherd"'
                      className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      className="rounded-xl bg-[#7041A5] text-white px-3.5 py-2 text-xs font-semibold"
                    >
                      Go
                    </button>
                  </form>
                  <div className="max-h-96 overflow-y-auto space-y-2">
                    {searchQuery.trim() && searchHits.length === 0 ? (
                      <EmptyState
                        title="No matching verses found"
                        description="Try a scripture reference (e.g. Psalm 23:1) or a keyword in this translation."
                      />
                    ) : null}
                    {searchHits.map((hit) => (
                      <button
                        key={`${hit.bookId}:${hit.chapter}:${hit.verse}`}
                        type="button"
                        onClick={() => navigateTo(hit.bookId, hit.chapter, hit.verse)}
                        className="w-full text-left rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 hover:border-[#8B5CF6] text-xs space-y-1"
                      >
                        <p className="font-bold text-[#C4A5FF]">
                          {hit.bookName} {hit.chapter}:{hit.verse}
                        </p>
                        <p className="text-[var(--lc-text-muted)] line-clamp-2">{hit.text}</p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {sideTab === 'notes' ? (
                <div className="space-y-3">
                  <form onSubmit={handleSaveNote} className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        Note for {currentBookMeta.name} {chapter}:{noteVerseTarget}
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={chapterVerses.length || 176}
                        value={noteVerseTarget}
                        onChange={(e) => setNoteVerseTarget(Number(e.target.value))}
                        className="w-16 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1 text-xs"
                      />
                    </div>
                    <AutoResizeTextarea
                      minRows={3}
                      required
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder="Write a private verse reflection or study note..."
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 text-xs"
                    />
                    <button
                      type="submit"
                      className="w-full rounded-xl bg-[#7041A5] text-white py-2 text-xs font-semibold"
                    >
                      Save Private Note
                    </button>
                  </form>

                  <div className="max-h-72 overflow-y-auto space-y-2">
                    {notes.map((n) => (
                      <div key={n.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-xs space-y-1">
                        <p className="font-semibold text-[#C4A5FF]">{n.label}</p>
                        <p>{n.text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {sideTab === 'plans' ? (
                <div className="space-y-3 max-h-[420px] overflow-y-auto">
                  {BUILTIN_READING_PLANS.map((plan) => {
                    const doneCount = plan.readings.filter((r) =>
                      completedChapters.includes(`${r.bookId}:${r.chapter}`)
                    ).length
                    const pct = Math.round((doneCount / plan.readings.length) * 100)
                    return (
                      <div key={plan.slug} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-bold">{plan.title}</p>
                          <span className="text-[#C4A5FF] font-semibold">{pct}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div className="h-full bg-[#8B5CF6]" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {plan.readings.slice(0, 8).map((r) => {
                            const done = completedChapters.includes(`${r.bookId}:${r.chapter}`)
                            return (
                              <button
                                key={`${plan.slug}-${r.day}`}
                                type="button"
                                onClick={() => navigateTo(r.bookId, r.chapter)}
                                className={`rounded-lg px-2 py-0.5 text-[11px] border ${
                                  done
                                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                                    : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
                                }`}
                              >
                                {r.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : null}

              {sideTab === 'xrefs' ? (
                <div className="space-y-2.5 max-h-96 overflow-y-auto text-xs">
                  {activeXrefs.length === 0 ? (
                    <p className="text-[var(--lc-text-muted)] py-4 text-center">
                      Select Genesis 1, Psalm 23, John 3, Romans 8, or Philippians 4 to explore verified canonical cross-references.
                    </p>
                  ) : (
                    activeXrefs.map((group) => (
                      <div key={group.ref} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-2">
                        <p className="font-bold text-[#C4A5FF]">{group.ref}</p>
                        {group.items.map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            onClick={() => navigateTo(item.bookId, item.chapter, item.verse)}
                            className="w-full text-left rounded-lg hover:bg-[#7041A5]/15 p-1.5 transition"
                          >
                            <span className="font-semibold">{item.label}</span>
                            <span className="block text-[11px] text-[var(--lc-text-muted)]">{item.note}</span>
                          </button>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              ) : null}

              {sideTab === 'history' ? (
                <div className="space-y-3 max-h-[460px] overflow-y-auto text-xs pr-1">
                  <BibleProgressSection
                    compact
                    summary={buildBibleProfileSummary({
                      progress: { translation, bookId, chapter, readingMode, canon },
                      completedChapterKeys: completedChapters,
                      history,
                      shareOnProfile: true,
                    })}
                  />
                  {history.map((h, i) => (
                    <button
                      key={`${h.bookId}-${h.chapter}-${i}`}
                      type="button"
                      onClick={() => navigateTo(h.bookId, h.chapter)}
                      className="w-full text-left rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 hover:border-[#8B5CF6] flex items-center justify-between"
                    >
                      <span className="font-semibold">
                        {h.bookName} {h.chapter}
                      </span>
                      <span className="text-[11px] text-[#C4A5FF]">{h.translation}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>
      )}

      {/* Bible-to-Presentation Modal */}
      {presModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Create Presentation from Scripture</h2>
              <button type="button" onClick={() => setPresModalOpen(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold">Passage Selection</label>
                <select
                  value={presScope}
                  onChange={(e) => setPresScope(e.target.value as 'selected' | 'chapter' | 'range')}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                >
                  {selectedVerses.size > 0 ? (
                    <option value="selected">Selected Verses ({selectedVerses.size})</option>
                  ) : null}
                  <option value="range">Custom Verse Range</option>
                  <option value="chapter">Entire Chapter ({chapterVerses.length} verses)</option>
                </select>
              </div>

              {presScope === 'range' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-semibold">From Verse</label>
                    <input
                      type="number"
                      min={1}
                      max={chapterVerses.length}
                      value={rangeStart}
                      onChange={(e) => setRangeStart(Number(e.target.value))}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-semibold">To Verse</label>
                    <input
                      type="number"
                      min={1}
                      max={chapterVerses.length}
                      value={rangeEnd}
                      onChange={(e) => setRangeEnd(Number(e.target.value))}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                    />
                  </div>
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold">Verses per Slide</label>
                  <select
                    value={versesPerSlide}
                    onChange={(e) => setVersesPerSlide(Number(e.target.value))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  >
                    <option value={1}>1 Verse / Slide</option>
                    <option value={2}>2 Verses / Slide</option>
                    <option value={3}>3 Verses / Slide</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Dimensions</label>
                  <select
                    value={presAspect}
                    onChange={(e) => setPresAspect(e.target.value as AspectRatioPreset)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  >
                    {DIMENSION_PRESETS.filter((d) => d.id !== 'custom').map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Template Style</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'violet', label: 'Sanctuary Violet' },
                    { id: 'midnight', label: 'Midnight Navy' },
                    { id: 'parchment', label: 'Light Print' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPresBgPreset(st.id as 'violet' | 'midnight' | 'parchment')}
                      className={`rounded-xl border py-2 px-2 font-medium ${
                        presBgPreset === st.id
                          ? 'border-[#8B5CF6] bg-[#7041A5]/20 text-[#C4A5FF]'
                          : 'border-[var(--lc-border)]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCreatePresentation}
              className="w-full rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 text-xs font-semibold"
            >
              Generate Slides & Open Presentation Studio
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
