export function extractYouTubeVideoId(url: string): string | null {
  const trimmed = url.trim()
  if (!trimmed) return null

  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`)
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase()

    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0]
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      const v = parsed.searchParams.get('v')
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v

      const parts = parsed.pathname.split('/').filter(Boolean)
      if (parts.length >= 2 && ['embed', 'shorts', 'live', 'v'].includes(parts[0])) {
        const candidate = parts[1]
        return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null
      }
    }
  } catch {
    return null
  }
  return null
}

export function normalizeYouTubeUrl(url: string): string {
  const trimmed = url.trim()
  if (!trimmed) return ''
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^\/+/, '')}`
}

export function getYouTubeEmbedUrl(url: string): string | null {
  const id = extractYouTubeVideoId(url)
  return id ? `https://www.youtube-nocookie.com/embed/${id}?rel=0` : null
}

export function getYouTubeThumbnailUrl(
  url: string,
  quality: 'hqdefault' | 'mqdefault' | 'maxresdefault' = 'hqdefault'
): string | null {
  const id = extractYouTubeVideoId(url)
  return id ? `https://i.ytimg.com/vi/${id}/${quality}.jpg` : null
}

export interface YouTubeThumbnailCandidate {
  videoId: string
  label: string
  videoUrl: string
  thumbUrl: string
}

export function collectYouTubeThumbnailCandidates(
  videos: Array<{ label?: string; url: string }>
): YouTubeThumbnailCandidate[] {
  const seen = new Set<string>()
  const out: YouTubeThumbnailCandidate[] = []
  for (const item of videos) {
    if (!item?.url) continue
    const videoId = extractYouTubeVideoId(item.url)
    if (!videoId || seen.has(videoId)) continue
    seen.add(videoId)
    out.push({
      videoId,
      label: item.label?.trim() || 'YouTube Video',
      videoUrl: item.url.trim(),
      thumbUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    })
  }
  return out
}
