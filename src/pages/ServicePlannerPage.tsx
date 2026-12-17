import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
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
  Trash2,
  X,
} from 'lucide-react'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { validateRequiredText } from '../lib/formValidation'
import { blocksToStudioSlides, parseLyricsToBlocks } from '../lib/lyricSplitter'
import { expandSongSectionsByArrangement } from '../lib/songArrangement'
import { supabase } from '../lib/supabase'
import { formatSaveOutcomeMessage, isQuotaExceededError } from '../lib/toastMessages'
import { WORSHIP_OCCASIONS } from '../lib/utils'
import { getBibleLocalKV, getSyncQueueForUser, setBibleLocalKV } from '../services/localCache'
import { getSongDetailUnified, listSongsUnified } from '../services/songStore'
import { persistDeck } from '../services/studioStore'
import { appSyncCoordinator } from '../services/syncEngine'
import type { Song } from '../types/database'
import { createDefaultSlide, type PresentationDeck, type StudioSlide } from '../types/studio'

type ServiceItemType =
  | 'welcome'
  | 'opening_prayer'
  | 'praise_song'
  | 'worship_song'
  | 'bible_reading'
  | 'sermon_slides'
  | 'announcements'
  | 'closing_prayer'
  | 'custom'

interface ServicePlanItemDraft {
  id: string
  itemType: ServiceItemType
  title: string
  durationMinutes: number
  songId?: string | null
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

const ITEM_TYPE_LABELS: { value: ServiceItemType; label: string }[] = [
  { value: 'welcome', label: 'Welcome' },
  { value: 'opening_prayer', label: 'Opening Prayer' },
  { value: 'praise_song', label: 'Praise & Worship Song' },
  { value: 'worship_song', label: 'Adoration / Worship Song' },
  { value: 'bible_reading', label: 'Bible Reading' },
  { value: 'sermon_slides', label: 'Sermon / Reflection' },
  { value: 'announcements', label: 'Church Announcements' },
  { value: 'closing_prayer', label: 'Closing Prayer' },
  { value: 'custom', label: 'Custom Section' },
]

function createStarterPlan(): ServicePlanDraft {
  return {
    id: crypto.randomUUID(),
    title: 'Sunday Morning Worship Service',
    serviceDate: new Date().toISOString().slice(0, 10),
    occasion: 'Sunday Worship',
    items: [
      { id: crypto.randomUUID(), itemType: 'welcome', title: 'Welcome & Call to Worship', durationMinutes: 5, bibleReference: 'Psalm 100:1-5', assignedTo: 'Worship Leader', notes: '' },
      { id: crypto.randomUUID(), itemType: 'opening_prayer', title: 'Opening Prayer', durationMinutes: 3, bibleReference: '', assignedTo: 'Pastor / Elder', notes: '' },
      { id: crypto.randomUUID(), itemType: 'praise_song', title: 'Praise Anthem — Come, Thou Fount', durationMinutes: 6, bibleReference: '', assignedTo: 'Worship Team', notes: 'Key of D' },
      { id: crypto.randomUUID(), itemType: 'worship_song', title: 'Adoration — Holy, Holy, Holy', durationMinutes: 6, bibleReference: 'Revelation 4:8', assignedTo: 'Choir & Band', notes: 'Key of D' },
      { id: crypto.randomUUID(), itemType: 'bible_reading', title: 'Scripture Reading', durationMinutes: 5, bibleReference: 'John 3:16-21', assignedTo: 'Reader', notes: '' },
      { id: crypto.randomUUID(), itemType: 'sermon_slides', title: 'Sermon & Reflection', durationMinutes: 30, bibleReference: '', assignedTo: 'Preacher', notes: '' },
      { id: crypto.randomUUID(), itemType: 'announcements', title: 'Church Announcements', durationMinutes: 5, bibleReference: '', assignedTo: 'Media Team', notes: '' },
      { id: crypto.randomUUID(), itemType: 'closing_prayer', title: 'Closing Prayer & Benediction', durationMinutes: 4, bibleReference: 'Numbers 6:24-26', assignedTo: 'Pastor', notes: '' },
    ],
    updatedAt: new Date().toISOString(),
  }
}

export function ServicePlannerPage() {
  const { user } = useAuth()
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
  const [songSearch, setSongSearch] = useState('')
  const [generatingSlides, setGeneratingSlides] = useState(false)

  const loadPlans = useCallback(async () => {
    setLoading(true)
    if (!user?.id) {
      setPlans([])
      setLoading(false)
      return
    }
    const scope = user.id
    const cached = (await getBibleLocalKV<ServicePlanDraft[]>(`service_plans:${scope}`)) ?? []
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

        if (remotePlans && remotePlans.length > 0) {
          const planIds = remotePlans.map((p) => p.id as string)
          const { data: remoteItems } = await supabase
            .from('service_plan_items')
            .select('*')
            .in('service_plan_id', planIds)
            .order('sort_order', { ascending: true })

          const itemsByPlan = new Map<string, ServicePlanItemDraft[]>()
          for (const it of remoteItems ?? []) {
            const pid = it.service_plan_id as string
            const list = itemsByPlan.get(pid) ?? []
            list.push({
              id: it.id as string,
              itemType: (it.item_type as ServiceItemType) || 'custom',
              title: (it.title as string) || 'Section',
              durationMinutes: Number(it.duration_minutes) || 5,
              songId: (it.song_id as string | null) ?? null,
              bibleReference: (it.bible_reference as string) || '',
              assignedTo: (it.assigned_to as string) || '',
              notes: (it.notes as string) || '',
            })
            itemsByPlan.set(pid, list)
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
        items: sanitizedPlan.items,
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

  const addItem = (itemType: ServiceItemType) => {
    const label = ITEM_TYPE_LABELS.find((t) => t.value === itemType)?.label || 'Section'
    updateActivePlan((p) => ({
      ...p,
      items: [
        ...p.items,
        {
          id: crypto.randomUUID(),
          itemType,
          title: label,
          durationMinutes: 5,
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
    }
    setPlans((prev) => [copy, ...prev])
    setActiveId(copy.id)
  }

  const openSongPicker = async () => {
    setSongPickerOpen(true)
    if (librarySongs.length === 0) {
      setLibrarySongs(await listSongsUnified(user?.id))
    }
  }

  const addSongFromLibrary = (song: Song) => {
    updateActivePlan((p) => ({
      ...p,
      items: [
        ...p.items,
        {
          id: crypto.randomUUID(),
          itemType: 'worship_song',
          title: `${song.title} (${song.original_key || 'C'})`,
          durationMinutes: 5,
          songId: song.slug || song.id,
          bibleReference: song.bible_references || '',
          assignedTo: song.artist_name || 'Worship Team',
          notes: `Key: ${song.original_key || 'C'}${song.tempo_bpm ? ` • ${song.tempo_bpm} BPM` : ''}`,
        },
      ],
    }))
    setSongPickerOpen(false)
    showToast(`Added "${song.title}" to service setlist.`, 'success')
  }

  const filteredSongs = useMemo(() => {
    const q = songSearch.trim().toLowerCase()
    if (!q) return librarySongs.slice(0, 40)
    return librarySongs
      .filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.artist_name.toLowerCase().includes(q) ||
          s.original_key.toLowerCase().includes(q)
      )
      .slice(0, 40)
  }, [librarySongs, songSearch])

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
          [item.bibleReference, item.assignedTo, `${item.durationMinutes} min`].filter(Boolean).join(' • ')
        )
        titleSlide.speakerNotes = item.notes
        slides.push(titleSlide)

        if (item.songId) {
          try {
            const detail = await getSongDetailUnified(item.songId, user?.id)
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
          {!user ? (
            <p className="text-[11px] text-[var(--lc-text-muted)] pt-2 border-t border-[var(--lc-border)]">
              <Link to="/auth" className="text-[#C4A5FF] underline">
                Sign in
              </Link>{' '}
              to sync service plans to your church workspace.
            </p>
          ) : null}
        </aside>

        {/* Active Plan Sequence Builder */}
        <section className="lg:col-span-9 space-y-4">
          <div className="lc-card p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end text-xs">
            <div className="sm:col-span-2 space-y-1">
              <label className="font-semibold">Service Title</label>
              <input
                value={activePlan.title}
                onChange={(e) => updateActivePlan((p) => ({ ...p, title: e.target.value }))}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm font-semibold"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold">Occasion</label>
              <select
                value={activePlan.occasion}
                onChange={(e) => updateActivePlan((p) => ({ ...p, occasion: e.target.value }))}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              >
                {WORSHIP_OCCASIONS.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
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
            {ITEM_TYPE_LABELS.map((it) => (
              <button
                key={it.value}
                type="button"
                onClick={() => addItem(it.value)}
                className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-[11px] font-medium"
              >
                + {it.label}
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

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    value={item.assignedTo}
                    onChange={(e) =>
                      updateActivePlan((p) => ({
                        ...p,
                        items: p.items.map((x) => (x.id === item.id ? { ...x, assignedTo: e.target.value } : x)),
                      }))
                    }
                    placeholder="Leader / Musician / Team"
                    className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base flex items-center gap-2">
                <Music2 className="h-4 w-4 text-[#C4A5FF]" />
                Add Worship Song to Setlist
              </h2>
              <button
                type="button"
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
              {filteredSongs.length === 0 ? (
                <p className="text-center text-[var(--lc-text-muted)] py-6">No matching worship songs found.</p>
              ) : (
                filteredSongs.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => addSongFromLibrary(s)}
                    className="w-full text-left rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2 transition"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{s.title}</p>
                      <p className="text-[11px] text-[var(--lc-text-muted)] truncate">
                        {s.artist_name} • {s.language}
                      </p>
                    </div>
                    <span className="rounded-lg bg-[#7041A5]/20 text-[#C4A5FF] px-2.5 py-1 font-mono font-bold shrink-0">
                      {s.original_key || 'C'}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
