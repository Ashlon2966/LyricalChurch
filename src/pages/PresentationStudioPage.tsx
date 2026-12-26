import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bold,
  CheckCircle2,
  Clock3,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  GripVertical,
  History,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  Loader2,
  Lock,
  Maximize2,
  Monitor,
  Music2,
  Palette,
  Pause,
  Pencil,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Search,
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
import { ShareResourceModal } from '../components/community/ShareResourceModal'
import { ImageCropperModal } from '../components/media/ImageCropperModal'
import {
  BackgroundGeneratorModal,
  DimensionsModal,
  ExportModal,
  LyricImportModal,
  NewPresentationWizardModal,
  WorldFontsModal,
} from '../components/studio/StudioModals'
import { StudioTemplateGalleryModal } from '../components/studio/TemplatePreviewModal'
import { TemplateEditorModal } from '../components/studio/TemplateEditorModal'
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
import { useAuth } from '../contexts/AuthContext'
import { GuardedLink, useRegisterNavigationGuard } from '../contexts/NavigationGuardContext'
import { getShareOrigin } from '../lib/appOrigin'
import {
  canSubmitPresentationForReview,
  canToggleGlobalVisibility,
  canWithdrawPresentation,
  filterAndSortDeckSummaries,
  getPresentationPublicationStatus,
  isPresentationContentLocked,
  validateDeckRename,
  type DeckSortMode,
  type PresentationProjectSummary,
} from '../lib/deckManager'
import { ensureGoogleFontLoaded, hydrateSavedCustomFonts } from '../lib/fonts'
import { optimizeImageForUpload } from '../lib/imageOptimizer'
import { blocksToStudioSlides, parseLyricsToBlocks } from '../lib/lyricSplitter'
import { expandSongSectionsByArrangement } from '../lib/songArrangement'
import {
  DEFAULT_STUDIO_BACKDROP,
  resolveEffectiveStudioBackdrop,
  type StudioBackdropConfig,
} from '../lib/studioBackdrop'
import {
  fetchStudioGlobalBackdrop,
  loadPersonalStudioBackdrop,
  savePersonalStudioBackdrop,
  saveStudioGlobalBackdrop,
} from '../services/platformConfigService'
import { applyTemplateToDeck, deckHasMeaningfulContent } from '../lib/templateLibrary'
import {
  applyStudioEdit,
  beginStudioHydration,
  clampSlideAndSelection,
  createBlankDeck,
  createBlankSlide,
  createInitialStudioSession,
  discardStudioChanges,
  finishStudioHydration,
  markStudioSaved,
  pushStudioUndoCheckpoint,
  redoStudioEdit,
  removeLayerFromSlide,
  resolveStudioKeyAction,
  serializeDeckForDirtyCheck,
  undoStudioEdit,
  type StudioSessionState,
} from '../lib/studioLifecycle'
import { clampZoomPct, computeFitScale, MAX_ZOOM_PCT, MIN_ZOOM_PCT, stepZoomPct } from '../lib/studioZoom'
import { supabase } from '../lib/supabase'
import {
  buildMobileRemoteUrl,
  createPresentationCollabInvitation,
  endLiveRemoteSession,
  leaveCollaborationPresence,
  startLiveRemoteSession,
  upsertCollaborationPresence,
} from '../services/collaborationService'
import {
  deleteUserTemplateUnified,
  getSeedOverrideTargetId,
  getSongDetailUnified,
  listTemplatesUnified,
  saveUserTemplateUnified,
} from '../services/songStore'
import { getTemplatePermissions } from '../lib/templateDuplicates'
import {
  deleteDeckExplicit,
  duplicateDeckExplicit,
  fetchDeckById,
  fetchPresentationReviewHistory,
  getActiveDeckId,
  listDeckProjectsUnified,
  loadLocalDeckSnapshotsResult,
  renameDeckExplicit,
  saveDeckExplicit,
  saveLocalDeckSnapshotResult,
  setActiveDeckId,
  submitPresentationForReview,
  withdrawPresentationPublication,
  type LocalStudioVersionSnapshot,
} from '../services/studioStore'
import type { PresentationReviewHistoryItem, Template } from '../types/database'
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
  const { user, profile, isSuperAdmin, isPlatformAdmin, isPlatformOwner, isSuspended } = useAuth()
  const canGlobalEditTemplates = isSuperAdmin || isPlatformOwner
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const userId = user?.id ?? null

  const [session, setSession] = useState<StudioSessionState>(() =>
    createInitialStudioSession(createBlankDeck(), true)
  )
  const {
    deck,
    hydrating,
    isDirty,
    activeSlideIdx,
    selectedLayerId,
    undoStack,
    redoStack,
  } = session

  const hydrationEpochRef = useRef(0)
  const skipUrlHydrateDeckIdRef = useRef<string | null>(null)
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const setActiveSlideIdx = useCallback((nextIdxOrUpdater: number | ((cur: number) => number)) => {
    setSession((prev) => {
      const nextIdx =
        typeof nextIdxOrUpdater === 'function' ? nextIdxOrUpdater(prev.activeSlideIdx) : nextIdxOrUpdater
      const clamped = clampSlideAndSelection(prev.deck, nextIdx, null)
      return {
        ...prev,
        activeSlideIdx: clamped.activeSlideIdx,
        selectedLayerId: clamped.selectedLayerId,
      }
    })
  }, [])

  const setSelectedLayerId = useCallback((id: string | null) => {
    setSession((prev) => ({ ...prev, selectedLayerId: id }))
  }, [])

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
  const [saveStatus, setSaveStatus] = useState<'Ready (Unsaved Blank)' | 'Saved' | 'Saving...' | 'Version Conflict' | 'Save Failed'>('Ready (Unsaved Blank)')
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
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false)
  const [studioTemplates, setStudioTemplates] = useState<Template[]>([])
  const [editStudioTemplate, setEditStudioTemplate] = useState<Template | null>(null)
  const [visibilityModalOpen, setVisibilityModalOpen] = useState(false)
  const [projects, setProjects] = useState<PresentationProjectSummary[]>([])
  const [projectsLoading, setProjectsLoading] = useState(false)
  const [projectError, setProjectError] = useState<string | null>(null)
  const [deckSearch, setDeckSearch] = useState('')
  const [deckSort, setDeckSort] = useState<DeckSortMode>('updated_desc')
  const [renameTarget, setRenameTarget] = useState<PresentationDeck | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [deleteDeckTarget, setDeleteDeckTarget] = useState<PresentationDeck | null>(null)
  const [projectBusy, setProjectBusy] = useState(false)
  const [versions, setVersions] = useState<LocalStudioVersionSnapshot[]>([])
  const [snapshotError, setSnapshotError] = useState<string | null>(null)
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)
  const [pendingSwitchConfirm, setPendingSwitchConfirm] = useState<{
    title: string
    description: string
    onProceed: () => Promise<void> | void
  } | null>(null)

  // Timeline Preview State
  const [timelinePlayTick, setTimelinePlayTick] = useState(0)
  const [timelinePaused, setTimelinePaused] = useState(false)

  // Realtime Collaboration State
  const [onlineUsers, setOnlineUsers] = useState<Array<{ userId: string; name: string; color: string }>>([])
  const [remoteCursors, setRemoteCursors] = useState<RemoteCursor[]>([])
  const [remoteCode, setRemoteCode] = useState<string | null>(null)
  const [remoteModalOpen, setRemoteModalOpen] = useState(false)
  const [remoteBusy, setRemoteBusy] = useState(false)
  const [collabModalOpen, setCollabModalOpen] = useState(false)
  const [collabInviteEmail, setCollabInviteEmail] = useState('')
  const [collabInviteRole, setCollabInviteRole] = useState<'edit' | 'view'>('edit')
  const [collabInviteLink, setCollabInviteLink] = useState<string | null>(null)
  const [collabNotice, setCollabNotice] = useState<string | null>(null)
  const [collabBusy, setCollabBusy] = useState(false)
  const [shareToast, setShareToast] = useState<string | null>(null)
  const [cropPendingImage, setCropPendingImage] = useState<{ file: File; asLogo: boolean } | null>(null)
  const [shareModalOpen, setShareModalOpen] = useState(false)
  const realtimeChannelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null)
  const onlineUsersCountRef = useRef(0)
  const suppressNextCollabBroadcastRef = useRef(false)
  const hasSubscribedCollabOnceRef = useRef(false)
  const collabBroadcastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [globalBackdrop, setGlobalBackdrop] = useState<StudioBackdropConfig>(DEFAULT_STUDIO_BACKDROP)
  const [personalBackdrop, setPersonalBackdrop] = useState<StudioBackdropConfig | null>(null)
  const [backdropBusy, setBackdropBusy] = useState(false)
  const effectiveBackdrop = resolveEffectiveStudioBackdrop(personalBackdrop, globalBackdrop)
  const myCollabIdentityRef = useRef<{ name: string; color: string }>({
    name: 'Collaborator',
    color: COLLAB_COLORS[0],
  })
  const lastCursorSentRef = useRef<{ at: number; xPct: number; yPct: number }>({
    at: 0,
    xPct: -1,
    yPct: -1,
  })

  const currentSlide = deck.slides[activeSlideIdx] ?? deck.slides[0]
  const selectedLayer = currentSlide?.layers.find((l) => l.id === selectedLayerId) ?? null

  const { id: routeDeckId } = useParams<{ id?: string }>()
  const [pubActionBusy, setPubActionBusy] = useState(false)
  const [reviewHistory, setReviewHistory] = useState<PresentationReviewHistoryItem[]>([])

  // Hydrate deck from URL (/studio/:id, ?deck=..., ?song=..., ?template=..., ?blank=1) or last active saved draft without writing on mount
  useEffect(() => {
    const deckIdParam = routeDeckId || searchParams.get('deck')
    const songIdParam = searchParams.get('song')
    const songVersionParam = searchParams.get('version')
    const templateIdParam = searchParams.get('template')
    const blankParam = searchParams.get('blank')

    if (deckIdParam && skipUrlHydrateDeckIdRef.current === deckIdParam) {
      skipUrlHydrateDeckIdRef.current = null
      return
    }

    hydrationEpochRef.current += 1
    const targetEpoch = hydrationEpochRef.current
    setSaveError(null)
    setSession((prev) => beginStudioHydration(prev, userId))
    setVersions([])

    const completeWithDeck = async (loaded: PresentationDeck, status: typeof saveStatus) => {
      if (hydrationEpochRef.current !== targetEpoch) return
      const normalized =
        loaded.slides.length > 0
          ? loaded
          : { ...loaded, slides: [createBlankSlide('Slide 1')] }
      setSession((prev) => finishStudioHydration(prev, prev.hydrationEpoch, normalized))
      setSaveStatus(status)
      const localSnaps = userId
        ? await loadLocalDeckSnapshotsResult(normalized.id, userId)
        : { ok: true, snapshots: [], error: undefined }
      if (hydrationEpochRef.current === targetEpoch) {
        setVersions(localSnaps.snapshots)
        setSnapshotError(localSnaps.ok ? null : localSnaps.error || 'Could not load local snapshots.')
      }
    }

    const init = async () => {
      if (blankParam === '1') {
        await completeWithDeck(createBlankDeck(), 'Ready (Unsaved Blank)')
        return
      }

      if (deckIdParam) {
        const found = await fetchDeckById(deckIdParam, userId)
        if (hydrationEpochRef.current !== targetEpoch) return
        if (found) {
          await completeWithDeck(found, 'Saved')
          return
        }
      }

      if (songIdParam) {
        const detail = await getSongDetailUnified(songIdParam, userId, { versionId: songVersionParam })
        if (hydrationEpochRef.current !== targetEpoch) return
        if (detail.song) {
          const song = detail.song
          const verKey = detail.selectedVersion?.musicalKey || song.original_key || 'C'
          const verBpm = detail.selectedVersion?.tempoBpm ?? song.tempo_bpm
          const subtitleParts = [
            song.artist_name,
            `Key ${verKey}${verBpm ? ` • ${verBpm} BPM` : ''}`,
            song.bible_references,
          ].filter(Boolean)
          const titleSlide = createDefaultSlide('Title', song.title, subtitleParts.join(' • '))
          let lyricSlides: StudioSlide[] = []
          if (detail.sections.length > 0) {
            const arranged = expandSongSectionsByArrangement(detail.sections, detail.arrangement)
            const raw = arranged.map((item) => `[${item.section.section_label}]\n${item.section.content}`).join('\n\n')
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
            songId: detail.canonicalEntry?.canonicalSong.id || song.id,
            songVersionId: detail.selectedVersion?.id ?? null,
            songVersionSourceKind: detail.selectedVersion?.sourceKind ?? null,
            headerFooter: {},
            slides: [titleSlide, ...lyricSlides],
            updatedAt: new Date().toISOString(),
          }
          const saveRes = userId ? await saveDeckExplicit(created, userId) : null
          if (hydrationEpochRef.current !== targetEpoch) return
          const savedDeck = saveRes?.savedDeck ?? created
          skipUrlHydrateDeckIdRef.current = savedDeck.id
          setSearchParams({ deck: savedDeck.id }, { replace: true })
          await completeWithDeck(
            savedDeck,
            saveRes?.syncedToCloud || saveRes?.savedLocally ? 'Saved' : 'Ready (Unsaved Blank)'
          )
          return
        }
      }

      if (templateIdParam) {
        const allTemplates = await listTemplatesUnified(userId)
        if (hydrationEpochRef.current !== targetEpoch) return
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
            slides: builtSlides.length > 0 ? builtSlides : [createBlankSlide('Slide 1')],
            updatedAt: new Date().toISOString(),
          }
          const saveRes = userId ? await saveDeckExplicit(copyDeck, userId) : null
          if (hydrationEpochRef.current !== targetEpoch) return
          const savedDeck = saveRes?.savedDeck ?? copyDeck
          skipUrlHydrateDeckIdRef.current = savedDeck.id
          setSearchParams({ deck: savedDeck.id }, { replace: true })
          await completeWithDeck(
            savedDeck,
            saveRes?.syncedToCloud || saveRes?.savedLocally ? 'Saved' : 'Ready (Unsaved Blank)'
          )
          return
        }
      }

      const lastId = getActiveDeckId(userId)
      if (lastId) {
        const prev = await fetchDeckById(lastId, userId)
        if (hydrationEpochRef.current !== targetEpoch) return
        if (prev && prev.slides.length > 0) {
          await completeWithDeck(prev, 'Saved')
          return
        }
      }

      await completeWithDeck(createBlankDeck(), 'Ready (Unsaved Blank)')
    }

    void init()
  }, [routeDeckId, searchParams, setSearchParams, userId])

  // Track background conflict state silently unless conflict requires user decision
  useEffect(() => {
    return appSyncCoordinator.subscribe((snap) => {
      const hasConflict = snap.items.some((i) => i.entityType === 'presentation' && i.recordId === deck.id && i.status === 'conflict')
      if (hasConflict) setSaveStatus('Version Conflict')
      else setSaveStatus((cur) => (cur === 'Version Conflict' ? 'Saved' : cur))
    })
  }, [deck.id])

  // Load Studio workspace backdrops & user's saved custom fonts cleanly
  useEffect(() => {
    let active = true
    void Promise.all([
      fetchStudioGlobalBackdrop(),
      loadPersonalStudioBackdrop(userId),
      hydrateSavedCustomFonts(userId),
    ]).then(([gBg, pBg]) => {
      if (!active) return
      setGlobalBackdrop(gBg)
      setPersonalBackdrop(pBg)
      deck.slides.forEach((sl) =>
        sl.layers.forEach((ly) => {
          if (ly.textStyle?.fontFamily) ensureGoogleFontLoaded(ly.textStyle.fontFamily)
        })
      )
    })
    return () => {
      active = false
    }
  }, [userId])

  useEffect(() => {
    onlineUsersCountRef.current = onlineUsers.length
  }, [onlineUsers.length])

  useEffect(() => {
    if (!user?.id) return
    myCollabIdentityRef.current = {
      name: profile?.display_name || user.email?.split('@')[0] || 'Collaborator',
      color: COLLAB_COLORS[user.id.charCodeAt(0) % COLLAB_COLORS.length],
    }
  }, [user?.id, user?.email, profile?.display_name])

  // Supabase Realtime Collaboration (Presence + Throttled Cursors + Deck Sync)
  // Only connects for cloud/UUID decks and skips token-refresh re-subscriptions to conserve Supabase Free Tier quota.
  useEffect(() => {
    const isUuidDeck = /^[0-9a-f-]{36}$/i.test(deck.id)
    if (!supabase || !userId || !isUuidDeck) return
    const { color: myColor, name: myName } = myCollabIdentityRef.current

    const channel = supabase.channel(`studio:${deck.id}`, {
      config: { presence: { key: userId } },
    })

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<{ name: string; color: string }>()
        const list = Object.entries(state).map(([uid, metas]) => ({
          userId: uid,
          name: metas[0]?.name || 'Member',
          color: metas[0]?.color || '#8B5CF6',
        }))
        onlineUsersCountRef.current = list.length
        setOnlineUsers(list)
      })
      .on('broadcast', { event: 'cursor' }, ({ payload }) => {
        if (!payload || payload.userId === userId) return
        setRemoteCursors((prev) => [
          ...prev.filter((c) => c.userId !== payload.userId),
          payload as RemoteCursor,
        ])
      })
      .on('broadcast', { event: 'deck_update' }, ({ payload }) => {
        if (!payload || payload.senderId === userId) return
        if (payload.deck) {
          suppressNextCollabBroadcastRef.current = true
          setSession((prev) => applyStudioEdit(prev, () => payload.deck as PresentationDeck, { pushUndo: false }))
        }
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          if (hasSubscribedCollabOnceRef.current && !sessionRef.current.isDirty) {
            // Best-effort refresh on reconnect when local session has no unsaved edits
            void fetchDeckById(deck.id, userId).then((latest) => {
              if (latest && latest.updatedAt > deck.updatedAt) {
                suppressNextCollabBroadcastRef.current = true
                setSession((prev) => applyStudioEdit(prev, () => latest, { pushUndo: false }))
              }
            })
          }
          hasSubscribedCollabOnceRef.current = true
          await channel.track({ name: myName, color: myColor })
          await upsertCollaborationPresence({
            resourceType: 'presentation',
            resourceId: deck.id,
            userId,
            cursorColor: myColor,
          })
        }
      })

    const liveRemoteChannel = supabase
      .channel(`live:${deck.id}`)
      .on('broadcast', { event: 'remote_cmd' }, ({ payload }) => {
        if (payload && typeof payload.slideIdx === 'number') {
          setActiveSlideIdx(payload.slideIdx)
        }
      })
      .subscribe()

    realtimeChannelRef.current = channel
    return () => {
      hasSubscribedCollabOnceRef.current = false
      if (collabBroadcastTimerRef.current) {
        clearTimeout(collabBroadcastTimerRef.current)
        collabBroadcastTimerRef.current = null
      }
      void leaveCollaborationPresence({
        resourceType: 'presentation',
        resourceId: deck.id,
        userId,
      })
      void supabase?.removeChannel(channel)
      void supabase?.removeChannel(liveRemoteChannel)
      realtimeChannelRef.current = null
    }
  }, [deck.id, userId, setActiveSlideIdx])

  // Broadcast live deck edits (throttled/debounced) when teammates are connected
  useEffect(() => {
    if (suppressNextCollabBroadcastRef.current) {
      suppressNextCollabBroadcastRef.current = false
      return
    }
    if (hydrating || !realtimeChannelRef.current || !userId || onlineUsersCountRef.current <= 1) return
    if (collabBroadcastTimerRef.current) clearTimeout(collabBroadcastTimerRef.current)
    collabBroadcastTimerRef.current = setTimeout(() => {
      if (!realtimeChannelRef.current || onlineUsersCountRef.current <= 1) return
      void realtimeChannelRef.current.send({
        type: 'broadcast',
        event: 'deck_update',
        payload: { senderId: userId, deck, updatedAt: Date.now() },
      })
    }, 250)
    return () => {
      if (collabBroadcastTimerRef.current) {
        clearTimeout(collabBroadcastTimerRef.current)
        collabBroadcastTimerRef.current = null
      }
    }
  }, [deck, hydrating, userId])

  const publicationStatus = getPresentationPublicationStatus(deck)
  const contentLock = isPresentationContentLocked({ deck, userId })

  const commitDeck = useCallback(
    (
      updater: (prev: PresentationDeck) => PresentationDeck,
      pushUndo = true,
      navOpts: { nextSlideIdx?: number; nextSelectedLayerId?: string | null } = {}
    ) => {
      if (contentLock.locked) {
        setShareToast(contentLock.reason)
        return
      }
      setSession((prev) =>
        applyStudioEdit(prev, updater, {
          pushUndo,
          nextSlideIdx: navOpts.nextSlideIdx,
          nextSelectedLayerId: navOpts.nextSelectedLayerId,
        })
      )
    },
    [contentLock.locked, contentLock.reason]
  )

  const handleSaveChanges = useCallback(
    async (explicitDeck?: PresentationDeck): Promise<boolean> => {
      if (savingRef.current) return false
      if (contentLock.locked && !explicitDeck) {
        const msg = contentLock.reason || 'This presentation is locked in its current publication state.'
        setSaveError(msg)
        setShareToast(msg)
        return false
      }
      if (!userId) {
        const msg = 'Sign in required to save presentations.'
        setSaveError(msg)
        setSaveStatus('Save Failed')
        setShareToast(msg)
        return false
      }
      const targetDeck = structuredClone(explicitDeck ?? session.deck)
      const saveDigest = serializeDeckForDirtyCheck(targetDeck)
      savingRef.current = true
      setSaving(true)
      setSaveError(null)
      setSaveStatus('Saving...')
      try {
        const res = await saveDeckExplicit(targetDeck, userId)
        if (!res.ok || !res.savedLocally || !res.savedDeck) {
          const msg = res.error || 'Failed to save presentation.'
          setSaveError(msg)
          setSaveStatus('Save Failed')
          setShareToast(msg)
          return false
        }

        const savedDeck = res.savedDeck
        setSession((prev) => markStudioSaved(prev, savedDeck, saveDigest))
        skipUrlHydrateDeckIdRef.current = savedDeck.id
        if (routeDeckId) {
          navigate(`/studio?deck=${encodeURIComponent(savedDeck.id)}`, { replace: true })
        } else {
          setSearchParams({ deck: savedDeck.id }, { replace: true })
        }

        if (res.conflict) {
          setSaveStatus('Version Conflict')
          setShareToast('Saved on device, but a newer/older version conflict needs your choice in Notifications.')
        } else {
          setSaveStatus('Saved')
          setShareToast('Presentation saved.')
        }
        return true
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save presentation.'
        setSaveError(msg)
        setSaveStatus('Save Failed')
        setShareToast(msg)
        return false
      } finally {
        savingRef.current = false
        setSaving(false)
        setTimeout(() => setShareToast(null), 4000)
      }
    },
    [session.deck, setSearchParams, userId]
  )

  const handleConfirmDiscard = useCallback(() => {
    setSession((prev) => discardStudioChanges(prev))
    setSaveError(null)
    setSaveStatus('Saved')
    setDiscardConfirmOpen(false)
    setShareToast('Unsaved changes discarded. Restored last saved version.')
    setTimeout(() => setShareToast(null), 3000)
  }, [])

  const loadDeckIntoSession = useCallback(
    (loadedDeck: PresentationDeck, isNewBlank = false) => {
      const normalized =
        loadedDeck.slides.length > 0
          ? loadedDeck
          : { ...loadedDeck, slides: [createBlankSlide('Slide 1')] }
      hydrationEpochRef.current += 1
      const epoch = hydrationEpochRef.current
      setSaveError(null)
      setSession((prev) => {
        const started = beginStudioHydration(prev, userId)
        return finishStudioHydration(started, started.hydrationEpoch, normalized)
      })
      setSaveStatus(
        isNewBlank
          ? 'Ready (Unsaved Blank)'
          : 'Saved'
      )
      if (!isNewBlank && userId) {
        setActiveDeckId(normalized.id, userId)
        skipUrlHydrateDeckIdRef.current = normalized.id
        if (routeDeckId) {
          navigate(`/studio?deck=${encodeURIComponent(normalized.id)}`, { replace: true })
        } else {
          setSearchParams({ deck: normalized.id }, { replace: true })
        }
        void loadLocalDeckSnapshotsResult(normalized.id, userId).then((snapRes) => {
          if (hydrationEpochRef.current === epoch) {
            setVersions(snapRes.snapshots)
            setSnapshotError(snapRes.ok ? null : snapRes.error || 'Could not load local snapshots.')
          }
        })
      } else {
        setVersions([])
        setSnapshotError(null)
        if (routeDeckId) {
          navigate('/studio?blank=1', { replace: true })
        } else {
          setSearchParams({ blank: '1' }, { replace: true })
        }
      }
    },
    [navigate, routeDeckId, setSearchParams, userId]
  )

  const requestDeckSwitch = useCallback(
    (title: string, description: string, onProceed: () => Promise<void> | void) => {
      if (!isDirty) {
        void onProceed()
        return
      }
      setPendingSwitchConfirm({ title, description, onProceed })
    },
    [isDirty]
  )

  const handleUndo = useCallback(() => {
    if (contentLock.locked) return
    setSession((prev) => undoStudioEdit(prev))
  }, [contentLock.locked])

  const handleRedo = useCallback(() => {
    if (contentLock.locked) return
    setSession((prev) => redoStudioEdit(prev))
  }, [contentLock.locked])

  const updateCurrentSlide = useCallback(
    (updater: (slide: StudioSlide) => StudioSlide, pushUndo = true) => {
      commitDeck(
        (prev) => ({
          ...prev,
          slides: prev.slides.map((s, idx) => (idx === activeSlideIdx ? updater(s) : s)),
        }),
        pushUndo
      )
    },
    [activeSlideIdx, commitDeck]
  )

  const updateLayer = useCallback(
    (layerId: string, patch: Partial<SlideLayer>, opts?: { pushUndo?: boolean }) => {
      updateCurrentSlide(
        (slide) => ({
          ...slide,
          layers: slide.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
        }),
        opts?.pushUndo ?? true
      )
    },
    [updateCurrentSlide]
  )

  const deleteLayerById = useCallback(
    (layerId: string, respectLock = false) => {
      const targetLayer = currentSlide?.layers.find((l) => l.id === layerId)
      if (!targetLayer) return
      if (respectLock && targetLayer.locked) {
        setShareToast('Unlock this layer before deleting it.')
        setTimeout(() => setShareToast(null), 2500)
        return
      }
      commitDeck(
        (prev) => ({
          ...prev,
          slides: prev.slides.map((s, idx) =>
            idx === activeSlideIdx ? removeLayerFromSlide(s, layerId) : s
          ),
        }),
        true,
        { nextSelectedLayerId: selectedLayerId === layerId ? null : selectedLayerId }
      )
    },
    [activeSlideIdx, commitDeck, currentSlide, selectedLayerId]
  )

  // Register Studio route-leave & Back/Forward guard inside BrowserRouter
  const sessionRef = useRef(session)
  sessionRef.current = session
  const saveFnRef = useRef(handleSaveChanges)
  saveFnRef.current = handleSaveChanges
  const discardFnRef = useRef(handleConfirmDiscard)
  discardFnRef.current = handleConfirmDiscard

  const navigationGuard = useMemo(
    () => ({
      id: `studio-unsaved-guard:${userId ?? 'anon'}`,
      isDirty: () => !sessionRef.current.hydrating && sessionRef.current.isDirty,
      title: 'Leave Presentation Studio with unsaved changes?',
      description: 'You have unsaved edits in your presentation. Save your changes before leaving, discard them, or cancel to keep editing.',
      onSave: () => saveFnRef.current(),
      onDiscard: () => discardFnRef.current(),
    }),
    [userId]
  )
  useRegisterNavigationGuard(navigationGuard)

  // Warn before tab reload/close when unsaved changes exist
  useEffect(() => {
    if (!isDirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  const shortcutContextRef = useRef({
    hasOpenModal: false,
    selectedLayerId: null as string | null,
    onSave: () => {},
    onUndo: () => {},
    onRedo: () => {},
    onDeleteSelected: () => {},
    onEscape: () => {},
    onNudge: (_dir: 'nudge_up' | 'nudge_down' | 'nudge_left' | 'nudge_right', _step: number) => {},
  })

  shortcutContextRef.current = {
    hasOpenModal: Boolean(
      wizardOpen ||
        exportOpen ||
        fontsOpen ||
        importOpen ||
        bgOpen ||
        dimsOpen ||
        decksDrawerOpen ||
        versionsOpen ||
        templatesModalOpen ||
        visibilityModalOpen ||
        shareModalOpen ||
        remoteModalOpen ||
        collabModalOpen ||
        Boolean(cropPendingImage) ||
        Boolean(editStudioTemplate) ||
        Boolean(renameTarget) ||
        Boolean(deleteDeckTarget) ||
        discardConfirmOpen ||
        pendingSwitchConfirm
    ),
    selectedLayerId,
    onSave: () => {
      if (isDirty && !hydrating && !saving) {
        void handleSaveChanges()
      }
    },
    onUndo: () => handleUndo(),
    onRedo: () => handleRedo(),
    onDeleteSelected: () => {
      if (selectedLayerId) {
        deleteLayerById(selectedLayerId, true)
      }
    },
    onEscape: () => {
      if (pendingSwitchConfirm) setPendingSwitchConfirm(null)
      else if (deleteDeckTarget) setDeleteDeckTarget(null)
      else if (renameTarget) setRenameTarget(null)
      else if (cropPendingImage) setCropPendingImage(null)
      else if (editStudioTemplate) setEditStudioTemplate(null)
      else if (shareModalOpen) setShareModalOpen(false)
      else if (remoteModalOpen) setRemoteModalOpen(false)
      else if (collabModalOpen) setCollabModalOpen(false)
      else if (visibilityModalOpen) setVisibilityModalOpen(false)
      else if (templatesModalOpen) setTemplatesModalOpen(false)
      else if (discardConfirmOpen) setDiscardConfirmOpen(false)
      else if (wizardOpen) setWizardOpen(false)
      else if (exportOpen) setExportOpen(false)
      else if (fontsOpen) setFontsOpen(false)
      else if (importOpen) setImportOpen(false)
      else if (bgOpen) setBgOpen(false)
      else if (dimsOpen) setDimsOpen(false)
      else if (decksDrawerOpen) setDecksDrawerOpen(false)
      else if (versionsOpen) setVersionsOpen(false)
      else if (selectedLayerId) setSelectedLayerId(null)
    },
    onNudge: (dir, step) => {
      if (!selectedLayerId || contentLock.locked) return
      const target = currentSlide?.layers.find((l) => l.id === selectedLayerId)
      if (!target || target.locked) return
      const dx = dir === 'nudge_left' ? -step : dir === 'nudge_right' ? step : 0
      const dy = dir === 'nudge_up' ? -step : dir === 'nudge_down' ? step : 0
      updateLayer(target.id, { x: target.x + dx, y: target.y + dy })
    },
  }

  // Single global Studio keyboard shortcut listener (cleans up on unmount)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ctx = shortcutContextRef.current
      const action = resolveStudioKeyAction(
        {
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          target: e.target,
        },
        {
          hasOpenModal: ctx.hasOpenModal,
          selectedLayerId: ctx.selectedLayerId,
          activeElement: typeof document !== 'undefined' ? document.activeElement : null,
        }
      )
      if (action === 'none') return
      e.preventDefault()
      if (action === 'save') ctx.onSave()
      else if (action === 'undo') ctx.onUndo()
      else if (action === 'redo') ctx.onRedo()
      else if (action === 'delete_layer') ctx.onDeleteSelected()
      else if (action === 'escape') ctx.onEscape()
      else if (
        action === 'nudge_up' ||
        action === 'nudge_down' ||
        action === 'nudge_left' ||
        action === 'nudge_right'
      ) {
        ctx.onNudge(action, e.shiftKey ? 40 : 10)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Slide Operations
  const addSlide = () => {
    const nextIdx = deck.slides.length
    const newSlide = createBlankSlide(`Slide ${nextIdx + 1}`)
    commitDeck((prev) => ({ ...prev, slides: [...prev.slides, newSlide] }), true, {
      nextSlideIdx: nextIdx,
      nextSelectedLayerId: null,
    })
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
    commitDeck(
      (prev) => {
        const next = [...prev.slides]
        next.splice(idx + 1, 0, clone)
        return { ...prev, slides: next }
      },
      true,
      { nextSlideIdx: idx + 1, nextSelectedLayerId: null }
    )
  }

  const deleteSlide = (idx: number) => {
    if (deck.slides.length <= 1) return
    const clampedIdx = Math.max(0, Math.min(activeSlideIdx, deck.slides.length - 2))
    commitDeck(
      (prev) => ({ ...prev, slides: prev.slides.filter((_, i) => i !== idx) }),
      true,
      { nextSlideIdx: clampedIdx, nextSelectedLayerId: null }
    )
  }

  const handleSlideDrop = (targetIdx: number) => {
    if (dragSlideIdx === null || dragSlideIdx === targetIdx) return
    commitDeck(
      (prev) => {
        const next = [...prev.slides]
        const [moved] = next.splice(dragSlideIdx, 1)
        next.splice(targetIdx, 0, moved)
        return { ...prev, slides: next }
      },
      true,
      { nextSlideIdx: targetIdx }
    )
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

  const insertOptimizedImageLayer = (
    opt: { dataUrl: string },
    fileName: string,
    asLogo = false
  ) => {
    const layer: SlideLayer = {
      id: crypto.randomUUID(),
      type: asLogo ? 'logo' : 'image',
      name: asLogo ? 'Church / Ministry Logo' : fileName.slice(0, 24),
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

  const handleUploadImageLayer = async (e: ChangeEvent<HTMLInputElement>, asLogo = false) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setCropPendingImage({ file, asLogo })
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
    setRemoteModalOpen(true)
    if (remoteCode) return
    if (isDirty) {
      const savedOk = await handleSaveChanges()
      if (!savedOk) return
    }
    if (!user) {
      setShareToast('Sign in required to create a mobile remote session.')
      return
    }
    setRemoteBusy(true)
    const res = await startLiveRemoteSession({
      presentationId: deck.id,
      hostUserId: user.id,
      currentSlideIndex: activeSlideIdx,
    })
    setRemoteBusy(false)
    if (!res.ok || !res.code) {
      setShareToast(res.error || 'Could not start remote pairing session. Make sure this deck is synced to cloud.')
      setTimeout(() => setShareToast(null), 4500)
      return
    }
    setRemoteCode(res.code)
    await navigator.clipboard?.writeText(res.code)
    setShareToast(`Remote pairing code ${res.code} is active and copied!`)
    setTimeout(() => setShareToast(null), 4000)
  }

  const handleRegenerateRemote = async () => {
    if (!user) return
    if (isDirty) {
      const savedOk = await handleSaveChanges()
      if (!savedOk) return
    }
    setRemoteBusy(true)
    const res = await startLiveRemoteSession({
      presentationId: deck.id,
      hostUserId: user.id,
      currentSlideIndex: activeSlideIdx,
    })
    setRemoteBusy(false)
    if (!res.ok || !res.code) {
      setShareToast(res.error || 'Could not generate pairing code.')
      setTimeout(() => setShareToast(null), 4000)
      return
    }
    setRemoteCode(res.code)
    await navigator.clipboard?.writeText(res.code)
    setShareToast(`New remote pairing code ${res.code} copied.`)
    setTimeout(() => setShareToast(null), 3500)
  }

  const handleStopRemote = async () => {
    if (!user) return
    const res = await endLiveRemoteSession({ presentationId: deck.id, hostUserId: user.id, code: remoteCode })
    if (!res.ok) {
      setShareToast(res.error || 'Could not end active mobile remote pairing session.')
      setTimeout(() => setShareToast(null), 4000)
      return
    }
    setRemoteCode(null)
    setRemoteModalOpen(false)
    setShareToast('Mobile remote pairing ended.')
    setTimeout(() => setShareToast(null), 3000)
  }

  const handleCreateCollabInvite = async () => {
    if (!user) return
    if (isDirty || !deck.remoteUpdatedAt) {
      const savedOk = await handleSaveChanges()
      if (!savedOk) {
        setCollabNotice('Save and sync this presentation to cloud first before inviting teammates.')
        return
      }
    }
    setCollabBusy(true)
    setCollabNotice(null)
    const res = await createPresentationCollabInvitation({
      presentationId: deck.id,
      invitedBy: user.id,
      invitedEmail: collabInviteEmail,
      role: collabInviteRole,
      workspaceId: deck.workspaceId ?? null,
    })
    setCollabBusy(false)
    if (!res.ok || !res.inviteUrl) {
      setCollabNotice(res.error || 'Could not send session invite.')
      return
    }
    setCollabInviteLink(res.inviteUrl)
    await navigator.clipboard?.writeText(res.inviteUrl)
    setCollabNotice(`Dedicated collaboration invite created for ${collabInviteEmail.trim().toLowerCase()} and copied!`)
    setCollabInviteEmail('')
  }

  const handleShareDeck = async () => {
    if (isDirty || (!deck.remoteUpdatedAt && saveStatus === 'Ready (Unsaved Blank)')) {
      const savedOk = await handleSaveChanges()
      if (!savedOk) return
    }
    setShareModalOpen(true)
  }

  const saveVersionSnapshot = async () => {
    setSnapshotError(null)
    if (!userId) {
      const msg = 'Sign in required to save local recovery snapshots.'
      setSnapshotError(msg)
      setShareToast(msg)
      setTimeout(() => setShareToast(null), 3000)
      return
    }
    const res = await saveLocalDeckSnapshotResult(deck, userId)
    if (!res.ok) {
      const msg = res.error || 'Could not save local recovery snapshot.'
      setSnapshotError(msg)
      setShareToast(msg)
      setTimeout(() => setShareToast(null), 3500)
      return
    }
    setVersions(res.snapshots)
    setShareToast('Local recovery snapshot saved (IndexedDB).')
    setTimeout(() => setShareToast(null), 2500)
  }

  const refreshProjectsList = useCallback(async () => {
    setProjectsLoading(true)
    setProjectError(null)
    try {
      const list = await listDeckProjectsUnified(userId)
      setProjects(list)
    } catch (err) {
      setProjectError(err instanceof Error ? err.message : 'Failed to load presentations.')
    } finally {
      setProjectsLoading(false)
    }
  }, [userId])

  const openTemplatesGallery = async () => {
    setTemplatesModalOpen(true)
    const list = await listTemplatesUnified(userId)
    setStudioTemplates(list)
  }

  const handleOpenStage = async () => {
    if (isDirty) {
      const ok = await handleSaveChanges()
      if (!ok) return
    }
    window.open(`/stage/${deck.id}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="space-y-3">
      {/* Top Studio Toolbar */}
      <div className="lc-card p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <GuardedLink
            to="/presentations"
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-xs font-semibold text-[#C4A5FF] transition"
            title="Return to Presentation Library"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Library</span>
          </GuardedLink>
          <input
            aria-label="Presentation title"
            value={deck.title}
            disabled={contentLock.locked}
            onChange={(e) => commitDeck((p) => ({ ...p, title: e.target.value }))}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 text-sm font-bold max-w-[210px] disabled:opacity-65"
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
            onClick={() => {
              setDecksDrawerOpen(true)
              void refreshProjectsList()
            }}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-2.5 py-1.5 text-xs font-medium hover:border-[#8B5CF6]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Decks
          </button>

          <button
            type="button"
            onClick={() => void openTemplatesGallery()}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-2.5 py-1.5 text-xs font-medium hover:border-[#8B5CF6]"
            title="Preview and apply worship templates"
          >
            <LayoutTemplate className="h-3.5 w-3.5 text-[#C4A5FF]" />
            Templates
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

          <button
            type="button"
            onClick={() => {
              setVisibilityModalOpen(true)
              if (deck.id && deck.remoteUpdatedAt) {
                void fetchPresentationReviewHistory(deck.id).then(setReviewHistory)
              } else {
                setReviewHistory([])
              }
            }}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
              publicationStatus === 'published'
                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                : publicationStatus === 'under_review'
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                  : publicationStatus === 'rejected'
                    ? 'border-red-500/45 bg-red-500/15 text-red-300'
                    : 'border-[var(--lc-border)] bg-[var(--lc-bg)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6]'
            }`}
            title="Manage publication lifecycle (Draft, Review, Published)"
          >
            {publicationStatus === 'published' ? (
              <Globe className="h-3 w-3" />
            ) : publicationStatus === 'under_review' ? (
              <Clock3 className="h-3 w-3" />
            ) : (
              <Lock className="h-3 w-3" />
            )}
            <span>
              {publicationStatus === 'published'
                ? 'Published'
                : publicationStatus === 'under_review'
                  ? 'Under Review'
                  : publicationStatus === 'rejected'
                    ? 'Changes Requested'
                    : 'Private Draft'}
            </span>
          </button>

          <span
            className={`text-[11px] font-medium inline-flex items-center gap-1 ${
              isDirty
                ? 'text-amber-300'
                : saveStatus === 'Save Failed' || saveStatus === 'Version Conflict'
                  ? 'text-red-300'
                  : 'text-emerald-400'
            }`}
          >
            <Save className="h-3 w-3" />
            {hydrating ? 'Loading...' : isDirty ? 'Unsaved changes' : saveStatus}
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
            onClick={() => setCollabModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-xs font-medium"
            title="Start or manage dedicated live collaboration session"
          >
            <Users className="h-3.5 w-3.5 text-[#C4A5FF]" />
            Collab{onlineUsers.length > 0 ? ` (${onlineUsers.length})` : ''}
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

          <button
            type="button"
            onClick={() => void handleOpenStage()}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-xs font-medium"
          >
            <Monitor className="h-3.5 w-3.5" />
            Stage
          </button>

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
              if (isDirty) {
                const ok = await handleSaveChanges()
                if (!ok) return
              }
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

      {contentLock.locked ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 shrink-0 text-amber-300" />
            <span>{contentLock.reason}</span>
          </div>
          {canWithdrawPresentation({
            deck,
            userId,
            isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
            isSuspended,
          }).allowed ? (
            <button
              type="button"
              disabled={pubActionBusy}
              onClick={async () => {
                setPubActionBusy(true)
                try {
                  const res = await withdrawPresentationPublication(deck, userId)
                  if (res.ok && res.updatedDeck) {
                    setSession((prev) => markStudioSaved(prev, res.updatedDeck!, serializeDeckForDirtyCheck(res.updatedDeck!)))
                    setShareToast('Returned presentation to private draft. Editing unlocked.')
                  } else if (res.error) {
                    setShareToast(res.error)
                  }
                } finally {
                  setPubActionBusy(false)
                }
              }}
              className="rounded-lg bg-amber-500/20 border border-amber-400/50 px-3 py-1 font-semibold hover:bg-amber-500/30 transition"
            >
              {pubActionBusy ? 'Withdrawing...' : 'Withdraw to Draft'}
            </button>
          ) : null}
        </div>
      ) : publicationStatus === 'rejected' && deck.reviewNote ? (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
          <strong>Reviewer Feedback:</strong> {deck.reviewNote}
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
                    <button
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        e.stopPropagation()
                        setDragSlideIdx(idx)
                      }}
                      onDragEnd={() => setDragSlideIdx(null)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Drag slide ${idx + 1} handle`}
                      title="Drag six-dot handle to reorder slide"
                      className="p-0.5 rounded hover:bg-[#7041A5]/20 cursor-grab active:cursor-grabbing text-[var(--lc-text-muted)]"
                    >
                      <GripVertical className="h-3 w-3" />
                    </button>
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
            className="relative rounded-2xl border border-[var(--lc-border)] bg-black/35 p-2 sm:p-4 overflow-auto h-[52vh] min-h-[320px] sm:h-[58vh] lg:h-[calc(100vh-250px)] w-full max-w-full"
          >
            {effectiveBackdrop?.imageUrl ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl z-0"
              >
                <div
                  className="absolute inset-0 scale-105 bg-cover bg-center transition-all duration-300"
                  style={{
                    backgroundImage: `url("${effectiveBackdrop.imageUrl}")`,
                    filter: `blur(${effectiveBackdrop.blurPx}px)`,
                  }}
                />
                <div
                  className="absolute inset-0 bg-[#0d0a16]"
                  style={{ opacity: effectiveBackdrop.overlayOpacity }}
                />
              </div>
            ) : null}
            <div className="relative z-10 min-w-full min-h-full flex items-center justify-center">
              {currentSlide ? (
                <SlideStageCanvas
                  deck={deck}
                  slide={currentSlide}
                  editable={!contentLock.locked}
                  selectedLayerId={selectedLayerId}
                  onSelectLayer={(id) => {
                    setSelectedLayerId(id)
                    if (id) setRightTab('style')
                  }}
                  onBeforeInteract={() => setSession((prev) => pushStudioUndoCheckpoint(prev))}
                  onUpdateLayer={updateLayer}
                  onPointerMoveCanvas={(xPct, yPct) => {
                    if (!realtimeChannelRef.current || !userId || onlineUsersCountRef.current <= 1) return
                    const now = Date.now()
                    const last = lastCursorSentRef.current
                    if (now - last.at < 150) return
                    if (Math.abs(xPct - last.xPct) < 0.6 && Math.abs(yPct - last.yPct) < 0.6) return
                    lastCursorSentRef.current = { at: now, xPct, yPct }
                    const { color: myColor, name: myName } = myCollabIdentityRef.current
                    void realtimeChannelRef.current.send({
                      type: 'broadcast',
                      event: 'cursor',
                      payload: { userId, name: myName, color: myColor, xPct, yPct, slideId: currentSlide.id },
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
                    onClick={() => deleteLayerById(selectedLayer.id, false)}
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
                    <AutoResizeTextarea
                      minRows={4}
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
                          label: 'Bold text',
                          active: selectedLayer.textStyle.bold,
                          icon: Bold,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, bold: !selectedLayer.textStyle!.bold },
                            }),
                        },
                        {
                          label: 'Italic text',
                          active: selectedLayer.textStyle.italic,
                          icon: Italic,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, italic: !selectedLayer.textStyle!.italic },
                            }),
                        },
                        {
                          label: 'Underline text',
                          active: selectedLayer.textStyle.underline,
                          icon: Underline,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, underline: !selectedLayer.textStyle!.underline },
                            }),
                        },
                        {
                          label: 'Align text left',
                          active: selectedLayer.textStyle.textAlign === 'left',
                          icon: AlignLeft,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, textAlign: 'left' },
                            }),
                        },
                        {
                          label: 'Align text center',
                          active: selectedLayer.textStyle.textAlign === 'center',
                          icon: AlignCenter,
                          onClick: () =>
                            updateLayer(selectedLayer.id, {
                              textStyle: { ...selectedLayer.textStyle!, textAlign: 'center' },
                            }),
                        },
                        {
                          label: 'Align text right',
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
                            title={btn.label}
                            aria-label={btn.label}
                            aria-pressed={Boolean(btn.active)}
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
                          deleteLayerById(layer.id, false)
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

              <div className="space-y-2.5 pt-3 border-t border-[var(--lc-border)]">
                <p className="font-bold text-[#C4A5FF]">Studio Workspace Backdrop (UI Only)</p>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Appears blurred behind the slide canvas while editing. Never alters exported slides.
                </p>
                <div className="flex flex-wrap gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-3 py-1.5 font-semibold text-[#C4A5FF] cursor-pointer">
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>{backdropBusy ? 'Optimizing…' : 'Set My Backdrop'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={!userId || backdropBusy}
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0]
                        e.target.value = ''
                        if (!file || !userId) return
                        setBackdropBusy(true)
                        try {
                          const opt = await optimizeImageForUpload(file, 1280, 0.78)
                          const saved = await savePersonalStudioBackdrop(userId, {
                            ...(personalBackdrop || DEFAULT_STUDIO_BACKDROP),
                            imageUrl: opt.dataUrl,
                            source: 'personal',
                          })
                          setPersonalBackdrop(saved)
                          setShareToast('Personal Studio workspace backdrop updated.')
                        } catch {
                          setShareToast('Could not read backdrop image file.')
                        } finally {
                          setBackdropBusy(false)
                        }
                      }}
                    />
                  </label>
                  {personalBackdrop?.imageUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!userId) return
                        void savePersonalStudioBackdrop(userId, null).then(() => {
                          setPersonalBackdrop(null)
                          setShareToast('Cleared personal backdrop override.')
                        })
                      }}
                      className="rounded-xl border border-[var(--lc-border)] px-2.5 py-1.5 hover:border-red-400 text-[11px]"
                    >
                      Use Default
                    </button>
                  ) : null}
                </div>

                {effectiveBackdrop?.imageUrl ? (
                  <div className="space-y-2 pt-1">
                    <label className="block space-y-1">
                      <span>Backdrop Blur ({effectiveBackdrop.blurPx}px)</span>
                      <input
                        type="range"
                        min={0}
                        max={28}
                        value={effectiveBackdrop.blurPx}
                        onChange={(e) => {
                          const blurPx = Number(e.target.value)
                          const next = { ...effectiveBackdrop, blurPx }
                          if (personalBackdrop?.imageUrl && userId) {
                            setPersonalBackdrop({ ...next, source: 'personal' })
                            void savePersonalStudioBackdrop(userId, { ...next, source: 'personal' })
                          } else {
                            setGlobalBackdrop({ ...next, source: 'global' })
                          }
                        }}
                        className="w-full accent-[#7041A5]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span>Dimming Overlay ({Math.round(effectiveBackdrop.overlayOpacity * 100)}%)</span>
                      <input
                        type="range"
                        min={15}
                        max={90}
                        value={Math.round(effectiveBackdrop.overlayOpacity * 100)}
                        onChange={(e) => {
                          const overlayOpacity = Number(e.target.value) / 100
                          const next = { ...effectiveBackdrop, overlayOpacity }
                          if (personalBackdrop?.imageUrl && userId) {
                            setPersonalBackdrop({ ...next, source: 'personal' })
                            void savePersonalStudioBackdrop(userId, { ...next, source: 'personal' })
                          } else {
                            setGlobalBackdrop({ ...next, source: 'global' })
                          }
                        }}
                        className="w-full accent-[#7041A5]"
                      />
                    </label>
                  </div>
                ) : null}

                {canGlobalEditTemplates && userId ? (
                  <div className="pt-1 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={backdropBusy || (!effectiveBackdrop?.imageUrl && !globalBackdrop.imageUrl)}
                      onClick={async () => {
                        setBackdropBusy(true)
                        const base = effectiveBackdrop || globalBackdrop
                        const res = await saveStudioGlobalBackdrop({ ...base, source: 'global' }, userId)
                        setGlobalBackdrop(res.config)
                        setBackdropBusy(false)
                        setShareToast(res.error || 'Published global Studio workspace backdrop for all users.')
                      }}
                      className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-3 py-1.5 text-[11px] font-semibold text-[#C4A5FF] disabled:opacity-50"
                    >
                      Save as Global Default Backdrop
                    </button>
                    {globalBackdrop.imageUrl ? (
                      <button
                        type="button"
                        disabled={backdropBusy}
                        onClick={async () => {
                          setBackdropBusy(true)
                          const res = await saveStudioGlobalBackdrop({ ...DEFAULT_STUDIO_BACKDROP, imageUrl: '', source: 'default' }, userId)
                          setGlobalBackdrop(res.config)
                          setBackdropBusy(false)
                          setShareToast(res.error || 'Removed global Studio workspace backdrop.')
                        }}
                        className="rounded-xl border border-red-500/35 px-2.5 py-1.5 text-[11px] text-red-300"
                      >
                        Clear Global
                      </button>
                    ) : null}
                  </div>
                ) : null}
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
            requestDeckSwitch(
              'Start new presentation?',
              `You have unsaved changes in "${deck.title}". Save before creating "${newDeck.title}"?`,
              async () => {
                const isBlankDeck = newDeck.slides.every((s) => s.layers.length === 0)
                if (!isBlankDeck && userId) {
                  const res = await saveDeckExplicit(newDeck, userId)
                  loadDeckIntoSession(res.savedDeck ?? newDeck, false)
                  return
                }
                loadDeckIntoSession(newDeck, isBlankDeck)
              }
            )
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

      {/* Saved Presentations & Drafts Manager */}
      {decksDrawerOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Your Presentations Manager"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4"
        >
          <div className="lc-card max-w-2xl w-full p-4 sm:p-6 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base sm:text-lg">Your Presentations</h2>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Private to your account. Switch, rename, duplicate, or delete presentations cleanly.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDecksDrawerOpen(false)
                    requestDeckSwitch(
                      'Create blank presentation?',
                      `You have unsaved changes in "${deck.title}". Save before starting a blank canvas?`,
                      () => {
                        loadDeckIntoSession(createBlankDeck(), true)
                      }
                    )
                  }}
                  className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 text-xs font-semibold"
                >
                  + Blank Presentation
                </button>
                <button
                  type="button"
                  onClick={() => setDecksDrawerOpen(false)}
                  className="text-xs underline px-1"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 text-xs">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
                <input
                  type="search"
                  value={deckSearch}
                  onChange={(e) => setDeckSearch(e.target.value)}
                  placeholder="Search presentations by title..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-9 pr-3 py-2"
                />
              </div>
              <select
                aria-label="Sort presentations"
                value={deckSort}
                onChange={(e) => setDeckSort(e.target.value as DeckSortMode)}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              >
                <option value="updated_desc">Recently Updated</option>
                <option value="title_asc">Title (A–Z)</option>
                <option value="title_desc">Title (Z–A)</option>
              </select>
            </div>

            {projectError ? (
              <div className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200">
                {projectError}
              </div>
            ) : null}

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {projectsLoading ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--lc-text-muted)]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#C4A5FF]" />
                  <span>Loading presentations...</span>
                </div>
              ) : (
                (() => {
                  const filteredProjects = filterAndSortDeckSummaries(projects, deckSearch, deckSort)
                  if (filteredProjects.length === 0) {
                    return (
                      <p className="py-8 text-center text-xs text-[var(--lc-text-muted)]">
                        {projects.length === 0
                          ? 'No saved presentations yet. Edit your canvas and click Save Changes.'
                          : 'No presentations match your search.'}
                      </p>
                    )
                  }
                  return filteredProjects.map((item) => {
                    const d = item.deck
                    const isCurrent = d.id === deck.id
                    return (
                      <div
                        key={d.id}
                        className={`rounded-2xl border p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                          isCurrent
                            ? 'border-[#8B5CF6] bg-[#7041A5]/15'
                            : 'border-[var(--lc-border)] bg-[var(--lc-bg)]'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-sm truncate">{d.title}</span>
                            {isCurrent ? (
                              <span className="rounded bg-[#7041A5] text-white px-1.5 py-0.5 text-[10px] font-semibold">
                                Open
                              </span>
                            ) : null}
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                item.isPublic
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-white/10 text-[var(--lc-text-muted)]'
                              }`}
                            >
                              {item.isPublic ? 'Global URL' : 'Draft'}
                            </span>
                            {item.syncStatus === 'conflict' ? (
                              <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-amber-500/20 text-amber-300">
                                Version Conflict
                              </span>
                            ) : null}
                          </div>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            {d.slides.length} {d.slides.length === 1 ? 'slide' : 'slides'} • {d.aspectRatio} • Updated{' '}
                            {d.updatedAt ? new Date(d.updatedAt).toLocaleString() : '—'}
                          </p>
                          {item.syncError ? (
                            <p className="text-[10px] text-amber-300">Sync note: {item.syncError}</p>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {!isCurrent ? (
                            <button
                              type="button"
                              onClick={() => {
                                setDecksDrawerOpen(false)
                                requestDeckSwitch(
                                  'Switch presentation?',
                                  `You have unsaved changes in "${deck.title}". Save before opening "${d.title}"?`,
                                  () => {
                                    loadDeckIntoSession(d, false)
                                  }
                                )
                              }}
                              className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 font-semibold"
                            >
                              Open
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={projectBusy}
                            onClick={() => {
                              setProjectError(null)
                              setRenameTarget(d)
                              setRenameDraft(d.title)
                            }}
                            title="Rename presentation"
                            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 font-medium"
                          >
                            <Pencil className="h-3 w-3" /> Rename
                          </button>
                          <button
                            type="button"
                            disabled={projectBusy}
                            onClick={async () => {
                              setProjectBusy(true)
                              setProjectError(null)
                              const res = await duplicateDeckExplicit(d, userId)
                              setProjectBusy(false)
                              if (!res.ok) {
                                setProjectError(res.error || 'Could not duplicate presentation.')
                                return
                              }
                              setShareToast(`Duplicated "${d.title}" cleanly.`)
                              setTimeout(() => setShareToast(null), 3000)
                              await refreshProjectsList()
                            }}
                            title="Duplicate presentation cleanly"
                            className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 font-medium"
                          >
                            <Copy className="h-3 w-3" /> Duplicate
                          </button>
                          <button
                            type="button"
                            disabled={projectBusy}
                            onClick={() => {
                              setProjectError(null)
                              setDeleteDeckTarget(d)
                            }}
                            title="Delete presentation"
                            className="inline-flex items-center gap-1 rounded-xl border border-red-500/35 text-red-300 hover:bg-red-500/15 px-2.5 py-1.5 font-medium"
                          >
                            <Trash2 className="h-3 w-3" /> Delete
                          </button>
                        </div>
                      </div>
                    )
                  })
                })()
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Rename Presentation Modal */}
      {renameTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Rename Presentation"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              const valid = validateDeckRename(renameDraft)
              if (!valid.ok) {
                setProjectError(valid.error)
                return
              }
              setProjectBusy(true)
              setProjectError(null)
              const res = await renameDeckExplicit(renameTarget, valid.title, userId)
              setProjectBusy(false)
              if (!res.ok) {
                setProjectError(res.error || 'Could not rename presentation.')
                return
              }
              if (renameTarget.id === deck.id && res.savedDeck) {
                const updatedTitle = valid.title
                setSession((prev) => ({
                  ...prev,
                  deck: { ...prev.deck, title: updatedTitle, updatedAt: res.savedDeck!.updatedAt },
                  savedSnapshot: { ...prev.savedSnapshot, title: updatedTitle, updatedAt: res.savedDeck!.updatedAt },
                  savedDigest: serializeDeckForDirtyCheck({ ...prev.savedSnapshot, title: updatedTitle }),
                }))
              }
              setRenameTarget(null)
              setShareToast(`Renamed presentation to "${valid.title}".`)
              setTimeout(() => setShareToast(null), 3000)
              await refreshProjectsList()
            }}
            className="lc-card max-w-md w-full p-6 space-y-4"
          >
            <h2 className="font-bold text-base">Rename Presentation</h2>
            <input
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder="Presentation title..."
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
            />
            {projectError ? <p className="text-xs text-red-300">{projectError}</p> : null}
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={projectBusy}
                className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-50"
              >
                {projectBusy ? 'Saving...' : 'Save Name'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Delete Presentation Confirmation Modal */}
      {deleteDeckTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delete Presentation Confirmation"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4"
        >
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <h2 className="font-bold text-base">Delete presentation permanently?</h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Delete “{deleteDeckTarget.title}”? This removes the presentation from your device and queues deletion from your cloud account without affecting any other presentations.
            </p>
            {projectError ? <p className="text-xs text-red-300">{projectError}</p> : null}
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteDeckTarget(null)}
                className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={projectBusy}
                onClick={async () => {
                  const deletedId = deleteDeckTarget.id
                  setProjectBusy(true)
                  setProjectError(null)
                  const res = await deleteDeckExplicit(deleteDeckTarget, userId)
                  setProjectBusy(false)
                  if (!res.ok) {
                    setProjectError(res.error || 'Could not delete presentation.')
                    return
                  }
                  setDeleteDeckTarget(null)
                  if (deletedId === deck.id) {
                    loadDeckIntoSession(createBlankDeck(), true)
                  }
                  setShareToast(
                    res.syncedToCloud
                      ? 'Presentation deleted locally and from cloud.'
                      : 'Presentation deleted locally (cloud deletion queued if synced).'
                  )
                  setTimeout(() => setShareToast(null), 3500)
                  await refreshProjectsList()
                }}
                className="rounded-xl bg-red-600 hover:bg-red-500 text-white px-4 py-2 font-semibold disabled:opacity-50"
              >
                {projectBusy ? 'Deleting...' : 'Delete Presentation'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Publication Lifecycle Modal (Draft -> Under Review -> Published / Rejected) */}
      {visibilityModalOpen ? (
        (() => {
          const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine
          const permCheck = canToggleGlobalVisibility({
            userId,
            isOnline,
            isSuspended,
            deckCreatedBy: deck.createdBy,
          })
          const submitCheck = canSubmitPresentationForReview({
            deck,
            userId,
            isOnline,
            isSuspended,
            isDirty: false,
          })
          const withdrawCheck = canWithdrawPresentation({
            deck,
            userId,
            isOnline,
            isSuspended,
          })
          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Presentation Publication Lifecycle"
              className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4"
            >
              <div className="lc-card max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
                <div className="flex items-center justify-between">
                  <h2 className="font-bold text-base">Presentation Publication Lifecycle</h2>
                  <button
                    type="button"
                    onClick={() => setVisibilityModalOpen(false)}
                    className="text-xs underline"
                  >
                    Close
                  </button>
                </div>

                <div className="space-y-2.5 text-xs text-[var(--lc-text-muted)]">
                  <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-1">
                    <p className="font-bold text-[var(--lc-text)] flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-[#C4A5FF]" />
                      Current Status: <span className="uppercase">{publicationStatus.replace('_', ' ')}</span>
                    </p>
                    <p>
                      Decks start as Private Drafts (`draft`). Submitting moves the deck to `under_review` (content locked) until an authorized administrator approves (`published`) or returns feedback (`rejected`).
                    </p>
                  </div>

                  {deck.reviewNote ? (
                    <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-red-200">
                      <strong>Latest Reviewer Note:</strong> {deck.reviewNote}
                    </div>
                  ) : null}

                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-amber-200">
                    {permCheck.reason}
                  </div>
                </div>

                {reviewHistory.length > 0 ? (
                  <div className="space-y-1.5 text-xs">
                    <p className="font-semibold">Review History</p>
                    <div className="max-h-36 overflow-y-auto space-y-1.5 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5">
                      {reviewHistory.map((h) => (
                        <div key={h.id} className="text-[11px] flex flex-col gap-0.5 border-b border-[var(--lc-border)] last:border-b-0 pb-1.5 last:pb-0">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold capitalize">{h.action.replace('_', ' ')} ({h.previous_status} → {h.new_status})</span>
                            <span className="text-[var(--lc-text-muted)]">{new Date(h.created_at).toLocaleString()}</span>
                          </div>
                          {h.note ? <p className="text-[var(--lc-text-muted)]">{h.note}</p> : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap justify-end gap-2 text-xs pt-1">
                  {submitCheck.allowed ? (
                    <button
                      type="button"
                      disabled={pubActionBusy}
                      onClick={async () => {
                        setPubActionBusy(true)
                        try {
                          let deckToSubmit = deck
                          if (isDirty) {
                            const saved = await saveDeckExplicit(deck, userId)
                            if (!saved.ok || !saved.savedDeck) {
                              setShareToast(saved.error || 'Could not save changes before submitting.')
                              return
                            }
                            deckToSubmit = saved.savedDeck
                          }
                          const res = await submitPresentationForReview(deckToSubmit, userId)
                          if (res.ok && res.updatedDeck) {
                            setSession((prev) => markStudioSaved(prev, res.updatedDeck!, serializeDeckForDirtyCheck(res.updatedDeck!)))
                            setShareToast('Submitted presentation for administrator review.')
                            setVisibilityModalOpen(false)
                          } else if (res.error) {
                            setShareToast(res.error)
                          }
                        } finally {
                          setPubActionBusy(false)
                        }
                      }}
                      className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold"
                    >
                      {pubActionBusy
                        ? 'Submitting...'
                        : isDirty
                          ? 'Save & Submit for Review'
                          : publicationStatus === 'rejected'
                            ? 'Resubmit for Review'
                            : 'Submit for Review'}
                    </button>
                  ) : null}

                  {withdrawCheck.allowed ? (
                    <button
                      type="button"
                      disabled={pubActionBusy}
                      onClick={async () => {
                        setPubActionBusy(true)
                        try {
                          const res = await withdrawPresentationPublication(deck, userId)
                          if (res.ok && res.updatedDeck) {
                            setSession((prev) => markStudioSaved(prev, res.updatedDeck!, serializeDeckForDirtyCheck(res.updatedDeck!)))
                            setShareToast('Presentation returned to private draft.')
                            setVisibilityModalOpen(false)
                          } else if (res.error) {
                            setShareToast(res.error)
                          }
                        } finally {
                          setPubActionBusy(false)
                        }
                      }}
                      className="rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-200 px-3.5 py-2 font-semibold"
                    >
                      {pubActionBusy ? 'Withdrawing...' : 'Withdraw to Draft'}
                    </button>
                  ) : null}

                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    title="Direct global visibility toggle is locked; submit for administrator review instead"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--lc-surface)] border border-[var(--lc-border)] text-[var(--lc-text-muted)] px-3.5 py-2 font-semibold opacity-50 cursor-not-allowed"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Save Globally (Locked)</span>
                  </button>
                </div>
              </div>
            </div>
          )
        })()
      ) : null}

      {/* Studio Template Gallery + Preview Modal */}
      {templatesModalOpen ? (
        <StudioTemplateGalleryModal
          templates={studioTemplates}
          targetDeckTitle={deck.title}
          willReplaceContent={deckHasMeaningfulContent(deck)}
          canEditTemplate={(tpl) =>
            getTemplatePermissions(tpl, {
              userId,
              isPlatformOwner,
              isSuperAdmin,
              isPlatformAdmin,
              isSuspended,
            }).canEditDirect
          }
          canDeleteTemplate={(tpl) =>
            getTemplatePermissions(tpl, {
              userId,
              isPlatformOwner,
              isSuperAdmin,
              isPlatformAdmin,
              isSuspended,
            }).canDelete
          }
          onEditTemplate={(tpl) => setEditStudioTemplate(tpl)}
          onDeleteTemplate={async (tpl) => {
            if (!userId || !window.confirm(`Delete template "${tpl.title}"?`)) return
            try {
              await deleteUserTemplateUnified(tpl.id, userId, {
                isAdmin: isPlatformAdmin,
                isSuperAdmin,
                isPlatformOwner,
              })
              setStudioTemplates((prev) => prev.filter((item) => item.id !== tpl.id))
              setShareToast(`Deleted template "${tpl.title}".`)
              setTimeout(() => setShareToast(null), 3500)
            } catch (err) {
              setShareToast(err instanceof Error ? err.message : 'Could not delete template.')
              setTimeout(() => setShareToast(null), 4000)
            }
          }}
          onApplyTemplate={(tpl) => {
            commitDeck(
              (prev) => applyTemplateToDeck(prev, tpl),
              true,
              { nextSlideIdx: 0, nextSelectedLayerId: null }
            )
            setShareToast(`Applied template "${tpl.title}". Click Save Changes to persist, or Ctrl+Z to undo.`)
            setTimeout(() => setShareToast(null), 4000)
          }}
          onClose={() => setTemplatesModalOpen(false)}
        />
      ) : null}

      {editStudioTemplate && userId ? (
        <TemplateEditorModal
          initialTemplate={editStudioTemplate}
          canEditOriginal={
            getTemplatePermissions(editStudioTemplate, {
              userId,
              isPlatformOwner,
              isSuperAdmin,
              isPlatformAdmin,
              isSuspended,
            }).canEditDirect
          }
          isAdminMode={canGlobalEditTemplates}
          onClose={() => setEditStudioTemplate(null)}
          onSave={async (input, asNewCopy) => {
            const saved = await saveUserTemplateUnified(
              { ...input, id: asNewCopy ? undefined : input.id },
              userId,
              { isAdmin: canGlobalEditTemplates }
            )
            const overriddenSeedId = getSeedOverrideTargetId(saved)
            setStudioTemplates((prev) => [
              saved,
              ...prev.filter((item) => item.id !== saved.id && (!overriddenSeedId || item.id !== overriddenSeedId)),
            ])
            setShareToast(asNewCopy ? `Created template "${saved.title}".` : `Updated template "${saved.title}".`)
            setTimeout(() => setShareToast(null), 3500)
          }}
        />
      ) : null}

      {/* Version History Modal */}
      {versionsOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Local Version Snapshots</h2>
              <button type="button" onClick={() => setVersionsOpen(false)} className="text-xs underline">
                Close
              </button>
            </div>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Saved per account in browser IndexedDB (up to 12 snapshots per presentation). Restoring marks edits as unsaved until you click Save Changes.
            </p>
            {snapshotError ? (
              <div className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
                <span>{snapshotError}</span>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => void saveVersionSnapshot()}
              className="w-full rounded-xl bg-[#7041A5] text-white py-2 text-xs font-semibold"
            >
              Save Local Snapshot
            </button>
            <div className="max-h-64 overflow-y-auto space-y-2 text-xs">
              {versions.length === 0 ? (
                <p className="text-center text-[var(--lc-text-muted)] py-4">No local snapshots saved for this presentation yet.</p>
              ) : (
                versions.map((v) => (
                  <div key={v.id} className="rounded-xl border border-[var(--lc-border)] p-3 flex items-center justify-between">
                    <div>
                      <p className="font-semibold">{v.label}</p>
                      <p className="text-[10px] text-[var(--lc-text-muted)]">
                        {new Date(v.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        commitDeck(() => structuredClone(v.deck), true, {
                          nextSlideIdx: 0,
                          nextSelectedLayerId: null,
                        })
                        setVersionsOpen(false)
                        setShareToast('Snapshot loaded into editor. Click Save Changes to persist or Discard to revert.')
                        setTimeout(() => setShareToast(null), 4000)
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

      {/* Discard Confirmation Modal */}
      {discardConfirmOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <h2 className="font-bold text-base">Discard unsaved changes?</h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              This will restore “{deck.title}” back to its last successfully saved version. Your presentation itself and other saved decks will not be deleted.
            </p>
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDiscardConfirmOpen(false)}
                className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={handleConfirmDiscard}
                className="rounded-xl bg-red-600 hover:bg-red-500 text-white px-4 py-2 font-semibold"
              >
                Discard Changes
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Unsaved Changes Before Switching Modal */}
      {pendingSwitchConfirm ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <h2 className="font-bold text-base">{pendingSwitchConfirm.title}</h2>
            <p className="text-xs text-[var(--lc-text-muted)]">{pendingSwitchConfirm.description}</p>
            <div className="flex flex-wrap justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setPendingSwitchConfirm(null)}
                className="rounded-xl border border-[var(--lc-border)] px-3.5 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = pendingSwitchConfirm.onProceed
                  setPendingSwitchConfirm(null)
                  void act()
                }}
                className="rounded-xl border border-red-500/45 bg-red-500/15 hover:bg-red-500/25 text-red-200 px-3.5 py-2 font-semibold"
              >
                Discard &amp; Switch
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const act = pendingSwitchConfirm.onProceed
                  const savedOk = await handleSaveChanges()
                  if (savedOk) {
                    setPendingSwitchConfirm(null)
                    await act()
                  }
                }}
                className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save & Switch'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Explicit Bottom Save / Discard Bar */}
      <div className="sticky bottom-16 lg:bottom-2 z-20 lc-card px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-[#8B5CF6]/30 shadow-xl">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {hydrating ? (
            <span className="inline-flex items-center gap-1.5 text-[var(--lc-text-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#C4A5FF]" />
              Loading presentation...
            </span>
          ) : saveError ? (
            <span className="inline-flex items-center gap-1.5 text-red-300 font-medium">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {saveError}
            </span>
          ) : isDirty ? (
            <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              Unsaved changes • Edit safely, then Save Changes or Discard
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              {saveStatus}
              {deck.updatedAt ? ` • Last saved ${new Date(deck.updatedAt).toLocaleTimeString()}` : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="hidden xl:inline text-[11px] text-[var(--lc-text-muted)] mr-1">
            Shortcuts: Del/Backspace layer • Ctrl+Z undo • Ctrl+Y redo • Ctrl+S save • Esc clear
          </span>
          <button
            type="button"
            disabled={!isDirty || hydrating || saving}
            onClick={() => setDiscardConfirmOpen(true)}
            className="rounded-xl border border-[var(--lc-border)] hover:border-red-400/50 px-3.5 py-2 font-semibold disabled:opacity-40 transition"
          >
            Discard
          </button>
          <button
            type="button"
            disabled={!isDirty || hydrating || saving}
            onClick={() => void handleSaveChanges()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold shadow disabled:opacity-40 transition"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span>{saving ? 'Saving...' : 'Save Changes'}</span>
          </button>
        </div>
      </div>

      {cropPendingImage ? (
        <ImageCropperModal
          initialFile={cropPendingImage.file}
          initialAspect={cropPendingImage.asLogo ? 'square' : 'original'}
          title={cropPendingImage.asLogo ? 'Crop Ministry Logo Layer' : 'Crop Slide Image Layer'}
          maxDimension={cropPendingImage.asLogo ? 800 : 1600}
          onCancel={() => setCropPendingImage(null)}
          onApply={async ({ file, dataUrl }) => {
            const asLogo = cropPendingImage.asLogo
            setCropPendingImage(null)
            try {
              const opt = await optimizeImageForUpload(file, asLogo ? 800 : 1600, 0.86)
              insertOptimizedImageLayer(opt, file.name, asLogo)
            } catch {
              insertOptimizedImageLayer({ dataUrl }, file.name, asLogo)
            }
          }}
        />
      ) : null}

      {/* Mobile Remote Control Pairing Modal */}
      {remoteModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-[#C4A5FF]" />
                Mobile Remote Pairing
              </h2>
              <button
                type="button"
                onClick={() => setRemoteModalOpen(false)}
                className="text-xs text-[var(--lc-text-muted)]"
              >
                Close
              </button>
            </div>

            {remoteBusy ? (
              <div className="py-6 text-center text-xs text-[var(--lc-text-muted)] flex flex-col items-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin text-[#C4A5FF]" />
                <span>Creating live mobile remote session...</span>
              </div>
            ) : remoteCode ? (
              <div className="space-y-4">
                <div className="rounded-2xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 p-4 text-center space-y-2">
                  <p className="text-[11px] uppercase tracking-wider text-[var(--lc-text-muted)] font-semibold">
                    6-Character Pairing Code
                  </p>
                  <p className="text-3xl font-mono font-extrabold tracking-[0.25em] text-[#C4A5FF] select-all">
                    {remoteCode}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard?.writeText(remoteCode)
                        setShareToast(`Copied pairing code ${remoteCode}.`)
                        setTimeout(() => setShareToast(null), 2500)
                      }}
                      className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Copy className="h-3.5 w-3.5" /> Copy Code
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const url = buildMobileRemoteUrl(remoteCode, deck.id)
                        await navigator.clipboard?.writeText(url)
                        setShareToast('Copied direct mobile remote URL.')
                        setTimeout(() => setShareToast(null), 2500)
                      }}
                      className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Share2 className="h-3.5 w-3.5" /> Copy Mobile Link
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-xs text-[var(--lc-text-muted)] space-y-1">
                  <p className="font-semibold text-[var(--lc-text)]">How to connect on mobile:</p>
                  <p>1. Open LyricalChurch on your phone and go to <strong>/remote</strong> (or Collaboration → Join Remote).</p>
                  <p>2. Tap <strong>Paste</strong> or enter <strong>{remoteCode}</strong> and tap <strong>Connect</strong>.</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/present/${deck.id}?slide=${activeSlideIdx}&code=${remoteCode}`)}
                      className="rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-3 py-1.5 font-semibold"
                    >
                      Launch Live Screen
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRegenerateRemote()}
                      className="rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-semibold"
                    >
                      New Code
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleStopRemote()}
                    className="rounded-xl border border-red-500/40 text-red-300 px-3 py-1.5 font-semibold"
                  >
                    End Session
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <p className="text-[var(--lc-text-muted)]">
                  Click below to generate a live 6-character pairing code synced to this presentation.
                </p>
                <button
                  type="button"
                  onClick={() => void handleRegenerateRemote()}
                  className="w-full rounded-xl bg-[#7041A5] text-white py-2 font-semibold"
                >
                  Generate Mobile Pairing Code
                </button>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Dedicated Collaboration Session Modal */}
      {collabModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base flex items-center gap-2">
                <Users className="h-4 w-4 text-[#C4A5FF]" />
                Dedicated Collaboration Session
              </h2>
              <button
                type="button"
                onClick={() => setCollabModalOpen(false)}
                className="text-xs text-[var(--lc-text-muted)]"
              >
                Close
              </button>
            </div>

            <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Live Connected Teammates ({onlineUsers.length})</span>
                <button
                  type="button"
                  onClick={async () => {
                    const url = `${getShareOrigin()}/studio/${deck.id}`
                    await navigator.clipboard?.writeText(url)
                    setCollabNotice('Copied direct Studio session URL for existing workspace/invited members.')
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/45 px-2.5 py-1 text-[11px] font-semibold text-[#C4A5FF]"
                >
                  <Copy className="h-3 w-3" /> Copy Studio Link
                </button>
              </div>
              {onlineUsers.length === 0 ? (
                <p className="text-[var(--lc-text-muted)]">No other teammates active on this deck right now.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {onlineUsers.map((u) => (
                    <span
                      key={u.userId}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2.5 py-1"
                    >
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: u.color }} />
                      {u.name}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2.5 text-xs">
              <p className="font-semibold">Invite Teammate to Co-Edit This Presentation</p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="email"
                  value={collabInviteEmail}
                  onChange={(e) => setCollabInviteEmail(e.target.value)}
                  placeholder="teammate@church.org"
                  className="sm:col-span-3 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
                <select
                  aria-label="Collaborator permission"
                  value={collabInviteRole}
                  onChange={(e) => setCollabInviteRole(e.target.value as 'edit' | 'view')}
                  className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                >
                  <option value="edit">Can Edit</option>
                  <option value="view">View Only</option>
                </select>
              </div>
              <button
                type="button"
                disabled={collabBusy || !collabInviteEmail.trim()}
                onClick={() => void handleCreateCollabInvite()}
                className="w-full rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2 font-semibold disabled:opacity-45"
              >
                {collabBusy ? 'Creating Invite...' : 'Generate Dedicated Session Invite'}
              </button>

              {collabInviteLink ? (
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 space-y-1.5">
                  <p className="font-semibold text-emerald-300">Session Invite Ready</p>
                  <p className="font-mono text-[11px] break-all text-emerald-100">{collabInviteLink}</p>
                </div>
              ) : null}

              {collabNotice ? <p className="text-[11px] text-[#C4A5FF]">{collabNotice}</p> : null}
            </div>
          </div>
        </div>
      ) : null}

      {shareModalOpen ? (
        <ShareResourceModal
          resourceType="presentation"
          resourceId={deck.id}
          resourceTitle={deck.title}
          fallbackPath={`/studio?deck=${deck.id}`}
          userId={userId}
          onClose={() => setShareModalOpen(false)}
          onNotify={(msg) => {
            setShareToast(msg)
            setTimeout(() => setShareToast(null), 3500)
          }}
        />
      ) : null}
    </div>
  )
}
