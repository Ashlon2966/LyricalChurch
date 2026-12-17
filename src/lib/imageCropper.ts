export type CropAspectPreset = 'square' | 'landscape' | 'portrait' | 'original'

export interface CropAspectOption {
  id: CropAspectPreset
  label: string
  ratio: number | null // width / height; null means preserve natural image aspect ratio
}

export const CROP_ASPECT_OPTIONS: CropAspectOption[] = [
  { id: 'square', label: 'Square (1:1)', ratio: 1 },
  { id: 'landscape', label: 'Landscape (16:9)', ratio: 16 / 9 },
  { id: 'portrait', label: 'Portrait (3:4)', ratio: 3 / 4 },
  { id: 'original', label: 'Original', ratio: null },
]

export interface CropState {
  aspect: CropAspectPreset
  zoom: number
  offsetX: number // normalized -1..1
  offsetY: number // normalized -1..1
}

export const INITIAL_CROP_STATE: CropState = {
  aspect: 'square',
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
}

export function resolveCropTargetRatio(
  aspect: CropAspectPreset,
  naturalWidth: number,
  naturalHeight: number
): number {
  const opt = CROP_ASPECT_OPTIONS.find((o) => o.id === aspect)
  if (opt?.ratio) return opt.ratio
  if (naturalWidth > 0 && naturalHeight > 0) return naturalWidth / naturalHeight
  return 1
}

export interface ComputedCropRect {
  sx: number
  sy: number
  sWidth: number
  sHeight: number
  outputWidth: number
  outputHeight: number
}

/**
 * Computes source crop rectangle on the original image without any distortion or stretching.
 * Zoom >= 1 crops tighter inside the centered target aspect region; offsetX / offsetY pan within bounds.
 */
export function computeCropRect(params: {
  naturalWidth: number
  naturalHeight: number
  aspect: CropAspectPreset
  zoom: number
  offsetX: number
  offsetY: number
  maxDimension?: number
}): ComputedCropRect {
  const natW = Math.max(1, params.naturalWidth)
  const natH = Math.max(1, params.naturalHeight)
  const targetRatio = resolveCropTargetRatio(params.aspect, natW, natH)
  const zoom = Math.min(3, Math.max(1, params.zoom))

  // Largest base box fitting inside natural image with exact targetRatio
  const imageRatio = natW / natH
  let baseWidth = natW
  let baseHeight = natH
  if (imageRatio > targetRatio) {
    baseHeight = natH
    baseWidth = baseHeight * targetRatio
  } else {
    baseWidth = natW
    baseHeight = baseWidth / targetRatio
  }

  const sWidth = Math.max(1, baseWidth / zoom)
  const sHeight = Math.max(1, baseHeight / zoom)

  const maxPanX = Math.max(0, (natW - sWidth) / 2)
  const maxPanY = Math.max(0, (natH - sHeight) / 2)

  const clampedOffX = Math.max(-1, Math.min(1, params.offsetX))
  const clampedOffY = Math.max(-1, Math.min(1, params.offsetY))

  const centerX = natW / 2 + clampedOffX * maxPanX
  const centerY = natH / 2 + clampedOffY * maxPanY

  const sx = Math.max(0, Math.min(natW - sWidth, centerX - sWidth / 2))
  const sy = Math.max(0, Math.min(natH - sHeight, centerY - sHeight / 2))

  const maxDim = params.maxDimension ?? 1280
  const scale = Math.min(1, maxDim / Math.max(sWidth, sHeight))
  const outputWidth = Math.max(1, Math.round(sWidth * scale))
  const outputHeight = Math.max(1, Math.round(sHeight * scale))

  return {
    sx: Math.round(sx),
    sy: Math.round(sy),
    sWidth: Math.round(sWidth),
    sHeight: Math.round(sHeight),
    outputWidth,
    outputHeight,
  }
}

export async function renderCroppedImageToFile(params: {
  imageElement: HTMLImageElement
  crop: CropState
  fileName?: string
  mimeType?: 'image/webp' | 'image/png' | 'image/jpeg'
  quality?: number
  maxDimension?: number
}): Promise<{ file: File; dataUrl: string; width: number; height: number }> {
  const { imageElement, crop } = params
  const rect = computeCropRect({
    naturalWidth: imageElement.naturalWidth || imageElement.width,
    naturalHeight: imageElement.naturalHeight || imageElement.height,
    aspect: crop.aspect,
    zoom: crop.zoom,
    offsetX: crop.offsetX,
    offsetY: crop.offsetY,
    maxDimension: params.maxDimension ?? 1280,
  })

  const canvas = document.createElement('canvas')
  canvas.width = rect.outputWidth
  canvas.height = rect.outputHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.')
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(
    imageElement,
    rect.sx,
    rect.sy,
    rect.sWidth,
    rect.sHeight,
    0,
    0,
    rect.outputWidth,
    rect.outputHeight
  )

  const mime = params.mimeType ?? 'image/webp'
  const quality = params.quality ?? 0.88
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to render cropped image.'))),
      mime,
      quality
    )
  })

  const dataUrl = canvas.toDataURL(mime, quality)
  const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp'
  const baseName = (params.fileName || 'cropped-image').replace(/\.[^.]+$/, '')
  const file = new File([blob], `${baseName}.${ext}`, { type: mime })

  return {
    file,
    dataUrl,
    width: rect.outputWidth,
    height: rect.outputHeight,
  }
}
