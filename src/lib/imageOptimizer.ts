export interface OptimizedImageResult {
  blob: Blob
  dataUrl: string
  width: number
  height: number
  originalBytes: number
  compressedBytes: number
}

/**
 * Client-side zero-budget image compressor using HTML5 Canvas.
 * Resizes large photos to maxDimension and encodes WebP/JPEG to preserve free-tier storage.
 */
export async function optimizeImageForUpload(
  file: File,
  maxDimension = 1920,
  quality = 0.84
): Promise<OptimizedImageResult> {
  const imgUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Could not decode image file.'))
      el.src = imgUrl
    })

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height))
    const width = Math.max(1, Math.round(img.width * scale))
    const height = Math.max(1, Math.round(img.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D unavailable.')
    ctx.drawImage(img, 0, 0, width, height)

    const preferPng = file.type === 'image/png' && file.size < 450_000
    const mime = preferPng ? 'image/png' : 'image/webp'

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Image compression failed.'))),
        mime,
        quality
      )
    })

    const dataUrl = canvas.toDataURL(mime, quality)
    return {
      blob,
      dataUrl,
      width,
      height,
      originalBytes: file.size,
      compressedBytes: blob.size,
    }
  } finally {
    URL.revokeObjectURL(imgUrl)
  }
}
