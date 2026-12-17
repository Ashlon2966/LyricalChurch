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
