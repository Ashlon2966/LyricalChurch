import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  BIBLE_BOOKS,
  parseScriptureReference,
  searchBibleVerses,
  type BibleBookData,
} from '../src/lib/bible.ts'
import { exportSlideToSvg } from '../src/lib/exporter.ts'
import { blocksToStudioSlides, parseLyricsToBlocks } from '../src/lib/lyricSplitter.ts'
import { createDefaultSlide } from '../src/types/studio.ts'

test('BIBLE_BOOKS has all 66 books (39 OT, 27 NT)', () => {
  assert.equal(BIBLE_BOOKS.length, 66)
  assert.equal(BIBLE_BOOKS.filter((b) => b.testament === 'OT').length, 39)
  assert.equal(BIBLE_BOOKS.filter((b) => b.testament === 'NT').length, 27)
})

test('parseScriptureReference parses book, chapter, and verse ranges', () => {
  assert.deepEqual(parseScriptureReference('John 3:16'), {
    bookId: 43,
    chapter: 3,
    verseStart: 16,
    verseEnd: undefined,
  })
  assert.deepEqual(parseScriptureReference('Psalm 23:1-6'), {
    bookId: 19,
    chapter: 23,
    verseStart: 1,
    verseEnd: 6,
  })
  assert.deepEqual(parseScriptureReference('1 Corinthians 13'), {
    bookId: 46,
    chapter: 13,
    verseStart: undefined,
    verseEnd: undefined,
  })
})

test('Real KJV JSON dataset contains all 66 books and searches John 3:16 accurately', () => {
  const raw = fs.readFileSync('public/bible/kjv.json', 'utf8').replace(/^\uFEFF/, '')
  const books = JSON.parse(raw) as BibleBookData[]
  assert.equal(books.length, 66)
  const hits = searchBibleVerses(books, 'God so loved the world', 5)
  assert.ok(hits.length >= 1)
  assert.equal(hits[0].bookName, 'John')
  assert.equal(hits[0].chapter, 3)
  assert.equal(hits[0].verse, 16)
})

test('parseLyricsToBlocks and blocksToStudioSlides split sections without cutting words', () => {
  const raw = `[Verse 1]\nLine one\nLine two\nLine three\n\n[Chorus]\nPraise the Lord`
  const blocks = parseLyricsToBlocks(raw)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].label, 'Verse 1')
  const slides = blocksToStudioSlides(blocks, 2)
  assert.equal(slides.length, 3)
  assert.equal(slides[0].layers[0].content, 'Line one\nLine two')
  assert.equal(slides[1].layers[0].content, 'Line three')
})

test('exportSlideToSvg produces valid vector SVG preserving text and dimensions', () => {
  const slide = createDefaultSlide('Test', 'Holy, Holy, Holy', 'Revelation 4:8')
  const svg = exportSlideToSvg(slide, 1920, 1080)
  assert.ok(svg.includes('<svg'))
  assert.ok(svg.includes('width="1920" height="1080"'))
  assert.ok(svg.includes('Holy, Holy, Holy'))
  assert.ok(svg.includes('Revelation 4:8'))
})
