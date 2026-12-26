import { isTauriRuntime } from './runtime.ts'

const RANGE_CHUNK_BYTES = 131072 // 128 KB initial & range chunk size

const BUILTIN_PDF_STREAM_MAP: Record<string, string> = {
  '/bible/pdfs/povitr-pustok.pdf': '/api/bible-pdf/povitr-pustok',
  '/bible/pdfs/the-holy-bible.pdf': '/api/bible-pdf/the-holy-bible',
}

export function isPdfSignature(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  )
}

export function parseContentRangeHeader(
  header: string | null
): { start: number; end: number; total: number } | null {
  if (!header) return null
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(header.trim())
  if (!match) return null
  const start = Number(match[1])
  const end = Number(match[2])
  const total = Number(match[3])
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(total) || total <= 0 || end < start) {
    return null
  }
  return { start, end, total }
}

export function resolveBiblePdfCandidates(pdfUrl: string, forceDirectBundle = isTauriRuntime()): string[] {
  const clean = (pdfUrl || '').trim()
  if (!clean) return []
  if (clean.startsWith('blob:') || clean.startsWith('data:')) {
    return [clean]
  }
  if (forceDirectBundle) {
    return [clean]
  }
  const normalizedPath = clean.split('?')[0]
  const streamAlias = BUILTIN_PDF_STREAM_MAP[normalizedPath]
  return streamAlias ? [streamAlias, clean] : [clean]
}

async function readFullStreamWithProgress(
  res: Response,
  signal: AbortSignal,
  onProgress?: (pct: number) => void
): Promise<Uint8Array> {
  const contentLength = Number(res.headers.get('content-length') || 0)
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer())
    if (onProgress) onProgress(100)
    return buf
  }

  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0

  while (true) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {})
      throw new DOMException('Aborted', 'AbortError')
    }
    const { done, value } = await reader.read()
    if (done) break
    if (value && value.byteLength > 0) {
      if (chunks.length === 0 && value.byteLength >= 5 && !isPdfSignature(value)) {
        await reader.cancel().catch(() => {})
        throw new Error('Response is not a valid PDF document stream.')
      }
      chunks.push(value)
      received += value.byteLength
      if (contentLength > 0 && onProgress) {
        onProgress(Math.min(99, Math.round((received / contentLength) * 100)))
      }
    }
  }

  const bytes = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  if (onProgress) onProgress(100)
  return bytes
}

export type ResolvedBiblePdfSource =
  | { kind: 'range'; url: string; totalLength: number; initialData: Uint8Array }
  | { kind: 'data'; bytes: Uint8Array }

export async function probeAndLoadPdfSource(
  pdfUrl: string,
  signal: AbortSignal,
  onProgress?: (pct: number) => void
): Promise<ResolvedBiblePdfSource> {
  const candidates = resolveBiblePdfCandidates(pdfUrl)
  if (candidates.length === 0) {
    throw new Error('Missing PDF URL.')
  }

  let lastError: unknown = null

  for (const candidate of candidates) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const isBlobOrData = candidate.startsWith('blob:') || candidate.startsWith('data:')

    try {
      const headers: Record<string, string> = isBlobOrData
        ? {}
        : { Range: `bytes=0-${RANGE_CHUNK_BYTES - 1}` }

      const res = await fetch(candidate, {
        credentials: isBlobOrData ? 'omit' : 'same-origin',
        cache: isBlobOrData ? 'default' : 'no-store',
        headers,
        signal,
      })

      if (res.status === 204 || !res.ok) {
        lastError = new Error(`PDF stream HTTP ${res.status} at ${candidate}`)
        continue
      }

      if (!isBlobOrData && res.status === 206) {
        const parsedRange = parseContentRangeHeader(res.headers.get('content-range'))
        const initialBuf = new Uint8Array(await res.arrayBuffer())
        if (!parsedRange || parsedRange.start !== 0 || !isPdfSignature(initialBuf)) {
          lastError = new Error(`Invalid partial PDF response from ${candidate}`)
          continue
        }
        onProgress?.(Math.max(5, Math.min(25, Math.round((initialBuf.byteLength / parsedRange.total) * 100))))
        return {
          kind: 'range',
          url: candidate,
          totalLength: parsedRange.total,
          initialData: initialBuf,
        }
      }

      const fullBytes = await readFullStreamWithProgress(res, signal, onProgress)
      if (!isPdfSignature(fullBytes)) {
        lastError = new Error(`Non-PDF response body received from ${candidate}`)
        continue
      }
      return { kind: 'data', bytes: fullBytes }
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err
      }
      lastError = err
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Unable to load Bible PDF document.')
}
