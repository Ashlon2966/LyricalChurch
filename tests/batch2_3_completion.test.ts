import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  collectYouTubeThumbnailCandidates,
  extractYouTubeVideoId,
  getYouTubeThumbnailUrl,
  normalizeYouTubeUrl,
} from '../src/lib/youtube.ts'
import { resolveStudioKeyAction } from '../src/lib/studioLifecycle.ts'
import {
  isValidStudioBackdropImageUrl,
  resolveEffectiveStudioBackdrop,
  sanitizeStudioBackdropConfig,
} from '../src/lib/studioBackdrop.ts'
import { exportSlideToSvg } from '../src/lib/exporter.ts'
import {
  getBibleBooksForCanon,
  parseScriptureReference,
  resolveChapterVersesForBook,
  type DeuterocanonBookData,
} from '../src/lib/bible.ts'
import { sanitizeBibleProgress, computeBibleBookProgressList } from '../src/lib/bibleProgress.ts'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseAndSanitizeBackupPayload } from '../src/lib/backupRestore.ts'
import {
  isPdfSignature,
  parseContentRangeHeader,
  probeAndLoadPdfSource,
  resolveBiblePdfCandidates,
} from '../src/lib/biblePdfLoader.ts'
import { parseGoogleDriveShareUrl } from '../src/lib/googleDrive.ts'
import { executeSupabaseSyncOperation } from '../src/services/syncEngine.ts'
import { createDefaultBackground, createDefaultSlide, createDefaultTextStyle, DIMENSION_PRESETS } from '../src/types/studio.ts'

describe('Batch 2 — YouTube URL normalization & thumbnail candidates', () => {
  it('normalizes schemeless URLs on first paste and rejects invalid hosts', () => {
    const schemeless = normalizeYouTubeUrl('  youtu.be/dQw4w9WgXcQ  ')
    assert.equal(schemeless, 'https://youtu.be/dQw4w9WgXcQ')
    assert.equal(extractYouTubeVideoId(schemeless), 'dQw4w9WgXcQ')
    assert.equal(getYouTubeThumbnailUrl(schemeless), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
    assert.equal(extractYouTubeVideoId('https://example.com/watch?v=dQw4w9WgXcQ'), null)
  })

  it('deduplicates attached thumbnail candidates by video ID', () => {
    const candidates = collectYouTubeThumbnailCandidates([
      { label: 'Original', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      { label: 'Live', url: 'https://youtu.be/dQw4w9WgXcQ' },
      { label: 'Acoustic', url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE' },
    ])
    assert.equal(candidates.length, 2)
    assert.equal(candidates[0].videoId, 'dQw4w9WgXcQ')
    assert.equal(candidates[1].videoId, 'M7lc1UVf-VE')
  })
})

describe('Batch 2 — Presentation Studio movement, backdrop, exports & presets', () => {
  it('resolves ArrowLeft/Right/Up/Down nudges only when layer is selected outside inputs/modals', () => {
    const baseCtx = { hasOpenModal: false, selectedLayerId: 'layer-1', activeElement: null }
    assert.equal(resolveStudioKeyAction({ key: 'ArrowUp' }, baseCtx), 'nudge_up')
    assert.equal(resolveStudioKeyAction({ key: 'ArrowDown', shiftKey: true }, baseCtx), 'nudge_down')
    assert.equal(resolveStudioKeyAction({ key: 'ArrowLeft' }, baseCtx), 'nudge_left')
    assert.equal(resolveStudioKeyAction({ key: 'ArrowRight' }, baseCtx), 'nudge_right')

    // Never hijack typing inside inputs or open modals
    assert.equal(
      resolveStudioKeyAction({ key: 'ArrowLeft', target: { tagName: 'TEXTAREA' } as unknown as EventTarget }, baseCtx),
      'none'
    )
    assert.equal(
      resolveStudioKeyAction({ key: 'ArrowRight' }, { ...baseCtx, hasOpenModal: true }),
      'none'
    )
  })

  it('sanitizes studio workspace backdrops and prefers personal over global default', () => {
    assert.equal(isValidStudioBackdropImageUrl('javascript:alert(1)'), false)
    assert.equal(isValidStudioBackdropImageUrl('data:image/svg+xml;base64,PHN2Zz4='), false)
    assert.equal(isValidStudioBackdropImageUrl('data:image/webp;base64,UklGRh4='), true)

    const globalCfg = sanitizeStudioBackdropConfig({ imageUrl: 'https://cdn.example.org/bg.jpg', blurPx: 99, overlayOpacity: 0.99 }, 'global')
    assert.equal(globalCfg.blurPx, 32)
    assert.equal(globalCfg.overlayOpacity, 0.92)

    const personalCfg = sanitizeStudioBackdropConfig({ imageUrl: 'data:image/png;base64,iVBORw0K', blurPx: 12, overlayOpacity: 0.5 }, 'personal')
    assert.equal(resolveEffectiveStudioBackdrop(personalCfg, globalCfg)?.source, 'personal')
    assert.equal(resolveEffectiveStudioBackdrop(null, globalCfg)?.source, 'global')
  })

  it('includes 16:10 preset and exports SVG text wrapping, underline, glow filter, and header/footer', () => {
    const stagePreset = DIMENSION_PRESETS.find((d) => d.id === '16:10')
    assert.ok(stagePreset)
    assert.equal(stagePreset.width, 1920)
    assert.equal(stagePreset.height, 1200)

    const slide = createDefaultSlide('Worship Slide')
    slide.background = { ...createDefaultBackground(), type: 'solid', value: '#101014', blur: 6 }
    slide.layers = [
      {
        id: 'txt-1',
        type: 'text',
        name: 'Chorus',
        content: 'Holy holy holy is the Lord God Almighty who was and is and is to come forevermore',
        x: 120,
        y: 200,
        width: 800,
        height: 400,
        rotation: 0,
        zIndex: 1,
        visible: true,
        locked: false,
        textStyle: {
          ...createDefaultTextStyle(),
          underline: true,
          glowEnabled: true,
          glowBlur: 12,
          glowColor: '#8B5CF6',
        },
      },
    ]

    const svg = exportSlideToSvg(slide, 1920, 1080, false, {
      showHeader: true,
      showFooter: true,
      churchName: 'Grace Chapel',
      eventName: 'Sunday Service',
      locationText: 'Main Sanctuary',
      dateText: 'Sunday 9:00 AM',
    })
    assert.match(svg, /text-decoration="underline"/)
    assert.match(svg, /feDropShadow/)
    assert.match(svg, /Grace Chapel/)
    assert.match(svg, /Main Sanctuary/)
    assert.ok((svg.match(/<tspan /g) ?? []).length > 1, 'Expected wrapped SVG tspan lines')
  })

  it('preserves valid Bible 3-mode view states and clamps invalid values', () => {
    assert.equal(sanitizeBibleProgress({ bookId: 19, chapter: 23, readingMode: 'book', viewMode: 'extend' }).viewMode, 'extend')
    assert.equal(sanitizeBibleProgress({ bookId: 19, chapter: 23, readingMode: 'digital', viewMode: 'focus' }).viewMode, 'focus')
    assert.equal(sanitizeBibleProgress({ bookId: 19, chapter: 999, readingMode: 'digital', viewMode: 'invalid' }).viewMode, 'normal')
    assert.equal(sanitizeBibleProgress({ bookId: 19, chapter: 999 }).chapter, 150)
  })
})

describe('Batch 3 — Backup sanitization & expanded offline sync entities', () => {
  it('strips sensitive settings keys while preserving extended backup fields', () => {
    const raw = JSON.stringify({
      appSettings: {
        theme: 'dark',
        gdrive_access_token: 'SECRET',
        nested: { apiKey: 'LEAKED', fontScale: 1.1 },
      },
      customFonts: [{ family: 'WorshipScript', dataUrl: 'data:font/ttf;base64,AAE=' }],
      favouriteFonts: ['Inter', 'Cinzel'],
      bibleCompletedChapters: ['1:1', '19:23'],
      bibleProgressPosition: { bookId: 19, chapter: 23, viewMode: 'extend' },
      studioBackdrop: { imageUrl: 'https://cdn.example.org/bg.jpg', blurPx: 10 },
      localSongs: [{ id: '11111111-1111-4111-8111-111111111111', title: 'Test Song' }],
    })
    const parsed = parseAndSanitizeBackupPayload(raw)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.data?.appSettings?.gdrive_access_token, undefined)
    assert.equal((parsed.data?.appSettings?.nested as Record<string, unknown>)?.apiKey, undefined)
    assert.equal((parsed.data?.appSettings?.nested as Record<string, unknown>)?.fontScale, 1.1)
    assert.equal(parsed.data?.customFonts?.length, 1)
    assert.equal(parsed.data?.bibleCompletedChapters?.length, 2)
    assert.equal(parsed.data?.localSongs?.length, 1)
  })

  it('rejects unsupported unauthenticated or RLS-blocked template update via count=0', async () => {
    const fakeClient = {
      from: (_table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: '22222222-2222-4222-8222-222222222222', creator_id: 'other-user', updated_at: '2026-01-01T00:00:00Z' },
              error: null,
            }),
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
        update: () => ({
          eq: async () => ({ error: null, count: 0 }),
        }),
      }),
    }

    const res = await executeSupabaseSyncOperation(
      {
        operationId: 'op-tpl-1',
        userId: 'user-a',
        operationType: 'upsert',
        entityType: 'template',
        recordId: '22222222-2222-4222-8222-222222222222',
        payload: { title: 'Custom Worship Deck' },
        baseUpdatedAt: null,
        localUpdatedAt: '2026-01-02T00:00:00Z',
        createdAt: '2026-01-02T00:00:00Z',
        lastAttemptedAt: null,
        nextRetryAt: null,
        retryCount: 0,
        status: 'pending',
        errorMessage: null,
      },
      fakeClient as never
    )
    assert.equal(res.status, 'error')
    if (res.status === 'error') {
      assert.match(res.message, /permission denied/i)
      assert.equal(res.retryable, false)
    }
  })
})

describe('Urgent Fix — Bible PDF Extension-Shielded Range Streaming & Drive Folder Links', () => {
  it('prefers extensionless /api/bible-pdf stream aliases before .pdf fallback and validates signatures & ranges', () => {
    assert.deepEqual(resolveBiblePdfCandidates('/bible/pdfs/povitr-pustok.pdf'), [
      '/api/bible-pdf/povitr-pustok',
      '/bible/pdfs/povitr-pustok.pdf',
    ])
    assert.deepEqual(resolveBiblePdfCandidates('/bible/pdfs/the-holy-bible.pdf'), [
      '/api/bible-pdf/the-holy-bible',
      '/bible/pdfs/the-holy-bible.pdf',
    ])
    assert.equal(isPdfSignature(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x36])), true)
    assert.equal(isPdfSignature(new TextEncoder().encode('<!doctype html>')), false)
    assert.deepEqual(parseContentRangeHeader('bytes 0-131071/12536080'), {
      start: 0,
      end: 131071,
      total: 12536080,
    })
  })

  it('streams HTTP 206 partial PDF without downloading entire file and survives IDM HTTP 204 on .pdf URL', async () => {
    const origFetch = globalThis.fetch
    const seenUrls: string[] = []
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      seenUrls.push(url)
      if (url.endsWith('.pdf')) {
        return new Response(null, { status: 204 })
      }
      assert.ok((init?.headers as Record<string, string>)?.Range?.startsWith('bytes=0-'))
      const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])
      return new Response(header, {
        status: 206,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Range': 'bytes 0-7/27621961',
        },
      })
    }) as typeof fetch

    try {
      const resolved = await probeAndLoadPdfSource(
        '/bible/pdfs/the-holy-bible.pdf',
        new AbortController().signal
      )
      assert.equal(resolved.kind, 'range')
      if (resolved.kind === 'range') {
        assert.equal(resolved.url, '/api/bible-pdf/the-holy-bible')
        assert.equal(resolved.totalLength, 27621961)
        assert.equal(isPdfSignature(resolved.initialData), true)
      }
      assert.equal(seenUrls[0], '/api/bible-pdf/the-holy-bible')
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('parses Google Drive video file and shared folder links safely for testimonies', () => {
    const folder = parseGoogleDriveShareUrl('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing')
    assert.equal(folder.valid, true)
    assert.equal(folder.kind, 'folder')
    assert.equal(folder.id, '1AbCdEfGhIjKlMnOpQrStUvWxYz')
    assert.equal(folder.canonicalUrl, 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz')

    const file = parseGoogleDriveShareUrl('https://drive.google.com/file/d/1XyZ9876543210AbCdEfGhIjKlM/view?usp=drive_link')
    assert.equal(file.valid, true)
    assert.equal(file.kind, 'file')
    assert.equal(file.canonicalUrl, 'https://drive.google.com/file/d/1XyZ9876543210AbCdEfGhIjKlM/view')

    assert.equal(parseGoogleDriveShareUrl('https://evil.example.com/drive/folders/1AbCdEfGhIjKlM').valid, false)
    assert.equal(parseGoogleDriveShareUrl('javascript:alert(1)').valid, false)
  })
})

describe('Batch 2 Extension — Three-Canon Bible Expansion (Protestant 66, Catholic 73, Eastern Orthodox 76-78)', () => {
  it('provides accurate OT/NT counts across Protestant (66), Catholic (73), and Eastern Orthodox (78 incl. 49-51 OT)', () => {
    const prot = getBibleBooksForCanon('protestant')
    const cath = getBibleBooksForCanon('catholic')
    const orth = getBibleBooksForCanon('orthodox')

    assert.equal(prot.filter((b) => b.testament === 'OT').length, 39)
    assert.equal(prot.filter((b) => b.testament === 'NT').length, 27)
    assert.equal(prot.length, 66)

    assert.equal(cath.filter((b) => b.testament === 'OT').length, 46)
    assert.equal(cath.filter((b) => b.testament === 'NT').length, 27)
    assert.equal(cath.length, 73)

    const orthOtCount = orth.filter((b) => b.testament === 'OT').length
    assert.ok(orthOtCount >= 49 && orthOtCount <= 51)
    assert.equal(orth.filter((b) => b.testament === 'NT').length, 27)
    assert.ok(orth.length >= 76 && orth.length <= 78)
  })

  it('loads genuine offline Public Domain deuterocanonical text for Tobit/Wisdom/Psalm 151 while refusing to fabricate 3 Maccabees', () => {
    const raw = JSON.parse(
      readFileSync(path.join(process.cwd(), 'public/bible/deuterocanon.json'), 'utf8')
    ) as DeuterocanonBookData[]
    const map: Record<string, DeuterocanonBookData> = {}
    for (const item of raw) map[item.abbrev] = item

    const tobitRef = parseScriptureReference('Tobit 4:7', 'catholic')
    assert.ok(tobitRef)
    assert.equal(tobitRef.bookId, 101)
    assert.equal(tobitRef.chapter, 4)

    const tobitCh = resolveChapterVersesForBook({
      bookId: 101,
      chapter: 4,
      canon: 'catholic',
      baseBooksData: null,
      deuterocanonMap: map,
    })
    assert.ok(tobitCh.verses.length > 5)
    assert.equal(tobitCh.unavailableNotice, null)

    const ps151 = resolveChapterVersesForBook({
      bookId: 19,
      chapter: 151,
      canon: 'orthodox',
      baseBooksData: null,
      deuterocanonMap: map,
    })
    assert.ok(ps151.verses.length >= 5)

    // 3 Maccabees has structure (7 ch) without fabricated verse strings
    const macc3 = resolveChapterVersesForBook({
      bookId: 112,
      chapter: 1,
      canon: 'orthodox',
      baseBooksData: null,
      deuterocanonMap: map,
    })
    assert.equal(macc3.verses.length, 0)
    assert.match(macc3.unavailableNotice || '', /not yet bundled offline/i)
  })

  it('tracks canon-scoped reading progress for Catholic Esther Ch.16 and Tobit cleanly', () => {
    const savedCath = sanitizeBibleProgress({
      translation: 'KJV',
      canon: 'catholic',
      bookId: 17,
      chapter: 16,
      readingMode: 'digital',
    })
    assert.equal(savedCath.canon, 'catholic')
    assert.equal(savedCath.chapter, 16)

    const progressList = computeBibleBookProgressList(['101:1', '101:2', '110:1'], 'orthodox')
    assert.ok(progressList.some((p) => p.bookId === 101 && p.status === 'in_progress'))
    assert.ok(progressList.some((p) => p.bookId === 110 && p.status === 'completed'))
  })
})
