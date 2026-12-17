import { BIBLE_BOOKS } from './bible.ts'
import { getBibleLocalKV, setBibleLocalKV } from '../services/localCache.ts'

export interface BibleReadingProgress {
  translation: 'KJV' | 'BBE'
  bookId: number
  chapter: number
  readingMode: 'digital' | 'book'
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

  const parsedBookId = Number(obj.bookId)
  const matchedBook = Number.isInteger(parsedBookId)
    ? BIBLE_BOOKS.find((b) => b.id === parsedBookId)
    : undefined

  if (!matchedBook) {
    return {
      translation,
      bookId: DEFAULT_BIBLE_PROGRESS.bookId,
      chapter: DEFAULT_BIBLE_PROGRESS.chapter,
      readingMode,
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

export function computeBibleBookProgressList(completedChapterKeys: string[]): BibleBookProgressSummary[] {
  const readByBook = new Map<number, Set<number>>()
  for (const rawKey of completedChapterKeys) {
    if (typeof rawKey !== 'string') continue
    const [bRaw, cRaw] = rawKey.split(':')
    const bId = Number(bRaw)
    const ch = Number(cRaw)
    if (!Number.isInteger(bId) || !Number.isInteger(ch)) continue
    const bookMeta = BIBLE_BOOKS.find((b) => b.id === bId)
    if (!bookMeta || ch < 1 || ch > bookMeta.chaptersCount) continue
    if (!readByBook.has(bId)) readByBook.set(bId, new Set())
    readByBook.get(bId)!.add(ch)
  }

  const summaries: BibleBookProgressSummary[] = []
  for (const book of BIBLE_BOOKS) {
    const readSet = readByBook.get(book.id)
    if (!readSet || readSet.size === 0) continue
    const chaptersRead = readSet.size
    const percent = Math.min(100, Math.round((chaptersRead / book.chaptersCount) * 100))
    const status: BibleBookProgressSummary['status'] =
      chaptersRead >= book.chaptersCount ? 'completed' : 'in_progress'
    summaries.push({
      bookId: book.id,
      bookName: book.name,
      testament: book.testament,
      chaptersRead,
      totalChapters: book.chaptersCount,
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
  const currentBook = BIBLE_BOOKS.find((b) => b.id === safe.bookId) ?? BIBLE_BOOKS[0]
  const books = computeBibleBookProgressList(params.completedChapterKeys)
  const totalChaptersRead = books.reduce((sum, b) => sum + b.chaptersRead, 0)
  const overallPercent = Math.min(100, Math.round((totalChaptersRead / Math.max(1, TOTAL_BIBLE_CHAPTERS)) * 100))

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
    totalBibleChapters: TOTAL_BIBLE_CHAPTERS,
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
