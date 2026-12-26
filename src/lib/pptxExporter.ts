import JSZip from 'jszip'
import type { PresentationDeck, SlideLayer, SlideTransitionType, StudioSlide } from '../types/studio.ts'

export interface PptxExportReport {
  slideCount: number
  nativeTextBoxes: number
  nativeShapes: number
  nativeImages: number
  nativeTransitions: number
  speakerNotesCount: number
  rasterizedFallbacks: Array<{ slideLabel: string; reason: string }>
  unsupportedNotes: string[]
}

const EMU_PER_PX = 9525 // 914400 / 96 DPI

function pxToEmu(px: number): number {
  return Math.max(0, Math.round(px * EMU_PER_PX))
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * Normalizes any hex / rgb() / rgba() CSS string into a 6-char uppercase hex + alpha (0..100000).
 */
export function cssColorToOoxml(color: string | undefined, fallbackHex = 'FFFFFF'): { hex: string; alphaPct: number } {
  const raw = (color || '').trim()
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
    return { hex: raw.slice(1).toUpperCase(), alphaPct: 100000 }
  }
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    const [r, g, b] = raw.slice(1).split('')
    return { hex: `${r}${r}${g}${g}${b}${b}`.toUpperCase(), alphaPct: 100000 }
  }
  if (/^#[0-9a-fA-F]{8}$/.test(raw)) {
    const a = parseInt(raw.slice(7, 9), 16) / 255
    return { hex: raw.slice(1, 7).toUpperCase(), alphaPct: Math.round(Math.max(0, Math.min(1, a)) * 100000) }
  }
  const rgba = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i)
  if (rgba) {
    const toHex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0').toUpperCase()
    const a = rgba[4] !== undefined ? Number(rgba[4]) : 1
    return {
      hex: `${toHex(rgba[1])}${toHex(rgba[2])}${toHex(rgba[3])}`,
      alphaPct: Math.round(Math.max(0, Math.min(1, Number.isFinite(a) ? a : 1)) * 100000),
    }
  }
  return { hex: fallbackHex, alphaPct: 100000 }
}

function mapSlideTransitionToOoxml(transitionType: SlideTransitionType | undefined, durationMs: number): {
  xml: string
  supportedNatively: boolean
  fallbackNote?: string
} {
  const dur = Math.max(100, Math.round(durationMs || 450))
  const spd = dur <= 350 ? 'fast' : dur >= 800 ? 'slow' : 'med'
  switch (transitionType) {
    case undefined:
    case 'none':
      return { xml: '', supportedNatively: true }
    case 'fade':
    case 'crossfade':
      return { xml: `<p:transition spd="${spd}"><p:fade/></p:transition>`, supportedNatively: true }
    case 'dissolve':
      return { xml: `<p:transition spd="${spd}"><p:dissolve/></p:transition>`, supportedNatively: true }
    case 'wipe':
      return { xml: `<p:transition spd="${spd}"><p:wipe dir="r"/></p:transition>`, supportedNatively: true }
    case 'slide-left':
      return { xml: `<p:transition spd="${spd}"><p:push dir="r"/></p:transition>`, supportedNatively: true }
    case 'slide-right':
      return { xml: `<p:transition spd="${spd}"><p:push dir="l"/></p:transition>`, supportedNatively: true }
    case 'slide-up':
      return { xml: `<p:transition spd="${spd}"><p:push dir="d"/></p:transition>`, supportedNatively: true }
    case 'slide-down':
      return { xml: `<p:transition spd="${spd}"><p:push dir="u"/></p:transition>`, supportedNatively: true }
    case 'zoom-in':
    case 'zoom-out':
      return {
        xml: `<p:transition spd="${spd}"><p:zoom dir="${transitionType === 'zoom-out' ? 'out' : 'in'}"/></p:transition>`,
        supportedNatively: true,
      }
    case 'blur':
      return {
        xml: `<p:transition spd="${spd}"><p:fade/></p:transition>`,
        supportedNatively: false,
        fallbackNote: 'Blur transition approximated with native PowerPoint Fade transition.',
      }
    default:
      return { xml: '', supportedNatively: false }
  }
}

function parseGradientForOoxml(css: string): { isRadial: boolean; stops: Array<{ hex: string; pos: number }> } {
  const isRadial = /radial-gradient/i.test(css)
  const colorMatches = css.match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)/g) ?? []
  const stops =
    colorMatches.length >= 2
      ? colorMatches.slice(0, 4).map((c, idx, arr) => ({
          hex: cssColorToOoxml(c, '1A102B').hex,
          pos: Math.round((idx / (arr.length - 1)) * 100000),
        }))
      : [
          { hex: '5B2E91', pos: 0 },
          { hex: '1D1530', pos: 50000 },
          { hex: '101014', pos: 100000 },
        ]
  return { isRadial, stops }
}

function dataUrlToBinary(dataUrl: string): { ext: 'png' | 'jpg'; mime: string; bytes: Uint8Array } | null {
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i)
  if (!match) return null
  const subtype = match[1].toLowerCase()
  const rawB64 = match[2]
  const binStr = atob(rawB64)
  const bytes = new Uint8Array(binStr.length)
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i)
  if (subtype === 'jpeg' || subtype === 'jpg') {
    return { ext: 'jpg', mime: 'image/jpeg', bytes }
  }
  return { ext: 'png', mime: 'image/png', bytes }
}

async function resolveImageBytes(url: string): Promise<{ ext: 'png' | 'jpg'; mime: string; bytes: Uint8Array } | null> {
  if (!url) return null
  const direct = dataUrlToBinary(url)
  if (direct) return direct
  if (typeof fetch !== 'function' || typeof document === 'undefined') return null
  try {
    const res = await fetch(url, { mode: 'cors' })
    if (!res.ok) return null
    const blob = await res.blob()
    const buf = new Uint8Array(await blob.arrayBuffer())
    if (blob.type === 'image/jpeg') return { ext: 'jpg', mime: 'image/jpeg', bytes: buf }
    if (blob.type === 'image/png') return { ext: 'png', mime: 'image/png', bytes: buf }
    // Normalize SVG/WEBP to PNG via canvas if running in browser
    const bitmapUrl = URL.createObjectURL(blob)
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = reject
        el.src = bitmapUrl
      })
      const c = document.createElement('canvas')
      c.width = Math.max(1, img.naturalWidth || 960)
      c.height = Math.max(1, img.naturalHeight || 540)
      const ctx = c.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(img, 0, 0)
      const pngBlob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
      if (!pngBlob) return null
      return { ext: 'png', mime: 'image/png', bytes: new Uint8Array(await pngBlob.arrayBuffer()) }
    } finally {
      URL.revokeObjectURL(bitmapUrl)
    }
  } catch {
    return null
  }
}

function buildTextShapeXml(layer: SlideLayer, shapeId: number): { xml: string; extraNotes: string[] } {
  const extraNotes: string[] = []
  const st = layer.textStyle
  const fontSizePt = Math.max(8, Math.round(((st?.fontSize ?? 48) * 72) / 96))
  const fontSzHundredths = fontSizePt * 100
  const { hex: colorHex, alphaPct } = cssColorToOoxml(st?.color, 'FFFFFF')
  const alignMap = { left: 'l', center: 'ctr', right: 'r' } as const
  const algn = alignMap[st?.textAlign ?? 'center'] ?? 'ctr'
  const bold = st?.bold || (st?.fontWeight ?? 400) >= 600 ? ' b="1"' : ''
  const italic = st?.italic ? ' i="1"' : ''
  const underline = st?.underline ? ' u="sng"' : ''
  const rot = Math.round((layer.rotation || 0) * 60000)

  if (st?.gradientText) {
    extraNotes.push(`Layer "${layer.name}" CSS gradient text exported as solid color #${colorHex} to keep text editable.`)
  }
  if (layer.animation && layer.animation.type && layer.animation.type !== 'none') {
    extraNotes.push(`Layer animation "${layer.animation.type}" on "${layer.name}" exported as final static slide text.`)
  }

  const lines = (layer.content || '').split(/\r?\n/)
  const fontFace = escapeXml(st?.fontFamily || 'Inter')
  const paragraphs = lines
    .map(
      (line) =>
        `<a:p><a:pPr algn="${algn}"/><a:r><a:rPr lang="en-US" sz="${fontSzHundredths}"${bold}${italic}${underline} dirty="0"><a:solidFill><a:srgbClr val="${colorHex}">${
          alphaPct < 100000 ? `<a:alpha val="${alphaPct}"/>` : ''
        }</a:srgbClr></a:solidFill><a:latin typeface="${fontFace}"/><a:ea typeface="${fontFace}"/><a:cs typeface="${fontFace}"/></a:rPr><a:t>${escapeXml(
          line || ' '
        )}</a:t></a:r></a:p>`
    )
    .join('')

  const bgFill =
    st?.backgroundColor && st.backgroundColor !== 'transparent'
      ? (() => {
          const c = cssColorToOoxml(st.backgroundColor, '000000')
          return `<a:solidFill><a:srgbClr val="${c.hex}"><a:alpha val="${c.alphaPct}"/></a:srgbClr></a:solidFill>`
        })()
      : '<a:noFill/>'

  return {
    extraNotes,
    xml: `<p:sp>
      <p:nvSpPr>
        <p:cNvPr id="${shapeId}" name="${escapeXml(layer.name || `Text ${shapeId}`)}"/>
        <p:cNvSpPr txBox="1"/>
        <p:nvPr/>
      </p:nvSpPr>
      <p:spPr>
        <a:xfrm${rot ? ` rot="${rot}"` : ''}>
          <a:off x="${pxToEmu(layer.x)}" y="${pxToEmu(layer.y)}"/>
          <a:ext cx="${pxToEmu(Math.max(40, layer.width))}" cy="${pxToEmu(Math.max(24, layer.height))}"/>
        </a:xfrm>
        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        ${bgFill}
        <a:ln><a:noFill/></a:ln>
      </p:spPr>
      <p:txBody>
        <a:bodyPr wrap="square" lIns="${pxToEmu(st?.padding ?? 8)}" tIns="${pxToEmu(st?.padding ?? 8)}" rIns="${pxToEmu(st?.padding ?? 8)}" bIns="${pxToEmu(st?.padding ?? 8)}" anchor="ctr"/>
        <a:lstStyle/>
        ${paragraphs}
      </p:txBody>
    </p:sp>`,
  }
}

function buildGeomShapeXml(layer: SlideLayer, shapeId: number): string {
  const ms = layer.mediaStyle
  const fill = cssColorToOoxml(ms?.fillColor || 'rgba(139,92,246,0.25)', '8B5CF6')
  const stroke = cssColorToOoxml(ms?.strokeColor || '#C4A5FF', 'C4A5FF')
  const strokeW = Math.max(0, Math.round((ms?.strokeWidth ?? 2) * EMU_PER_PX))
  const rot = Math.round((layer.rotation || 0) * 60000)
  const prst = layer.content === 'circle' ? 'ellipse' : 'roundRect'

  return `<p:sp>
    <p:nvSpPr>
      <p:cNvPr id="${shapeId}" name="${escapeXml(layer.name || `Shape ${shapeId}`)}"/>
      <p:cNvSpPr/>
      <p:nvPr/>
    </p:nvSpPr>
    <p:spPr>
      <a:xfrm${rot ? ` rot="${rot}"` : ''}>
        <a:off x="${pxToEmu(layer.x)}" y="${pxToEmu(layer.y)}"/>
        <a:ext cx="${pxToEmu(Math.max(16, layer.width))}" cy="${pxToEmu(Math.max(16, layer.height))}"/>
      </a:xfrm>
      <a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>
      <a:solidFill><a:srgbClr val="${fill.hex}"><a:alpha val="${fill.alphaPct}"/></a:srgbClr></a:solidFill>
      ${
        strokeW > 0
          ? `<a:ln w="${strokeW}"><a:solidFill><a:srgbClr val="${stroke.hex}"><a:alpha val="${stroke.alphaPct}"/></a:srgbClr></a:solidFill></a:ln>`
          : '<a:ln><a:noFill/></a:ln>'
      }
    </p:spPr>
  </p:sp>`
}

function buildPictureXml(
  shapeId: number,
  relId: string,
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  rotation = 0
): string {
  const rot = Math.round(rotation * 60000)
  return `<p:pic>
    <p:nvPicPr>
      <p:cNvPr id="${shapeId}" name="${escapeXml(name)}"/>
      <p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>
      <p:nvPr/>
    </p:nvPicPr>
    <p:blipFill>
      <a:blip r:embed="${relId}"/>
      <a:stretch><a:fillRect/></a:stretch>
    </p:blipFill>
    <p:spPr>
      <a:xfrm${rot ? ` rot="${rot}"` : ''}>
        <a:off x="${pxToEmu(x)}" y="${pxToEmu(y)}"/>
        <a:ext cx="${pxToEmu(Math.max(16, width))}" cy="${pxToEmu(Math.max(16, height))}"/>
      </a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    </p:spPr>
  </p:pic>`
}

export async function generatePptxPackage(
  deck: PresentationDeck,
  slidesToExport: StudioSlide[],
  options: {
    onProgress?: (pct: number) => void
    rasterizeFallbackSlide?: (slide: StudioSlide, width: number, height: number) => Promise<Uint8Array | null>
  } = {}
): Promise<{ blob: Blob; filename: string; report: PptxExportReport }> {
  const zip = new JSZip()
  const slides = slidesToExport.length > 0 ? slidesToExport : deck.slides
  const slideCx = pxToEmu(deck.width || 1920)
  const slideCy = pxToEmu(deck.height || 1080)

  const report: PptxExportReport = {
    slideCount: slides.length,
    nativeTextBoxes: 0,
    nativeShapes: 0,
    nativeImages: 0,
    nativeTransitions: 0,
    speakerNotesCount: 0,
    rasterizedFallbacks: [],
    unsupportedNotes: [],
  }
  const seenNotes = new Set<string>()
  const addNote = (msg: string) => {
    if (!seenNotes.has(msg) && report.unsupportedNotes.length < 18) {
      seenNotes.add(msg)
      report.unsupportedNotes.push(msg)
    }
  }

  let mediaCounter = 0
  const mediaExtensionsUsed = new Set<'png' | 'jpg'>()
  const slideContentTypeOverrides: string[] = []
  const notesContentTypeOverrides: string[] = []
  const presSlideRefs: string[] = []
  const presRelEntries: string[] = []

  // Package scaffold
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  )

  zip.file(
    'ppt/theme/theme1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="LyricalChurch Theme">
  <a:themeElements>
    <a:clrScheme name="Sanctuary">
      <a:dk1><a:srgbClr val="101014"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="2B194D"/></a:dk2>
      <a:lt2><a:srgbClr val="C4A5FF"/></a:lt2>
      <a:accent1><a:srgbClr val="7041A5"/></a:accent1>
      <a:accent2><a:srgbClr val="8B5CF6"/></a:accent2>
      <a:accent3><a:srgbClr val="A78BFA"/></a:accent3>
      <a:accent4><a:srgbClr val="10B981"/></a:accent4>
      <a:accent5><a:srgbClr val="F59E0B"/></a:accent5>
      <a:accent6><a:srgbClr val="EC4899"/></a:accent6>
      <a:hlink><a:srgbClr val="C4A5FF"/></a:hlink>
      <a:folHlink><a:srgbClr val="8B5CF6"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Sanctuary Fonts">
      <a:majorFont><a:latin typeface="Inter"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Inter"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Standard"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="28575"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`
  )

  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`
  )
  zip.file(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`
  )

  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`
  )
  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`
  )

  for (let i = 0; i < slides.length; i++) {
    const slide = slides[i]
    const slideNum = i + 1
    const slideRels: string[] = [
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>',
    ]
    let nextRelNum = 2
    let nextShapeId = 2
    const shapesXml: string[] = []

    const hasComplexBgFilter =
      (slide.background.blur ?? 0) > 0 ||
      (slide.background.brightness ?? 100) !== 100 ||
      (slide.background.contrast ?? 100) !== 100 ||
      (slide.background.saturation ?? 100) !== 100

    let bgXml = ''
    if (slide.background.type === 'video') {
      bgXml = '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="101014"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
      addNote(`Slide "${slide.label}": looping video backgrounds cannot embed as OOXML video streams automatically; solid backdrop fallback used.`)
    } else if (slide.background.type === 'image') {
      if (hasComplexBgFilter && options.rasterizeFallbackSlide) {
        const pngBytes = await options.rasterizeFallbackSlide(slide, deck.width, deck.height)
        if (pngBytes) {
          mediaCounter += 1
          const mediaName = `media${mediaCounter}.png`
          mediaExtensionsUsed.add('png')
          zip.file(`ppt/media/${mediaName}`, pngBytes)
          const rId = `rId${nextRelNum++}`
          slideRels.push(
            `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaName}"/>`
          )
          bgXml = `<p:bg><p:bgPr><a:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`
          report.nativeImages += 1
          report.rasterizedFallbacks.push({
            slideLabel: slide.label,
            reason: 'Image background blur/color filters baked into high-resolution slide background image.',
          })
        }
      } else {
        const imgAsset = await resolveImageBytes(slide.background.value)
        if (imgAsset) {
          mediaCounter += 1
          const mediaName = `media${mediaCounter}.${imgAsset.ext}`
          mediaExtensionsUsed.add(imgAsset.ext)
          zip.file(`ppt/media/${mediaName}`, imgAsset.bytes)
          const rId = `rId${nextRelNum++}`
          slideRels.push(
            `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaName}"/>`
          )
          bgXml = `<p:bg><p:bgPr><a:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`
          report.nativeImages += 1
        } else {
          bgXml = '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="101014"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
          addNote(`Slide "${slide.label}": remote image blocked by CORS; used dark fallback background.`)
        }
      }
    } else if (slide.background.type === 'gradient') {
      const grad = parseGradientForOoxml(slide.background.value)
      if (grad.isRadial) {
        addNote(`Slide "${slide.label}": radial CSS gradient converted cleanly to native OOXML gradient fill.`)
      }
      const gsXml = grad.stops
        .map((st) => `<a:gs pos="${st.pos}"><a:srgbClr val="${st.hex}"/></a:gs>`)
        .join('')
      const angle = Math.round(((slide.background.gradientDirection ?? 135) % 360) * 60000)
      bgXml = `<p:bg><p:bgPr><a:gradFill flip="none"><a:gsLst>${gsXml}</a:gsLst><a:lin ang="${angle}" scaled="1"/></a:gradFill><a:effectLst/></p:bgPr></p:bg>`
    } else {
      const solid = cssColorToOoxml(slide.background.value, '101014')
      bgXml = `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${solid.hex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`
    }

    // Native overlay tint rect when background overlay opacity > 0
    if ((slide.background.overlayOpacity ?? 0) > 0 && slide.background.type !== 'video') {
      const ov = cssColorToOoxml(slide.background.overlayColor, '000000')
      const ovAlpha = Math.round(Math.max(0, Math.min(1, slide.background.overlayOpacity)) * 100000)
      shapesXml.push(`<p:sp>
        <p:nvSpPr><p:cNvPr id="${nextShapeId++}" name="Backdrop Overlay"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="0" y="0"/><a:ext cx="${slideCx}" cy="${slideCy}"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
          <a:solidFill><a:srgbClr val="${ov.hex}"><a:alpha val="${ovAlpha}"/></a:srgbClr></a:solidFill>
          <a:ln><a:noFill/></a:ln>
        </p:spPr>
      </p:sp>`)
    }

    const orderedLayers = [...slide.layers].filter((l) => l.visible).sort((a, b) => a.zIndex - b.zIndex)
    for (const layer of orderedLayers) {
      if (layer.type === 'text' || layer.type === 'metadata_tag') {
        const built = buildTextShapeXml(layer, nextShapeId++)
        shapesXml.push(built.xml)
        report.nativeTextBoxes += 1
        built.extraNotes.forEach(addNote)
      } else if (layer.type === 'shape' || layer.type === 'decorative_graphic') {
        shapesXml.push(buildGeomShapeXml(layer, nextShapeId++))
        report.nativeShapes += 1
      } else if (layer.type === 'image' || layer.type === 'logo') {
        if (layer.mediaStyle?.blendMode && layer.mediaStyle.blendMode !== 'normal') {
          addNote(`Blend mode "${layer.mediaStyle.blendMode}" on "${layer.name}" is not natively supported in OOXML; embedded with normal blending.`)
        }
        const imgAsset = await resolveImageBytes(layer.content)
        if (imgAsset) {
          mediaCounter += 1
          const mediaName = `media${mediaCounter}.${imgAsset.ext}`
          mediaExtensionsUsed.add(imgAsset.ext)
          zip.file(`ppt/media/${mediaName}`, imgAsset.bytes)
          const rId = `rId${nextRelNum++}`
          slideRels.push(
            `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaName}"/>`
          )
          shapesXml.push(
            buildPictureXml(nextShapeId++, rId, layer.name || 'Image', layer.x, layer.y, layer.width, layer.height, layer.rotation)
          )
          report.nativeImages += 1
        } else {
          addNote(`Media layer "${layer.name}" could not be fetched for offline embedding (CORS or video stream).`)
        }
      } else if (layer.type === 'video') {
        addNote(`Video layer "${layer.name}" is not embedded into offline PPTX packages; link or insert locally in PowerPoint.`)
      }
    }

    // Speaker Notes support
    if (slide.speakerNotes?.trim()) {
      const notesRelId = `rId${nextRelNum++}`
      slideRels.push(
        `<Relationship Id="${notesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${slideNum}.xml"/>`
      )
      zip.file(
        `ppt/notesSlides/_rels/notesSlide${slideNum}.xml.rels`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${slideNum}.xml"/>
</Relationships>`
      )
      zip.file(
        `ppt/notesSlides/notesSlide${slideNum}.xml`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
      <p:spPr/>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${escapeXml(slide.speakerNotes)}</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:notes>`
      )
      notesContentTypeOverrides.push(
        `<Override PartName="/ppt/notesSlides/notesSlide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`
      )
      report.speakerNotesCount += 1
    }

    const trans = mapSlideTransitionToOoxml(slide.transition?.type, slide.transition?.durationMs)
    if (trans.xml) {
      if (trans.supportedNatively) report.nativeTransitions += 1
      else if (trans.fallbackNote) addNote(trans.fallbackNote)
    }

    zip.file(
      `ppt/slides/slide${slideNum}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    ${bgXml}
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      ${shapesXml.join('\n')}
    </p:spTree>
  </p:cSld>
  ${trans.xml}
</p:sld>`
    )
    zip.file(
      `ppt/slides/_rels/slide${slideNum}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${slideRels.join('\n  ')}
</Relationships>`
    )

    slideContentTypeOverrides.push(
      `<Override PartName="/ppt/slides/slide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    )
    const relId = `rId${slideNum + 2}`
    presRelEntries.push(
      `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slideNum}.xml"/>`
    )
    presSlideRefs.push(`<p:sldId id="${255 + slideNum}" r:id="${relId}"/>`)

    options.onProgress?.(Math.min(85, Math.round(((i + 1) / slides.length) * 80)))
  }

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>${presSlideRefs.join('')}</p:sldIdLst>
  <p:sldSz cx="${slideCx}" cy="${slideCy}"/>
  <p:notesSz cx="${Math.min(slideCx, 6858000)}" cy="${Math.min(slideCy, 9144000)}"/>
</p:presentation>`
  )
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
  ${presRelEntries.join('\n  ')}
</Relationships>`
  )

  const mediaDefaults = [
    mediaExtensionsUsed.has('png') ? '<Default Extension="png" ContentType="image/png"/>' : '',
    mediaExtensionsUsed.has('jpg') ? '<Default Extension="jpg" ContentType="image/jpeg"/>' : '',
  ]
    .filter(Boolean)
    .join('\n  ')

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${mediaDefaults}
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${slideContentTypeOverrides.join('\n  ')}
  ${notesContentTypeOverrides.join('\n  ')}
</Types>`
  )

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  })
  options.onProgress?.(100)
  const safeTitle = deck.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'presentation'
  return {
    blob,
    filename: `${safeTitle}.pptx`,
    report,
  }
}
