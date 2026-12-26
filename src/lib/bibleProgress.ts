import {
  ALL_KNOWN_BIBLE_BOOKS,
  BIBLE_BOOKS,
  getBibleBookMeta,
  getBibleBooksForCanon,
  type BibleCanonId,
} from './bible.ts'
import { getBibleLocalKV, setBibleLocalKV } from '../services/localCache.ts'

export type BibleViewMode = 'normal' | 'extend' | 'focus'

export interface BibleReadingProgress {
  translation: 'KJV' | 'BBE'
  bookId: number
  chapter: number
  readingMode: 'digital' | 'book'
  viewMode?: BibleViewMode
  canon?: BibleCanonId
  updatedAt?: string
}

export const DEFAULT_BIBLE_PROGRESS: BibleReadingProgress = {
  translation: 'KJV',
  bookId: 1, // Genesis
  chapter: 1,
  readingMode: 'digital',
}

export function buildBibleProgressKey(userId: string | null | undefined): string | null {
  if (!userId) return null
  return `bible_progress:${userId}`
}

/**
 * Validates and clamps saved reading positions so corrupt or out-of-range values
 * never crash the reader or leave the user stuck on an invalid book/chapter.
 */
export function sanitizeBibleProgress(raw: unknown): BibleReadingProgress {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_BIBLE_PROGRESS }
  }
  const obj = raw as Partial<BibleReadingProgress>
  const translation: 'KJV' | 'BBE' = obj.translation === 'BBE' ? 'BBE' : 'KJV'
  const readingMode: 'digital' | 'book' = obj.readingMode === 'book' ? 'book' : 'digital'
  const hasViewMode = obj.viewMode !== undefined
  const viewMode: BibleViewMode =
    obj.viewMode === 'extend' || obj.viewMode === 'focus' ? obj.viewMode : 'normal'
  const hasCanon = obj.canon !== undefined
  const canon: BibleCanonId =
    obj.canon === 'catholic' || obj.canon === 'orthodox' ? obj.canon : 'protestant'

  const parsedBookId = Number(obj.bookId)
  const matchedBook = Number.isInteger(parsedBookId)
    ? getBibleBookMeta(parsedBookId, canon) ?? ALL_KNOWN_BIBLE_BOOKS.find((b) => b.id === parsedBookId)
    : undefined

  if (!matchedBook) {
    return {
      translation,
      bookId: DEFAULT_BIBLE_PROGRESS.bookId,
      chapter: DEFAULT_BIBLE_PROGRESS.chapter,
      readingMode,
      ...(hasViewMode ? { viewMode } : {}),
      ...(hasCanon ? { canon } : {}),
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
    }
  }

  const parsedChapter = Number(obj.chapter)
  const safeChapter = Number.isFinite(parsedChapter)
    ? Math.max(1, Math.min(matchedBook.chaptersCount, Math.trunc(parsedChapter)))
    : 1

  return {
    translation,
    bookId: matchedBook.id,
    chapter: safeChapter,
    readingMode,
    ...(hasViewMode ? { viewMode } : {}),
    ...(hasCanon ? { canon } : {}),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
  }
}

export async function loadSavedBibleProgress(
  userId: string | null | undefined
): Promise<BibleReadingProgress> {
  const key = buildBibleProgressKey(userId)
  if (!key) return { ...DEFAULT_BIBLE_PROGRESS }
  const stored = await getBibleLocalKV<BibleReadingProgress>(key)
  if (!stored) return { ...DEFAULT_BIBLE_PROGRESS }
  return sanitizeBibleProgress(stored)
}

export async function saveBibleProgress(
  userId: string | null | undefined,
  progress: BibleReadingProgress
): Promise<void> {
  const key = buildBibleProgressKey(userId)
  if (!key) return
  const safe = sanitizeBibleProgress({
    ...progress,
    updatedAt: new Date().toISOString(),
  })
  await setBibleLocalKV(key, safe)
}

export function paginateBibleVerses<T>(verses: T[], perPage = 9): T[][] {
  const safePerPage = Math.max(1, Math.trunc(perPage))
  const chunks: T[][] = []
  for (let i = 0; i < verses.length; i += safePerPage) {
    chunks.push(verses.slice(i, i + safePerPage))
  }
  if (chunks.length === 0) chunks.push([])
  return chunks
}

/**
 * Character-budgeted verse pagination so open-book pages stay fixed-aspect
 * without overflowing or requiring inner scrollbars on desktop, tablet, or mobile.
 */
export function paginateBibleVersesByBudget<T extends { text: string }>(
  verses: T[],
  maxVersesPerPage = 5,
  maxCharsPerPage = 540
): T[][] {
  const safeMaxVerses = Math.max(1, Math.trunc(maxVersesPerPage))
  const safeMaxChars = Math.max(180, Math.trunc(maxCharsPerPage))
  const chunks: T[][] = []
  let current: T[] = []
  let charCount = 0

  for (const v of verses) {
    const vLen = (v.text || '').length + 24
    if (current.length > 0 && (current.length >= safeMaxVerses || charCount + vLen > safeMaxChars)) {
      chunks.push(current)
      current = []
      charCount = 0
    }
    current.push(v)
    charCount += vLen
  }
  if (current.length > 0) chunks.push(current)
  if (chunks.length === 0) chunks.push([])
  return chunks
}

export function computeFlipLeafIndices(
  spreadIndex: number,
  flipState: 'idle' | 'next' | 'prev'
): { frontPageIdx: number; backPageIdx: number } {
  if (flipState === 'prev') {
    return {
      frontPageIdx: Math.max(0, (spreadIndex - 1) * 2 + 1),
      backPageIdx: spreadIndex * 2,
    }
  }
  return {
    frontPageIdx: spreadIndex * 2 + 1,
    backPageIdx: (spreadIndex + 1) * 2,
  }
}

export interface BookLayoutMeasurement {
  pageWidthPx: number
  pageHeightPx: number
  fontSizePx?: number
  lineHeightRatio?: number
}

/**
 * Dynamically packs Bible verses into book half-pages based on actual rendered
 * container geometry and font metrics so Extend, Normal, desktop, tablet, and
 * mobile layouts fill pages continuously without bottom gaps or clipped lines.
 */
export function paginateBibleVersesByLayout<T extends { text: string }>(
  verses: T[],
  layout: BookLayoutMeasurement
): T[][] {
  const safeW = Math.max(140, Math.min(900, Math.round(layout.pageWidthPx || 360)))
  const safeH = Math.max(220, Math.min(1100, Math.round(layout.pageHeightPx || 480)))
  const fontSize = Math.max(10.5, Math.min(16, layout.fontSizePx ?? (safeW < 260 ? 11 : safeW < 420 ? 12.5 : 13.8)))
  const lineRatio = layout.lineHeightRatio ?? (safeW < 260 ? 1.4 : 1.52)

  const padX = safeW < 240 ? 22 : safeW < 400 ? 34 : 50
  const chromeY = safeW < 240 ? 84 : 104
  const usableW = Math.max(100, safeW - padX)
  const usableH = Math.max(110, safeH - chromeY)

  const linePx = fontSize * lineRatio
  const gapLines = (safeW < 240 ? 6 : 8) / linePx
  const charsPerLine = Math.max(18, Math.floor(usableW / (fontSize * 0.49)))
  const maxLinesPerPage = Math.max(6, (usableH * 0.9) / linePx)

  const chunks: T[][] = []
  let current: T[] = []
  let usedLines = 0

  for (const v of verses) {
    const cleanText = (v.text || '').trim()
    const textLines = Math.max(1, Math.ceil((cleanText.length + 4) / charsPerLine))
    const neededLines = textLines + gapLines
    if (current.length > 0 && usedLines + neededLines > maxLinesPerPage) {
      chunks.push(current)
      current = []
      usedLines = 0
    }
    current.push(v)
    usedLines += neededLines
  }

  if (current.length > 0) chunks.push(current)
  if (chunks.length === 0) chunks.push([])
  return chunks
}

export interface BibleBookProgressSummary {
  bookId: number
  bookName: string
  testament: 'OT' | 'NT'
  chaptersRead: number
  totalChapters: number
  percent: number
  status: 'in_progress' | 'completed'
}

export interface BibleHistoryEntry {
  bookId: number
  bookName: string
  chapter: number
  translation: string
  visitedAt: string
}

export interface BibleProfileSummary {
  shareOnProfile: boolean
  currentPoint: {
    bookId: number
    bookName: string
    chapter: number
    translation: 'KJV' | 'BBE'
    updatedAt?: string
  }
  totalChaptersRead: number
  totalBibleChapters: number
  overallPercent: number
  completedBooksCount: number
  startedBooksCount: number
  books: BibleBookProgressSummary[]
  recentHistory: BibleHistoryEntry[]
}

export const TOTAL_BIBLE_CHAPTERS = BIBLE_BOOKS.reduce((sum, b) => sum + b.chaptersCount, 0)

export function computeBibleBookProgressList(
  completedChapterKeys: string[],
  canon: BibleCanonId = 'protestant'
): BibleBookProgressSummary[] {
  const readByBook = new Map<number, Set<number>>()
  for (const rawKey of completedChapterKeys) {
    if (typeof rawKey !== 'string') continue
    const [bRaw, cRaw] = rawKey.split(':')
    const bId = Number(bRaw)
    const ch = Number(cRaw)
    if (!Number.isInteger(bId) || !Number.isInteger(ch)) continue
    const bookMeta = getBibleBookMeta(bId, canon) ?? ALL_KNOWN_BIBLE_BOOKS.find((b) => b.id === bId)
    if (!bookMeta || ch < 1 || ch > bookMeta.chaptersCount) continue
    if (!readByBook.has(bId)) readByBook.set(bId, new Set())
    readByBook.get(bId)!.add(ch)
  }

  const summaries: BibleBookProgressSummary[] = []
  for (const book of ALL_KNOWN_BIBLE_BOOKS) {
    const resolvedMeta = getBibleBookMeta(book.id, canon) ?? book
    const readSet = readByBook.get(book.id)
    if (!readSet || readSet.size === 0) continue
    const chaptersRead = readSet.size
    const percent = Math.min(100, Math.round((chaptersRead / resolvedMeta.chaptersCount) * 100))
    const status: BibleBookProgressSummary['status'] =
      chaptersRead >= resolvedMeta.chaptersCount ? 'completed' : 'in_progress'
    summaries.push({
      bookId: resolvedMeta.id,
      bookName: resolvedMeta.name,
      testament: resolvedMeta.testament,
      chaptersRead,
      totalChapters: resolvedMeta.chaptersCount,
      percent,
      status,
    })
  }

  // Sort in-progress books first (most recently read progress visibility), then completed books in canonical order
  return summaries.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'in_progress' ? -1 : 1
    return a.bookId - b.bookId
  })
}

export function buildBibleProfileSummary(params: {
  progress: BibleReadingProgress
  completedChapterKeys: string[]
  history?: BibleHistoryEntry[]
  shareOnProfile: boolean
}): BibleProfileSummary {
  const safe = sanitizeBibleProgress(params.progress)
  const canon: BibleCanonId = safe.canon ?? 'protestant'
  const currentBook = getBibleBookMeta(safe.bookId, canon) ?? BIBLE_BOOKS[0]
  const books = computeBibleBookProgressList(params.completedChapterKeys, canon)
  const canonTotalChapters = getBibleBooksForCanon(canon).reduce((sum, b) => sum + b.chaptersCount, 0)
  const totalChaptersRead = books.reduce((sum, b) => sum + b.chaptersRead, 0)
  const overallPercent = Math.min(100, Math.round((totalChaptersRead / Math.max(1, canonTotalChapters)) * 100))

  return {
    shareOnProfile: params.shareOnProfile,
    currentPoint: {
      bookId: currentBook.id,
      bookName: currentBook.name,
      chapter: safe.chapter,
      translation: safe.translation,
      updatedAt: safe.updatedAt,
    },
    totalChaptersRead,
    totalBibleChapters: canonTotalChapters,
    overallPercent,
    completedBooksCount: books.filter((b) => b.status === 'completed').length,
    startedBooksCount: books.filter((b) => b.status === 'in_progress').length,
    books,
    recentHistory: (params.history ?? []).slice(0, 8),
  }
}

export async function loadBibleSharePreference(userId?: string | null): Promise<boolean> {
  if (!userId) return false
  const stored = await getBibleLocalKV<boolean>(`bible_share_pref:${userId}`)
  return Boolean(stored)
}

export async function saveBibleSharePreference(userId: string, share: boolean): Promise<void> {
  await setBibleLocalKV(`bible_share_pref:${userId}`, share)
}

export async function loadOwnBibleProfileSummary(userId?: string | null): Promise<BibleProfileSummary | null> {
  if (!userId) return null
  const [progress, completed, history, sharePref] = await Promise.all([
    loadSavedBibleProgress(userId),
    getBibleLocalKV<string[]>(`plans:${userId}`),
    getBibleLocalKV<BibleHistoryEntry[]>(`history:${userId}`),
    loadBibleSharePreference(userId),
  ])
  return buildBibleProfileSummary({
    progress,
    completedChapterKeys: completed ?? [],
    history: history ?? [],
    shareOnProfile: sharePref,
  })
}
