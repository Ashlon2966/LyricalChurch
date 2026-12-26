import { getCachedBibleTranslation, setCachedBibleTranslation } from '../services/localCache.ts'

export type BibleCanonId = 'protestant' | 'catholic' | 'orthodox'

export interface BibleCanonMeta {
  id: BibleCanonId
  label: string
  shortLabel: string
  otCountLabel: string
  ntCount: number
  totalCountLabel: string
  summary: string
  traditionNotes: string
}

export const BIBLE_CANONS: BibleCanonMeta[] = [
  {
    id: 'protestant',
    label: 'Protestant (66 Books)',
    shortLabel: 'Protestant (66)',
    otCountLabel: '39 OT',
    ntCount: 27,
    totalCountLabel: '66 Books',
    summary: '39 Old Testament + 27 New Testament canonical books.',
    traditionNotes:
      'Matches the standard 66-book Protestant Old & New Testament canon with full offline KJV (1769) and BBE text.',
  },
  {
    id: 'catholic',
    label: 'Catholic (73 Books)',
    shortLabel: 'Catholic (73)',
    otCountLabel: '46 OT',
    ntCount: 27,
    totalCountLabel: '73 Books',
    summary: '46 Old Testament (including 7 Deuterocanonical books & Greek Esther/Daniel sections) + 27 New Testament.',
    traditionNotes:
      'Includes Tobit, Judith, 1 & 2 Maccabees, Wisdom, Sirach, Baruch (with Letter of Jeremiah as Ch. 6), plus extended Greek chapters in Esther (Ch. 10–16) and Daniel (Ch. 3, 13–14) via public-domain KJV 1611 Apocrypha & Douay-Rheims (1899).',
  },
  {
    id: 'orthodox',
    label: 'Eastern Orthodox (76–78 Books)',
    shortLabel: 'Eastern Orthodox (78)',
    otCountLabel: '49–51 OT',
    ntCount: 27,
    totalCountLabel: '76–78 Books',
    summary: '49 Greek/Slavonic core + regional Slavonic 2 Esdras & Greek appendix 4 Maccabees + 27 New Testament.',
    traditionNotes:
      'Includes Baruch (Ch. 1–5) & separated Letter of Jeremiah, 1 Esdras, Prayer of Manasseh, Psalm 151, 3 Maccabees (Greek core, 49 OT), Slavonic 2 Esdras (50–51 OT), and Greek 4 Maccabees (Appendix). Texts bundled from public-domain sources where available; 3 & 4 Maccabees carry full book/chapter structure without fabricated text.',
  },
]

export interface BibleBookMeta {
  id: number
  testament: 'OT' | 'NT'
  name: string
  abbrev: string
  chaptersCount: number
  canonCategory?: 'protocanon' | 'deuterocanon' | 'orthodox_core' | 'orthodox_slavonic' | 'orthodox_appendix'
  deuterocanonKey?: string
  hasOfflineText?: boolean
  textNotice?: string
}

export interface BibleBookData {
  abbrev: string
  name?: string
  chapters: string[][]
}

export interface DeuterocanonBookData {
  abbrev: string
  name: string
  chapters: string[][]
}

export interface BibleTranslationMeta {
  code: 'KJV' | 'BBE'
  name: string
  language: string
  license: string
  attribution: string
  file: string
}

export const BIBLE_TRANSLATIONS: BibleTranslationMeta[] = [
  {
    code: 'KJV',
    name: 'King James Version (1769)',
    language: 'English',
    license: 'Public Domain',
    attribution: 'Public Domain worldwide (Crown copyright applies only inside UK)',
    file: '/bible/kjv.json',
  },
  {
    code: 'BBE',
    name: 'Bible in Basic English (1949/1965)',
    language: 'English',
    license: 'Public Domain (US)',
    attribution: 'Public Domain in the United States (1965 notice omission); verify local rights outside the US',
    file: '/bible/bbe.json',
  },
]

export const BIBLE_BOOKS: BibleBookMeta[] = [
  { id: 1, testament: 'OT', name: 'Genesis', abbrev: 'gn', chaptersCount: 50 },
  { id: 2, testament: 'OT', name: 'Exodus', abbrev: 'ex', chaptersCount: 40 },
  { id: 3, testament: 'OT', name: 'Leviticus', abbrev: 'lv', chaptersCount: 27 },
  { id: 4, testament: 'OT', name: 'Numbers', abbrev: 'nm', chaptersCount: 36 },
  { id: 5, testament: 'OT', name: 'Deuteronomy', abbrev: 'dt', chaptersCount: 34 },
  { id: 6, testament: 'OT', name: 'Joshua', abbrev: 'js', chaptersCount: 24 },
  { id: 7, testament: 'OT', name: 'Judges', abbrev: 'jud', chaptersCount: 21 },
  { id: 8, testament: 'OT', name: 'Ruth', abbrev: 'rt', chaptersCount: 4 },
  { id: 9, testament: 'OT', name: '1 Samuel', abbrev: '1sm', chaptersCount: 31 },
  { id: 10, testament: 'OT', name: '2 Samuel', abbrev: '2sm', chaptersCount: 24 },
  { id: 11, testament: 'OT', name: '1 Kings', abbrev: '1kgs', chaptersCount: 22 },
  { id: 12, testament: 'OT', name: '2 Kings', abbrev: '2kgs', chaptersCount: 25 },
  { id: 13, testament: 'OT', name: '1 Chronicles', abbrev: '1ch', chaptersCount: 29 },
  { id: 14, testament: 'OT', name: '2 Chronicles', abbrev: '2ch', chaptersCount: 36 },
  { id: 15, testament: 'OT', name: 'Ezra', abbrev: 'ezr', chaptersCount: 10 },
  { id: 16, testament: 'OT', name: 'Nehemiah', abbrev: 'ne', chaptersCount: 13 },
  { id: 17, testament: 'OT', name: 'Esther', abbrev: 'et', chaptersCount: 10 },
  { id: 18, testament: 'OT', name: 'Job', abbrev: 'job', chaptersCount: 42 },
  { id: 19, testament: 'OT', name: 'Psalms', abbrev: 'ps', chaptersCount: 150 },
  { id: 20, testament: 'OT', name: 'Proverbs', abbrev: 'prv', chaptersCount: 31 },
  { id: 21, testament: 'OT', name: 'Ecclesiastes', abbrev: 'ec', chaptersCount: 12 },
  { id: 22, testament: 'OT', name: 'Song of Solomon', abbrev: 'so', chaptersCount: 8 },
  { id: 23, testament: 'OT', name: 'Isaiah', abbrev: 'is', chaptersCount: 66 },
  { id: 24, testament: 'OT', name: 'Jeremiah', abbrev: 'jr', chaptersCount: 52 },
  { id: 25, testament: 'OT', name: 'Lamentations', abbrev: 'lm', chaptersCount: 5 },
  { id: 26, testament: 'OT', name: 'Ezekiel', abbrev: 'ez', chaptersCount: 48 },
  { id: 27, testament: 'OT', name: 'Daniel', abbrev: 'dn', chaptersCount: 12 },
  { id: 28, testament: 'OT', name: 'Hosea', abbrev: 'ho', chaptersCount: 14 },
  { id: 29, testament: 'OT', name: 'Joel', abbrev: 'jl', chaptersCount: 3 },
  { id: 30, testament: 'OT', name: 'Amos', abbrev: 'am', chaptersCount: 9 },
  { id: 31, testament: 'OT', name: 'Obadiah', abbrev: 'ob', chaptersCount: 1 },
  { id: 32, testament: 'OT', name: 'Jonah', abbrev: 'jn', chaptersCount: 4 },
  { id: 33, testament: 'OT', name: 'Micah', abbrev: 'mi', chaptersCount: 7 },
  { id: 34, testament: 'OT', name: 'Nahum', abbrev: 'na', chaptersCount: 3 },
  { id: 35, testament: 'OT', name: 'Habakkuk', abbrev: 'hk', chaptersCount: 3 },
  { id: 36, testament: 'OT', name: 'Zephaniah', abbrev: 'zp', chaptersCount: 3 },
  { id: 37, testament: 'OT', name: 'Haggai', abbrev: 'hg', chaptersCount: 2 },
  { id: 38, testament: 'OT', name: 'Zechariah', abbrev: 'zc', chaptersCount: 14 },
  { id: 39, testament: 'OT', name: 'Malachi', abbrev: 'ml', chaptersCount: 4 },
  { id: 40, testament: 'NT', name: 'Matthew', abbrev: 'mt', chaptersCount: 28 },
  { id: 41, testament: 'NT', name: 'Mark', abbrev: 'mk', chaptersCount: 16 },
  { id: 42, testament: 'NT', name: 'Luke', abbrev: 'lk', chaptersCount: 24 },
  { id: 43, testament: 'NT', name: 'John', abbrev: 'jo', chaptersCount: 21 },
  { id: 44, testament: 'NT', name: 'Acts', abbrev: 'act', chaptersCount: 28 },
  { id: 45, testament: 'NT', name: 'Romans', abbrev: 'rm', chaptersCount: 16 },
  { id: 46, testament: 'NT', name: '1 Corinthians', abbrev: '1co', chaptersCount: 16 },
  { id: 47, testament: 'NT', name: '2 Corinthians', abbrev: '2co', chaptersCount: 13 },
  { id: 48, testament: 'NT', name: 'Galatians', abbrev: 'gl', chaptersCount: 6 },
  { id: 49, testament: 'NT', name: 'Ephesians', abbrev: 'eph', chaptersCount: 6 },
  { id: 50, testament: 'NT', name: 'Philippians', abbrev: 'ph', chaptersCount: 4 },
  { id: 51, testament: 'NT', name: 'Colossians', abbrev: 'cl', chaptersCount: 4 },
  { id: 52, testament: 'NT', name: '1 Thessalonians', abbrev: '1ts', chaptersCount: 5 },
  { id: 53, testament: 'NT', name: '2 Thessalonians', abbrev: '2ts', chaptersCount: 3 },
  { id: 54, testament: 'NT', name: '1 Timothy', abbrev: '1tm', chaptersCount: 6 },
  { id: 55, testament: 'NT', name: '2 Timothy', abbrev: '2tm', chaptersCount: 4 },
  { id: 56, testament: 'NT', name: 'Titus', abbrev: 'tt', chaptersCount: 3 },
  { id: 57, testament: 'NT', name: 'Philemon', abbrev: 'phm', chaptersCount: 1 },
  { id: 58, testament: 'NT', name: 'Hebrews', abbrev: 'hb', chaptersCount: 13 },
  { id: 59, testament: 'NT', name: 'James', abbrev: 'jm', chaptersCount: 5 },
  { id: 60, testament: 'NT', name: '1 Peter', abbrev: '1pe', chaptersCount: 5 },
  { id: 61, testament: 'NT', name: '2 Peter', abbrev: '2pe', chaptersCount: 3 },
  { id: 62, testament: 'NT', name: '1 John', abbrev: '1jo', chaptersCount: 5 },
  { id: 63, testament: 'NT', name: '2 John', abbrev: '2jo', chaptersCount: 1 },
  { id: 64, testament: 'NT', name: '3 John', abbrev: '3jo', chaptersCount: 1 },
  { id: 65, testament: 'NT', name: 'Jude', abbrev: 'jd', chaptersCount: 1 },
  { id: 66, testament: 'NT', name: 'Revelation', abbrev: 're', chaptersCount: 22 },
]

export const DEUTEROCANON_AND_ORTHODOX_BOOKS: BibleBookMeta[] = [
  {
    id: 101,
    testament: 'OT',
    name: 'Tobit',
    abbrev: 'tob',
    chaptersCount: 14,
    canonCategory: 'deuterocanon',
    deuterocanonKey: 'tob',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha',
  },
  {
    id: 102,
    testament: 'OT',
    name: 'Judith',
    abbrev: 'jdt',
    chaptersCount: 16,
    canonCategory: 'deuterocanon',
    deuterocanonKey: 'jdt',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha',
  },
  {
    id: 103,
    testament: 'OT',
    name: 'Wisdom of Solomon',
    abbrev: 'wis',
    chaptersCount: 19,
    canonCategory: 'deuterocanon',
    deuterocanonKey: 'wis',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha',
  },
  {
    id: 104,
    testament: 'OT',
    name: 'Sirach (Ecclesiasticus)',
    abbrev: 'sir',
    chaptersCount: 51,
    canonCategory: 'deuterocanon',
    deuterocanonKey: 'sir',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha',
  },
  {
    id: 105,
    testament: 'OT',
    name: 'Baruch',
    abbrev: 'bar',
    chaptersCount: 6,
    canonCategory: 'deuterocanon',
    deuterocanonKey: 'bar',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha (Ch. 6 is Letter of Jeremiah in Catholic canon)',
  },
  {
    id: 106,
    testament: 'OT',
    name: '1 Maccabees',
    abbrev: '1mac',
    chaptersCount: 16,
    canonCategory: 'deuterocanon',
    deuterocanonKey: '1mac',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha',
  },
  {
    id: 107,
    testament: 'OT',
    name: '2 Maccabees',
    abbrev: '2mac',
    chaptersCount: 15,
    canonCategory: 'deuterocanon',
    deuterocanonKey: '2mac',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha',
  },
  {
    id: 108,
    testament: 'OT',
    name: '1 Esdras',
    abbrev: '1esd',
    chaptersCount: 9,
    canonCategory: 'orthodox_core',
    deuterocanonKey: '1esd',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha (Orthodox Greek/Slavonic Ezra)',
  },
  {
    id: 109,
    testament: 'OT',
    name: 'Letter of Jeremiah',
    abbrev: 'epjer',
    chaptersCount: 1,
    canonCategory: 'orthodox_core',
    deuterocanonKey: 'bar:6',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha (separated from Baruch Ch. 6 in Orthodox canon)',
  },
  {
    id: 110,
    testament: 'OT',
    name: 'Prayer of Manasseh',
    abbrev: 'prman',
    chaptersCount: 1,
    canonCategory: 'orthodox_core',
    deuterocanonKey: 'prman',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha',
  },
  {
    id: 111,
    testament: 'OT',
    name: 'Psalm 151',
    abbrev: 'ps151',
    chaptersCount: 1,
    canonCategory: 'orthodox_core',
    deuterocanonKey: 'ps151',
    hasOfflineText: true,
    textNotice: 'Public Domain Douay-Rheims (1899) Additional Psalm',
  },
  {
    id: 112,
    testament: 'OT',
    name: '3 Maccabees',
    abbrev: '3mac',
    chaptersCount: 7,
    canonCategory: 'orthodox_core',
    hasOfflineText: false,
    textNotice: 'Orthodox Septuagint book (7 chapters); verified public-domain English text is not yet bundled offline.',
  },
  {
    id: 113,
    testament: 'OT',
    name: '2 Esdras (Slavonic 3 Esdras)',
    abbrev: '2esd',
    chaptersCount: 16,
    canonCategory: 'orthodox_slavonic',
    deuterocanonKey: '2esd',
    hasOfflineText: true,
    textNotice: 'Public Domain KJV 1611 Apocrypha (canonical appendix in Slavonic Orthodox Bibles)',
  },
  {
    id: 114,
    testament: 'OT',
    name: '4 Maccabees (Greek Appendix)',
    abbrev: '4mac',
    chaptersCount: 18,
    canonCategory: 'orthodox_appendix',
    hasOfflineText: false,
    textNotice: 'Greek Orthodox Appendix (18 chapters); verified public-domain English text is not yet bundled offline.',
  },
]

export const ALL_KNOWN_BIBLE_BOOKS: BibleBookMeta[] = [
  ...BIBLE_BOOKS,
  ...DEUTEROCANON_AND_ORTHODOX_BOOKS,
]

const CATHOLIC_OT_ORDER_IDS: number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
  101, 102, 17, 106, 107,
  18, 19, 20, 21, 22, 103, 104,
  23, 24, 25, 105, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39,
]

const ORTHODOX_OT_ORDER_IDS: number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 108, 15, 16,
  101, 102, 17, 106, 107, 112, 113, 114,
  18, 19, 20, 21, 22, 103, 104, 110,
  23, 24, 25, 105, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39,
]

// In Catholic & Eastern Orthodox canons, Esther (16 ch) and Daniel (14 ch) carry extended Greek Septuagint chapters.
// In Eastern Orthodox tradition, the Psalter extends to Psalm 151 (Ch. 151) while Baruch Ch. 6 holds the Letter of Jeremiah
// (39 shared + 7 Deuterocanon + 1 Esdras, Prayer of Manasseh, 3 Maccabees = 49 Core + Slavonic 2 Esdras [50] + Greek 4 Maccabees [51] = 51 OT).
export function getBibleBookMeta(bookId: number, canon: BibleCanonId = 'protestant'): BibleBookMeta | undefined {
  const base = ALL_KNOWN_BIBLE_BOOKS.find((b) => b.id === bookId)
  if (!base) return undefined
  if (canon !== 'protestant') {
    if (bookId === 17) {
      return {
        ...base,
        chaptersCount: 16,
        deuterocanonKey: 'est_cath',
        hasOfflineText: true,
        textNotice: 'Extended 16-chapter Greek Esther (Public Domain Douay-Rheims 1899)',
      }
    }
    if (canon === 'orthodox' && bookId === 19) {
      return {
        ...base,
        chaptersCount: 151,
        hasOfflineText: true,
        textNotice: 'Orthodox Septuagint Psalter (Psalms 1–150 via selected translation + Psalm 151 via Douay-Rheims 1899)',
      }
    }
    if (bookId === 27) {
      return {
        ...base,
        chaptersCount: 14,
        deuterocanonKey: 'dan_cath',
        hasOfflineText: true,
        textNotice: 'Extended 14-chapter Greek Daniel incl. Song of Three, Susanna & Bel (Douay-Rheims 1899)',
      }
    }
    if (canon === 'orthodox' && bookId === 105) {
      return {
        ...base,
        chaptersCount: 6,
        textNotice: 'Public Domain KJV 1611 Apocrypha (Ch. 1–5 Baruch; Ch. 6 Letter of Jeremiah)',
      }
    }
  }
  return base
}

export function getBibleBooksForCanon(canon: BibleCanonId = 'protestant'): BibleBookMeta[] {
  if (canon === 'protestant') return BIBLE_BOOKS
  const otIds = canon === 'catholic' ? CATHOLIC_OT_ORDER_IDS : ORTHODOX_OT_ORDER_IDS
  const otBooks = otIds
    .map((id) => getBibleBookMeta(id, canon))
    .filter((b): b is BibleBookMeta => Boolean(b))
  const ntBooks = BIBLE_BOOKS.filter((b) => b.testament === 'NT')
  return [...otBooks, ...ntBooks]
}

const memoryCache = new Map<string, BibleBookData[]>()
let deutMemoryCache: Record<string, DeuterocanonBookData> | null = null

export async function loadDeuterocanonTexts(): Promise<Record<string, DeuterocanonBookData>> {
  if (deutMemoryCache) return deutMemoryCache

  const idbCached = await getCachedBibleTranslation<DeuterocanonBookData>('DEUTEROCANON_PD')
  if (idbCached && idbCached.length >= 10) {
    const map: Record<string, DeuterocanonBookData> = {}
    for (const item of idbCached) {
      if (item?.abbrev) map[item.abbrev] = item
    }
    deutMemoryCache = map
    return map
  }

  const res = await fetch('/bible/deuterocanon.json')
  if (!res.ok) throw new Error('Failed to load offline Deuterocanonical/Apocrypha dataset.')
  const list = (await res.json()) as DeuterocanonBookData[]
  const map: Record<string, DeuterocanonBookData> = {}
  for (const item of list) {
    if (item?.abbrev) map[item.abbrev] = item
  }
  deutMemoryCache = map
  await setCachedBibleTranslation('DEUTEROCANON_PD', list)
  return map
}

export function resolveChapterVersesForBook(params: {
  bookId: number
  chapter: number
  canon: BibleCanonId
  baseBooksData: BibleBookData[] | null
  deuterocanonMap: Record<string, DeuterocanonBookData> | null
}): {
  verses: string[]
  usingDeutFallback: boolean
  unavailableNotice: string | null
} {
  const { bookId, chapter, canon, baseBooksData, deuterocanonMap } = params
  const meta = getBibleBookMeta(bookId, canon)
  if (!meta) return { verses: [], usingDeutFallback: false, unavailableNotice: 'Book not found in selected canon.' }

  if (meta.hasOfflineText === false) {
    return {
      verses: [],
      usingDeutFallback: false,
      unavailableNotice:
        meta.textNotice ||
        `${meta.name} does not currently have a verified public-domain English text bundled offline.`,
    }
  }

  // Orthodox Psalter Chapter 151 loads Psalm 151 cleanly from public-domain deuterocanon.json
  if (canon === 'orthodox' && bookId === 19 && chapter === 151) {
    const ps151Book = deuterocanonMap?.ps151
    return {
      verses: ps151Book?.chapters?.[0] ?? [],
      usingDeutFallback: true,
      unavailableNotice: null,
    }
  }

  if (meta.deuterocanonKey) {
    const [key, fixedChRaw] = meta.deuterocanonKey.split(':')
    const deutBook = deuterocanonMap?.[key]
    if (!deutBook) {
      return {
        verses: [],
        usingDeutFallback: true,
        unavailableNotice: null,
      }
    }
    const chIdx = fixedChRaw ? Number(fixedChRaw) - 1 : chapter - 1
    return {
      verses: deutBook.chapters[chIdx] ?? [],
      usingDeutFallback: true,
      unavailableNotice: null,
    }
  }

  const raw = baseBooksData?.[bookId - 1]?.chapters?.[chapter - 1] ?? []
  return { verses: raw, usingDeutFallback: false, unavailableNotice: null }
}

export async function loadBibleTranslation(code: 'KJV' | 'BBE'): Promise<BibleBookData[]> {
  if (memoryCache.has(code)) return memoryCache.get(code)!

  const idbCached = await getCachedBibleTranslation<BibleBookData>(code)
  if (idbCached && idbCached.length === 66) {
    memoryCache.set(code, idbCached)
    return idbCached
  }

  const meta = BIBLE_TRANSLATIONS.find((t) => t.code === code) ?? BIBLE_TRANSLATIONS[0]
  const res = await fetch(meta.file)
  if (!res.ok) throw new Error(`Failed to fetch ${code} Bible dataset.`)
  const rawText = (await res.text()).replace(/^\uFEFF/, '')
  const parsed = JSON.parse(rawText) as BibleBookData[]
  memoryCache.set(code, parsed)
  await setCachedBibleTranslation(code, parsed)
  return parsed
}

export interface ParsedScriptureRef {
  bookId: number
  chapter: number
  verseStart?: number
  verseEnd?: number
}

export function parseScriptureReference(
  input: string,
  canon: BibleCanonId = 'protestant'
): ParsedScriptureRef | null {
  const cleaned = input.trim().replace(/\s+/g, ' ')
  const match = cleaned.match(/^((?:[1-4]\s+)?[a-zA-Z\s]+?)\s+(\d+)(?::(\d+)(?:-(\d+))?)?$/)
  if (!match) return null

  const [, rawBook, chapStr, vStartStr, vEndStr] = match
  const normalized = rawBook.trim().toLowerCase()
  const canonBooks = getBibleBooksForCanon(canon)
  const book =
    canonBooks.find(
      (b) =>
        b.name.toLowerCase() === normalized ||
        b.name.toLowerCase().startsWith(normalized) ||
        b.abbrev.toLowerCase() === normalized
    ) ??
    ALL_KNOWN_BIBLE_BOOKS.find(
      (b) =>
        b.name.toLowerCase() === normalized ||
        b.name.toLowerCase().startsWith(normalized) ||
        b.abbrev.toLowerCase() === normalized
    )
  if (!book) return null
  const chapter = Math.max(1, Math.min(book.chaptersCount, Number(chapStr)))
  return {
    bookId: book.id,
    chapter,
    verseStart: vStartStr ? Number(vStartStr) : undefined,
    verseEnd: vEndStr ? Number(vEndStr) : undefined,
  }
}

export interface BibleSearchHit {
  bookId: number
  bookName: string
  chapter: number
  verse: number
  text: string
}

export function searchBibleVerses(
  books: BibleBookData[],
  query: string,
  limit = 60,
  canon: BibleCanonId = 'protestant',
  deuterocanonMap: Record<string, DeuterocanonBookData> | null = null
): BibleSearchHit[] {
  const q = query.trim().toLowerCase()
  if (!q || q.length < 2) return []
  const hits: BibleSearchHit[] = []
  const canonBooks = getBibleBooksForCanon(canon)

  for (const bookMeta of canonBooks) {
    if (bookMeta.hasOfflineText === false) continue
    let chapters: string[][] = []
    if (bookMeta.deuterocanonKey && deuterocanonMap) {
      const [key, fixedChRaw] = bookMeta.deuterocanonKey.split(':')
      const deut = deuterocanonMap[key]
      if (deut) {
        chapters = fixedChRaw ? [deut.chapters[Number(fixedChRaw) - 1] || []] : deut.chapters
      }
    } else if (bookMeta.id <= 66) {
      chapters = books[bookMeta.id - 1]?.chapters || []
    }

    for (let cIdx = 0; cIdx < chapters.length; cIdx++) {
      const verses = chapters[cIdx] || []
      for (let vIdx = 0; vIdx < verses.length; vIdx++) {
        const text = verses[vIdx]
        if (text.toLowerCase().includes(q)) {
          hits.push({
            bookId: bookMeta.id,
            bookName: bookMeta.name,
            chapter: cIdx + 1,
            verse: vIdx + 1,
            text,
          })
          if (hits.length >= limit) return hits
        }
      }
    }
  }
  return hits
}

// Verified Verse of the Day rotation (bookId, chapter, verse)
const VOTD_REFS: Array<{ bookId: number; chapter: number; verse: number }> = [
  { bookId: 43, chapter: 3, verse: 16 }, // John 3:16
  { bookId: 19, chapter: 23, verse: 1 }, // Psalm 23:1
  { bookId: 50, chapter: 4, verse: 13 }, // Philippians 4:13
  { bookId: 45, chapter: 8, verse: 28 }, // Romans 8:28
  { bookId: 20, chapter: 3, verse: 5 }, // Proverbs 3:5
  { bookId: 23, chapter: 40, verse: 31 }, // Isaiah 40:31
  { bookId: 19, chapter: 46, verse: 1 }, // Psalm 46:1
  { bookId: 40, chapter: 11, verse: 28 }, // Matthew 11:28
  { bookId: 19, chapter: 100, verse: 4 }, // Psalm 100:4
  { bookId: 49, chapter: 2, verse: 8 }, // Ephesians 2:8
  { bookId: 19, chapter: 27, verse: 1 }, // Psalm 27:1
  { bookId: 58, chapter: 11, verse: 1 }, // Hebrews 11:1
]

export function getVerseOfTheDayRef(date = new Date()): { bookId: number; chapter: number; verse: number } {
  const dayOfYear = Math.floor(
    (date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / 86_400_000
  )
  return VOTD_REFS[dayOfYear % VOTD_REFS.length]
}

// Verified canonical cross-references keyed by "bookId:chapter:verse"
export const VERIFIED_CROSS_REFERENCES: Record<
  string,
  Array<{ bookId: number; chapter: number; verse: number; label: string; note: string }>
> = {
  '1:1:1': [
    { bookId: 43, chapter: 1, verse: 1, label: 'John 1:1', note: 'The Word in the beginning with God' },
    { bookId: 58, chapter: 11, verse: 3, label: 'Hebrews 11:3', note: 'Worlds framed by the word of God' },
    { bookId: 19, chapter: 33, verse: 6, label: 'Psalm 33:6', note: 'Heavens made by the word of the Lord' },
  ],
  '19:23:1': [
    { bookId: 43, chapter: 10, verse: 11, label: 'John 10:11', note: 'Jesus the Good Shepherd' },
    { bookId: 23, chapter: 40, verse: 11, label: 'Isaiah 40:11', note: 'He shall feed His flock like a shepherd' },
    { bookId: 60, chapter: 5, verse: 4, label: '1 Peter 5:4', note: 'The Chief Shepherd' },
  ],
  '43:3:16': [
    { bookId: 45, chapter: 5, verse: 8, label: 'Romans 5:8', note: 'God commendeth His love toward us' },
    { bookId: 62, chapter: 4, verse: 9, label: '1 John 4:9', note: 'Manifested love of God through His Son' },
    { bookId: 49, chapter: 2, verse: 8, label: 'Ephesians 2:8', note: 'Saved by grace through faith' },
  ],
  '45:8:28': [
    { bookId: 1, chapter: 50, verse: 20, label: 'Genesis 50:20', note: 'God meant it unto good' },
    { bookId: 24, chapter: 29, verse: 11, label: 'Jeremiah 29:11', note: 'Thoughts of peace and hope' },
  ],
  '50:4:13': [
    { bookId: 47, chapter: 12, verse: 9, label: '2 Corinthians 12:9', note: 'My grace is sufficient for thee' },
    { bookId: 43, chapter: 15, verse: 5, label: 'John 15:5', note: 'Abiding in Christ the Vine' },
  ],
}

export interface BuiltinReadingPlan {
  slug: string
  title: string
  description: string
  durationDays: number
  readings: Array<{ day: number; bookId: number; chapter: number; label: string }>
}

export const BUILTIN_READING_PLANS: BuiltinReadingPlan[] = [
  {
    slug: '7-day-psalms-peace',
    title: '7-Day Psalms of Peace & Worship',
    description: 'Seven foundational Psalms for prayer, thanksgiving, and sanctuary meditation.',
    durationDays: 7,
    readings: [
      { day: 1, bookId: 19, chapter: 23, label: 'Psalm 23' },
      { day: 2, bookId: 19, chapter: 27, label: 'Psalm 27' },
      { day: 3, bookId: 19, chapter: 46, label: 'Psalm 46' },
      { day: 4, bookId: 19, chapter: 91, label: 'Psalm 91' },
      { day: 5, bookId: 19, chapter: 100, label: 'Psalm 100' },
      { day: 6, bookId: 19, chapter: 103, label: 'Psalm 103' },
      { day: 7, bookId: 19, chapter: 150, label: 'Psalm 150' },
    ],
  },
  {
    slug: '30-day-gospel-john',
    title: 'Gospel of John & Letters of Grace',
    description: 'Walk through the Gospel of John and New Testament chapters of love and hope.',
    durationDays: 30,
    readings: Array.from({ length: 21 }, (_, i) => ({
      day: i + 1,
      bookId: 43,
      chapter: i + 1,
      label: `John ${i + 1}`,
    })),
  },
  {
    slug: '90-day-new-testament',
    title: '90-Day New Testament Highlights',
    description: 'Key chapters across Matthew, Luke, Acts, Romans, Ephesians, and Revelation.',
    durationDays: 90,
    readings: [
      { day: 1, bookId: 40, chapter: 5, label: 'Matthew 5' },
      { day: 2, bookId: 40, chapter: 6, label: 'Matthew 6' },
      { day: 3, bookId: 42, chapter: 2, label: 'Luke 2' },
      { day: 4, bookId: 44, chapter: 2, label: 'Acts 2' },
      { day: 5, bookId: 45, chapter: 8, label: 'Romans 8' },
      { day: 6, bookId: 46, chapter: 13, label: '1 Corinthians 13' },
      { day: 7, bookId: 49, chapter: 2, label: 'Ephesians 2' },
      { day: 8, bookId: 66, chapter: 21, label: 'Revelation 21' },
    ],
  },
]
