import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import {
  Check,
  Crop,
  ImagePlus,
  Loader2,
  Move,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  CROP_ASPECT_OPTIONS,
  INITIAL_CROP_STATE,
  computeCropRect,
  renderCroppedImageToFile,
  resolveCropTargetRatio,
  type CropAspectPreset,
  type CropState,
} from '../../lib/imageCropper'

const MAX_SOURCE_IMAGE_BYTES = 18 * 1024 * 1024

export function ImageCropperModal({
  initialFile = null,
  initialAspect = 'square',
  lockAspect = false,
  title = 'Crop & Adjust Image',
  maxDimension = 1280,
  onCancel,
  onApply,
}: {
  initialFile?: File | null
  initialAspect?: CropAspectPreset
  lockAspect?: boolean
  title?: string
  maxDimension?: number
  onCancel: () => void
  onApply: (result: { file: File; dataUrl: string; width: number; height: number }) => void
}) {
  const [sourceFile, setSourceFile] = useState<File | null>(initialFile)
  const [crop, setCrop] = useState<CropState>({ ...INITIAL_CROP_STATE, aspect: initialAspect })
  const [imgMeta, setImgMeta] = useState<{ width: number; height: number } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)

  const objectUrlRef = useRef<string | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragStateRef = useRef<{
    active: boolean
    startX: number
    startY: number
    baseOffX: number
    baseOffY: number
  }>({ active: false, startX: 0, startY: 0, baseOffX: 0, baseOffY: 0 })

  const revokeCurrentUrl = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
  }

  // Load selected file via temporary ObjectURL and always revoke it cleanly
  useEffect(() => {
    revokeCurrentUrl()
    imgRef.current = null
    setImgMeta(null)
    setLoadError(null)

    if (!sourceFile) return
    if (!sourceFile.type.startsWith('image/')) {
      setLoadError('Please select a valid PNG, JPG, WEBP, or GIF image.')
      return
    }
    if (sourceFile.size > MAX_SOURCE_IMAGE_BYTES) {
      setLoadError('Selected source image exceeds 18 MB. Choose a smaller image.')
      return
    }

    const url = URL.createObjectURL(sourceFile)
    objectUrlRef.current = url

    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      imgRef.current = img
      setImgMeta({ width: img.naturalWidth || img.width, height: img.naturalHeight || img.height })
    }
    img.onerror = () => {
      if (cancelled) return
      setLoadError('Could not decode this image file. Try another PNG, JPG, or WEBP.')
    }
    img.src = url

    return () => {
      cancelled = true
      revokeCurrentUrl()
    }
  }, [sourceFile])

  // Render pixel-accurate cropped preview onto preview canvas without CSS stretching
  useEffect(() => {
    const img = imgRef.current
    const canvas = previewCanvasRef.current
    if (!img || !canvas || !imgMeta) return

    const targetRatio = resolveCropTargetRatio(crop.aspect, imgMeta.width, imgMeta.height)
    const boxW = targetRatio >= 1 ? 440 : Math.round(440 * targetRatio)
    const boxH = targetRatio >= 1 ? Math.round(440 / targetRatio) : 440

    canvas.width = Math.max(120, boxW)
    canvas.height = Math.max(120, boxH)
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const rect = computeCropRect({
      naturalWidth: imgMeta.width,
      naturalHeight: imgMeta.height,
      aspect: crop.aspect,
      zoom: crop.zoom,
      offsetX: crop.offsetX,
      offsetY: crop.offsetY,
      maxDimension,
    })

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, rect.sx, rect.sy, rect.sWidth, rect.sHeight, 0, 0, canvas.width, canvas.height)
  }, [crop, imgMeta, maxDimension])

  const handleSelectFile = (e: ChangeEvent<HTMLInputElement>) => {
    const nextFile = e.target.files?.[0]
    e.target.value = ''
    if (!nextFile) return
    setSourceFile(nextFile)
    setCrop((prev) => ({ ...INITIAL_CROP_STATE, aspect: prev.aspect }))
  }

  const handleApplyCrop = async () => {
    const img = imgRef.current
    if (!img || applying) return
    setApplying(true)
    setLoadError(null)
    try {
      const mime = sourceFile?.type === 'image/png' ? 'image/png' : 'image/webp'
      const result = await renderCroppedImageToFile({
        imageElement: img,
        crop,
        fileName: sourceFile?.name || 'cropped-artwork',
        mimeType: mime,
        maxDimension,
      })
      revokeCurrentUrl()
      onApply(result)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to export cropped image.')
      setApplying(false)
    }
  }

  const outputPreview = imgMeta
    ? computeCropRect({
        naturalWidth: imgMeta.width,
        naturalHeight: imgMeta.height,
        aspect: crop.aspect,
        zoom: crop.zoom,
        offsetX: crop.offsetX,
        offsetY: crop.offsetY,
        maxDimension,
      })
    : null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 sm:p-4"
    >
      <div className="lc-card max-w-2xl w-full p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--lc-border)] pb-3">
          <h2 className="font-bold text-base flex items-center gap-2">
            <Crop className="h-4 w-4 text-[#C4A5FF]" />
            {title}
          </h2>
          <button
            type="button"
            onClick={() => {
              revokeCurrentUrl()
              onCancel()
            }}
            aria-label="Discard crop and close"
            className="p-1.5 rounded-lg hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* File Picker / Replace Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] bg-[var(--lc-bg)] px-3.5 py-2 font-semibold cursor-pointer transition">
            <ImagePlus className="h-3.5 w-3.5 text-[#C4A5FF]" />
            <span>{sourceFile ? 'Select Another Image' : 'Select Image File'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleSelectFile}
              className="hidden"
            />
          </label>
          {imgMeta && outputPreview ? (
            <span className="text-[11px] text-[var(--lc-text-muted)]">
              Source {imgMeta.width}×{imgMeta.height}px → Export {outputPreview.outputWidth}×
              {outputPreview.outputHeight}px
            </span>
          ) : null}
        </div>

        {loadError ? (
          <p className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {loadError}
          </p>
        ) : null}

        {/* Interactive Crop Preview Stage */}
        {!sourceFile ? (
          <label className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--lc-border)] hover:border-[#8B5CF6] bg-[var(--lc-bg)] p-10 text-center cursor-pointer transition space-y-2">
            <ImagePlus className="h-9 w-9 text-[#C4A5FF]" />
            <p className="text-sm font-semibold">Choose an image to preview & crop</p>
            <p className="text-xs text-[var(--lc-text-muted)]">PNG, JPG, WEBP, or GIF up to 18 MB</p>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleSelectFile}
              className="hidden"
            />
          </label>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[var(--lc-border)] bg-black/50 p-3 flex flex-col items-center justify-center min-h-[240px]">
              {!imgMeta && !loadError ? (
                <div className="py-12 flex items-center gap-2 text-xs text-[var(--lc-text-muted)]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#8B5CF6]" />
                  Loading image...
                </div>
              ) : (
                <canvas
                  ref={previewCanvasRef}
                  aria-label="Cropped image preview (drag to reposition)"
                  onPointerDown={(e) => {
                    dragStateRef.current = {
                      active: true,
                      startX: e.clientX,
                      startY: e.clientY,
                      baseOffX: crop.offsetX,
                      baseOffY: crop.offsetY,
                    }
                    e.currentTarget.setPointerCapture(e.pointerId)
                  }}
                  onPointerMove={(e) => {
                    if (!dragStateRef.current.active) return
                    const dx = (dragStateRef.current.startX - e.clientX) / 110
                    const dy = (dragStateRef.current.startY - e.clientY) / 110
                    setCrop((prev) => ({
                      ...prev,
                      offsetX: Math.max(-1, Math.min(1, dragStateRef.current.baseOffX + dx)),
                      offsetY: Math.max(-1, Math.min(1, dragStateRef.current.baseOffY + dy)),
                    }))
                  }}
                  onPointerUp={(e) => {
                    dragStateRef.current.active = false
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId)
                    }
                  }}
                  className="max-w-full max-h-[340px] w-auto h-auto rounded-xl border border-[#8B5CF6]/50 shadow-lg touch-none cursor-grab active:cursor-grabbing"
                />
              )}
              <p className="mt-2 text-[11px] text-[var(--lc-text-muted)] flex items-center gap-1.5">
                <Move className="h-3 w-3 text-[#C4A5FF]" /> Drag preview or use sliders below to reposition
              </p>
            </div>

            {/* Aspect Ratio Selector */}
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">Aspect Ratio</span>
                {lockAspect ? (
                  <span className="rounded-md bg-[#7041A5]/25 border border-[#8B5CF6]/40 px-2 py-0.5 text-[10px] font-semibold text-[#C4A5FF]">
                    Fixed: {CROP_ASPECT_OPTIONS.find((o) => o.id === crop.aspect)?.label || crop.aspect}
                  </span>
                ) : null}
              </div>
              {!lockAspect ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {CROP_ASPECT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCrop((prev) => ({ ...prev, aspect: opt.id }))}
                      className={`rounded-xl border py-2 px-2.5 font-semibold transition ${
                        crop.aspect === opt.id
                          ? 'border-[#8B5CF6] bg-[#7041A5] text-white'
                          : 'border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Zoom + Pan Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Zoom</span>
                  <span className="font-mono text-[#C4A5FF]">{crop.zoom.toFixed(2)}×</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Zoom out"
                    onClick={() => setCrop((p) => ({ ...p, zoom: Math.max(1, Number((p.zoom - 0.15).toFixed(2))) }))}
                    className="p-1 rounded border border-[var(--lc-border)]"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="range"
                    aria-label="Crop zoom"
                    min={1}
                    max={3}
                    step={0.05}
                    value={crop.zoom}
                    onChange={(e) => setCrop((p) => ({ ...p, zoom: Number(e.target.value) }))}
                    className="flex-1 accent-[#8B5CF6]"
                  />
                  <button
                    type="button"
                    aria-label="Zoom in"
                    onClick={() => setCrop((p) => ({ ...p, zoom: Math.min(3, Number((p.zoom + 0.15).toFixed(2))) }))}
                    className="p-1 rounded border border-[var(--lc-border)]"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Horizontal</span>
                  <span className="font-mono text-[var(--lc-text-muted)]">{Math.round(crop.offsetX * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Horizontal crop position"
                  min={-1}
                  max={1}
                  step={0.02}
                  value={crop.offsetX}
                  onChange={(e) => setCrop((p) => ({ ...p, offsetX: Number(e.target.value) }))}
                  className="w-full accent-[#8B5CF6]"
                />
              </div>

              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Vertical</span>
                  <span className="font-mono text-[var(--lc-text-muted)]">{Math.round(crop.offsetY * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Vertical crop position"
                  min={-1}
                  max={1}
                  step={0.02}
                  value={crop.offsetY}
                  onChange={(e) => setCrop((p) => ({ ...p, offsetY: Number(e.target.value) }))}
                  className="w-full accent-[#8B5CF6]"
                />
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--lc-border)] text-xs">
          <button
            type="button"
            disabled={!imgMeta || applying}
            onClick={() => setCrop((p) => ({ ...INITIAL_CROP_STATE, aspect: p.aspect }))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3.5 py-2 font-semibold disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Crop
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={applying}
              onClick={() => {
                revokeCurrentUrl()
                onCancel()
              }}
              className="rounded-xl border border-[var(--lc-border)] hover:border-red-400/60 px-4 py-2 font-semibold"
            >
              Discard
            </button>
            <button
              type="button"
              disabled={!imgMeta || applying}
              onClick={handleApplyCrop}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-45"
            >
              {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Set / Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
