import type { AspectRatioPreset, PresentationPublicationStatus } from './database.ts'

export type StudioLayerType = 'text' | 'image' | 'shape' | 'logo' | 'video' | 'decorative_graphic' | 'metadata_tag'

export type BlendModeType = 'normal' | 'multiply' | 'screen' | 'overlay' | 'soft-light'
export type MaskShapeType = 'none' | 'rounded' | 'circle' | 'arch'
export type SlideTransitionType =
  | 'none'
  | 'fade'
  | 'crossfade'
  | 'dissolve'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'slide-down'
  | 'zoom-in'
  | 'zoom-out'
  | 'wipe'
  | 'blur'

export type LayerAnimationType =
  | 'none'
  | 'fade-in'
  | 'fade-out'
  | 'slide-up'
  | 'slide-left'
  | 'zoom-in'
  | 'rotate-in'
  | 'typewriter'
  | 'word-by-word'
  | 'line-by-line'
  | 'blur-reveal'
  | 'scale'

export type ContentCategory =
  | 'worship_lyrics'
  | 'bible_verse'
  | 'bible_passage'
  | 'christian_quotation'
  | 'prayer_slide'
  | 'sermon_notes'
  | 'reflection'
  | 'announcement'
  | 'event_info'

export interface LayerTextStyle {
  fontFamily: string
  fontSize: number
  fontWeight: number
  color: string
  bold: boolean
  italic: boolean
  underline: boolean
  letterSpacing: number
  lineHeight: number
  textAlign: 'left' | 'center' | 'right'
  opacity: number
  outlineWidth: number
  outlineColor: string
  shadowBlur: number
  shadowColor: string
  glowEnabled: boolean
  glowColor: string
  glowBlur: number
  backgroundColor: string
  padding: number
  gradientText?: string
}

export interface LayerMediaStyle {
  opacity: number
  brightness: number
  contrast: number
  saturation: number
  blur: number
  blendMode: BlendModeType
  maskShape: MaskShapeType
  borderRadius: number
  fillColor?: string
  strokeColor?: string
  strokeWidth?: number
  cropZoom?: number
}

export interface LayerAnimation {
  type: LayerAnimationType
  phase: 'entry' | 'exit'
  startMs: number
  durationMs: number
  delayMs: number
  easing: 'ease' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'linear'
  order: number
}

export interface SlideLayer {
  id: string
  type: StudioLayerType
  name: string
  zIndex: number
  groupId?: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  locked: boolean
  visible: boolean
  content: string // Text string, Image DataURL/URL, or Shape kind ('rect'|'circle'|'line'|'cross')
  metadataBinding?: string
  textStyle?: LayerTextStyle
  mediaStyle?: LayerMediaStyle
  animation: LayerAnimation
}

export interface SlideBackground {
  type: 'solid' | 'gradient' | 'image' | 'video'
  value: string // hex color, CSS gradient, or image/video URL
  opacity: number
  blur: number
  brightness: number
  contrast: number
  saturation: number
  overlayColor: string
  overlayOpacity: number
  gradientDirection?: number
  zoom?: number
  position?: string
}

export interface SlideTransition {
  type: SlideTransitionType
  durationMs: number
  delayMs: number
  easing: string
}

export interface StudioSlide {
  id: string
  label: string
  groupName?: string
  background: SlideBackground
  transition: SlideTransition
  speakerNotes: string
  durationSeconds: number
  layers: SlideLayer[]
}

export interface DimensionPreset {
  id: AspectRatioPreset
  label: string
  width: number
  height: number
  unit: 'px' | 'mm' | 'in'
}

export const DIMENSION_PRESETS: DimensionPreset[] = [
  { id: '16:9', label: '16:9 Widescreen (HD)', width: 1920, height: 1080, unit: 'px' },
  { id: '16:10', label: '16:10 Stage Projection', width: 1920, height: 1200, unit: 'px' },
  { id: '4:3', label: '4:3 Standard Projector', width: 1440, height: 1080, unit: 'px' },
  { id: '1:1', label: '1:1 Square Social', width: 1080, height: 1080, unit: 'px' },
  { id: '9:16', label: '9:16 Vertical Mobile', width: 1080, height: 1920, unit: 'px' },
  { id: '3:2', label: '3:2 Classic Photo', width: 1620, height: 1080, unit: 'px' },
  { id: 'a4_landscape', label: 'A4 Landscape (Print)', width: 1754, height: 1240, unit: 'mm' },
  { id: 'a4_portrait', label: 'A4 Portrait (Print)', width: 1240, height: 1754, unit: 'mm' },
  { id: 'custom', label: 'Custom Dimensions', width: 1920, height: 1080, unit: 'px' },
]

export interface PresentationDeck {
  id: string
  title: string
  contentCategory: ContentCategory
  aspectRatio: AspectRatioPreset
  width: number
  height: number
  unit: 'px' | 'mm' | 'in'
  workspaceId?: string | null
  songId?: string | null
  songVersionId?: string | null
  songVersionSourceKind?: string | null
  isPublic?: boolean
  publicationStatus?: PresentationPublicationStatus
  reviewNote?: string
  submittedAt?: string | null
  reviewedAt?: string | null
  publishedAt?: string | null
  createdBy?: string | null
  headerFooter: {
    churchName?: string
    eventName?: string
    dateText?: string
    locationText?: string
    showHeader?: boolean
    showFooter?: boolean
  }
  slides: StudioSlide[]
  updatedAt: string
  remoteUpdatedAt?: string | null
}

export function createDefaultTextStyle(overrides: Partial<LayerTextStyle> = {}): LayerTextStyle {
  return {
    fontFamily: 'Inter',
    fontSize: 64,
    fontWeight: 600,
    color: '#FFFFFF',
    bold: false,
    italic: false,
    underline: false,
    letterSpacing: 0,
    lineHeight: 1.32,
    textAlign: 'center',
    opacity: 1,
    outlineWidth: 0,
    outlineColor: '#000000',
    shadowBlur: 12,
    shadowColor: 'rgba(0,0,0,0.65)',
    glowEnabled: false,
    glowColor: '#C4A5FF',
    glowBlur: 18,
    backgroundColor: 'transparent',
    padding: 16,
    ...overrides,
  }
}

export function createDefaultBackground(overrides: Partial<SlideBackground> = {}): SlideBackground {
  return {
    type: 'gradient',
    value: 'radial-gradient(circle at 22% 20%, #5b2e91 0%, #1d1530 48%, #101014 100%)',
    opacity: 1,
    blur: 0,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    overlayColor: '#000000',
    overlayOpacity: 0.15,
    gradientDirection: 135,
    zoom: 1,
    position: 'center',
    ...overrides,
  }
}

export function createDefaultSlide(
  label = 'Slide 1',
  text = 'Holy, Holy, Holy\nLord God Almighty',
  subtitle = ''
): StudioSlide {
  const layers: SlideLayer[] = [
    {
      id: crypto.randomUUID(),
      type: 'text',
      name: 'Main Text',
      zIndex: 2,
      x: 160,
      y: subtitle ? 310 : 340,
      width: 1600,
      height: 400,
      rotation: 0,
      locked: false,
      visible: true,
      content: text,
      textStyle: createDefaultTextStyle(),
      animation: {
        type: 'fade-in',
        phase: 'entry',
        startMs: 0,
        durationMs: 450,
        delayMs: 0,
        easing: 'ease-out',
        order: 1,
      },
    },
  ]

  if (subtitle) {
    layers.push({
      id: crypto.randomUUID(),
      type: 'text',
      name: 'Reference / Subtitle',
      zIndex: 3,
      x: 260,
      y: 740,
      width: 1400,
      height: 110,
      rotation: 0,
      locked: false,
      visible: true,
      content: subtitle,
      textStyle: createDefaultTextStyle({
        fontSize: 34,
        fontWeight: 500,
        color: '#C4A5FF',
      }),
      animation: {
        type: 'slide-up',
        phase: 'entry',
        startMs: 150,
        durationMs: 450,
        delayMs: 150,
        easing: 'ease-out',
        order: 2,
      },
    })
  }

  return {
    id: crypto.randomUUID(),
    label,
    background: createDefaultBackground(),
    transition: { type: 'crossfade', durationMs: 450, delayMs: 0, easing: 'ease-in-out' },
    speakerNotes: '',
    durationSeconds: 8,
    layers,
  }
}
