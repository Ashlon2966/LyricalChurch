export interface ArtworkCandidate {
  id: string
  title: string
  imageUrl: string
  thumbUrl: string
  attribution: string
  license: string
  sourceLabel: string
}

export function validateArtworkImageUrl(
  rawUrl: string,
  options: { allowDataImage?: boolean } = {}
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return { ok: false, error: 'Please enter an image URL.' }
  }

  if (options.allowDataImage && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
    return { ok: true, url: trimmed }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: 'Invalid URL format. Please paste a complete https:// image URL.' }
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Only secure https:// image URLs are allowed for external song artwork.',
    }
  }

  return { ok: true, url: parsed.toString() }
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

export interface WikimediaApiPage {
  pageid?: number
  title?: string
  imageinfo?: Array<{
    url?: string
    thumburl?: string
    mime?: string
    width?: number
    height?: number
    extmetadata?: {
      LicenseShortName?: { value?: string }
      Artist?: { value?: string }
      UsageTerms?: { value?: string }
    }
  }>
}

const ALLOWED_WIKIMEDIA_MIME = new Set(['image/jpeg', 'image/png', 'image/webp'])
const BLOCKED_LICENSE_REGEX = /fair use|copyrighted|all rights reserved|non-free/i

/**
 * Extracts legally usable (CC / Public Domain) image candidates from Wikimedia Commons API results.
 * Never returns copyrighted fair-use commercial covers.
 */
export function filterWikimediaArtworkPages(pages: WikimediaApiPage[]): ArtworkCandidate[] {
  const results: ArtworkCandidate[] = []
  for (const page of pages) {
    const info = page.imageinfo?.[0]
    if (!info?.url || !info.mime || !ALLOWED_WIKIMEDIA_MIME.has(info.mime)) continue
    if (!info.url.startsWith('https://')) continue
    if ((info.width ?? 0) > 0 && (info.width ?? 0) < 200) continue

    const license = stripHtmlTags(info.extmetadata?.LicenseShortName?.value || 'Wikimedia Commons')
    if (BLOCKED_LICENSE_REGEX.test(license)) continue

    const artist = stripHtmlTags(info.extmetadata?.Artist?.value || '')
    const cleanTitle = (page.title || 'Wikimedia Image')
      .replace(/^File:/i, '')
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/_/g, ' ')

    const attributionParts = [
      artist ? `${artist} via Wikimedia Commons` : 'Wikimedia Commons',
      license ? `(${license})` : '',
    ].filter(Boolean)

    results.push({
      id: String(page.pageid || info.url),
      title: cleanTitle,
      imageUrl: info.url,
      thumbUrl: info.thumburl || info.url,
      attribution: attributionParts.join(' '),
      license,
      sourceLabel: 'Wikimedia Commons',
    })
  }
  return results
}

/**
 * Searches Wikimedia Commons freely licensed photography/artwork without paid keys or scraping.
 * Falls back cleanly if offline or network is unavailable.
 */
export async function searchWikimediaArtwork(
  query: string,
  limit = 10
): Promise<{ candidates: ArtworkCandidate[]; notice: string | null }> {
  const clean = query.trim()
  if (!clean) {
    return { candidates: [], notice: 'Enter a song title, scripture theme, or worship keyword to search.' }
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      candidates: [],
      notice: 'You are currently offline. Upload local artwork or paste a cached URL instead.',
    }
  }

  const endpoint = new URL('https://commons.wikimedia.org/w/api.php')
  endpoint.searchParams.set('origin', '*')
  endpoint.searchParams.set('action', 'query')
  endpoint.searchParams.set('format', 'json')
  endpoint.searchParams.set('generator', 'search')
  endpoint.searchParams.set('gsrnamespace', '6')
  endpoint.searchParams.set('gsrlimit', String(Math.min(Math.max(limit * 2, 12), 24)))
  endpoint.searchParams.set('gsrsearch', `${clean} filetype:bitmap`)
  endpoint.searchParams.set('prop', 'imageinfo')
  endpoint.searchParams.set('iiprop', 'url|mime|size|extmetadata')
  endpoint.searchParams.set('iiurlwidth', '640')

  const res = await fetch(endpoint.toString())
  if (!res.ok) {
    throw new Error('Wikimedia Commons artwork lookup is temporarily unavailable.')
  }
  const json = (await res.json()) as {
    query?: { pages?: Record<string, WikimediaApiPage> }
  }
  const pages = json.query?.pages ? Object.values(json.query.pages) : []
  const candidates = filterWikimediaArtworkPages(pages).slice(0, limit)
  if (candidates.length === 0) {
    return {
      candidates: [],
      notice:
        'No freely licensed Wikimedia Commons matches found for that query. Try a broader worship/nature keyword, paste an authorized image URL, or upload your own artwork.',
    }
  }
  return { candidates, notice: null }
}
