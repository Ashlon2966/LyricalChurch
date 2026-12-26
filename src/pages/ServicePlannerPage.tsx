import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Copy,
  GripVertical,
  Loader2,
  Music2,
  Plus,
  Presentation,
  Save,
  Search,
  Sliders,
  Trash2,
  X,
} from 'lucide-react'
import { SmartCombobox } from '../components/ui/SmartCombobox'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { validateRequiredText } from '../lib/formValidation'
import { blocksToStudioSlides, parseLyricsToBlocks } from '../lib/lyricSplitter'
import {
  DEFAULT_SERVICE_SECTIONS,
  decodeServiceItemMeta,
  encodeServiceItemMeta,
  type PlatformMinistryConfig,
  type ServiceItemType,
  type ServiceSectionTemplate,
} from '../lib/plannerConfig'
import {
  buildCanonicalSongCatalog,
  matchesCanonicalSongFilter,
  type CanonicalSongEntry,
  type SongMusicalVersion,
} from '../lib/songCanonical'
import { expandSongSectionsByArrangement } from '../lib/songArrangement'
import { supabase } from '../lib/supabase'
import { formatSaveOutcomeMessage, isQuotaExceededError } from '../lib/toastMessages'
import { WORSHIP_OCCASIONS } from '../lib/utils'
import { getBibleLocalKV, getSyncQueueForUser, setBibleLocalKV } from '../services/localCache'
import {
  fetchConfiguredMinistries,
  fetchConfiguredServiceSections,
  saveConfiguredServiceSections,
} from '../services/platformConfigService'
import {
  getSongDetailUnified,
  getUserPreferredSongVersions,
  listSongsUnified,
  listSongVersionsUnified,
} from '../services/songStore'
import { persistDeck } from '../services/studioStore'
import { appSyncCoordinator } from '../services/syncEngine'
import type { Song, SongVersionRecord } from '../types/database'
import { createDefaultSlide, type PresentationDeck, type StudioSlide } from '../types/studio'

interface ServicePlanItemDraft {
  id: string
  itemType: ServiceItemType
  sectionLabel?: string
  title: string
  songName?: string
  hymnNumber?: string
  durationMinutes: number
  songId?: string | null
  songVersionId?: string | null
  songVersionSourceKind?: string | null
  songVersionLabel?: string
  bibleReference: string
  assignedTo: string
  notes: string
}

interface ServicePlanDraft {
  id: string
  title: string
  serviceDate: string
  occasion: string
  items: ServicePlanItemDraft[]
  updatedAt: string
  remoteUpdatedAt?: string | null
}

function hydrateItemDraft(raw: Partial<ServicePlanItemDraft> & { id?: string; itemType?: ServiceItemType }): ServicePlanItemDraft {
  const decoded = decodeServiceItemMeta(raw.notes)
  return {
    id: raw.id || crypto.randomUUID(),
    itemType: raw.itemType || 'custom',
    sectionLabel: raw.sectionLabel || decoded.sectionLabel || '',
    title: raw.title || 'Section',
    songName: raw.songName ?? decoded.songName ?? '',
    hymnNumber: raw.hymnNumber ?? decoded.hymnNumber ?? '',
    durationMinutes: Number(raw.durationMinutes) || 5,
    songId: raw.songId ?? null,
    songVersionId: raw.songVersionId ?? (decoded.songVersionId || null),
    songVersionLabel: raw.songVersionLabel ?? decoded.songVersionLabel ?? '',
    bibleReference: raw.bibleReference || '',
    assignedTo: raw.assignedTo || '',
    notes: decoded.plainNotes,
  }
}

function hydratePlanDraft(plan: ServicePlanDraft): ServicePlanDraft {
  return {
    ...plan,
    items: (plan.items ?? []).map((it) => hydrateItemDraft(it)),
  }
}

function createStarterPlan(): ServicePlanDraft {
  return {
    id: crypto.randomUUID(),
    title: 'Sunday Morning Worship Service',
    serviceDate: new Date().toISOString().slice(0, 10),
    occasion: 'Sunday Worship',
    items: [
      { id: crypto.randomUUID(), itemType: 'welcome', sectionLabel: 'Welcome', title: 'Welcome & Call to Worship', songName: '', hymnNumber: '', durationMinutes: 5, bibleReference: 'Psalm 100:1-5', assignedTo: 'Worship Leader', notes: '' },
      { id: crypto.randomUUID(), itemType: 'opening_prayer', sectionLabel: 'Opening Prayer', title: 'Opening Prayer', songName: '', hymnNumber: '', durationMinutes: 3, bibleReference: '', assignedTo: 'Pastor / Elder', notes: '' },
      { id: crypto.randomUUID(), itemType: 'praise_song', sectionLabel: 'Praise & Worship Song', title: 'Praise Anthem — Come, Thou Fount', songName: 'Come, Thou Fount of Every Blessing', hymnNumber: '400', durationMinutes: 6, bibleReference: '', assignedTo: 'Song Ministry', notes: 'Key of D' },
      { id: crypto.randomUUID(), itemType: 'worship_song', sectionLabel: 'Adoration / Worship Song', title: 'Adoration — Holy, Holy, Holy', songName: 'Holy, Holy, Holy! Lord God Almighty', hymnNumber: '1', durationMinutes: 6, bibleReference: 'Revelation 4:8', assignedTo: 'Choir & Band', notes: 'Key of D' },
      { id: crypto.randomUUID(), itemType: 'bible_reading', sectionLabel: 'Bible Reading', title: 'Scripture Reading', songName: '', hymnNumber: '', durationMinutes: 5, bibleReference: 'John 3:16-21', assignedTo: 'Reader', notes: '' },
      { id: crypto.randomUUID(), itemType: 'sermon_slides', sectionLabel: 'Sermon / Reflection', title: 'Sermon & Reflection', songName: '', hymnNumber: '', durationMinutes: 30, bibleReference: '', assignedTo: 'Preacher', notes: '' },
      { id: crypto.randomUUID(), itemType: 'announcements', sectionLabel: 'Church Announcements', title: 'Church Announcements', songName: '', hymnNumber: '', durationMinutes: 5, bibleReference: '', assignedTo: 'Media Ministry', notes: '' },
      { id: crypto.randomUUID(), itemType: 'closing_prayer', sectionLabel: 'Closing Prayer', title: 'Closing Prayer & Benediction', songName: '', hymnNumber: '', durationMinutes: 4, bibleReference: 'Numbers 6:24-26', assignedTo: 'Pastor', notes: '' },
    ],
    updatedAt: new Date().toISOString(),
  }
}

export function ServicePlannerPage() {
  const { user, isSuperAdmin } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [plans, setPlans] = useState<ServicePlanDraft[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [songPickerOpen, setSongPickerOpen] = useState(false)
  const [librarySongs, setLibrarySongs] = useState<Song[]>([])
  const [libraryVersions, setLibraryVersions] = useState<SongVersionRecord[]>([])
  const [preferredVersions, setPreferredVersions] = useState<Record<string, string>>({})
  const [songSearch, setSongSearch] = useState('')
  const [generatingSlides, setGeneratingSlides] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [configuredSections, setConfiguredSections] = useState<ServiceSectionTemplate[]>(DEFAULT_SERVICE_SECTIONS)
  const [configuredMinistries, setConfiguredMinistries] = useState<PlatformMinistryConfig[]>([])
  const [sectionConfigModalOpen, setSectionConfigModalOpen] = useState(false)
  const [savingSections, setSavingSections] = useState(false)
  const [newSectionLabel, setNewSectionLabel] = useState('')
  const [newSectionType, setNewSectionType] = useState<ServiceItemType>('custom')
  const [newSectionDuration, setNewSectionDuration] = useState(5)

  const loadPlans = useCallback(async () => {
    setLoading(true)
    if (!user?.id) {
      setPlans([])
      setLoading(false)
      return
    }
    const scope = user.id
    const cached = ((await getBibleLocalKV<ServicePlanDraft[]>(`service_plans:${scope}`)) ?? []).map(hydratePlanDraft)
    let resolvedPlans = cached

    if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const [{ data: remotePlans }, pendingOps] = await Promise.all([
          supabase
            .from('service_plans')
            .select('id, title, service_date, occasion, updated_at, created_at')
            .eq('created_by', scope)
            .order('updated_at', { ascending: false }),
          getSyncQueueForUser(scope),
        ])

        if (remotePlans) {
          const itemsByPlan = new Map<string, ServicePlanItemDraft[]>()
          if (remotePlans.length > 0) {
            const planIds = remotePlans.map((p) => p.id as string)
            const { data: remoteItems } = await supabase
              .from('service_plan_items')
              .select('*')
              .in('service_plan_id', planIds)
              .order('sort_order', { ascending: true })

            for (const it of remoteItems ?? []) {
              const pid = it.service_plan_id as string
              const list = itemsByPlan.get(pid) ?? []
              list.push(
                hydrateItemDraft({
                  id: it.id as string,
                  itemType: (it.item_type as ServiceItemType) || 'custom',
                  title: (it.title as string) || 'Section',
                  durationMinutes: Number(it.duration_minutes) || 5,
                  songId: (it.song_id as string | null) ?? null,
                  bibleReference: (it.bible_reference as string) || '',
                  assignedTo: (it.assigned_to as string) || '',
                  notes: (it.notes as string) || '',
                })
              )
              itemsByPlan.set(pid, list)
            }
          }

          const mergedById = new Map<string, ServicePlanDraft>()
          for (const rp of remotePlans) {
            const id = rp.id as string
            mergedById.set(id, {
              id,
              title: (rp.title as string) || 'Worship Service Plan',
              serviceDate: (rp.service_date as string) || '',
              occasion: (rp.occasion as string) || 'Sunday Worship',
              items: itemsByPlan.get(id) ?? [],
              updatedAt: (rp.updated_at as string) || (rp.created_at as string) || new Date().toISOString(),
              remoteUpdatedAt: (rp.updated_at as string) || null,
            })
          }

          const cachedById = new Map(cached.map((c) => [c.id, c]))
          for (const c of cached) {
            if (!mergedById.has(c.id) && !c.remoteUpdatedAt) {
              mergedById.set(c.id, c)
            }
          }
          for (const op of pendingOps) {
            if (op.entityType === 'service_plan') {
              if (op.operationType === 'delete') mergedById.delete(op.recordId)
              else {
                const localDraft = cachedById.get(op.recordId)
                if (localDraft) mergedById.set(op.recordId, localDraft)
              }
            }
          }

          resolvedPlans = Array.from(mergedById.values())
          await setBibleLocalKV(`service_plans:${scope}`, resolvedPlans)
        }
      } catch {
        // Keep local cache on transient errors
      }
    }

    if (resolvedPlans.length > 0) {
      setPlans(resolvedPlans)
      setActiveId(resolvedPlans[0].id)
      setLoading(false)
      return
    }
    const starter = createStarterPlan()
    setPlans([starter])
    setActiveId(starter.id)
    setLoading(false)
  }, [user?.id])

  useEffect(() => {
    void loadPlans()
  }, [loadPlans])

  useEffect(() => {
    let active = true
    const loadPlannerConfigs = async () => {
      const [secs, mins, songsList, versList] = await Promise.all([
        fetchConfiguredServiceSections(),
        fetchConfiguredMinistries(),
        librarySongs.length === 0 ? listSongsUnified(user?.id) : Promise.resolve(librarySongs),
        libraryVersions.length === 0 ? listSongVersionsUnified(undefined, user?.id) : Promise.resolve(libraryVersions),
      ])
      if (!active) return
      setConfiguredSections(secs)
      setConfiguredMinistries(mins)
      if (librarySongs.length === 0 && songsList.length > 0) {
        setLibrarySongs(songsList)
      }
      if (libraryVersions.length === 0 && versList.length > 0) {
        setLibraryVersions(versList)
      }
    }
    void loadPlannerConfigs()
    const onConfigUpdate = () => {
      void fetchConfiguredServiceSections().then((secs) => {
        if (active) setConfiguredSections(secs)
      })
      void fetchConfiguredMinistries().then((mins) => {
        if (active) setConfiguredMinistries(mins)
      })
    }
    window.addEventListener('lc-planner-config-updated', onConfigUpdate)
    window.addEventListener('lc-ministries-updated', onConfigUpdate)
    return () => {
      active = false
      window.removeEventListener('lc-planner-config-updated', onConfigUpdate)
      window.removeEventListener('lc-ministries-updated', onConfigUpdate)
    }
  }, [user?.id])

  const activePlan = useMemo(
    () => plans.find((p) => p.id === activeId) ?? plans[0],
    [plans, activeId]
  )

  const totalMinutes = useMemo(
    () => (activePlan?.items ?? []).reduce((sum, item) => sum + (Number(item.durationMinutes) || 0), 0),
    [activePlan]
  )

  const updateActivePlan = (updater: (p: ServicePlanDraft) => ServicePlanDraft) => {
    if (!activePlan) return
    setPlans((prev) =>
      prev.map((p) => (p.id === activePlan.id ? { ...updater(p), updatedAt: new Date().toISOString() } : p))
    )
  }

  const handleSave = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!activePlan || !user?.id || saving) return
    const titleCheck = validateRequiredText(activePlan.title, 'Service plan title', {
      minLength: 1,
      maxLength: 160,
    })
    if (!titleCheck.ok) {
      const msg = titleCheck.error || 'Service plan title is required.'
      setNotice(msg)
      showToast(msg, 'error')
      return
    }
    const sanitizedPlan = { ...activePlan, title: titleCheck.value }
    const nextPlans = plans.map((p) => (p.id === activePlan.id ? sanitizedPlan : p))
    setSaving(true)
    const scope = user.id
    const cacheRes = await setBibleLocalKV(`service_plans:${scope}`, nextPlans)
    if (!cacheRes.ok) {
      const outcome = formatSaveOutcomeMessage({
        savedLocally: false,
        localError: cacheRes.error || (isQuotaExceededError(cacheRes.error) ? 'QuotaExceededError' : null),
        itemLabel: 'Service plan',
      })
      setNotice(outcome.text)
      showToast(outcome.text, 'error')
      setSaving(false)
      return
    }
    setPlans(nextPlans)

    const syncRes = await appSyncCoordinator.enqueueOperation({
      userId: user.id,
      entityType: 'service_plan',
      recordId: sanitizedPlan.id,
      operationType: 'upsert',
      baseUpdatedAt: sanitizedPlan.remoteUpdatedAt ?? null,
      payload: {
        title: sanitizedPlan.title,
        serviceDate: sanitizedPlan.serviceDate || null,
        occasion: sanitizedPlan.occasion,
        items: sanitizedPlan.items.map((it) => ({
          ...it,
          notes: encodeServiceItemMeta({
            songName: it.songName,
            hymnNumber: it.hymnNumber,
            sectionLabel: it.sectionLabel,
            songVersionId: it.songVersionId,
            songVersionLabel: it.songVersionLabel,
            plainNotes: it.notes,
          }),
        })),
      },
    })

    if (syncRes.syncedImmediately) {
      const nowIso = new Date().toISOString()
      const updated = nextPlans.map((p) =>
        p.id === sanitizedPlan.id ? { ...p, remoteUpdatedAt: nowIso } : p
      )
      setPlans(updated)
      await setBibleLocalKV(`service_plans:${scope}`, updated)
      const outcome = formatSaveOutcomeMessage({
        savedLocally: true,
        syncedToCloud: true,
        itemLabel: 'Service plan',
      })
      setNotice(outcome.text)
      showToast(outcome.text, 'success')
    } else if (syncRes.conflict) {
      const outcome = formatSaveOutcomeMessage({
        savedLocally: true,
        conflict: true,
        itemLabel: 'Service plan',
      })
      setNotice(outcome.text)
      showToast(outcome.text, 'warning')
    } else {
      const outcome = formatSaveOutcomeMessage({
        savedLocally: true,
        queued: true,
        itemLabel: 'Service plan',
      })
      setNotice(outcome.text)
      showToast(outcome.text, 'info')
    }

    setSaving(false)
    setTimeout(() => setNotice(null), 3500)
  }

  const activeSectionOptions = useMemo(
    () => configuredSections.filter((s) => s.isActive),
    [configuredSections]
  )

  const occasionOptions = useMemo(() => {
    const fromPlans = plans.map((p) => p.occasion).filter(Boolean)
    return Array.from(new Set([...WORSHIP_OCCASIONS, ...fromPlans]))
  }, [plans])

  const assigneeSuggestions = useMemo(() => {
    const fromMinistries = configuredMinistries.filter((m) => m.isActive).map((m) => m.name)
    const fromPlans = plans.flatMap((p) => p.items.map((it) => it.assignedTo)).filter(Boolean)
    return Array.from(new Set([...fromMinistries, ...fromPlans, 'Worship Leader', 'Choir & Band', 'Media Team', 'Pastor / Elder', 'Reader']))
  }, [configuredMinistries, plans])

  const songSuggestions = useMemo(() => {
    const fromPlans = plans.flatMap((p) => p.items.map((it) => it.songName || '')).filter(Boolean)
    const fromLib = librarySongs.map((s) => ({
      value: s.title,
      label: s.title,
      badge: s.original_key || 'C',
      keywords: `${s.artist_name} ${s.category_name}`,
    }))
    return [...fromLib, ...fromPlans]
  }, [librarySongs, plans])

  const addItem = (section: Pick<ServiceSectionTemplate, 'itemType' | 'label' | 'defaultDuration'>) => {
    updateActivePlan((p) => ({
      ...p,
      items: [
        ...p.items,
        {
          id: crypto.randomUUID(),
          itemType: section.itemType,
          sectionLabel: section.label,
          title: section.label,
          songName: '',
          hymnNumber: '',
          durationMinutes: section.defaultDuration || 5,
          bibleReference: '',
          assignedTo: '',
          notes: '',
        },
      ],
    }))
  }

  const moveItem = (idx: number, delta: -1 | 1) => {
    if (!activePlan) return
    const target = idx + delta
    if (target < 0 || target >= activePlan.items.length) return
    updateActivePlan((p) => {
      const next = [...p.items]
      const [m] = next.splice(idx, 1)
      next.splice(target, 0, m)
      return { ...p, items: next }
    })
  }

  const duplicateActivePlan = () => {
    if (!activePlan) return
    const copy: ServicePlanDraft = {
      ...structuredClone(activePlan),
      id: crypto.randomUUID(),
      title: `${activePlan.title} (Copy)`,
      items: activePlan.items.map((i) => ({ ...i, id: crypto.randomUUID() })),
      updatedAt: new Date().toISOString(),
      remoteUpdatedAt: null,
    }
    setPlans((prev) => [copy, ...prev])
    setActiveId(copy.id)
  }

  const confirmDeleteActivePlan = async () => {
    if (!activePlan || !user?.id || saving) return
    setDeleteConfirmOpen(false)
    const targetId = activePlan.id
    const targetTitle = activePlan.title
    const wasSynced = Boolean(activePlan.remoteUpdatedAt)
    const remaining = plans.filter((p) => p.id !== targetId)
    const nextPlans = remaining.length > 0 ? remaining : [createStarterPlan()]
    setPlans(nextPlans)
    setActiveId(nextPlans[0].id)
    await setBibleLocalKV(`service_plans:${user.id}`, remaining)

    if (wasSynced) {
      await appSyncCoordinator.enqueueOperation({
        userId: user.id,
        entityType: 'service_plan',
        recordId: targetId,
        operationType: 'delete',
        baseUpdatedAt: activePlan.remoteUpdatedAt ?? null,
        payload: {},
      })
    }
    showToast(`Deleted service plan "${targetTitle}".`, 'info')
  }

  const handleSaveConfiguredSections = async (nextList: ServiceSectionTemplate[]) => {
    setSavingSections(true)
    const res = await saveConfiguredServiceSections(nextList, user?.id)
    setConfiguredSections(res.sections)
    setSavingSections(false)
    if (res.error) {
      showToast(res.error, 'error')
    } else {
      showToast('Service planner section options updated.', 'success')
    }
  }

  const openSongPicker = async () => {
    setSongPickerOpen(true)
    const [songsList, versList, prefVers] = await Promise.all([
      listSongsUnified(user?.id),
      listSongVersionsUnified(undefined, user?.id),
      getUserPreferredSongVersions(user?.id),
    ])
    setLibrarySongs(songsList)
    setLibraryVersions(versList)
    setPreferredVersions(prefVers)
  }

  const canonicalSongCatalog = useMemo(
    () =>
      buildCanonicalSongCatalog(librarySongs, libraryVersions, {
        userId: user?.id,
        preferredVersionIds: preferredVersions,
      }),
    [librarySongs, libraryVersions, preferredVersions, user?.id]
  )

  const addSongFromLibrary = (song: Song, version?: SongMusicalVersion) => {
    const pickedKey = version?.musicalKey || song.original_key || 'C'
    const pickedBpm = version?.tempoBpm ?? song.tempo_bpm
    const verLabel = version?.versionLabel || `Key ${pickedKey}${pickedBpm ? ` · ${pickedBpm} BPM` : ''}`
    updateActivePlan((p) => ({
      ...p,
      items: [
        ...p.items,
        {
          id: crypto.randomUUID(),
          itemType: 'worship_song',
          sectionLabel: 'Praise / Worship Song',
          title: `${song.title} (${pickedKey}${pickedBpm ? ` • ${pickedBpm} BPM` : ''})`,
          songName: song.title,
          hymnNumber: '',
          durationMinutes: 5,
          songId: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(song.id)
            ? song.id
            : song.slug || song.id,
          songVersionId: version?.id ?? null,
          songVersionSourceKind: version?.sourceKind ?? null,
          songVersionLabel: verLabel,
          bibleReference: song.bible_references || '',
          assignedTo: song.artist_name || 'Song Ministry',
          notes: `Key: ${pickedKey}${pickedBpm ? ` • ${pickedBpm} BPM` : ''}`,
        },
      ],
    }))
    setSongPickerOpen(false)
    showToast(`Added "${song.title}" (${verLabel}) to service setlist.`, 'success')
  }

  const filteredCanonicalSongs = useMemo(() => {
    const results: Array<{ entry: CanonicalSongEntry; matchedVersion: SongMusicalVersion }> = []
    for (const entry of canonicalSongCatalog) {
      const res = matchesCanonicalSongFilter(entry, { query: songSearch })
      if (res.matched) results.push({ entry, matchedVersion: res.matchedVersion })
      if (results.length >= 40) break
    }
    return results
  }, [canonicalSongCatalog, songSearch])

  const generateServicePresentation = async () => {
    if (!activePlan || generatingSlides) return
    setGeneratingSlides(true)
    try {
      const slides: StudioSlide[] = []
      for (let idx = 0; idx < activePlan.items.length; idx += 1) {
        const item = activePlan.items[idx]
        const titleSlide = createDefaultSlide(
          `${idx + 1}. ${item.title}`,
          item.title,
          [item.songVersionLabel, item.bibleReference, item.assignedTo, `${item.durationMinutes} min`]
            .filter(Boolean)
            .join(' • ')
        )
        titleSlide.speakerNotes = item.notes
        slides.push(titleSlide)

        if (item.songId) {
          try {
            const detail = await getSongDetailUnified(item.songId, user?.id, {
              versionId: item.songVersionId,
            })
            if (detail.sections.length > 0) {
              const arranged = expandSongSectionsByArrangement(detail.sections, detail.arrangement)
              const raw = arranged
                .map((entry) => `[${entry.section.section_label}]\n${entry.section.content}`)
                .join('\n\n')
              const lyricSlides = blocksToStudioSlides(parseLyricsToBlocks(raw), 3)
              slides.push(...lyricSlides)
            }
          } catch {
            // Keep title slide if individual song expansion fails
          }
        }
      }

      const deck: PresentationDeck = {
        id: crypto.randomUUID(),
        title: activePlan.title,
        contentCategory: 'event_info',
        aspectRatio: '16:9',
        width: 1920,
        height: 1080,
        unit: 'px',
        headerFooter: {
          showHeader: true,
          eventName: `${activePlan.occasion} • ${activePlan.serviceDate}`,
        },
        slides,
        updatedAt: new Date().toISOString(),
      }
      await persistDeck(deck, user?.id)
      navigate(`/studio?deck=${deck.id}`)
    } finally {
      setGeneratingSlides(false)
    }
  }

  if (loading) return <LoadingState label="Loading Service Planner..." />
  if (!activePlan) return <EmptyState title="No service plans" description="Create a worship service plan." />

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CalendarClock className="h-6 w-6 text-[#8B5CF6]" />
            Worship Service Planner
          </h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Plan complete church service orders with duration estimates, assigned leaders, scriptures, and notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const np = createStarterPlan()
              setPlans((prev) => [np, ...prev])
              setActiveId(np.id)
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] px-3 py-2 text-xs font-semibold hover:border-[#8B5CF6]"
          >
            <Plus className="h-3.5 w-3.5" /> New Plan
          </button>
          <button
            type="button"
            onClick={duplicateActivePlan}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] px-3 py-2 text-xs font-semibold hover:border-[#8B5CF6]"
          >
            <Copy className="h-3.5 w-3.5" /> Duplicate
          </button>
          <button
            type="button"
            disabled={generatingSlides}
            onClick={generateServicePresentation}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 text-[#C4A5FF] px-3 py-2 text-xs font-semibold hover:bg-[#7041A5]/30 disabled:opacity-50"
          >
            <Presentation className="h-3.5 w-3.5" /> {generatingSlides ? 'Building...' : 'Generate Slides'}
          </button>
          <button
            type="button"
            onClick={() => setDeleteConfirmOpen(true)}
            disabled={saving}
            title="Delete current service plan"
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 text-red-300 hover:bg-red-500/15 px-3 py-2 text-xs font-semibold disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete Plan
          </button>
          {isSuperAdmin ? (
            <button
              type="button"
              onClick={() => setSectionConfigModalOpen(true)}
              title="Configure available service sections (Owner & Superadmin)"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 text-[#C4A5FF] hover:bg-[#7041A5]/25 px-3 py-2 text-xs font-semibold"
            >
              <Sliders className="h-3.5 w-3.5" /> Configure Sections
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => handleSave()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save Plan
          </button>
        </div>
      </div>

      {notice ? (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-300">
          {notice}
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Saved Plans List */}
        <aside className="lg:col-span-3 lc-card p-4 space-y-3">
          <p className="text-xs font-bold uppercase tracking-wider text-[#C4A5FF]">Saved Service Plans</p>
          <div className="space-y-2">
            {plans.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setActiveId(p.id)}
                className={`w-full text-left rounded-xl border p-3 text-xs space-y-0.5 transition ${
                  p.id === activePlan.id
                    ? 'border-[#8B5CF6] bg-[#7041A5]/15'
                    : 'border-[var(--lc-border)] bg-[var(--lc-bg)]'
                }`}
              >
                <p className="font-bold truncate">{p.title}</p>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  {p.occasion} • {p.serviceDate}
                </p>
              </button>
            ))}
          </div>
        </aside>

        {/* Active Plan Sequence Builder */}
        <section className="lg:col-span-9 space-y-4">
          <div className="lc-card p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end text-xs">
            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="sp-title" className="font-semibold">Service Title</label>
              <input
                id="sp-title"
                value={activePlan.title}
                onChange={(e) => updateActivePlan((p) => ({ ...p, title: e.target.value }))}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm font-semibold"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="sp-date" className="font-semibold">Service Date</label>
              <input
                id="sp-date"
                type="date"
                value={activePlan.serviceDate}
                onChange={(e) => updateActivePlan((p) => ({ ...p, serviceDate: e.target.value }))}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="sp-occasion" className="font-semibold">Service Type / Occasion</label>
              <SmartCombobox
                id="sp-occasion"
                ariaLabel="Service Type or Occasion"
                value={activePlan.occasion}
                onChange={(val) => updateActivePlan((p) => ({ ...p, occasion: val }))}
                options={occasionOptions}
                placeholder="Select or enter service type..."
                inputClassName="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
              />
            </div>
            <div className="rounded-xl bg-[#7041A5]/15 border border-[#8B5CF6]/35 px-3 py-2 text-center">
              <p className="text-[10px] uppercase text-[#C4A5FF]">Estimated Duration</p>
              <p className="text-lg font-bold">{totalMinutes} min</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => void openSongPicker()}
              className="inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/55 bg-[#7041A5]/20 hover:bg-[#7041A5]/30 px-2.5 py-1.5 text-[11px] font-semibold text-[#C4A5FF]"
            >
              <Music2 className="h-3 w-3" /> + Song from Library
            </button>
            {activeSectionOptions.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => addItem(sec)}
                className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-[11px] font-medium"
              >
                + {sec.label}
              </button>
            ))}
          </div>

          <div className="space-y-2.5">
            {activePlan.items.map((item, idx) => (
              <div
                key={item.id}
                draggable
                onDragStart={() => setDragIdx(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIdx === null || dragIdx === idx) return
                  updateActivePlan((p) => {
                    const next = [...p.items]
                    const [moved] = next.splice(dragIdx, 1)
                    next.splice(idx, 0, moved)
                    return { ...p, items: next }
                  })
                  setDragIdx(null)
                }}
                className="lc-card p-4 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                    <GripVertical className="h-4 w-4 text-[var(--lc-text-muted)] cursor-grab" />
                    <span className="font-mono text-[#C4A5FF] font-bold">{idx + 1}.</span>
                    <span className="rounded-md bg-[#7041A5]/20 px-2 py-0.5 text-[10px] font-semibold text-[#C4A5FF] shrink-0">
                      {item.sectionLabel || configuredSections.find((s) => s.itemType === item.itemType)?.label || item.itemType.replace('_', ' ')}
                    </span>
                    <input
                      value={item.title}
                      onChange={(e) =>
                        updateActivePlan((p) => ({
                          ...p,
                          items: p.items.map((x) => (x.id === item.id ? { ...x, title: e.target.value } : x)),
                        }))
                      }
                      className="flex-1 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5 font-semibold"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={item.durationMinutes}
                      onChange={(e) =>
                        updateActivePlan((p) => ({
                          ...p,
                          items: p.items.map((x) =>
                            x.id === item.id ? { ...x, durationMinutes: Number(e.target.value) } : x
                          ),
                        }))
                      }
                      className="w-16 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1 text-center"
                    />
                    <span className="text-[var(--lc-text-muted)]">min</span>
                    <button type="button" onClick={() => moveItem(idx, -1)} className="p-1 hover:text-[#C4A5FF]">
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => moveItem(idx, 1)} className="p-1 hover:text-[#C4A5FF]">
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateActivePlan((p) => ({ ...p, items: p.items.filter((x) => x.id !== item.id) }))
                      }
                      className="p-1 text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  <SmartCombobox
                    ariaLabel="Song name or hymn"
                    value={item.songName || ''}
                    onChange={(val) =>
                      updateActivePlan((p) => ({
                        ...p,
                        items: p.items.map((x) => (x.id === item.id ? { ...x, songName: val } : x)),
                      }))
                    }
                    options={songSuggestions}
                    placeholder="Song Name (optional)"
                    inputClassName="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    aria-label="Hymn Book Number"
                    value={item.hymnNumber || ''}
                    onChange={(e) =>
                      updateActivePlan((p) => ({
                        ...p,
                        items: p.items.map((x) => (x.id === item.id ? { ...x, hymnNumber: e.target.value } : x)),
                      }))
                    }
                    placeholder="Hymn Book No. (e.g. #493)"
                    className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
                  />
                  <SmartCombobox
                    ariaLabel="Assigned Leader, Ministry, or Team"
                    value={item.assignedTo}
                    onChange={(val) =>
                      updateActivePlan((p) => ({
                        ...p,
                        items: p.items.map((x) => (x.id === item.id ? { ...x, assignedTo: val } : x)),
                      }))
                    }
                    options={assigneeSuggestions}
                    placeholder="Leader / Ministry / Team"
                    inputClassName="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={item.bibleReference}
                    onChange={(e) =>
                      updateActivePlan((p) => ({
                        ...p,
                        items: p.items.map((x) => (x.id === item.id ? { ...x, bibleReference: e.target.value } : x)),
                      }))
                    }
                    placeholder="Scripture Reference (optional)"
                    className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
                  />
                  <input
                    value={item.notes}
                    onChange={(e) =>
                      updateActivePlan((p) => ({
                        ...p,
                        items: p.items.map((x) => (x.id === item.id ? { ...x, notes: e.target.value } : x)),
                      }))
                    }
                    placeholder="Private presenter / transition notes"
                    className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Add Song from Library Modal */}
      {songPickerOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add Worship Song to Setlist"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSongPickerOpen(false)
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="lc-card max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base flex items-center gap-2">
                <Music2 className="h-4 w-4 text-[#C4A5FF]" />
                Add Worship Song to Setlist
              </h2>
              <button
                type="button"
                aria-label="Close song picker"
                onClick={() => setSongPickerOpen(false)}
                className="p-1 text-[var(--lc-text-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
              <input
                type="search"
                value={songSearch}
                onChange={(e) => setSongSearch(e.target.value)}
                placeholder="Search song title, artist, or key..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <div className="max-h-72 overflow-y-auto space-y-2 text-xs">
              {filteredCanonicalSongs.length === 0 ? (
                <p className="text-center text-[var(--lc-text-muted)] py-6">No matching worship songs found.</p>
              ) : (
                filteredCanonicalSongs.map(({ entry, matchedVersion }) => (
                  <div
                    key={entry.canonicalSong.id}
                    className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{entry.canonicalSong.title}</p>
                        <p className="text-[11px] text-[var(--lc-text-muted)] truncate">
                          {entry.canonicalSong.artist_name} • {entry.canonicalSong.language}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => addSongFromLibrary(entry.canonicalSong, matchedVersion)}
                        className="rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-2.5 py-1 font-mono text-[11px] font-bold shrink-0"
                      >
                        + Key {matchedVersion.musicalKey}
                        {matchedVersion.tempoBpm ? ` · ${matchedVersion.tempoBpm}` : ''}
                      </button>
                    </div>
                    {entry.versions.length > 1 ? (
                      <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/5">
                        {entry.versions.map((ver) => (
                          <button
                            key={ver.id}
                            type="button"
                            onClick={() => addSongFromLibrary(entry.canonicalSong, ver)}
                            className="rounded-md border border-[#8B5CF6]/35 bg-[#7041A5]/15 hover:bg-[#7041A5]/35 px-2 py-0.5 text-[10px] font-semibold text-[#C4A5FF]"
                          >
                            Use {ver.versionLabel}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Delete Plan Confirmation Modal */}
      {deleteConfirmOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Service Plan Deletion"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <h2 className="font-bold text-base">Delete service plan?</h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Permanently remove &ldquo;{activePlan.title}&rdquo;? This cannot be undone once synced.
            </p>
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(false)}
                className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDeleteActivePlan()}
                className="rounded-xl bg-red-600 hover:bg-red-500 text-white px-4 py-2 font-semibold"
              >
                Delete Plan
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Owner/Superadmin Configurable Section Types Modal */}
      {sectionConfigModalOpen && isSuperAdmin ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Configure Service Section Types"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="lc-card max-w-2xl w-full p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-bold text-base">Manage Service Planner Sections</h2>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Editing or deactivating section options preserves existing historical service plans automatically.
                </p>
              </div>
              <button type="button" onClick={() => setSectionConfigModalOpen(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                const clean = newSectionLabel.trim()
                if (!clean) return
                const added: ServiceSectionTemplate = {
                  id: `sec-${Date.now().toString(36)}`,
                  itemType: newSectionType,
                  label: clean.slice(0, 60),
                  defaultDuration: Math.max(1, Math.min(180, newSectionDuration || 5)),
                  isActive: true,
                  order: configuredSections.length + 1,
                }
                setNewSectionLabel('')
                void handleSaveConfiguredSections([...configuredSections, added])
              }}
              className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs"
            >
              <input
                required
                value={newSectionLabel}
                onChange={(e) => setNewSectionLabel(e.target.value)}
                placeholder="New section label (e.g. Offertory Hymn)"
                className="sm:col-span-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <input
                type="number"
                min={1}
                max={180}
                aria-label="Default duration minutes"
                value={newSectionDuration}
                onChange={(e) => setNewSectionDuration(Number(e.target.value) || 5)}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2 text-center"
              />
              <select
                value={newSectionType}
                onChange={(e) => setNewSectionType(e.target.value as ServiceItemType)}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              >
                <option value="custom">Custom</option>
                <option value="praise_song">Praise Song</option>
                <option value="worship_song">Worship Song</option>
                <option value="welcome">Welcome</option>
                <option value="opening_prayer">Opening Prayer</option>
                <option value="bible_reading">Bible Reading</option>
                <option value="sermon_slides">Sermon</option>
                <option value="announcements">Announcements</option>
                <option value="closing_prayer">Closing Prayer</option>
              </select>
              <button
                type="submit"
                disabled={savingSections}
                className="rounded-xl bg-[#7041A5] text-white px-3 py-2 font-semibold"
              >
                + Add Section
              </button>
            </form>

            <div className="space-y-2 text-xs">
              {configuredSections.map((sec) => (
                <div key={sec.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                    <input
                      value={sec.label}
                      onChange={(e) =>
                        setConfiguredSections((prev) =>
                          prev.map((x) => (x.id === sec.id ? { ...x, label: e.target.value } : x))
                        )
                      }
                      className="flex-1 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2.5 py-1.5 font-medium"
                    />
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={sec.defaultDuration}
                      onChange={(e) =>
                        setConfiguredSections((prev) =>
                          prev.map((x) => (x.id === sec.id ? { ...x, defaultDuration: Number(e.target.value) || 5 } : x))
                        )
                      }
                      className="w-16 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-1 text-center"
                    />
                    <span className="text-[var(--lc-text-muted)]">min</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={savingSections}
                      onClick={() =>
                        void handleSaveConfiguredSections(
                          configuredSections.map((x) => (x.id === sec.id ? { ...x, isActive: !x.isActive } : x))
                        )
                      }
                      className={`rounded-lg border px-2.5 py-1 font-semibold ${
                        sec.isActive
                          ? 'border-amber-500/35 text-amber-300 hover:bg-amber-500/10'
                          : 'border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/10'
                      }`}
                    >
                      {sec.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                    {!sec.isBuiltIn ? (
                      <button
                        type="button"
                        disabled={savingSections}
                        onClick={() =>
                          void handleSaveConfiguredSections(configuredSections.filter((x) => x.id !== sec.id))
                        }
                        className="rounded-lg border border-red-500/35 text-red-300 hover:bg-red-500/10 px-2.5 py-1 font-semibold"
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => void handleSaveConfiguredSections(configuredSections)}
                disabled={savingSections}
                className="rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
              >
                {savingSections ? 'Saving...' : 'Save Section Options'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
