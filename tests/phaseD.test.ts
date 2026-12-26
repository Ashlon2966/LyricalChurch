import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import {
  filterWikimediaArtworkPages,
  validateArtworkImageUrl,
} from '../src/lib/artworkSuggestions.ts'
import { computeCropRect } from '../src/lib/imageCropper.ts'
import {
  ALL_KEY_OPTIONS,
  MAJOR_KEY_OPTIONS,
  MINOR_KEY_OPTIONS,
  WORSHIP_INSTRUMENTS,
  getDiatonicChordsForKey,
  getSemitoneDiff,
  isChordToken,
  isSectionLabelToken,
  parseChordProToAlignedLines,
  transposeChordPro,
  transposeChordToken,
} from '../src/lib/chords.ts'
import {
  DEFAULT_BIBLE_PROGRESS,
  buildBibleProgressKey,
  computeFlipLeafIndices,
  paginateBibleVerses,
  sanitizeBibleProgress,
} from '../src/lib/bibleProgress.ts'
import { BIBLE_BOOKS } from '../src/lib/bible.ts'

const root = process.cwd()

test('Phase D (1): Artwork URL validation and open-licensed Wikimedia candidate filtering', () => {
  assert.equal(validateArtworkImageUrl('').ok, false)
  assert.equal(validateArtworkImageUrl('not a url').ok, false)
  assert.equal(validateArtworkImageUrl('http://example.com/cover.jpg').ok, false)
  assert.equal(validateArtworkImageUrl('javascript:alert(1)').ok, false)
  assert.deepEqual(validateArtworkImageUrl('https://upload.wikimedia.org/wikipedia/commons/a/ab/Art.jpg'), {
    ok: true,
    url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Art.jpg',
  })

  const filtered = filterWikimediaArtworkPages([
    {
      pageid: 101,
      title: 'File:Sunrise_Worship_Cross.jpg',
      imageinfo: [
        {
          url: 'https://upload.wikimedia.org/sunrise.jpg',
          thumburl: 'https://upload.wikimedia.org/thumb_sunrise.jpg',
          mime: 'image/jpeg',
          width: 1200,
          extmetadata: {
            LicenseShortName: { value: 'CC BY-SA 4.0' },
            Artist: { value: '<a href="#">Grace Photographer</a>' },
          },
        },
      ],
    },
    {
      pageid: 102,
      title: 'File:Commercial_Album_Fair_Use.jpg',
      imageinfo: [
        {
          url: 'https://upload.wikimedia.org/commercial.jpg',
          mime: 'image/jpeg',
          width: 800,
          extmetadata: {
            LicenseShortName: { value: 'Fair use' },
            Artist: { value: 'Label' },
          },
        },
      ],
    },
    {
      pageid: 103,
      title: 'File:Too_Small_Icon.png',
      imageinfo: [
        {
          url: 'https://upload.wikimedia.org/tiny.png',
          mime: 'image/png',
          width: 64,
          extmetadata: { LicenseShortName: { value: 'CC0' } },
        },
      ],
    },
  ])

  assert.equal(filtered.length, 1)
  assert.equal(filtered[0].title, 'Sunrise Worship Cross')
  assert.match(filtered[0].attribution, /Grace Photographer via Wikimedia Commons/)
  assert.match(filtered[0].attribution, /CC BY-SA 4\.0/)
})

test('Phase D (2): Image cropper math preserves exact aspect ratios, bounds zoom/pan, and never stretches', () => {
  const square = computeCropRect({
    naturalWidth: 2400,
    naturalHeight: 1600,
    aspect: 'square',
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    maxDimension: 1280,
  })
  assert.equal(square.outputWidth, square.outputHeight)
  assert.equal(square.outputWidth, 1280)
  assert.equal(square.sWidth, 1600)
  assert.equal(square.sHeight, 1600)

  const landscape = computeCropRect({
    naturalWidth: 1600,
    naturalHeight: 1600,
    aspect: 'landscape',
    zoom: 1.5,
    offsetX: 1,
    offsetY: -1,
    maxDimension: 1280,
  })
  const ratio = landscape.outputWidth / landscape.outputHeight
  assert.ok(Math.abs(ratio - 16 / 9) < 0.02)
  assert.ok(landscape.sx + landscape.sWidth <= 1600)
  assert.ok(landscape.sy >= 0)

  const portrait = computeCropRect({
    naturalWidth: 1920,
    naturalHeight: 1080,
    aspect: 'portrait',
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    maxDimension: 1200,
  })
  assert.ok(Math.abs(portrait.outputWidth / portrait.outputHeight - 3 / 4) < 0.02)

  const original = computeCropRect({
    naturalWidth: 3000,
    naturalHeight: 2000,
    aspect: 'original',
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    maxDimension: 1280,
  })
  assert.equal(original.outputWidth, 1280)
  assert.equal(original.outputHeight, 853)

  const cropperSrc = readFileSync(path.join(root, 'src/components/media/ImageCropperModal.tsx'), 'utf8')
  assert.match(cropperSrc, /URL\.revokeObjectURL/)
  assert.match(cropperSrc, /Reset Crop/)
  assert.match(cropperSrc, /Select Another Image/)
  assert.match(cropperSrc, /Discard/)
  assert.match(cropperSrc, /Set \/ Apply/)

  const songStoreSrc = readFileSync(path.join(root, 'src/services/songStore.ts'), 'utf8')
  // Failed upload throws before calling updateSongDetailsUnified so original artwork stays intact
  assert.match(songStoreSrc, /if \(uploadErr\)\s*\{\s*throw new Error/)
})

test('Phase D (3): Chord parser supports all 24 keys, enharmonics, chord qualities, slash chords, instruments, and fixes [Chorus] bug', () => {
  assert.equal(MAJOR_KEY_OPTIONS.length, 12)
  assert.equal(MINOR_KEY_OPTIONS.length, 12)
  assert.equal(ALL_KEY_OPTIONS.length, 24)
  assert.ok(MAJOR_KEY_OPTIONS.some((k) => /C♯\s*\/\s*D♭/.test(k.label)))
  assert.ok(MINOR_KEY_OPTIONS.some((k) => /F♯m\s*\/\s*G♭m/.test(k.label)))

  // Instruments list checks
  assert.ok(WORSHIP_INSTRUMENTS.includes('Guitar'))
  assert.ok(WORSHIP_INSTRUMENTS.includes('Piano / Keyboard'))
  assert.ok(WORSHIP_INSTRUMENTS.includes('Ukulele'))
  assert.ok(WORSHIP_INSTRUMENTS.includes('Bass Guitar'))

  // Section labels must NEVER be treated or transposed as chords
  for (const lbl of ['Chorus', 'Chorus 2', 'Verse 1', 'Pre-Chorus', 'Bridge', 'Intro', 'Outro', 'Ending', 'Tag']) {
    assert.equal(isSectionLabelToken(lbl), true)
    assert.equal(isChordToken(lbl), false)
    assert.equal(transposeChordToken(lbl, 5), lbl)
  }

  // Supported chord qualities & slash chords
  assert.equal(transposeChordToken('C', 2), 'D')
  assert.equal(transposeChordToken('C#m7', 2, true), 'Ebm7')
  assert.equal(transposeChordToken('Bdim', 1), 'Cdim')
  assert.equal(transposeChordToken('Gaug', 2), 'Aaug')
  assert.equal(transposeChordToken('Dsus4', 3, true), 'Fsus4')
  assert.equal(transposeChordToken('Amaj7', 2), 'Bmaj7')
  assert.equal(transposeChordToken('Gadd9/B', 2), 'Aadd9/C#')
  assert.equal(transposeChordToken('D/F♯', 1, true), 'Eb/G')

  // Full ChordPro transposition preserves [Chorus], [Verse 1], lyrics, and exact line breaks
  const originalSheet = [
    '[Verse 1]',
    '[C]Amazing [G/B]grace how [Am7]sweet the [Fmaj7]sound',
    '',
    '[Chorus]',
    '[Dm7]My chains are [Gsus4]gone [C#dim]I have been [Gadd9]set free',
  ].join('\r\n')

  const transposed = transposeChordPro(originalSheet, getSemitoneDiff('C', 'D'), 'D')
  const expected = [
    '[Verse 1]',
    '[D]Amazing [A/C#]grace how [Bm7]sweet the [Gmaj7]sound',
    '',
    '[Chorus]',
    '[Em7]My chains are [Asus4]gone [D#dim]I have been [Aadd9]set free',
  ].join('\r\n')
  assert.equal(transposed, expected)

  // Aligned lines put chords on chord line and keep [Chorus] as section header, not a chord
  const aligned = parseChordProToAlignedLines(expected)
  assert.equal(aligned[0].isSectionHeader, true)
  assert.equal(aligned[0].hasChords, false)
  assert.equal(aligned[0].lyricsLine, '[Verse 1]')
  assert.equal(aligned[1].hasChords, true)
  assert.match(aligned[1].chordsLine, /^D\s+A\/C#/)
  assert.equal(aligned[3].isSectionHeader, true)
  assert.equal(aligned[3].lyricsLine, '[Chorus]')

  // Minor key diatonic palette works cleanly
  const amChords = getDiatonicChordsForKey('Am')
  assert.ok(amChords.includes('Am'))
  assert.ok(amChords.includes('Dm'))
})

test('Phase D (4): Bible first-time Genesis 1 start, returning resume, invalid recovery, scoping, pagination, and cleanup', () => {
  // New user starts cleanly at Genesis 1
  assert.equal(DEFAULT_BIBLE_PROGRESS.bookId, 1)
  assert.equal(DEFAULT_BIBLE_PROGRESS.chapter, 1)
  assert.equal(DEFAULT_BIBLE_PROGRESS.translation, 'KJV')
  assert.equal(DEFAULT_BIBLE_PROGRESS.readingMode, 'digital')

  // Returning user position preserved accurately
  const john3 = sanitizeBibleProgress({
    translation: 'BBE',
    bookId: 43,
    chapter: 3,
    readingMode: 'book',
  })
  assert.deepEqual(john3, {
    translation: 'BBE',
    bookId: 43,
    chapter: 3,
    readingMode: 'book',
    updatedAt: undefined,
  })

  // Corrupt or out-of-range positions recover cleanly
  const badBook = sanitizeBibleProgress({ translation: 'KJV', bookId: 999, chapter: 10, readingMode: 'digital' })
  assert.equal(badBook.bookId, 1)
  assert.equal(badBook.chapter, 1)

  const clampedChapter = sanitizeBibleProgress({ translation: 'KJV', bookId: 57, chapter: 99, readingMode: 'digital' }) // Philemon has 1 chapter
  assert.equal(clampedChapter.bookId, 57)
  assert.equal(clampedChapter.chapter, 1)

  // Strict user-scoped storage keys
  assert.equal(buildBibleProgressKey(null), null)
  assert.notEqual(buildBibleProgressKey('user-a'), buildBibleProgressKey('user-b'))

  // Book-mode pagination produces zero duplicated/missing verses & accurate forward/backward flip pages
  const verses = Array.from({ length: 22 }, (_, i) => ({ verse: i + 1, text: `Verse ${i + 1}` }))
  const pages = paginateBibleVerses(verses, 9)
  assert.equal(pages.length, 3)
  assert.equal(pages.flat().length, 22)
  assert.deepEqual(computeFlipLeafIndices(0, 'next'), { frontPageIdx: 1, backPageIdx: 2 })
  assert.deepEqual(computeFlipLeafIndices(1, 'prev'), { frontPageIdx: 1, backPageIdx: 2 })

  // All 66 books remain intact
  assert.equal(BIBLE_BOOKS.length, 66)

  // Cleanup & accessibility checks across Bible reader components
  const biblePageSrc = readFileSync(path.join(root, 'src/pages/BiblePage.tsx'), 'utf8')
  assert.match(biblePageSrc, /speechSynthesis\.cancel\(\)/)
  assert.match(biblePageSrc, /URL\.revokeObjectURL/)
  assert.match(biblePageSrc, /loadSavedBibleProgress/)
  assert.match(biblePageSrc, /saveBibleProgress/)

  const flipSrc = readFileSync(path.join(root, 'src/components/bible/BookFlipReader.tsx'), 'utf8')
  assert.match(flipSrc, /ArrowRight/)
  assert.match(flipSrc, /ArrowLeft/)
  assert.match(flipSrc, /onTouchStart/)
  assert.match(flipSrc, /clearTimeout\(flipTimerRef\.current\)/)

  const pdfSrc = readFileSync(path.join(root, 'src/components/bible/PdfBookReader.tsx'), 'utf8')
  assert.match(pdfSrc, /cancelRenderTasks/)
  assert.match(pdfSrc, /RenderingCancelledException/)
  assert.match(pdfSrc, /safeDestroyDoc\(activeDocRef\.current\)/)
})
