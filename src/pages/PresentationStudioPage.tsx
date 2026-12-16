import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  GripVertical,
  History,
  ImagePlus,
  Italic,
  Layers,
  LayoutGrid,
  Lock,
  Maximize2,
  Monitor,
  Music2,
  Palette,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Share2,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Type,
  Underline,
  Undo2,
  Unlock,
  Users,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { SlideStageCanvas, type RemoteCursor } from '../components/studio/SlideStageCanvas'
import {
  BackgroundGeneratorModal,
  DimensionsModal,
  ExportModal,
  LyricImportModal,
  NewPresentationWizardModal,
  WorldFontsModal,
} from '../components/studio/StudioModals'
import { useAuth } from '../contexts/AuthContext'
import { getAppOrigin } from '../lib/appOrigin'
import { optimizeImageForUpload } from '../lib/imageOptimizer'
import { blocksToStudioSlides, parseLyricsToBlocks } from '../lib/lyricSplitter'
import { clampZoomPct, computeFitScale, MAX_ZOOM_PCT, MIN_ZOOM_PCT, stepZoomPct } from '../lib/studioZoom'
import { supabase } from '../lib/supabase'
import { getSongDetailUnified, listTemplatesUnified } from '../services/songStore'
import { fetchDeckById, getActiveDeckId, listAllDecks, persistDeck } from '../services/studioStore'
import { appSyncCoordinator } from '../services/syncEngine'
import {
  createDefaultBackground,
  createDefaultSlide,
  createDefaultTextStyle,
  type BlendModeType,
  type ContentCategory,
  type LayerAnimationType,
  type MaskShapeType,
  type PresentationDeck,
  type SlideLayer,
  type SlideTransitionType,
  type StudioSlide,
} from '../types/studio'

const MASTER_LAYOUTS: Array<{ name: string; category: ContentCategory; build: () => Partial<StudioSlide> }> = [
  {
    name: 'Worship Lyrics',
    category: 'worship_lyrics',
    build: () => ({
      background: createDefaultBackground({ value: 'radial-gradient(circle at 22% 20%, #7041A5 0%, #1d1530 55%, #101014 100%)', overlayOpacity: 0.2 }),
      layers: [
        {
          id: crypto.randomUUID(),
          type: 'text',
          name: 'Lyric Text',
          zIndex: 2,
          x: 160,
          y: 300,
          width: 1600,
          height: 460,
          rotation: 0,
          locked: false,
          visible: true,
          content: 'Holy, holy, holy!\nLord God Almighty!',
          textStyle: createDefaultTextStyle({ fontFamily: 'Inter', fontSize: 70, fontWeight: 700 }),
          animation: { type: 'fade-in', phase: 'entry', startMs: 0, durationMs: 450, delayMs: 0, easing: 'ease-out', order: 1 },
        },
      ],
    }),
  },
  {
    name: 'Bible Verse Card',
    category: 'bible_verse',
    build: () => ({
      background: createDefaultBackground({ value: 'linear-gradient(135deg, #101014 0%, #2a1847 60%, #191920 100%)', overlayOpacity: 0.18 }),
      layers: [
        {
          id: crypto.randomUUID(),
          type: 'text',
          name: 'Scripture Text',
          zIndex: 2,
          x: 200,
          y: 250,
          width: 1520,
          height: 420,
          rotation: 0,
          locked: false,
          visible: true,
          content: '“The LORD is my shepherd; I shall not want.”',
          textStyle: createDefaultTextStyle({ fontFamily: 'Playfair Display', fontSize: 64, italic: true }),
          animation: { type: 'blur-reveal', phase: 'entry', startMs: 0, durationMs: 550, delayMs: 0, easing: 'ease-out', order: 1 },
        },
        {
          id: crypto.randomUUID(),
          type: 'text',
          name: 'Reference',
          zIndex: 3,
          x: 460,
          y: 710,
          width: 1000,
          height: 90,
          rotation: 0,
          locked: false,
          visible: true,
          content: 'Psalm 23:1 (KJV)',
          textStyle: createDefaultTextStyle({ fontFamily: 'Inter', fontSize: 34, color: '#C4A5FF' }),
          animation: { type: 'slide-up', phase: 'entry', startMs: 180, durationMs: 450, delayMs: 180, easing: 'ease-out', order: 2 },
        },
      ],
    }),
  },
  {
    name: 'Prayer & Adoration',
    category: 'prayer_slide',
    build: () => ({
      background: createDefaultBackground({ value: 'radial-gradient(circle at 50% 35%, #78350F 0%, #271711 58%, #101014 100%)', overlayOpacity: 0.25 }),
      layers: [
        {
          id: crypto.randomUUID(),
          type: 'text',
          name: 'Prayer Focus',
          zIndex: 2,
          x: 220,
          y: 310,
          width: 1480,
          height: 400,
          rotation: 0,
          locked: false,
          visible: true,
          content: 'Lord, teach us to pray\nand rest in Your presence.',
          textStyle: createDefaultTextStyle({ fontFamily: 'Cormorant Garamond', fontSize: 72 }),
          animation: { type: 'fade-in', phase: 'entry', startMs: 0, durationMs: 600, delayMs: 0, easing: 'ease-out', order: 1 },
        },
      ],
    }),
  },
  {
    name: 'Announcement Banner',
    category: 'announcement',
    build: () => ({
      background: createDefaultBackground({ value: 'linear-gradient(135deg, #4C1D95 0%, #7041A5 50%, #191920 100%)', overlayOpacity: 0.15 }),
      layers: [
        {
          id: crypto.randomUUID(),
          type: 'text',
          name: 'Headline',
          zIndex: 2,
          x: 180,
          y: 220,
          width: 1560,
          height: 160,
          rotation: 0,
          locked: false,
          visible: true,
          content: 'CHURCH ANNOUNCEMENT',
          textStyle: createDefaultTextStyle({ fontFamily: 'Montserrat', fontSize: 54, bold: true, color: '#C4A5FF' }),
          animation: { type: 'slide-up', phase: 'entry', startMs: 0, durationMs: 400, delayMs: 0, easing: 'ease-out', order: 1 },
        },
        {
          id: crypto.randomUUID(),
          type: 'text',
          name: 'Details',
          zIndex: 3,
          x: 200,
          y: 420,
          width: 1520,
          height: 360,
          rotation: 0,
          locked: false,
          visible: true,
          content: 'Youth Worship Night & Fellowship\nThis Friday • 6:30 PM • Main Sanctuary',
          textStyle: createDefaultTextStyle({ fontFamily: 'Inter', fontSize: 48 }),
          animation: { type: 'fade-in', phase: 'entry', startMs: 200, durationMs: 450, delayMs: 200, easing: 'ease-out', order: 2 },
        },
      ],
    }),
  },
]

const COLLAB_COLORS = ['#8B5CF6', '#EC4899', '#10B981', '#F59E0B', '#38BDF8']

export function PresentationStudioPage() {
  const { user, profile } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  const [deck, setDeck] = useState<PresentationDeck>(() => ({
    id: crypto.randomUUID(),
    title: 'Sunday Worship Slides',
    contentCategory: 'worship_lyrics',
    aspectRatio: '16:9',
    width: 1920,
    height: 1080,
    unit: 'px',
    headerFooter: { churchName: '', eventName: '', locationText: '', dateText: '', showHeader: false, showFooter: false },
    slides: [createDefaultSlide('Slide 1', 'Holy, Holy, Holy!\nLord God Almighty!', 'Revelation 4:8')],
    updatedAt: new Date().toISOString(),
  }))

  const [activeSlideIdx, setActiveSlideIdx] = useState(0)
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null)
  const [undoStack, setUndoStack] = useState<PresentationDeck[]>([])
  const [redoStack, setRedoStack] = useState<PresentationDeck[]>([])

  const [rightTab, setRightTab] = useState<'layers' | 'style' | 'background' | 'timeline'>('style')
  const [mobilePanel, setMobilePanel] = useState<'canvas' | 'slides' | 'inspector'>('canvas')
  const [zoomMode, setZoomMode] = useState<'fit' | 'manual'>('fit')
  const [manualZoomPct, setManualZoomPct] = useState<number>(100)
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? Math.max(320, window.innerWidth < 1024 ? window.innerWidth - 36 : Math.round(window.innerWidth * 0.5)) : 820,
    height: typeof window !== 'undefined' ? Math.max(360, window.innerHeight - 280) : 520,
  }))
  const canvasViewportRef = useRef<HTMLDivElement | null>(null)
  const pinchDistRef = useRef<number | null>(null)
  const [saveStatus, setSaveStatus] = useState<'Saved Locally' | 'Saving...' | 'Synced to Cloud' | 'Sync Conflict'>('Saved Locally')
  const [dragSlideIdx, setDragSlideIdx] = useState<number | null>(null)

  useEffect(() => {
    const el = canvasViewportRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const updateSize = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 40 && rect.height > 40) {
        setViewportSize({ width: Math.round(rect.width), height: Math.round(rect.height) })
      }
    }
    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [mobilePanel])

  const fitScale = computeFitScale(deck.width, deck.height, viewportSize.width, viewportSize.height)
  const effectiveScale = zoomMode === 'fit' ? fitScale : clampZoomPct(manualZoomPct) / 100
  const effectiveZoomPct = Math.round(effectiveScale * 100)

  // Modals
  const [wizardOpen, setWizardOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [fontsOpen, setFontsOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [bgOpen, setBgOpen] = useState(false)
  const [dimsOpen, setDimsOpen] = useState(false)
  const [decksDrawerOpen, setDecksDrawerOpen] = useState(false)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [recentDecks, setRecentDecks] = useState<PresentationDeck[]>([])
  const [versions, setVersions] = useState<Array<{ id: string; label: string; createdAt: string; deck: PresentationDeck }>>([])

  // Timeline Preview State
  const [timelinePlayTick, setTimelinePlayTick] = useState(0)
  const [timelinePaused, setTimelinePaused] = useState(false)

  // Realtime Collaboration State
  const [onlineUsers, setOnlineUsers] = useState<Array<{ userId: string; name: string; color: string }>>([])
  const [remoteCursors, setRemoteCursors] = useState<RemoteCursor[]>([])
  const [remoteCode, setRemoteCode] = useState<string | null>(null)
  const [shareToast, setShareToast] = useState<string | null>(null)
  const realtimeChannelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null)

  const currentSlide = deck.slides[activeSlideIdx] ?? deck.slides[0]
  const selectedLayer = currentSlide?.layers.find((l) => l.id === selectedLayerId) ?? null

  // Load deck from URL (?deck=..., ?song=..., ?template=...) or last active draft
  useEffect(() => {
    const deckIdParam = searchParams.get('deck')
    const songIdParam = searchParams.get('song')
    const templateIdParam = searchParams.get('template')

    const init = async () => {
      if (deckIdParam) {
        const found = await fetchDeckById(deckIdParam, user?.id)
        if (found && found.slides.length > 0) {
          setDeck(found)
          setActiveSlideIdx(0)
          return
        }
      }

      if (songIdParam) {
        const detail = await getSongDetailUnified(songIdParam, user?.id)
        if (detail.song) {
          const song = detail.song
          const titleSlide = createDefaultSlide(
            'Title',
            song.title,
            `${song.artist_name}${song.bible_references ? ` • ${song.bible_references}` : ''}`
          )
          let lyricSlides: StudioSlide[] = []
          if (detail.sections.length > 0) {
            const raw = detail.sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
            lyricSlides = blocksToStudioSlides(parseLyricsToBlocks(raw), 3)
          }
          const created: PresentationDeck = {
            id: crypto.randomUUID(),
            title: song.title,
            contentCategory: 'worship_lyrics',
            aspectRatio: '16:9',
            width: 1920,
            height: 1080,
            unit: 'px',
            songId: song.id,
            headerFooter: {},
            slides: [titleSlide, ...lyricSlides],
            updatedAt: new Date().toISOString(),
          }
          setDeck(created)
          await persistDeck(created, user?.id)
          setSearchParams({ deck: created.id }, { replace: true })
          return
        }
      }

      if (templateIdParam) {
        const allTemplates = await listTemplatesUnified()
        const tpl = allTemplates.find((t) => t.id === templateIdParam)
        if (tpl) {
          const payload = (tpl.payload || {}) as {
            aspectRatio?: PresentationDeck['aspectRatio']
            width?: number
            height?: number
            slides?: Array<{ label?: string; background?: { type?: 'solid' | 'gradient'; value?: string }; elements?: Array<{ content?: string; fontFamily?: string; fontSize?: number; color?: string }> }>
          }
          const builtSlides: StudioSlide[] = (payload.slides || []).map((s, idx) => {
            const firstEl = s.elements?.[0]
            const secondEl = s.elements?.[1]
            const slide = createDefaultSlide(
              s.label || `Slide ${idx + 1}`,
              firstEl?.content || (tpl.title as string),
              secondEl?.content || ''
            )
            if (s.background?.value) {
              slide.background = createDefaultBackground({
                type: s.background.type || 'gradient',
                value: s.background.value,
              })
            }
            if (firstEl && slide.layers[0]?.textStyle) {
              slide.layers[0].textStyle = createDefaultTextStyle({
                fontFamily: firstEl.fontFamily || 'Inter',
                fontSize: firstEl.fontSize || 64,
                color: firstEl.color || '#FFFFFF',
              })
            }
            return slide
          })
          // CRITICAL DUPLICATION RULE: Always creates a brand-new independent deck ID
          const copyDeck: PresentationDeck = {
            id: crypto.randomUUID(),
            title: `${tpl.title} (Copy)`,
            contentCategory: 'worship_lyrics',
            aspectRatio: payload.aspectRatio || '16:9',
            width: payload.width || 1920,
            height: payload.height || 1080,
            unit: 'px',
            headerFooter: {},
            slides: builtSlides.length > 0 ? builtSlides : [createDefaultSlide('Slide 1', tpl.title as string)],
            updatedAt: new Date().toISOString(),
          }
          setDeck(copyDeck)
          await persistDeck(copyDeck, user?.id)
          setSearchParams({ deck: copyDeck.id }, { replace: true })
          return
        }
      }

      const lastId = getActiveDeckId(user?.id)
      if (lastId) {
        const prev = await fetchDeckById(lastId, user?.id)
        if (prev && prev.slides.length > 0) setDeck(prev)
      }
    }

    void init()
  }, [searchParams, setSearchParams, user?.id])

  // Auto-save with debounce (persists locally in IndexedDB and queues/syncs with Cloud)
  useEffect(() => {
    setSaveStatus('Saving...')
    const timer = setTimeout(async () => {
      const res = await persistDeck(deck, user?.id)
      if (res.conflict) setSaveStatus('Sync Conflict')
      else setSaveStatus(res.syncedToCloud ? 'Synced to Cloud' : 'Saved Locally')
    }, 650)
    return () => clearTimeout(timer)
  }, [deck, user?.id])

  // Update Studio save indicator when background reconnect sync completes or detects conflict for this deck
  useEffect(() => {
    return appSyncCoordinator.subscribe((snap) => {
      const hasConflict = snap.items.some((i) => i.entityType === 'presentation' && i.recordId === deck.id && i.status === 'conflict')
      const hasPending = snap.items.some((i) => i.entityType === 'presentation' && i.recordId === deck.id && i.status !== 'conflict')
      if (hasConflict) setSaveStatus('Sync Conflict')
      else if (!hasPending && snap.lastSyncedAt) {
        setSaveStatus((cur) => (cur === 'Saved Locally' ? 'Synced to Cloud' : cur))
      }
    })
  }, [deck.id])

  // Supabase Realtime Collaboration (Presence + Cursors + Deck Sync)
  useEffect(() => {
    if (!supabase || !user || !deck.id) return
    const myColor = COLLAB_COLORS[user.id.charCodeAt(0) % COLLAB_COLORS.length]
    const myName = profile?.display_name || user.email?.split('@')[0] || 'Collaborator'

    const channel = supabase.channel(`studio:${deck.id}`, {
      config: { presence: { key: user.id } },
    })

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<{ name: string; color: string }>()
        const list = Object.entries(state).map(([uid, metas]) => ({
          userId: uid,
          name: metas[0]?.name || 'Member',
          color: metas[0]?.color || '#8B5CF6',
        }))
        setOnlineUsers(list)
      })
      .on('broadcast', { event: 'cursor' }, ({ payload }) => {
        if (!payload || payload.userId === user.id) return
        setRemoteCursors((prev) => [
          ...prev.filter((c) => c.userId !== payload.userId),
          payload as RemoteCursor,
        ])
      })
      .on('broadcast', { event: 'deck_update' }, ({ payload }) => {
        if (!payload || payload.senderId === user.id) return
        if (payload.deck) setDeck(payload.deck as PresentationDeck)
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.track({ name: myName, color: myColor })
        }
      })

    realtimeChannelRef.current = channel
    return () => {
      void supabase?.removeChannel(channel)
      realtimeChannelRef.current = null
    }
  }, [deck.id, user, profile?.display_name])

  const commitDeck = useCallback(
    (updater: (prev: PresentationDeck) => PresentationDeck, pushUndo = true) => {
      setDeck((prev) => {
        const next = updater(prev)
        if (pushUndo) {
          setUndoStack((u) => [...u.slice(-24), prev])
          setRedoStack([])
        }
        if (realtimeChannelRef.current && user) {
          void realtimeChannelRef.current.send({
            type: 'broadcast',
            event: 'deck_update',
            payload: { senderId: user.id, deck: next },
          })
        }
        return next
      })
    },
    [user]
  )

  const handleUndo = () => {
    const last = undoStack[undoStack.length - 1]
    if (!last) return
    setRedoStack((r) => [...r, deck])
    setUndoStack((u) => u.slice(0, -1))
    setDeck(last)
  }

  const handleRedo = () => {
    const next = redoStack[redoStack.length - 1]
    if (!next) return
    setUndoStack((u) => [...u, deck])
    setRedoStack((r) => r.slice(0, -1))
    setDeck(next)
  }

  const updateCurrentSlide = useCallback(
    (updater: (slide: StudioSlide) => StudioSlide) => {
      commitDeck((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) => (idx === activeSlideIdx ? updater(s) : s)),
      }))
    },
    [activeSlideIdx, commitDeck]
  )

  const updateLayer = useCallback(
    (layerId: string, patch: Partial<SlideLayer>) => {
      updateCurrentSlide((slide) => ({
        ...slide,
        layers: slide.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
      }))
    },
    [updateCurrentSlide]
  )

  // Slide Operations
  const addSlide = () => {
    const newSlide = createDefaultSlide(`Slide ${deck.slides.length + 1}`, 'New Worship Slide')
    commitDeck((prev) => ({ ...prev, slides: [...prev.slides, newSlide] }))
    setActiveSlideIdx(deck.slides.length)
  }

  const duplicateSlide = (idx: number) => {
    const src = deck.slides[idx]
    if (!src) return
    const clone: StudioSlide = {
      ...structuredClone(src),
      id: crypto.randomUUID(),
      label: `${src.label} (Copy)`,
      layers: src.layers.map((l) => ({ ...structuredClone(l), id: crypto.randomUUID() })),
    }
    commitDeck((prev) => {
      const next = [...prev.slides]
      next.splice(idx + 1, 0, clone)
      return { ...prev, slides: next }
    })
    setActiveSlideIdx(idx + 1)
  }

  const deleteSlide = (idx: number) => {
    if (deck.slides.length <= 1) return
    commitDeck((prev) => ({ ...prev, slides: prev.slides.filter((_, i) => i !== idx) }))
    setActiveSlideIdx((cur) => Math.max(0, Math.min(cur, deck.slides.length - 2)))
  }

  const handleSlideDrop = (targetIdx: number) => {
    if (dragSlideIdx === null || dragSlideIdx === targetIdx) return
    commitDeck((prev) => {
      const next = [...prev.slides]
      const [moved] = next.splice(dragSlideIdx, 1)
      next.splice(targetIdx, 0, moved)
      return { ...prev, slides: next }
    })
    setActiveSlideIdx(targetIdx)
    setDragSlideIdx(null)
  }

  // Layer Operations
  const addTextLayer = (presetContent = 'New Text Layer', fontSize = 52) => {
    const layer: SlideLayer = {
      id: crypto.randomUUID(),
      type: 'text',
      name: `Text ${currentSlide.layers.length + 1}`,
      zIndex: currentSlide.layers.length + 2,
      x: Math.round(deck.width * 0.15),
      y: Math.round(deck.height * 0.35),
      width: Math.round(deck.width * 0.7),
      height: 220,
      rotation: 0,
      locked: false,
      visible: true,
      content: presetContent,
      textStyle: createDefaultTextStyle({ fontSize }),
      animation: { type: 'fade-in', phase: 'entry', startMs: 0, durationMs: 450, delayMs: 0, easing: 'ease-out', order: 1 },
    }
    updateCurrentSlide((s) => ({ ...s, layers: [...s.layers, layer] }))
    setSelectedLayerId(layer.id)
    setRightTab('style')
  }

  const addShapeLayer = (shapeKind: 'rect' | 'circle') => {
    const layer: SlideLayer = {
      id: crypto.randomUUID(),
      type: 'shape',
      name: shapeKind === 'circle' ? 'Circle Overlay' : 'Glass Panel',
      zIndex: currentSlide.layers.length + 1,
      x: Math.round(deck.width * 0.12),
      y: Math.round(deck.height * 0.25),
      width: Math.round(deck.width * 0.76),
      height: Math.round(deck.height * 0.5),
      rotation: 0,
      locked: false,
      visible: true,
      content: shapeKind,
      mediaStyle: {
        opacity: 0.75,
        brightness: 100,
        contrast: 100,
        saturation: 100,
        blur: 0,
        blendMode: 'normal',
        maskShape: 'none',
        borderRadius: 28,
        fillColor: 'rgba(16, 16, 20, 0.55)',
        strokeColor: '#C4A5FF',
        strokeWidth: 2,
      },
      animation: { type: 'fade-in', phase: 'entry', startMs: 0, durationMs: 400, delayMs: 0, easing: 'ease-out', order: 1 },
    }
    updateCurrentSlide((s) => ({ ...s, layers: [...s.layers, layer] }))
    setSelectedLayerId(layer.id)
    setRightTab('style')
  }

  const handleUploadImageLayer = async (e: ChangeEvent<HTMLInputElement>, asLogo = false) => {
    const file = e.target.files?.[0]
    if (!file) return
    const opt = await optimizeImageForUpload(file, asLogo ? 800 : 1600, 0.86)
    const layer: SlideLayer = {
      id: crypto.randomUUID(),
      type: asLogo ? 'logo' : 'image',
      name: asLogo ? 'Church / Ministry Logo' : file.name.slice(0, 24),
      zIndex: currentSlide.layers.length + 2,
      x: asLogo ? 80 : Math.round(deck.width * 0.2),
      y: asLogo ? 60 : Math.round(deck.height * 0.2),
      width: asLogo ? 220 : Math.round(deck.width * 0.6),
      height: asLogo ? 220 : Math.round(deck.height * 0.6),
      rotation: 0,
      locked: false,
      visible: true,
      content: opt.dataUrl,
      mediaStyle: {
        opacity: 1,
        brightness: 100,
        contrast: 100,
        saturation: 100,
        blur: 0,
        blendMode: 'normal',
        maskShape: 'none',
        borderRadius: 24,
      },
      animation: { type: 'zoom-in', phase: 'entry', startMs: 0, durationMs: 450, delayMs: 0, easing: 'ease-out', order: 1 },
    }
    updateCurrentSlide((s) => ({ ...s, layers: [...s.layers, layer] }))
    setSelectedLayerId(layer.id)
    setRightTab('style')
  }

  const reorderLayerZ = (layerId: string, action: 'forward' | 'backward' | 'front' | 'back') => {
    updateCurrentSlide((slide) => {
      const sorted = [...slide.layers].sort((a, b) => a.zIndex - b.zIndex)
      const idx = sorted.findIndex((l) => l.id === layerId)
      if (idx === -1) return slide
      const [item] = sorted.splice(idx, 1)
      if (action === 'front') sorted.push(item)
      else if (action === 'back') sorted.unshift(item)
      else if (action === 'forward') sorted.splice(Math.min(sorted.length, idx + 1), 0, item)
      else sorted.splice(Math.max(0, idx - 1), 0, item)
      return {
        ...slide,
        layers: sorted.map((l, i) => ({ ...l, zIndex: i + 1 })),
      }
    })
  }

  const alignLayerPosition = (layer: SlideLayer, pos: string) => {
    const pad = 80
    let x = layer.x
    let y = layer.y
    if (pos.includes('left')) x = pad
    else if (pos.includes('right')) x = deck.width - layer.width - pad
    else x = Math.round((deck.width - layer.width) / 2)

    if (pos.includes('top')) y = pad
    else if (pos.includes('bottom')) y = deck.height - layer.height - pad
    else y = Math.round((deck.height - layer.height) / 2)

    updateLayer(layer.id, { x, y })
  }

  const handleLaunchRemote = async () => {
    await persistDeck(deck, user?.id)
    const code = Math.random().toString(36).slice(2, 8).toUpperCase()
    setRemoteCode(code)
    if (supabase && user) {
      await supabase.from('live_presentation_sessions').upsert({
        presentation_id: deck.id,
        host_user_id: user.id,
        remote_code: code,
        current_slide_index: activeSlideIdx,
        is_active: true,
      })
    }
    const url = `${getAppOrigin()}/remote/${code}?deck=${deck.id}`
    await navigator.clipboard?.writeText(url)
    setShareToast(`Remote pairing code ${code} copied!`)
    setTimeout(() => setShareToast(null), 4000)
  }

  const handleShareDeck = async () => {
    await persistDeck(deck, user?.id)
    if (supabase && user) {
      const { data } = await supabase
        .from('shared_links')
        .insert({
          resource_type: 'presentation',
          resource_id: deck.id,
          permission: 'view',
          created_by: user.id,
        })
        .select('token')
        .single()
      if (data?.token) {
        await navigator.clipboard?.writeText(`${getAppOrigin()}/share/${data.token}`)
        setShareToast('Permanent revocable share link copied!')
        setTimeout(() => setShareToast(null), 3500)
        return
      }
    }
    await navigator.clipboard?.writeText(`${getAppOrigin()}/studio?deck=${deck.id}`)
    setShareToast('Presentation link copied.')
    setTimeout(() => setShareToast(null), 3500)
  }

  const saveVersionSnapshot = () => {
    setVersions((prev) => [
      {
        id: crypto.randomUUID(),
        label: `Version ${prev.length + 1} (${deck.slides.length} slides)`,
        createdAt: new Date().toLocaleTimeString(),
        deck: structuredClone(deck),
      },
      ...prev,
    ])
    setShareToast('Version snapshot saved.')
    setTimeout(() => setShareToast(null), 2500)
  }

  return (
    <div className="space-y-3">
      {/* Top Studio Toolbar */}
      <div className="lc-card p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <input
            aria-label="Presentation title"
            value={deck.title}
            onChange={(e) => commitDeck((p) => ({ ...p, title: e.target.value }))}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 text-sm font-bold max-w-[210px]"
          />

          <button
            type="button"
            onClick={() => setWizardOpen(true)}
            className="inline-flex items-center gap-1 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-2.5 py-1.5 text-xs font-semibold"
            title="New presentation wizard (choose dimensions, content type, background)"
          >
            <Plus className="h-3.5 w-3.5" /> New
          </button>

          <button
            type="button"
            onClick={() => setDimsOpen(true)}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5 text-[11px] font-semibold text-[#C4A5FF] hover:border-[#8B5CF6]"
            title="Change presentation dimensions"
          >
            {deck.aspectRatio} ({deck.width}×{deck.height})
          </button>

          <button
            type="button"
            onClick={async () => {
              setRecentDecks(await listAllDecks(user?.id))
              setDecksDrawerOpen(true)
            }}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-2.5 py-1.5 text-xs font-medium hover:border-[#8B5CF6]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Decks
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Undo"
              className="p-1.5 rounded-lg border border-[var(--lc-border)] disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Redo"
              className="p-1.5 rounded-lg border border-[var(--lc-border)] disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="text-[11px] text-emerald-400 font-medium inline-flex items-center gap-1">
            <Save className="h-3 w-3" /> {saveStatus}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onlineUsers.length > 0 ? (
            <div className="inline-flex items-center gap-1 rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/15 px-2.5 py-1 text-[11px] text-[#C4A5FF]">
              <Users className="h-3.5 w-3.5" />
              <span>{onlineUsers.length} live</span>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-xs font-semibold"
          >
            <Music2 className="h-3.5 w-3.5 text-[#C4A5FF]" />
            Import Lyrics
          </button>

          <button
            type="button"
            onClick={() => setVersionsOpen(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-xs font-medium"
            title="Version history"
          >
            <History className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleLaunchRemote}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-xs font-medium"
            title="Open mobile remote control pairing"
          >
            <Smartphone className="h-3.5 w-3.5 text-[#C4A5FF]" />
            {remoteCode ? `Remote: ${remoteCode}` : 'Remote'}
          </button>

          <Link
            to={`/stage/${deck.id}`}
            target="_blank"
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-xs font-medium"
          >
            <Monitor className="h-3.5 w-3.5" />
            Stage
          </Link>

          <button
            type="button"
            onClick={handleShareDeck}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-xs font-medium"
          >
            <Share2 className="h-3.5 w-3.5" />
            Share
          </button>

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/50 bg-[#7041A5]/20 hover:bg-[#7041A5]/35 px-3 py-1.5 text-xs font-semibold text-[#C4A5FF]"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>

          <button
            type="button"
            onClick={async () => {
              await persistDeck(deck, user?.id)
              navigate(`/present/${deck.id}?slide=${activeSlideIdx}`)
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-3.5 py-1.5 text-xs font-semibold shadow"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Present
          </button>
        </div>
      </div>

      {shareToast ? (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-4 py-2 text-xs text-emerald-300">
          {shareToast}
        </div>
      ) : null}

      {/* Mobile Panel Switcher */}
      <div className="lg:hidden grid grid-cols-3 rounded-xl bg-[var(--lc-surface)] p-1 border border-[var(--lc-border)] text-xs">
        {(['slides', 'canvas', 'inspector'] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setMobilePanel(p)}
            className={`rounded-lg py-1.5 capitalize font-semibold ${
              mobilePanel === p ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
            }`}
          >
            {p}
          </button>
        ))}
      </div>

      {/* Main 3-Column Studio Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT SIDEBAR: Slides & Master Layouts */}
        <aside
          className={`lg:col-span-3 xl:col-span-2 lc-card p-3 space-y-3 max-h-[78vh] overflow-y-auto ${
            mobilePanel === 'slides' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#C4A5FF]">
              Slides ({deck.slides.length})
            </span>
            <button
              type="button"
              onClick={addSlide}
              className="inline-flex items-center gap-1 rounded-lg bg-[#7041A5] text-white px-2 py-1 text-[11px] font-semibold"
            >
              <Plus className="h-3 w-3" /> Add
            </button>
          </div>

          <div className="space-y-2">
            {deck.slides.map((slide, idx) => (
              <div
                key={slide.id}
                draggable
                onDragStart={() => setDragSlideIdx(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleSlideDrop(idx)}
                onClick={() => {
                  setActiveSlideIdx(idx)
                  setSelectedLayerId(null)
                }}
                className={`group rounded-xl border p-2 cursor-pointer transition space-y-1.5 ${
                  idx === activeSlideIdx
                    ? 'border-[#8B5CF6] bg-[#7041A5]/15'
                    : 'border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6]/50'
                }`}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold truncate">
                    <GripVertical className="h-3 w-3 opacity-50" />
                    {idx + 1}. {slide.label}
                  </span>
                  <div className="flex items-center gap-1 opacity-75 group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        duplicateSlide(idx)
                      }}
                      title="Duplicate slide"
                      className="p-0.5 hover:text-[#C4A5FF]"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        deleteSlide(idx)
                      }}
                      title="Delete slide"
                      className="p-0.5 hover:text-red-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div
                  className="h-14 rounded-lg border border-white/10 p-1.5 flex items-center justify-center text-center overflow-hidden"
                  style={{ background: slide.background.value }}
                >
                  <p className="text-[9px] text-white/90 line-clamp-2 leading-tight">
                    {slide.layers.find((l) => l.type === 'text')?.content || slide.label}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-[var(--lc-border)] space-y-1.5">
            <p className="text-[11px] font-bold text-[var(--lc-text-muted)]">Master Slide Layouts</p>
            <div className="grid grid-cols-1 gap-1.5">
              {MASTER_LAYOUTS.map((ml) => (
                <button
                  key={ml.name}
                  type="button"
                  onClick={() => {
                    const built = ml.build()
                    updateCurrentSlide((s) => ({
                      ...s,
                      background: built.background ?? s.background,
                      layers: built.layers ?? s.layers,
                    }))
                  }}
                  className="text-left rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-[11px] font-medium"
                >
                  Apply: {ml.name}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* CENTER CANVAS */}
        <section
          className={`lg:col-span-6 xl:col-span-7 min-w-0 space-y-3 ${
            mobilePanel === 'canvas' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Quick Layer Add & Responsive Zoom Controls */}
          <div className="lc-card p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => addTextLayer()}
                className="inline-flex items-center gap-1 rounded-lg bg-[#7041A5]/20 hover:bg-[#7041A5]/35 text-[#C4A5FF] px-2.5 py-1.5 font-semibold"
              >
                <Type className="h-3.5 w-3.5" /> Text
              </button>
              <label className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 cursor-pointer font-medium">
                <ImagePlus className="h-3.5 w-3.5" /> Image
                <input type="file" accept="image/*" onChange={(e) => handleUploadImageLayer(e, false)} className="hidden" />
              </label>
              <label className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 cursor-pointer font-medium">
                <Sparkles className="h-3.5 w-3.5" /> Logo
                <input type="file" accept="image/*" onChange={(e) => handleUploadImageLayer(e, true)} className="hidden" />
              </label>
              <button
                type="button"
                onClick={() => addShapeLayer('rect')}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 font-medium"
              >
                <Square className="h-3.5 w-3.5" /> Box
              </button>
              <button
                type="button"
                onClick={() => setBgOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 font-medium"
              >
                <Palette className="h-3.5 w-3.5" /> Background
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setZoomMode('manual')
                  setManualZoomPct(stepZoomPct(effectiveZoomPct, -10))
                }}
                aria-label="Zoom out"
                title="Zoom out"
                className="p-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] touch-manipulation"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <input
                type="range"
                aria-label="Canvas zoom percentage"
                min={MIN_ZOOM_PCT}
                max={MAX_ZOOM_PCT}
                value={effectiveZoomPct}
                onChange={(e) => {
                  setZoomMode('manual')
                  setManualZoomPct(clampZoomPct(Number(e.target.value)))
                }}
                className="w-20 sm:w-24 accent-[#7041A5]"
              />
              <button
                type="button"
                onClick={() => {
                  setZoomMode('manual')
                  setManualZoomPct(stepZoomPct(effectiveZoomPct, 10))
                }}
                aria-label="Zoom in"
                title="Zoom in"
                className="p-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] touch-manipulation"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <span className="font-mono text-[11px] font-semibold px-1.5 text-[#C4A5FF] min-w-[44px] text-center">
                {effectiveZoomPct}%
              </span>
              <button
                type="button"
                onClick={() => setZoomMode('fit')}
                className={`rounded-lg px-2 py-1 text-[11px] font-semibold border transition touch-manipulation ${
                  zoomMode === 'fit'
                    ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                    : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
                }`}
                title="Fit presentation canvas cleanly to viewport"
              >
                Fit
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoomMode('manual')
                  setManualZoomPct(100)
                }}
                className={`rounded-lg px-2 py-1 text-[11px] font-semibold border transition touch-manipulation ${
                  zoomMode === 'manual' && manualZoomPct === 100
                    ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                    : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
                }`}
                title="Reset zoom to 100% actual canvas dimensions"
              >
                100%
              </button>
            </div>
          </div>

          <div
            ref={canvasViewportRef}
            onWheel={(e) => {
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault()
                setZoomMode('manual')
                setManualZoomPct(stepZoomPct(effectiveZoomPct, e.deltaY < 0 ? 5 : -5))
              }
            }}
            onTouchStart={(e) => {
              if (e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX
                const dy = e.touches[0].clientY - e.touches[1].clientY
                pinchDistRef.current = Math.hypot(dx, dy)
              }
            }}
            onTouchMove={(e) => {
              if (e.touches.length === 2 && pinchDistRef.current) {
                const dx = e.touches[0].clientX - e.touches[1].clientX
                const dy = e.touches[0].clientY - e.touches[1].clientY
                const nextDist = Math.hypot(dx, dy)
                const diff = nextDist - pinchDistRef.current
                if (Math.abs(diff) > 8) {
                  setZoomMode('manual')
                  setManualZoomPct((prev) =>
                    clampZoomPct((zoomMode === 'fit' ? effectiveZoomPct : prev) + (diff > 0 ? 5 : -5))
                  )
                  pinchDistRef.current = nextDist
                }
              }
            }}
            onTouchEnd={() => {
              pinchDistRef.current = null
            }}
            className="rounded-2xl border border-[var(--lc-border)] bg-black/35 p-2 sm:p-4 overflow-auto h-[52vh] min-h-[320px] sm:h-[58vh] lg:h-[calc(100vh-250px)] w-full max-w-full"
          >
            <div className="min-w-full min-h-full flex items-center justify-center">
              {currentSlide ? (
                <SlideStageCanvas
                  deck={deck}
                  slide={currentSlide}
                  editable
                  selectedLayerId={selectedLayerId}
                  onSelectLayer={(id) => {
                    setSelectedLayerId(id)
                    if (id) setRightTab('style')
                  }}
                  onUpdateLayer={updateLayer}
                  onPointerMoveCanvas={(xPct, yPct) => {
                    if (!realtimeChannelRef.current || !user) return
                    const myColor = COLLAB_COLORS[user.id.charCodeAt(0) % COLLAB_COLORS.length]
                    const myName = profile?.display_name || user.email?.split('@')[0] || 'Collaborator'
                    void realtimeChannelRef.current.send({
                      type: 'broadcast',
                      event: 'cursor',
                      payload: { userId: user.id, name: myName, color: myColor, xPct, yPct, slideId: currentSlide.id },
                    })
                  }}
                  remoteCursors={remoteCursors}
                  timelinePlayTick={timelinePlayTick}
                  timelinePaused={timelinePaused}
                  scale={effectiveScale}
                />
              ) : null}
            </div>
          </div>

          {/* Slide Label + Speaker Notes */}
          {currentSlide ? (
            <div className="lc-card p-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input
                value={currentSlide.label}
                onChange={(e) => updateCurrentSlide((s) => ({ ...s, label: e.target.value }))}
                placeholder="Slide Label (e.g. Verse 1)"
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-semibold"
              />
              <input
                value={currentSlide.speakerNotes}
                onChange={(e) => updateCurrentSlide((s) => ({ ...s, speakerNotes: e.target.value }))}
                placeholder="Private presenter / worship leader notes..."
                className="sm:col-span-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
            </div>
          ) : null}
        </section>

        {/* RIGHT INSPECTOR: Layers, Style/Typography, Background, Timeline */}
        <aside
          className={`lg:col-span-3 lc-card p-3.5 space-y-4 max-h-[78vh] overflow-y-auto ${
            mobilePanel === 'inspector' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--lc-bg)] p-1 border border-[var(--lc-border)] text-[11px]">
            {[
              { id: 'style', label: 'Style' },
              { id: 'layers', label: 'Layers' },
              { id: 'background', label: 'Canvas' },
              { id: 'timeline', label: 'Timeline' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setRightTab(t.id as typeof rightTab)}
                className={`rounded-lg py-1.5 font-semibold ${
                  rightTab === t.id ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* TAB 1: STYLE & TYPOGRAPHY / MEDIA */}
          {rightTab === 'style' ? (
            selectedLayer ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#C4A5FF]">{selectedLayer.name}</span>
                  <button
                    type="button"
                    onClick={() => {
                      updateCurrentSlide((s) => ({
                        ...s,
                        layers: s.layers.filter((l) => l.id !== selectedLayer.id),
                      }))
                      setSelectedLayerId(null)
                    }}
                    className="text-red-400 hover:underline text-[11px]"
                  >
                    Delete Layer
                  </button>
                </div>

                {/* 9-Point Position Alignment Grid */}
                <div className="space-y-1">
                  <p className="font-semibold text-[11px] text-[var(--lc-text-muted)] flex items-center gap-1">
                    <LayoutGrid className="h-3 w-3" /> Quick Position Grid
                  </p>
                  <div className="grid grid-cols-3 gap-1 w-32">
                    {[
                      'top-left',
                      'top-center',
                      'top-right',
                      'center-left',
                      'center-center',
                      'center-right',
                      'bottom-left',
                      'bottom-center',
                      'bottom-right',
                    ].map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => alignLayerPosition(selectedLayer, pos)}
                        title={`Align ${pos}`}
                        className="h-7 rounded border border-[var(--lc-border)] hover:bg-[#7041A5]/30 text-[10px]"
                      >
                        •
                      </button>
                    ))}
                  </div>
                </div>

                {(selectedLayer.type === 'text' || selectedLayer.type === 'metadata_tag') && selectedLayer.textStyle ? (
                  <div className="space-y-3 pt-2 border-t border-[var(--lc-border)]">
                    <textarea
                      rows={4}
                      value={selectedLayer.content}
                      onChange={(e) => updateLayer(selectedLayer.id, { content: e.target.value })}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 text-sm"
                    />

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setFontsOpen(true)}
                        className="flex-1 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-3 py-2 text-left font-semibold text-[#C4A5FF] truncate"
                      >
                        Font: {selectedLayer.textStyle.fontFamily}
                      </button>
                      <input
                        type="color"
                        value={selectedLayer.textStyle.color}
                        onChange={(e) =>
                          updateLayer(selectedLayer.id, {
                            textStyle: { ...selectedLayer.textStyle!, color: e.target.value },
                          })
                        }
                        title="Text color"
                        className="h-9 w-10 rounded-lg bg-transparent cursor-pointer"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        {
                          active: selectedLayer.textStyle.bold,
                          icon: Bold,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, bold: !selectedLayer.textStyle!.bold },
                            }),
                        },
                        {
                          active: selectedLayer.textStyle.italic,
                          icon: Italic,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, italic: !selectedLayer.textStyle!.italic },
                            }),
                        },
                        {
                          active: selectedLayer.textStyle.underline,
                          icon: Underline,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, underline: !selectedLayer.textStyle!.underline },
                            }),
                        },
                        {
                          active: selectedLayer.textStyle.textAlign === 'left',
                          icon: AlignLeft,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, textAlign: 'left' },
                            }),
                        },
                        {
                          active: selectedLayer.textStyle.textAlign === 'center',
                          icon: AlignCenter,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, textAlign: 'center' },
                            }),
                        },
                        {
                          active: selectedLayer.textStyle.textAlign === 'right',
                          icon: AlignRight,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, textAlign: 'right' },
                            }),
                        },
                      ].map((btn, i) => {
                        const Icon = btn.icon
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={btn.onClick}
                            className={`p-2 rounded-lg border ${
                              btn.active ? 'bg-[#7041A5] border-[#7041A5] text-white' : 'border-[var(--lc-border)]'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                          </button>
                        )
                      })}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span>Size ({selectedLayer.textStyle.fontSize}px)</span>
                        <input
                          type="range"
                          min={16}
                          max={160}
                          value={selectedLayer.textStyle.fontSize}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, fontSize: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span>Line Space ({selectedLayer.textStyle.lineHeight})</span>
                        <input
                          type="range"
                          min={1}
                          max={2.4}
                          step={0.05}
                          value={selectedLayer.textStyle.lineHeight}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, lineHeight: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span>Letter Space ({selectedLayer.textStyle.letterSpacing}px)</span>
                        <input
                          type="range"
                          min={-2}
                          max={16}
                          value={selectedLayer.textStyle.letterSpacing}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, letterSpacing: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span>Outline ({selectedLayer.textStyle.outlineWidth}px)</span>
                        <input
                          type="range"
                          min={0}
                          max={10}
                          value={selectedLayer.textStyle.outlineWidth}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, outlineWidth: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span>Rotation ({selectedLayer.rotation}°)</span>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          value={selectedLayer.rotation}
                          onChange={(e) => updateLayer(selectedLayer.id, { rotation: Number(e.target.value) })}
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span>Opacity ({Math.round(selectedLayer.textStyle.opacity * 100)}%)</span>
                        <input
                          type="range"
                          min={10}
                          max={100}
                          value={Math.round(selectedLayer.textStyle.opacity * 100)}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, opacity: Number(e.target.value) / 100 },
                            })
                          }
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <label className="space-y-1">
                        <span>Shadow Blur ({selectedLayer.textStyle.shadowBlur}px)</span>
                        <input
                          type="range"
                          min={0}
                          max={32}
                          value={selectedLayer.textStyle.shadowBlur}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, shadowBlur: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span>Padding ({selectedLayer.textStyle.padding}px)</span>
                        <input
                          type="range"
                          min={0}
                          max={64}
                          value={selectedLayer.textStyle.padding}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, padding: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px]">Text Box Fill</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={
                            selectedLayer.textStyle.backgroundColor === 'transparent'
                              ? '#191920'
                              : selectedLayer.textStyle.backgroundColor
                          }
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, backgroundColor: e.target.value },
                            })
                          }
                        />
                        {selectedLayer.textStyle.backgroundColor !== 'transparent' ? (
                          <button
                            type="button"
                            onClick={() =>
                              updateLayer(selectedLayer.id, {
                                textStyle: { ...selectedLayer.textStyle!, backgroundColor: 'transparent' },
                              })
                            }
                            className="text-[10px] underline"
                          >
                            Clear
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedLayer.textStyle.glowEnabled}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, glowEnabled: e.target.checked },
                            })
                          }
                          className="accent-[#7041A5]"
                        />
                        <span>Text Glow</span>
                      </label>
                      <input
                        type="color"
                        value={selectedLayer.textStyle.glowColor}
                        onChange={(e) =>
                          updateLayer(selectedLayer.id, {
                            textStyle: { ...selectedLayer.textStyle!, glowColor: e.target.value },
                          })
                        }
                        title="Glow color"
                      />
                    </div>
                  </div>
                ) : selectedLayer.mediaStyle ? (
                  <div className="space-y-2.5 pt-2 border-t border-[var(--lc-border)]">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span>Blend Mode</span>
                        <select
                          value={selectedLayer.mediaStyle.blendMode}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              mediaStyle: { ...selectedLayer.mediaStyle!, blendMode: e.target.value as BlendModeType },
                            })
                          }
                          className="w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1.5"
                        >
                          <option value="normal">Normal</option>
                          <option value="multiply">Multiply</option>
                          <option value="screen">Screen</option>
                          <option value="overlay">Overlay</option>
                          <option value="soft-light">Soft Light</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span>Image Mask</span>
                        <select
                          value={selectedLayer.mediaStyle.maskShape}
                          onChange={(e) =>
                            updateLayer(selectedLayer.id, {
                              mediaStyle: { ...selectedLayer.mediaStyle!, maskShape: e.target.value as MaskShapeType },
                            })
                          }
                          className="w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1.5"
                        >
                          <option value="none">None</option>
                          <option value="rounded">Rounded</option>
                          <option value="circle">Circle</option>
                          <option value="arch">Sanctuary Arch</option>
                        </select>
                      </label>
                    </div>
                    <label className="flex items-center justify-between gap-2">
                      <span>Opacity ({Math.round(selectedLayer.mediaStyle.opacity * 100)}%)</span>
                      <input
                        type="range"
                        min={5}
                        max={100}
                        value={Math.round(selectedLayer.mediaStyle.opacity * 100)}
                        onChange={(e) =>
                          updateLayer(selectedLayer.id, {
                            mediaStyle: { ...selectedLayer.mediaStyle!, opacity: Number(e.target.value) / 100 },
                          })
                        }
                        className="w-32 accent-[#7041A5]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>Brightness ({selectedLayer.mediaStyle.brightness}%)</span>
                      <input
                        type="range"
                        min={30}
                        max={170}
                        value={selectedLayer.mediaStyle.brightness}
                        onChange={(e) =>
                          updateLayer(selectedLayer.id, {
                            mediaStyle: { ...selectedLayer.mediaStyle!, brightness: Number(e.target.value) },
                          })
                        }
                        className="w-32 accent-[#7041A5]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>Blur ({selectedLayer.mediaStyle.blur}px)</span>
                      <input
                        type="range"
                        min={0}
                        max={24}
                        value={selectedLayer.mediaStyle.blur}
                        onChange={(e) =>
                          updateLayer(selectedLayer.id, {
                            mediaStyle: { ...selectedLayer.mediaStyle!, blur: Number(e.target.value) },
                          })
                        }
                        className="w-32 accent-[#7041A5]"
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-[var(--lc-text-muted)] space-y-2">
                <p>Click any text, image, or shape layer on the canvas to customize typography, effects, masks, and alignment.</p>
                <button
                  type="button"
                  onClick={() => addTextLayer()}
                  className="rounded-xl bg-[#7041A5] text-white px-3.5 py-2 font-semibold"
                >
                  + Add Text Layer
                </button>
              </div>
            )
          ) : null}

          {/* TAB 2: ADVANCED LAYER PANEL */}
          {rightTab === 'layers' && currentSlide ? (
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between pb-1">
                <span className="font-bold flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5 text-[#C4A5FF]" />
                  Slide Layers ({currentSlide.layers.length})
                </span>
              </div>
              {[...currentSlide.layers]
                .sort((a, b) => b.zIndex - a.zIndex)
                .map((layer) => (
                  <div
                    key={layer.id}
                    onClick={() => setSelectedLayerId(layer.id)}
                    className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 cursor-pointer ${
                      selectedLayerId === layer.id
                        ? 'border-[#8B5CF6] bg-[#7041A5]/15'
                        : 'border-[var(--lc-border)] bg-[var(--lc-bg)]'
                    }`}
                  >
                    <input
                      value={layer.name}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateLayer(layer.id, { name: e.target.value })}
                      className="bg-transparent font-medium text-xs min-w-0 flex-1 focus:outline-none"
                    />
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          reorderLayerZ(layer.id, 'front')
                        }}
                        title="Bring to front"
                        className="p-1 hover:text-[#C4A5FF] text-[10px] font-bold"
                      >
                        Top
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          reorderLayerZ(layer.id, 'forward')
                        }}
                        title="Bring forward"
                        className="p-1 hover:text-[#C4A5FF]"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          reorderLayerZ(layer.id, 'backward')
                        }}
                        title="Send backward"
                        className="p-1 hover:text-[#C4A5FF]"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          const clone: SlideLayer = {
                            ...structuredClone(layer),
                            id: crypto.randomUUID(),
                            name: `${layer.name} (Copy)`,
                            x: layer.x + 40,
                            y: layer.y + 40,
                            zIndex: currentSlide.layers.length + 2,
                          }
                          updateCurrentSlide((s) => ({ ...s, layers: [...s.layers, clone] }))
                        }}
                        title="Duplicate layer"
                        className="p-1 hover:text-[#C4A5FF]"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          updateCurrentSlide((s) => ({
                            ...s,
                            layers: s.layers.filter((l) => l.id !== layer.id),
                          }))
                          if (selectedLayerId === layer.id) setSelectedLayerId(null)
                        }}
                        title="Delete layer"
                        className="p-1 text-red-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          updateLayer(layer.id, { visible: !layer.visible })
                        }}
                        title="Toggle visibility"
                        className="p-1"
                      >
                        {layer.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3 opacity-50" />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          updateLayer(layer.id, { locked: !layer.locked })
                        }}
                        title="Toggle lock"
                        className="p-1"
                      >
                        {layer.locked ? <Lock className="h-3 w-3 text-amber-400" /> : <Unlock className="h-3 w-3 opacity-60" />}
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          ) : null}

          {/* TAB 3: CANVAS / HEADER & FOOTER METADATA */}
          {rightTab === 'background' ? (
            <div className="space-y-4 text-xs">
              <button
                type="button"
                onClick={() => setBgOpen(true)}
                className="w-full rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold"
              >
                Open Background Generator
              </button>

              <div className="space-y-2 pt-2 border-t border-[var(--lc-border)]">
                <p className="font-bold text-[#C4A5FF]">Church & Location Header / Footer</p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(deck.headerFooter.showHeader)}
                    onChange={(e) =>
                      commitDeck((p) => ({ ...p, headerFooter: { ...p.headerFooter, showHeader: e.target.checked } }))
                    }
                    className="accent-[#7041A5]"
                  />
                  <span>Show Header (Church / Event)</span>
                </label>
                <input
                  value={deck.headerFooter.churchName || ''}
                  onChange={(e) =>
                    commitDeck((p) => ({ ...p, headerFooter: { ...p.headerFooter, churchName: e.target.value } }))
                  }
                  placeholder="Church / Ministry Name"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5"
                />
                <input
                  value={deck.headerFooter.eventName || ''}
                  onChange={(e) =>
                    commitDeck((p) => ({ ...p, headerFooter: { ...p.headerFooter, eventName: e.target.value } }))
                  }
                  placeholder="Event / Service Name"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5"
                />
                <label className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    checked={Boolean(deck.headerFooter.showFooter)}
                    onChange={(e) =>
                      commitDeck((p) => ({ ...p, headerFooter: { ...p.headerFooter, showFooter: e.target.checked } }))
                    }
                    className="accent-[#7041A5]"
                  />
                  <span>Show Footer (Location / Date)</span>
                </label>
                <input
                  value={deck.headerFooter.locationText || ''}
                  onChange={(e) =>
                    commitDeck((p) => ({ ...p, headerFooter: { ...p.headerFooter, locationText: e.target.value } }))
                  }
                  placeholder="Location / Campus"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5"
                />
                <input
                  value={deck.headerFooter.dateText || ''}
                  onChange={(e) =>
                    commitDeck((p) => ({ ...p, headerFooter: { ...p.headerFooter, dateText: e.target.value } }))
                  }
                  placeholder="Date"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5"
                />
              </div>
            </div>
          ) : null}

          {/* TAB 4: TRANSITIONS & ANIMATION TIMELINE */}
          {rightTab === 'timeline' && currentSlide ? (
            <div className="space-y-4 text-xs">
              <div className="space-y-2">
                <p className="font-bold text-[#C4A5FF]">Slide Transition</p>
                <select
                  value={currentSlide.transition.type}
                  onChange={(e) =>
                    updateCurrentSlide((s) => ({
                      ...s,
                      transition: { ...s.transition, type: e.target.value as SlideTransitionType },
                    }))
                  }
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                >
                  {['none', 'fade', 'crossfade', 'dissolve', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'zoom-in', 'zoom-out', 'wipe', 'blur'].map(
                    (tr) => (
                      <option key={tr} value={tr}>
                        {tr}
                      </option>
                    )
                  )}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    commitDeck((p) => ({
                      ...p,
                      slides: p.slides.map((s) => ({ ...s, transition: { ...currentSlide.transition } })),
                    }))
                  }
                  className="w-full rounded-xl border border-[var(--lc-border)] py-1.5 hover:border-[#8B5CF6]"
                >
                  Apply Transition to All Slides
                </button>
              </div>

              <div className="pt-2 border-t border-[var(--lc-border)] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#C4A5FF]">Animation Timeline</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setTimelinePaused(false)
                        setTimelinePlayTick((t) => t + 1)
                      }}
                      className="rounded-lg bg-[#7041A5] text-white px-2.5 py-1 inline-flex items-center gap-1"
                    >
                      <Play className="h-3 w-3" /> Play
                    </button>
                    <button
                      type="button"
                      onClick={() => setTimelinePaused((p) => !p)}
                      className="rounded-lg border border-[var(--lc-border)] p-1"
                      title="Pause / Resume"
                    >
                      <Pause className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTimelinePaused(false)
                        setTimelinePlayTick(0)
                      }}
                      className="rounded-lg border border-[var(--lc-border)] p-1"
                      title="Reset"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {currentSlide.layers.map((layer) => (
                  <div key={layer.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold truncate">{layer.name}</span>
                      <select
                        value={layer.animation.type}
                        onChange={(e) =>
                          updateLayer(layer.id, {
                            animation: { ...layer.animation, type: e.target.value as LayerAnimationType },
                          })
                        }
                        className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-0.5 text-[11px]"
                      >
                        {['none', 'fade-in', 'slide-up', 'slide-left', 'zoom-in', 'rotate-in', 'blur-reveal', 'typewriter', 'word-by-word', 'line-by-line'].map(
                          (at) => (
                            <option key={at} value={at}>
                              {at}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <label>
                        Start ({layer.animation.startMs}ms)
                        <input
                          type="range"
                          min={0}
                          max={2000}
                          step={50}
                          value={layer.animation.startMs}
                          onChange={(e) =>
                            updateLayer(layer.id, {
                              animation: { ...layer.animation, startMs: Number(e.target.value), delayMs: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                      <label>
                        Duration ({layer.animation.durationMs}ms)
                        <input
                          type="range"
                          min={150}
                          max={2000}
                          step={50}
                          value={layer.animation.durationMs}
                          onChange={(e) =>
                            updateLayer(layer.id, {
                              animation: { ...layer.animation, durationMs: Number(e.target.value) },
                            })
                          }
                          className="w-full accent-[#7041A5]"
                        />
                      </label>
                    </div>
                    {/* Visual Timeline Track Bar */}
                    <div className="h-2 rounded-full bg-white/10 relative overflow-hidden">
                      <div
                        className="absolute top-0 bottom-0 rounded-full bg-gradient-to-r from-[#7041A5] to-[#C4A5FF]"
                        style={{
                          left: `${Math.min(85, (layer.animation.startMs / 2500) * 100)}%`,
                          width: `${Math.max(10, Math.min(80, (layer.animation.durationMs / 2500) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </aside>
      </div>

      {/* Studio Modals */}
      {wizardOpen ? (
        <NewPresentationWizardModal
          onCreateDeck={(newDeck) => {
            setDeck(newDeck)
            setActiveSlideIdx(0)
            setSelectedLayerId(null)
          }}
          onClose={() => setWizardOpen(false)}
        />
      ) : null}

      {exportOpen && currentSlide ? (
        <ExportModal deck={deck} currentSlide={currentSlide} onClose={() => setExportOpen(false)} />
      ) : null}

      {fontsOpen && selectedLayer?.textStyle ? (
        <WorldFontsModal
          sampleText={selectedLayer.content}
          onSelectFont={(family, applyAll) => {
            if (applyAll) {
              commitDeck((prev) => ({
                ...prev,
                slides: prev.slides.map((s) => ({
                  ...s,
                  layers: s.layers.map((l) =>
                    l.textStyle ? { ...l, textStyle: { ...l.textStyle, fontFamily: family } } : l
                  ),
                })),
              }))
            } else {
              updateLayer(selectedLayer.id, {
                textStyle: { ...selectedLayer.textStyle!, fontFamily: family },
              })
            }
          }}
          onClose={() => setFontsOpen(false)}
        />
      ) : null}

      {importOpen ? (
        <LyricImportModal
          onImportSlides={(newSlides) => {
            commitDeck((prev) => ({ ...prev, slides: [...prev.slides, ...newSlides] }))
          }}
          onClose={() => setImportOpen(false)}
        />
      ) : null}

      {bgOpen && currentSlide ? (
        <BackgroundGeneratorModal
          currentBg={currentSlide.background}
          onApplyBackground={(bg, applyAll) => {
            if (applyAll) {
              commitDeck((p) => ({
                ...p,
                slides: p.slides.map((s) => ({ ...s, background: { ...bg } })),
              }))
            } else {
              updateCurrentSlide((s) => ({ ...s, background: bg }))
            }
          }}
          onClose={() => setBgOpen(false)}
        />
      ) : null}

      {dimsOpen ? (
        <DimensionsModal
          deck={deck}
          onApply={(aspectRatio, width, height, unit) =>
            commitDeck((p) => ({ ...p, aspectRatio, width, height, unit }))
          }
          onClose={() => setDimsOpen(false)}
        />
      ) : null}

      {/* Saved Decks Switcher */}
      {decksDrawerOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Your Presentations</h2>
              <button type="button" onClick={() => setDecksDrawerOpen(false)} className="text-xs underline">
                Close
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                const fresh: PresentationDeck = {
                  id: crypto.randomUUID(),
                  title: 'New Worship Presentation',
                  contentCategory: 'worship_lyrics',
                  aspectRatio: '16:9',
                  width: 1920,
                  height: 1080,
                  unit: 'px',
                  headerFooter: {},
                  slides: [createDefaultSlide('Slide 1', 'Praise the Lord!')],
                  updatedAt: new Date().toISOString(),
                }
                setDeck(fresh)
                setActiveSlideIdx(0)
                setDecksDrawerOpen(false)
              }}
              className="w-full rounded-xl bg-[#7041A5] text-white py-2 text-xs font-semibold"
            >
              + Create Blank Presentation
            </button>
            <div className="max-h-72 overflow-y-auto space-y-2">
              {recentDecks.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setDeck(d)
                    setActiveSlideIdx(0)
                    setDecksDrawerOpen(false)
                  }}
                  className="w-full text-left rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] p-3 text-xs flex justify-between"
                >
                  <span className="font-semibold">{d.title}</span>
                  <span className="text-[var(--lc-text-muted)]">{d.slides.length} slides</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* Version History Modal */}
      {versionsOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Version History</h2>
              <button type="button" onClick={() => setVersionsOpen(false)} className="text-xs underline">
                Close
              </button>
            </div>
            <button
              type="button"
              onClick={saveVersionSnapshot}
              className="w-full rounded-xl bg-[#7041A5] text-white py-2 text-xs font-semibold"
            >
              Save Current Version Snapshot
            </button>
            <div className="max-h-64 overflow-y-auto space-y-2 text-xs">
              {versions.length === 0 ? (
                <p className="text-center text-[var(--lc-text-muted)] py-4">No manual snapshots saved yet.</p>
              ) : (
                versions.map((v) => (
                  <div key={v.id} className="rounded-xl border border-[var(--lc-border)] p-3 flex items-center justify-between">
                    <div>
                      <p className="font-semibold">{v.label}</p>
                      <p className="text-[10px] text-[var(--lc-text-muted)]">{v.createdAt}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDeck(v.deck)
                        setVersionsOpen(false)
                      }}
                      className="rounded-lg bg-[#7041A5]/25 text-[#C4A5FF] px-3 py-1 font-semibold"
                    >
                      Restore
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
