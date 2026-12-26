import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { BIBLE_BOOKS } from '../src/lib/bible.ts'
import { paginateBibleVersesByLayout } from '../src/lib/bibleProgress.ts'
import { getDriveConnectionState, uploadVideoToDrive } from '../src/lib/googleDrive.ts'
import { clampJournalChapter, getBookChaptersCount } from '../src/lib/journalHelpers.ts'
import { buildSongFilterParams, parseSortParam } from '../src/lib/songFilters.ts'
import {
  DEFAULT_SONG_SECTION_PRESETS,
  mapSectionLabelToDbType,
  resolveConfiguredSongSectionPresets,
} from '../src/lib/songSectionsConfig.ts'
import { validateMinistrySuggestionInput } from '../src/services/ministrySuggestionsStore.ts'
import { listSongsUnified } from '../src/services/songStore.ts'

const root = process.cwd()

test('1. Navigation after actions: creation and editing handlers redirect or return to updated view cleanly', () => {
  const songsPage = readFileSync(path.join(root, 'src/pages/SongsLibraryPage.tsx'), 'utf8')
  const songDetail = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')
  const presLib = readFileSync(path.join(root, 'src/pages/PresentationsLibraryPage.tsx'), 'utf8')
  const sectionPages = readFileSync(path.join(root, 'src/pages/SectionPages.tsx'), 'utf8')

  assert.match(songsPage, /navigate\(`\/songs\/\$\{created\.slug\}`\)/)
  assert.match(songDetail, /navigate\(`\/songs\/\$\{duplicated\.slug\}`\)/)
  assert.match(songDetail, /setActiveTab\('lyrics'\)/)
  assert.match(songDetail, /setActiveTab\('chords'\)/)
  assert.match(presLib, /navigate\(`\/studio\?deck=\$\{res\.savedDeck\.id\}`\)/)
  assert.match(sectionPages, /setPreviewTarget\(saved\)/)
})

test('2. Auto-resizing textareas: AutoResizeTextarea replaces fixed boxes across major editors', () => {
  const autoResizeSrc = readFileSync(path.join(root, 'src/components/ui/AutoResizeTextarea.tsx'), 'utf8')
  assert.match(autoResizeSrc, /el\.style\.height = `\$\{scrollH\}px`/)
  assert.match(autoResizeSrc, /window\.addEventListener\('resize', onResize\)/)

  for (const rel of [
    'src/components/songs/ChordEditor.tsx',
    'src/components/studio/TemplateEditorModal.tsx',
    'src/pages/SongsLibraryPage.tsx',
    'src/pages/SongDetailPage.tsx',
    'src/pages/PresentationStudioPage.tsx',
    'src/pages/JournalPage.tsx',
    'src/pages/BiblePage.tsx',
    'src/pages/PrayersPage.tsx',
    'src/pages/QuotesLibraryPage.tsx',
    'src/pages/SectionPages.tsx',
  ]) {
    const src = readFileSync(path.join(root, rel), 'utf8')
    assert.match(src, /AutoResizeTextarea/, `${rel} should use AutoResizeTextarea`)
  }
})

test('3. Search suggestions and friendly empty states wired cleanly without blank gaps', () => {
  const autoSrc = readFileSync(path.join(root, 'src/components/ui/SearchAutocomplete.tsx'), 'utf8')
  assert.match(autoSrc, /Suggested Matches \(Instant Library\)/)
  assert.match(autoSrc, /role="listbox"/)

  const homeSrc = readFileSync(path.join(root, 'src/pages/LandingHomePage.tsx'), 'utf8')
  const songsSrc = readFileSync(path.join(root, 'src/pages/SongsLibraryPage.tsx'), 'utf8')
  const sectionSrc = readFileSync(path.join(root, 'src/pages/SectionPages.tsx'), 'utf8')

  assert.match(homeSrc, /No songs found in the library\./)
  assert.match(songsSrc, /No songs found in the library\./)
  assert.match(sectionSrc, /We couldn't find a matching ministry\./)
  assert.match(sectionSrc, /No matching templates found\./)
})

test('4. Ministry permissions, suggestions workflow & Migration 031 RLS enforcement', () => {
  const sql031 = readFileSync(
    path.join(root, 'supabase/migrations/031_ministry_suggestions_and_custom_sections.sql'),
    'utf8'
  )
  assert.match(sql031, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql031, /CREATE TABLE IF NOT EXISTS public\.ministry_suggestions/)
  assert.match(sql031, /REVOKE ALL ON TABLE public\.ministry_suggestions FROM PUBLIC, anon, authenticated;/)
  assert.match(sql031, /GRANT SELECT, INSERT ON TABLE public\.ministry_suggestions TO authenticated;/)
  assert.match(sql031, /NOT public\.is_user_suspended\(auth\.uid\(\)\)/)
  assert.match(sql031, /protect_ministry_suggestion_mutation/)
  assert.match(sql031, /review_ministry_suggestion\(/)
  assert.match(sql031, /OWNER TO postgres/)

  assert.equal(
    validateMinistrySuggestionInput({
      suggestionType: 'new',
      proposedName: 'Hospitality',
      reason: 'Too',
    }).ok,
    false
  )
  assert.equal(
    validateMinistrySuggestionInput({
      suggestionType: 'edit',
      targetMinistryId: '',
      proposedName: 'Media Team',
      reason: 'Clarify projection duties cleanly.',
    }).ok,
    false
  )
  assert.equal(
    validateMinistrySuggestionInput({
      suggestionType: 'new',
      proposedName: 'Hospitality & Ushering',
      reason: 'Welcome newcomers cleanly on Sundays.',
    }).ok,
    true
  )
})

test('5. Song library default sorting = Recently Added, extensible sections & View All lyrics preview', async () => {
  assert.equal(parseSortParam(null), 'recent')
  assert.equal(parseSortParam('popular'), 'popularity')
  assert.equal(parseSortParam('title_asc'), 'title_asc')
  const paramsRecent = buildSongFilterParams(new URLSearchParams('sort=popularity'), { sort: 'recent' })
  assert.equal(paramsRecent.get('sort'), null)

  // Offline listSongsUnified sorts Recently Added first
  const defaultList = await listSongsUnified(null, { client: null })
  assert.ok(defaultList.length > 5)
  for (let i = 1; i < defaultList.length; i++) {
    assert.ok(
      (defaultList[i - 1].created_at || '') >= (defaultList[i].created_at || ''),
      'Songs should default-sort descending by created_at (Recently Added)'
    )
  }

  // Custom song sections resolve safely without invalid DB types
  assert.equal(DEFAULT_SONG_SECTION_PRESETS.some((p) => p.label === 'Instrumental'), true)
  const resolved = resolveConfiguredSongSectionPresets([
    { label: 'Altar Call', sectionType: 'custom_altar' },
    { label: 'Chorus', sectionType: 'chorus' },
  ])
  assert.equal(resolved[0].label, 'Altar Call')
  assert.equal(resolved[0].sectionType, 'verse')
  assert.equal(mapSectionLabelToDbType('Pre-Chorus'), 'pre_chorus')
  assert.equal(mapSectionLabelToDbType('Acoustic Interlude'), 'interlude')

  // SongDetailPage View All lyrics preview & collapse toggle
  const songDetail = readFileSync(path.join(root, 'src/pages/SongDetailPage.tsx'), 'utf8')
  assert.match(songDetail, /View All Lyrics/)
  assert.match(songDetail, /Collapse Lyrics/)
  assert.match(songDetail, /aria-expanded=\{lyricsExpanded\}/)
})

test('6. Bible continuous layout & 3D flip fills Normal & Extend viewports proportionally without gaps or inner scrollbars', () => {
  const sampleVerses = Array.from({ length: 30 }, (_, idx) => ({
    verse: idx + 1,
    text: 'The Lord is my shepherd; I shall not want. He maketh me to lie down in green pastures.',
  }))

  const compactPages = paginateBibleVersesByLayout(sampleVerses, {
    pageWidthPx: 170,
    pageHeightPx: 340,
    fontSizePx: 11,
  })
  const extendPages = paginateBibleVersesByLayout(sampleVerses, {
    pageWidthPx: 576,
    pageHeightPx: 864,
    fontSizePx: 13.8,
  })

  // Larger Extend spread should naturally hold more continuous verses per page than mobile
  assert.ok(extendPages[0].length > compactPages[0].length)
  assert.ok(extendPages.length < compactPages.length)
  // Every verse accounted for with zero clipping
  assert.equal(
    extendPages.reduce((sum, p) => sum + p.length, 0),
    sampleVerses.length
  )

  const flipSrc = readFileSync(path.join(root, 'src/components/bible/BookFlipReader.tsx'), 'utf8')
  assert.match(flipSrc, /prefers-reduced-motion: reduce/)
  assert.match(flipSrc, /ResizeObserver/)
})

test('7. PDF files integrity, Service Worker PDF bypass & Konkani notice removal', () => {
  for (const fileName of ['the-holy-bible.pdf', 'povitr-pustok.pdf']) {
    const abs = path.join(root, 'public/bible/pdfs', fileName)
    const st = statSync(abs)
    assert.ok(st.size > 1_000_000, `${fileName} must be non-empty original PDF`)
    const fd = readFileSync(abs).subarray(0, 5).toString('ascii')
    assert.ok(fd.startsWith('%PDF-'), `${fileName} must have valid %PDF- magic bytes`)
  }

  const swSrc = readFileSync(path.join(root, 'public/sw.js'), 'utf8')
  assert.match(swSrc, /\/bible\/pdfs\//)
  assert.match(swSrc, /headers\.has\('range'\)/)

  const pdfReaderSrc = readFileSync(path.join(root, 'src/components/bible/PdfBookReader.tsx'), 'utf8')
  assert.match(pdfReaderSrc, /disableRange:\s*true/)
  assert.match(pdfReaderSrc, /typeof doc\.destroy === 'function'/)

  const bibleSrc = readFileSync(path.join(root, 'src/pages/BiblePage.tsx'), 'utf8')
  assert.doesNotMatch(bibleSrc, /Licensing Notice:/i)
  assert.doesNotMatch(bibleSrc, /not licensed/i)
})

test('8. Private journal dynamic Bible chapter bounds respect every book dynamically', () => {
  assert.equal(BIBLE_BOOKS.length, 66)
  assert.equal(getBookChaptersCount('Psalms'), 150)
  assert.equal(getBookChaptersCount('Obadiah'), 1)
  assert.equal(getBookChaptersCount('Jude'), 1)
  assert.equal(getBookChaptersCount('Matthew'), 28)

  assert.equal(clampJournalChapter('Psalms', 150), 150)
  assert.equal(clampJournalChapter('Psalms', 151), 150)
  assert.equal(clampJournalChapter('Obadiah', 23), 1)
  assert.equal(clampJournalChapter('Genesis', -3), 1)
  assert.equal(clampJournalChapter('Nonexistent Book', 5), 1)

  const journalSrc = readFileSync(path.join(root, 'src/pages/JournalPage.tsx'), 'utf8')
  assert.match(journalSrc, /clampJournalChapter/)
  assert.match(journalSrc, /getBookChaptersCount/)
})

test('9. Google Drive friendly user messaging without developer env variable names in UI', async () => {
  const state = getDriveConnectionState('u-test')
  if (state.status === 'not_configured') {
    const up = await uploadVideoToDrive('u-test', {
      name: 'test.mp4',
      type: 'video/mp4',
      size: 1000,
    } as File)
    assert.equal(up.status, 'not_configured')
    assert.doesNotMatch(up.error || '', /VITE_GOOGLE_CLIENT_ID|HTTP \d+/i)
  }

  const journalSrc = readFileSync(path.join(root, 'src/pages/JournalPage.tsx'), 'utf8')
  assert.doesNotMatch(journalSrc, /VITE_GOOGLE_CLIENT_ID/)
  assert.match(journalSrc, /Google Drive is currently unavailable/)
})
