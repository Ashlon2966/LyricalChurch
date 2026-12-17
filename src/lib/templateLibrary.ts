import type { AspectRatioPreset, Template } from '../types/database.ts'
import {
  createDefaultBackground,
  createDefaultSlide,
  createDefaultTextStyle,
  type PresentationDeck,
  type SlideBackground,
  type StudioSlide,
} from '../types/studio.ts'

export interface TemplateSlidePayload {
  label?: string
  speakerNotes?: string
  background?: Partial<SlideBackground> & { type?: 'solid' | 'gradient' | 'image'; value?: string }
  elements?: Array<{
    type?: string
    content?: string
    fontFamily?: string
    fontSize?: number
    color?: string
    bold?: boolean
    italic?: boolean
    textAlign?: 'left' | 'center' | 'right'
  }>
}

export interface TemplatePayloadShape {
  aspectRatio?: AspectRatioPreset
  width?: number
  height?: number
  unit?: 'px' | 'mm' | 'in'
  slides?: TemplateSlidePayload[]
}

export function buildSlidesFromTemplate(tpl: Template, useFreshIds = true): StudioSlide[] {
  const payload = (tpl.payload || {}) as TemplatePayloadShape
  const rawSlides = Array.isArray(payload.slides) ? payload.slides : []

  if (rawSlides.length === 0) {
    return [createDefaultSlide('Slide 1', tpl.title || 'Worship Presentation')]
  }

  return rawSlides.map((s, idx) => {
    const firstEl = s.elements?.[0]
    const secondEl = s.elements?.[1]
    const base = createDefaultSlide(
      s.label || `Slide ${idx + 1}`,
      firstEl?.content || tpl.title || 'Worship Presentation',
      secondEl?.content || ''
    )

    if (!useFreshIds) {
      base.id = `preview-${tpl.id}-${idx}`
      base.layers.forEach((l, li) => {
        l.id = `preview-${tpl.id}-${idx}-${li}`
      })
    }

    if (s.speakerNotes) {
      base.speakerNotes = s.speakerNotes
    }

    if (s.background?.value) {
      base.background = createDefaultBackground({
        ...s.background,
        type: s.background.type || 'gradient',
        value: s.background.value,
      })
    }

    if (firstEl && base.layers[0]?.textStyle) {
      base.layers[0].textStyle = createDefaultTextStyle({
        fontFamily: firstEl.fontFamily || 'Inter',
        fontSize: firstEl.fontSize || 64,
        color: firstEl.color || '#FFFFFF',
        bold: Boolean(firstEl.bold),
        italic: Boolean(firstEl.italic),
        textAlign: firstEl.textAlign || 'center',
      })
    }

    if (secondEl && base.layers[1]?.textStyle) {
      base.layers[1].textStyle = createDefaultTextStyle({
        fontFamily: secondEl.fontFamily || 'Inter',
        fontSize: secondEl.fontSize || 34,
        color: secondEl.color || '#C4A5FF',
        bold: Boolean(secondEl.bold),
        italic: Boolean(secondEl.italic),
        textAlign: secondEl.textAlign || 'center',
      })
    }

    return base
  })
}

export function templateToPreviewDeck(tpl: Template): PresentationDeck {
  const payload = (tpl.payload || {}) as TemplatePayloadShape
  return {
    id: `preview-${tpl.id}`,
    title: tpl.title,
    contentCategory: 'worship_lyrics',
    aspectRatio: payload.aspectRatio || '16:9',
    width: payload.width || 1920,
    height: payload.height || 1080,
    unit: payload.unit || 'px',
    headerFooter: {},
    slides: buildSlidesFromTemplate(tpl, false),
    updatedAt: tpl.updated_at || new Date().toISOString(),
  }
}

export function applyTemplateToDeck(currentDeck: PresentationDeck, tpl: Template): PresentationDeck {
  const payload = (tpl.payload || {}) as TemplatePayloadShape
  const builtSlides = buildSlidesFromTemplate(tpl, true)
  return {
    ...currentDeck,
    aspectRatio: payload.aspectRatio || currentDeck.aspectRatio,
    width: payload.width || currentDeck.width,
    height: payload.height || currentDeck.height,
    unit: payload.unit || currentDeck.unit,
    slides: builtSlides,
  }
}

export function deckHasMeaningfulContent(deck: PresentationDeck): boolean {
  if (deck.slides.length > 1) return true
  return deck.slides.some(
    (s) => s.layers.length > 0 || Boolean(s.speakerNotes?.trim())
  )
}
