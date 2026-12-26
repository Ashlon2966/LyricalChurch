import { jsPDF } from 'jspdf'
import JSZip from 'jszip'
import { generatePptxPackage, type PptxExportReport } from './pptxExporter.ts'
import type { PresentationDeck, SlideLayer, StudioSlide } from '../types/studio.ts'

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function wrapTextLinesByWidth(text: string, maxWidth: number, fontSize: number, measure?: (s: string) => number): string[] {
  const paragraphs = text.split(/\r?\n/)
  const lines: string[] = []
  const estimate = measure ?? ((s: string) => s.length * fontSize * 0.54)
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('')
      continue
    }
    const words = para.split(/\s+/)
    let current = ''
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word
      if (estimate(candidate) <= maxWidth || !current) {
        current = candidate
      } else {
        lines.push(current)
        current = word
      }
    }
    if (current) lines.push(current)
  }
  return lines
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  return wrapTextLinesByWidth(text, maxWidth, 32, (s) => ctx.measureText(s).width)
}

function parseGradientStops(gradientCss: string): { colors: string[]; isRadial: boolean } {
  const isRadial = gradientCss.toLowerCase().includes('radial-gradient')
  const matches = gradientCss.match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)/g)
  return {
    isRadial,
    colors: matches && matches.length >= 2 ? matches : ['#191920', '#7041A5'],
  }
}

export function exportSlideToSvg(
  slide: StudioSlide,
  width: number,
  height: number,
  transparentBg = false,
  headerFooter?: PresentationDeck['headerFooter']
): string {
  const defs: string[] = []
  const body: string[] = []

  if (!transparentBg) {
    const bgFilterId = slide.background.blur > 0 ? 'url(#bgBlur)' : undefined
    if (slide.background.blur > 0) {
      defs.push(`<filter id="bgBlur"><feGaussianBlur stdDeviation="${Math.max(0.5, slide.background.blur * 0.6)}" /></filter>`)
    }
    if (slide.background.type === 'solid') {
      body.push(`<rect width="${width}" height="${height}" fill="${escapeXml(slide.background.value)}" />`)
    } else if (slide.background.type === 'gradient') {
      const { colors, isRadial } = parseGradientStops(slide.background.value)
      const stops = colors
        .map((c, idx) => `<stop offset="${Math.round((idx / (colors.length - 1)) * 100)}%" stop-color="${escapeXml(c)}" />`)
        .join('')
      if (isRadial) {
        defs.push(`<radialGradient id="bgGrad" cx="28%" cy="24%" r="75%">${stops}</radialGradient>`)
      } else {
        defs.push(`<linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">${stops}</linearGradient>`)
      }
      body.push(`<rect width="${width}" height="${height}" fill="url(#bgGrad)" />`)
    } else if (slide.background.type === 'image') {
      body.push(
        `<image href="${escapeXml(slide.background.value)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice" opacity="${slide.background.opacity}"${bgFilterId ? ` filter="${bgFilterId}"` : ''} />`
      )
    }

    if (slide.background.overlayOpacity > 0) {
      body.push(
        `<rect width="${width}" height="${height}" fill="${escapeXml(slide.background.overlayColor)}" fill-opacity="${slide.background.overlayOpacity}" />`
      )
    }
  }

  if (headerFooter?.showHeader && (headerFooter.churchName || headerFooter.eventName)) {
    if (headerFooter.churchName) {
      body.push(`<text x="40" y="48" font-family="Inter, sans-serif" font-size="24" font-weight="600" fill="#FFFFFF" opacity="0.78">${escapeXml(headerFooter.churchName)}</text>`)
    }
    if (headerFooter.eventName) {
      body.push(`<text x="${width - 40}" y="48" text-anchor="end" font-family="Inter, sans-serif" font-size="24" font-weight="600" fill="#FFFFFF" opacity="0.78">${escapeXml(headerFooter.eventName)}</text>`)
    }
  }

  const orderedLayers = [...slide.layers].filter((l) => l.visible).sort((a, b) => a.zIndex - b.zIndex)
  for (const layer of orderedLayers) {
    const cx = layer.x + layer.width / 2
    const cy = layer.y + layer.height / 2
    const transform = layer.rotation ? ` transform="rotate(${layer.rotation} ${cx} ${cy})"` : ''

    if (layer.type === 'shape' || layer.type === 'decorative_graphic') {
      const fill = layer.mediaStyle?.fillColor || 'rgba(139,92,246,0.25)'
      const stroke = layer.mediaStyle?.strokeColor || '#C4A5FF'
      const sw = layer.mediaStyle?.strokeWidth ?? 2
      const op = layer.mediaStyle?.opacity ?? 1
      if (layer.content === 'circle') {
        body.push(
          `<ellipse cx="${cx}" cy="${cy}" rx="${layer.width / 2}" ry="${layer.height / 2}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${sw}" opacity="${op}"${transform} />`
        )
      } else {
        body.push(
          `<rect x="${layer.x}" y="${layer.y}" width="${layer.width}" height="${layer.height}" rx="${layer.mediaStyle?.borderRadius ?? 16}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${sw}" opacity="${op}"${transform} />`
        )
      }
    } else if (layer.type === 'image' || layer.type === 'logo') {
      const op = layer.mediaStyle?.opacity ?? 1
      body.push(
        `<image href="${escapeXml(layer.content)}" x="${layer.x}" y="${layer.y}" width="${layer.width}" height="${layer.height}" preserveAspectRatio="xMidYMid meet" opacity="${op}"${transform} />`
      )
    } else if (layer.type === 'text' || layer.type === 'metadata_tag') {
      const ts = layer.textStyle
      if (!ts) continue
      const usableWidth = Math.max(40, layer.width - ts.padding * 2)
      const lines = wrapTextLinesByWidth(layer.content, usableWidth, ts.fontSize)
      const linePx = ts.fontSize * ts.lineHeight
      const totalHeight = lines.length * linePx
      const anchor = ts.textAlign === 'left' ? 'start' : ts.textAlign === 'right' ? 'end' : 'middle'
      const textX =
        ts.textAlign === 'left'
          ? layer.x + ts.padding
          : ts.textAlign === 'right'
            ? layer.x + layer.width - ts.padding
            : layer.x + layer.width / 2
      const startY = layer.y + Math.max(ts.padding, (layer.height - totalHeight) / 2) + ts.fontSize * 0.85

      let shadowFilterAttr = ''
      if (ts.glowEnabled || ts.shadowBlur > 0) {
        const fid = `txtFx_${layer.id.replace(/[^a-zA-Z0-9_-]/g, '')}`
        const blurStd = ts.glowEnabled ? Math.max(1, ts.glowBlur * 0.5) : Math.max(0.8, ts.shadowBlur * 0.45)
        const flood = ts.glowEnabled ? ts.glowColor : ts.shadowColor
        defs.push(`<filter id="${fid}" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="${ts.glowEnabled ? 0 : 3}" stdDeviation="${blurStd}" flood-color="${escapeXml(flood)}" flood-opacity="0.85" /></filter>`)
        shadowFilterAttr = ` filter="url(#${fid})"`
      }

      if (ts.backgroundColor && ts.backgroundColor !== 'transparent') {
        body.push(
          `<rect x="${layer.x}" y="${layer.y}" width="${layer.width}" height="${layer.height}" rx="12" fill="${escapeXml(ts.backgroundColor)}" opacity="${ts.opacity}"${transform} />`
        )
      }

      const tspans = lines
        .map((ln, idx) => `<tspan x="${textX}" y="${startY + idx * linePx}">${escapeXml(ln || ' ')}</tspan>`)
        .join('')

      body.push(
        `<text font-family="${escapeXml(ts.fontFamily)}, sans-serif" font-size="${ts.fontSize}" font-weight="${ts.bold ? 700 : ts.fontWeight}" font-style="${ts.italic ? 'italic' : 'normal'}"${ts.underline ? ' text-decoration="underline"' : ''} fill="${escapeXml(ts.color)}" text-anchor="${anchor}" letter-spacing="${ts.letterSpacing}" opacity="${ts.opacity}"${ts.outlineWidth > 0 ? ` stroke="${escapeXml(ts.outlineColor)}" stroke-width="${ts.outlineWidth}"` : ''}${shadowFilterAttr}${transform}>${tspans}</text>`
      )
    }
  }

  if (headerFooter?.showFooter && (headerFooter.locationText || headerFooter.dateText)) {
    if (headerFooter.locationText) {
      body.push(`<text x="40" y="${height - 28}" font-family="Inter, sans-serif" font-size="20" fill="#FFFFFF" opacity="0.72">${escapeXml(headerFooter.locationText)}</text>`)
    }
    if (headerFooter.dateText) {
      body.push(`<text x="${width - 40}" y="${height - 28}" text-anchor="end" font-family="Inter, sans-serif" font-size="20" fill="#FFFFFF" opacity="0.72">${escapeXml(headerFooter.dateText)}</text>`)
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">\n<defs>${defs.join('')}</defs>\n${body.join('\n')}\n</svg>`
}

async function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  if (!src) return null
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

export async function renderSlideToCanvas(
  slide: StudioSlide,
  width: number,
  height: number,
  scale = 1,
  transparentBg = false,
  headerFooter?: PresentationDeck['headerFooter']
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  ctx.save()
  ctx.scale(scale, scale)

  if (!transparentBg) {
    if (slide.background.type === 'solid') {
      ctx.fillStyle = slide.background.value
      ctx.fillRect(0, 0, width, height)
    } else if (slide.background.type === 'gradient') {
      const { colors, isRadial } = parseGradientStops(slide.background.value)
      const grad = isRadial
        ? ctx.createRadialGradient(width * 0.25, height * 0.25, 40, width * 0.5, height * 0.5, Math.max(width, height) * 0.85)
        : ctx.createLinearGradient(0, 0, width, height)
      colors.forEach((c, idx) => grad.addColorStop(idx / (colors.length - 1), c))
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, width, height)
    } else if (slide.background.type === 'image') {
      const bgImg = await loadHtmlImage(slide.background.value)
      if (bgImg) {
        ctx.save()
        ctx.filter = `blur(${slide.background.blur}px) brightness(${slide.background.brightness}%) contrast(${slide.background.contrast}%) saturate(${slide.background.saturation}%)`
        ctx.globalAlpha = slide.background.opacity
        const ratio = Math.max(width / bgImg.width, height / bgImg.height) * (slide.background.zoom ?? 1)
        const dw = bgImg.width * ratio
        const dh = bgImg.height * ratio
        ctx.drawImage(bgImg, (width - dw) / 2, (height - dh) / 2, dw, dh)
        ctx.restore()
      } else {
        ctx.fillStyle = '#101014'
        ctx.fillRect(0, 0, width, height)
      }
    }

    if (slide.background.overlayOpacity > 0) {
      ctx.save()
      ctx.globalAlpha = slide.background.overlayOpacity
      ctx.fillStyle = slide.background.overlayColor || '#000000'
      ctx.fillRect(0, 0, width, height)
      ctx.restore()
    }
  }

  const orderedLayers = [...slide.layers].filter((l) => l.visible).sort((a, b) => a.zIndex - b.zIndex)
  for (const layer of orderedLayers) {
    await drawLayer(ctx, layer)
  }

  if (headerFooter?.showHeader && (headerFooter.churchName || headerFooter.eventName)) {
    ctx.save()
    ctx.font = '500 22px Inter, sans-serif'
    ctx.fillStyle = 'rgba(255,255,255,0.75)'
    ctx.textBaseline = 'top'
    if (headerFooter.churchName) {
      ctx.textAlign = 'left'
      ctx.fillText(headerFooter.churchName, 40, 24)
    }
    if (headerFooter.eventName) {
      ctx.textAlign = 'right'
      ctx.fillText(headerFooter.eventName, width - 40, 24)
    }
    ctx.restore()
  }

  if (headerFooter?.showFooter && (headerFooter.locationText || headerFooter.dateText)) {
    ctx.save()
    ctx.font = '400 18px Inter, sans-serif'
    ctx.fillStyle = 'rgba(255,255,255,0.70)'
    ctx.textBaseline = 'bottom'
    if (headerFooter.locationText) {
      ctx.textAlign = 'left'
      ctx.fillText(headerFooter.locationText, 40, height - 24)
    }
    if (headerFooter.dateText) {
      ctx.textAlign = 'right'
      ctx.fillText(headerFooter.dateText, width - 40, height - 24)
    }
    ctx.restore()
  }

  ctx.restore()
  return canvas
}

async function drawLayer(ctx: CanvasRenderingContext2D, layer: SlideLayer) {
  ctx.save()
  const cx = layer.x + layer.width / 2
  const cy = layer.y + layer.height / 2
  if (layer.rotation) {
    ctx.translate(cx, cy)
    ctx.rotate((layer.rotation * Math.PI) / 180)
    ctx.translate(-cx, -cy)
  }

  if (layer.type === 'shape' || layer.type === 'decorative_graphic') {
    const ms = layer.mediaStyle
    ctx.globalAlpha = ms?.opacity ?? 1
    ctx.fillStyle = ms?.fillColor || 'rgba(139,92,246,0.25)'
    ctx.strokeStyle = ms?.strokeColor || '#C4A5FF'
    ctx.lineWidth = ms?.strokeWidth ?? 2
    ctx.beginPath()
    if (layer.content === 'circle') {
      ctx.ellipse(cx, cy, layer.width / 2, layer.height / 2, 0, 0, Math.PI * 2)
    } else {
      ctx.roundRect(layer.x, layer.y, layer.width, layer.height, ms?.borderRadius ?? 16)
    }
    ctx.fill()
    if ((ms?.strokeWidth ?? 2) > 0) ctx.stroke()
  } else if (layer.type === 'image' || layer.type === 'logo') {
    const img = await loadHtmlImage(layer.content)
    if (img) {
      const ms = layer.mediaStyle
      ctx.globalAlpha = ms?.opacity ?? 1
      ctx.globalCompositeOperation = (ms?.blendMode as GlobalCompositeOperation) || 'source-over'
      ctx.filter = `brightness(${ms?.brightness ?? 100}%) contrast(${ms?.contrast ?? 100}%) saturate(${ms?.saturation ?? 100}%) blur(${ms?.blur ?? 0}px)`

      if (ms?.maskShape === 'circle') {
        ctx.beginPath()
        ctx.ellipse(cx, cy, layer.width / 2, layer.height / 2, 0, 0, Math.PI * 2)
        ctx.clip()
      } else if (ms?.maskShape === 'rounded') {
        ctx.beginPath()
        ctx.roundRect(layer.x, layer.y, layer.width, layer.height, ms.borderRadius ?? 28)
        ctx.clip()
      }

      ctx.drawImage(img, layer.x, layer.y, layer.width, layer.height)
    }
  } else if ((layer.type === 'text' || layer.type === 'metadata_tag') && layer.textStyle) {
    const ts = layer.textStyle
    ctx.globalAlpha = ts.opacity

    if (ts.backgroundColor && ts.backgroundColor !== 'transparent') {
      ctx.fillStyle = ts.backgroundColor
      ctx.beginPath()
      ctx.roundRect(layer.x, layer.y, layer.width, layer.height, 14)
      ctx.fill()
    }

    const weight = ts.bold ? 700 : ts.fontWeight
    const italic = ts.italic ? 'italic ' : ''
    ctx.font = `${italic}${weight} ${ts.fontSize}px "${ts.fontFamily}", sans-serif`
    ctx.textBaseline = 'top'
    ctx.textAlign = ts.textAlign

    if (ts.glowEnabled) {
      ctx.shadowColor = ts.glowColor
      ctx.shadowBlur = ts.glowBlur
    } else if (ts.shadowBlur > 0) {
      ctx.shadowColor = ts.shadowColor
      ctx.shadowBlur = ts.shadowBlur
      ctx.shadowOffsetY = 3
    }

    const usableWidth = Math.max(40, layer.width - ts.padding * 2)
    const wrapped = wrapTextLines(ctx, layer.content, usableWidth)
    const linePx = ts.fontSize * ts.lineHeight
    const totalTextHeight = wrapped.length * linePx
    const startY = layer.y + Math.max(ts.padding, (layer.height - totalTextHeight) / 2)
    const xPos =
      ts.textAlign === 'left'
        ? layer.x + ts.padding
        : ts.textAlign === 'right'
          ? layer.x + layer.width - ts.padding
          : layer.x + layer.width / 2

    wrapped.forEach((line, idx) => {
      const yPos = startY + idx * linePx
      if (ts.outlineWidth > 0) {
        ctx.strokeStyle = ts.outlineColor
        ctx.lineWidth = ts.outlineWidth
        ctx.strokeText(line, xPos, yPos)
      }
      ctx.fillStyle = ts.color
      ctx.fillText(line, xPos, yPos)
      if (ts.underline && line.trim()) {
        const w = ctx.measureText(line).width
        const lineX =
          ts.textAlign === 'left'
            ? xPos
            : ts.textAlign === 'right'
              ? xPos - w
              : xPos - w / 2
        ctx.fillRect(lineX, yPos + ts.fontSize * 0.96, w, Math.max(1.5, ts.fontSize * 0.06))
      }
    })
  }

  ctx.restore()
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export async function exportSingleSlideImage(
  slide: StudioSlide,
  deckTitle: string,
  width: number,
  height: number,
  format: 'png' | 'jpg' | 'svg',
  options: { scale?: number; quality?: number; transparentBg?: boolean; headerFooter?: PresentationDeck['headerFooter'] } = {}
) {
  const safeName = `${deckTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${slide.label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}`

  if (format === 'svg') {
    const svg = exportSlideToSvg(slide, width, height, options.transparentBg, options.headerFooter)
    triggerDownload(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${safeName}.svg`)
    return
  }

  const canvas = await renderSlideToCanvas(
    slide,
    width,
    height,
    options.scale ?? 1,
    format === 'png' && Boolean(options.transparentBg),
    options.headerFooter
  )
  const mime = format === 'png' ? 'image/png' : 'image/jpeg'
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Image export failed'))),
      mime,
      options.quality ?? 0.92
    )
  })
  triggerDownload(blob, `${safeName}.${format}`)
}

export async function exportDeckAsZip(
  deck: PresentationDeck,
  slidesToExport: StudioSlide[],
  format: 'png' | 'jpg' | 'svg',
  onProgress?: (pct: number) => void,
  options: { scale?: number; quality?: number; transparentBg?: boolean } = {}
) {
  const zip = new JSZip()
  const total = slidesToExport.length

  for (let i = 0; i < total; i++) {
    const slide = slidesToExport[i]
    const num = String(i + 1).padStart(2, '0')
    if (format === 'svg') {
      const svg = exportSlideToSvg(slide, deck.width, deck.height, options.transparentBg, deck.headerFooter)
      zip.file(`slide-${num}.svg`, svg)
    } else {
      const canvas = await renderSlideToCanvas(
        slide,
        deck.width,
        deck.height,
        options.scale ?? 1,
        format === 'png' && Boolean(options.transparentBg),
        deck.headerFooter
      )
      const mime = format === 'png' ? 'image/png' : 'image/jpeg'
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas encode error'))), mime, options.quality ?? 0.92)
      })
      zip.file(`slide-${num}.${format}`, blob)
    }
    onProgress?.(Math.round(((i + 1) / total) * 90))
  }

  const content = await zip.generateAsync({ type: 'blob' })
  onProgress?.(100)
  const safeTitle = deck.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'presentation'
  triggerDownload(content, `${safeTitle}-slides-${format}.zip`)
}

export async function exportDeckToPdf(
  deck: PresentationDeck,
  slidesToExport: StudioSlide[],
  options: {
    quality: 'standard' | 'high' | 'print'
    marginPt?: number
    bleedMarks?: boolean
    onProgress?: (pct: number) => void
  }
) {
  const scale = options.quality === 'print' ? 1.5 : options.quality === 'high' ? 1.25 : 0.9
  const orientation = deck.width >= deck.height ? 'landscape' : 'portrait'
  const margin = options.marginPt ?? 0

  const pdf = new jsPDF({
    orientation,
    unit: 'pt',
    format: [deck.width * 0.5 + margin * 2, deck.height * 0.5 + margin * 2],
    compress: true,
  })

  const pageW = pdf.internal.pageSize.getWidth()
  const pageH = pdf.internal.pageSize.getHeight()

  for (let i = 0; i < slidesToExport.length; i++) {
    if (i > 0) pdf.addPage([pageW, pageH], orientation)
    const canvas = await renderSlideToCanvas(slidesToExport[i], deck.width, deck.height, scale, false, deck.headerFooter)
    const imgData = canvas.toDataURL('image/jpeg', options.quality === 'standard' ? 0.82 : 0.95)
    pdf.addImage(imgData, 'JPEG', margin, margin, pageW - margin * 2, pageH - margin * 2)

    if (options.bleedMarks && margin >= 10) {
      pdf.setDrawColor(180, 180, 180)
      pdf.setLineWidth(0.5)
      pdf.rect(margin, margin, pageW - margin * 2, pageH - margin * 2)
    }
    options.onProgress?.(Math.round(((i + 1) / slidesToExport.length) * 100))
  }

  const safeTitle = deck.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'presentation'
  pdf.save(`${safeTitle}-${options.quality}.pdf`)
}

export async function exportDeckToPptx(
  deck: PresentationDeck,
  slidesToExport: StudioSlide[],
  options: {
    onProgress?: (pct: number) => void
  } = {}
): Promise<{ filename: string; report: PptxExportReport }> {
  const result = await generatePptxPackage(deck, slidesToExport, {
    onProgress: options.onProgress,
    rasterizeFallbackSlide: async (slide, width, height) => {
      try {
        const bgOnlySlide: StudioSlide = { ...slide, layers: [] }
        const canvas = await renderSlideToCanvas(bgOnlySlide, width, height, 1, false)
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
        if (!blob) return null
        return new Uint8Array(await blob.arrayBuffer())
      } catch {
        return null
      }
    },
  })
  triggerDownload(result.blob, result.filename)
  return { filename: result.filename, report: result.report }
}
