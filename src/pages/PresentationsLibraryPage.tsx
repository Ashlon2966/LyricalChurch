import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  Clock3,
  Copy,
  Edit3,
  FilePlus2,
  FolderKanban,
  Globe,
  Heart,
  LayoutTemplate,
  Lock,
  Maximize2,
  Music2,
  Pencil,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react'
import { TemplateEditorModal } from '../components/studio/TemplateEditorModal'
import { StudioTemplateGalleryModal, TemplateThumbnail } from '../components/studio/TemplatePreviewModal'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import {
  canSubmitPresentationForReview,
  canWithdrawPresentation,
  filterAndSortDeckSummaries,
  getPresentationPublicationStatus,
  isPresentationContentLocked,
  matchesDeckLibraryFilter,
  type DeckLibraryFilter,
  type DeckSortMode,
  type PresentationProjectSummary,
} from '../lib/deckManager'
import { createBlankDeck } from '../lib/studioLifecycle'
import { applyTemplateToDeck } from '../lib/templateLibrary'
import { getUserLikedContentIds } from '../services/communityStore'
import {
  getFavouriteSongIds,
  getFavouriteTemplateIds,
  getSeedOverrideTargetId,
  isStarterTemplateId,
  listSongsUnified,
  listTemplatesUnified,
  saveUserTemplateUnified,
  toggleFavouriteSongUnified,
  toggleFavouriteTemplateUnified,
} from '../services/songStore'
import {
  deleteDeckExplicit,
  duplicateDeckExplicit,
  listDeckProjectsUnified,
  renameDeckExplicit,
  saveDeckExplicit,
  submitPresentationForReview,
  withdrawPresentationPublication,
} from '../services/studioStore'
import type { PresentationPublicationStatus, Song, Template } from '../types/database'
import type { PresentationDeck } from '../types/studio'

type LibrarySectionTab = 'all' | 'presentations' | 'liked_songs' | 'liked_templates'

const STATUS_BADGES: Record<
  PresentationPublicationStatus,
  { label: string; className: string; icon: typeof Lock }
> = {
  draft: {
    label: 'Private Draft',
    className: 'bg-white/10 text-[var(--lc-text-muted)] border-[var(--lc-border)]',
    icon: Lock,
  },
  under_review: {
    label: 'Under Review (Locked)',
    className: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    icon: Clock3,
  },
  published: {
    label: 'Published (Global)',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    icon: Globe,
  },
  rejected: {
    label: 'Changes Requested',
    className: 'bg-red-500/15 text-red-300 border-red-500/40',
    icon: ShieldAlert,
  },
}

export function PresentationsLibraryPage() {
  const { user, isSuperAdmin, isPlatformOwner, isSuspended } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const userId = user?.id ?? null
  const canGlobalEditTemplates = isSuperAdmin || isPlatformOwner

  const [projects, setProjects] = useState<PresentationProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [sectionTab, setSectionTab] = useState<LibrarySectionTab>('all')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<DeckLibraryFilter>('all')
  const [sortMode, setSortMode] = useState<DeckSortMode>('updated_desc')

  const [renameTarget, setRenameTarget] = useState<PresentationDeck | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<PresentationDeck | null>(null)

  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [templates, setTemplates] = useState<Template[]>([])
  const [editTemplateTarget, setEditTemplateTarget] = useState<Template | null>(null)

  const [favSongIds, setFavSongIds] = useState<Set<string>>(new Set())
  const [likedSongIds, setLikedSongIds] = useState<Set<string>>(new Set())
  const [favTemplateIds, setFavTemplateIds] = useState<Set<string>>(new Set())
  const [likedTemplateIds, setLikedTemplateIds] = useState<Set<string>>(new Set())
  const [songsCatalog, setSongsCatalog] = useState<Song[]>([])

  const loadProjects = useCallback(async () => {
    if (!userId) {
      setProjects([])
      setSongsCatalog([])
      setFavSongIds(new Set())
      setLikedSongIds(new Set())
      setFavTemplateIds(new Set())
      setLikedTemplateIds(new Set())
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [list, allSongs, allTemplates, fSongs, lSongs, fTpls, lTpls] = await Promise.all([
        listDeckProjectsUnified(userId),
        listSongsUnified(userId),
        listTemplatesUnified(userId),
        getFavouriteSongIds(userId),
        getUserLikedContentIds(userId, 'song'),
        getFavouriteTemplateIds(userId),
        getUserLikedContentIds(userId, 'template'),
      ])
      setProjects(list)
      setSongsCatalog(allSongs)
      setTemplates(allTemplates)
      setFavSongIds(fSongs)
      setLikedSongIds(lSongs)
      setFavTemplateIds(fTpls)
      setLikedTemplateIds(lTpls)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your presentations.')
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  const filteredProjects = useMemo(() => {
    const sorted = filterAndSortDeckSummaries(projects, query, sortMode)
    return sorted.filter((item) => matchesDeckLibraryFilter(getPresentationPublicationStatus(item.deck), statusFilter))
  }, [projects, query, sortMode, statusFilter])

  const statusCounts = useMemo(() => {
    const counts: Record<'all' | 'draft' | 'in_progress' | 'submitted' | 'under_review' | 'rejected', number> = {
      all: projects.length,
      draft: 0,
      in_progress: 0,
      submitted: 0,
      under_review: 0,
      rejected: 0,
    }
    for (const item of projects) {
      const st = getPresentationPublicationStatus(item.deck)
      if (st === 'draft') counts.draft += 1
      else if (st === 'under_review') {
        counts.in_progress += 1
        counts.under_review += 1
      } else if (st === 'rejected') {
        counts.in_progress += 1
        counts.rejected += 1
      } else if (st === 'published') {
        counts.submitted += 1
      }
    }
    return counts
  }, [projects])

  const favouriteOrLikedSongs = useMemo(() => {
    const q = query.trim().toLowerCase()
    return songsCatalog.filter((song) => {
      const matchesSaved = favSongIds.has(song.id) || likedSongIds.has(song.id)
      if (!matchesSaved) return false
      if (!q) return true
      return (
        song.title.toLowerCase().includes(q) ||
        song.artist_name.toLowerCase().includes(q) ||
        song.original_key.toLowerCase().includes(q)
      )
    })
  }, [songsCatalog, favSongIds, likedSongIds, query])

  const favouriteOrLikedTemplates = useMemo(() => {
    const q = query.trim().toLowerCase()
    return templates.filter((tpl) => {
      const matchesSaved = favTemplateIds.has(tpl.id) || likedTemplateIds.has(tpl.id)
      if (!matchesSaved) return false
      if (!q) return true
      return tpl.title.toLowerCase().includes(q) || tpl.category.toLowerCase().includes(q)
    })
  }, [templates, favTemplateIds, likedTemplateIds, query])

  const openTemplatesPicker = async () => {
    setTemplatesOpen(true)
    if (templates.length === 0) {
      setTemplates(await listTemplatesUnified(userId))
    }
  }

  const handleApplyTemplateNew = async (tpl: Template) => {
    if (!userId) return
    const next = applyTemplateToDeck(createBlankDeck({ title: tpl.title || 'Worship Presentation' }), tpl)
    const created: PresentationDeck = {
      ...next,
      id: crypto.randomUUID(),
      createdBy: userId,
      isPublic: false,
      publicationStatus: 'draft',
      remoteUpdatedAt: null,
    }
    const res = await saveDeckExplicit(created, userId)
    if (!res.ok || !res.savedDeck) {
      showToast(res.error || 'Could not create presentation from template.', 'error')
      return
    }
    setTemplatesOpen(false)
    showToast(`Created "${res.savedDeck.title}" from template.`, 'success')
    navigate(`/studio?deck=${res.savedDeck.id}`)
  }

  const handleRenameSubmit = async () => {
    if (!renameTarget || !userId || busyId) return
    setBusyId(renameTarget.id)
    try {
      const res = await renameDeckExplicit(renameTarget, renameDraft, userId)
      if (!res.ok) {
        showToast(res.error || 'Could not rename presentation.', 'error')
        return
      }
      setRenameTarget(null)
      showToast('Presentation renamed.', 'success')
      await loadProjects()
    } finally {
      setBusyId(null)
    }
  }

  const handleDuplicate = async (source: PresentationDeck) => {
    if (!userId || busyId) return
    setBusyId(source.id)
    try {
      const res = await duplicateDeckExplicit(source, userId)
      if (!res.ok) {
        showToast(res.error || 'Could not duplicate presentation.', 'error')
        return
      }
      showToast(`Duplicated "${source.title}" as a private draft.`, 'success')
      await loadProjects()
    } finally {
      setBusyId(null)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !userId || busyId) return
    setBusyId(deleteTarget.id)
    try {
      const res = await deleteDeckExplicit(deleteTarget, userId)
      if (!res.ok) {
        showToast(res.error || 'Could not delete presentation.', 'error')
        return
      }
      setDeleteTarget(null)
      showToast(
        res.error ? `Removed locally (${res.error})` : 'Presentation deleted.',
        res.error ? 'warning' : 'info'
      )
      await loadProjects()
    } finally {
      setBusyId(null)
    }
  }

  const handleSubmitForReview = async (deck: PresentationDeck) => {
    if (!userId || busyId) return
    setBusyId(deck.id)
    try {
      const res = await submitPresentationForReview(deck, userId)
      if (!res.ok) {
        showToast(res.error || 'Could not submit for review.', 'error')
        return
      }
      showToast('Submitted for administrator publication review. Editing is locked until reviewed.', 'success')
      await loadProjects()
    } finally {
      setBusyId(null)
    }
  }

  const handleWithdraw = async (deck: PresentationDeck) => {
    if (!userId || busyId) return
    setBusyId(deck.id)
    try {
      const res = await withdrawPresentationPublication(deck, userId)
      if (!res.ok) {
        showToast(res.error || 'Could not withdraw presentation.', 'error')
        return
      }
      showToast('Returned presentation to private draft. Editing is now unlocked.', 'info')
      await loadProjects()
    } finally {
      setBusyId(null)
    }
  }

  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine

  return (
    <div className="space-y-6">
      {/* Header & Primary Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FolderKanban className="h-6 w-6 text-[#8B5CF6]" />
            Presentation Library
          </h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Organize worship slide decks, track private drafts vs published reviews, and launch any deck in Presentation Studio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void openTemplatesPicker()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 text-[#C4A5FF] px-3.5 py-2 text-xs font-semibold transition"
          >
            <LayoutTemplate className="h-3.5 w-3.5" />
            New from Template
          </button>
          <Link
            to="/studio?blank=1"
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] hover:brightness-110 text-white px-4 py-2 text-xs font-semibold shadow-md transition"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            New Blank Presentation
          </Link>
        </div>
      </div>

      {/* Dedicated Hub Navigation Tabs */}
      <div className="flex flex-wrap gap-2 text-xs">
        {(
          [
            { id: 'all', label: `All Space (${projects.length + favouriteOrLikedSongs.length + favouriteOrLikedTemplates.length})` },
            { id: 'presentations', label: `Presentations (${projects.length})` },
            { id: 'liked_songs', label: `Favourite & Liked Songs (${favouriteOrLikedSongs.length})` },
            { id: 'liked_templates', label: `Favourite & Liked Templates (${favouriteOrLikedTemplates.length})` },
          ] as const
        ).map((sec) => (
          <button
            key={sec.id}
            type="button"
            onClick={() => setSectionTab(sec.id)}
            className={`rounded-xl px-3.5 py-2 font-semibold border transition ${
              sectionTab === sec.id
                ? 'bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] border-[#8B5CF6] text-white shadow'
                : 'border-[var(--lc-border)] bg-[var(--lc-surface)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6]/60'
            }`}
          >
            {sec.label}
          </button>
        ))}
      </div>

      {/* Filter Pills + Search + Sort */}
      <div className="lc-card p-4 space-y-3">
        {(sectionTab === 'all' || sectionTab === 'presentations') ? (
          <div className="flex flex-wrap gap-2 text-xs">
            {(
              [
                { id: 'all', label: `All Decks (${statusCounts.all})` },
                { id: 'draft', label: `Drafts (${statusCounts.draft})` },
                {
                  id: 'in_progress',
                  label: `In Progress (${statusCounts.in_progress})${
                    statusCounts.in_progress > 0
                      ? ` · ${statusCounts.under_review} review / ${statusCounts.rejected} changes`
                      : ''
                  }`,
                },
                { id: 'submitted', label: `Submitted / Published (${statusCounts.submitted})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-xl px-3 py-1.5 font-semibold border transition ${
                  statusFilter === tab.id
                    ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                    : 'border-[var(--lc-border)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6]/60'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : null}

        <div className="flex flex-col sm:flex-row gap-2.5 text-xs">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--lc-text-muted)]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your presentations, favourite songs, or templates..."
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-10 pr-3 py-2 text-sm"
            />
          </div>
          <select
            aria-label="Sort presentations"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as DeckSortMode)}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 font-semibold"
          >
            <option value="updated_desc">Recently Updated</option>
            <option value="title_asc">Title (A–Z)</option>
            <option value="title_desc">Title (Z–A)</option>
          </select>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-4 text-xs text-red-300 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => void loadProjects()} className="underline font-semibold">
            Retry
          </button>
        </div>
      ) : null}

      {loading ? (
        <LoadingState label="Loading your presentations, favourite songs & templates..." />
      ) : (
        <div className="space-y-8">
          {(sectionTab === 'all' || sectionTab === 'presentations') ? (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <FolderKanban className="h-4 w-4 text-[#C4A5FF]" />
                  <span>
                    {statusFilter === 'draft'
                      ? 'Drafts'
                      : statusFilter === 'in_progress'
                        ? 'In Progress (Review & Changes)'
                        : statusFilter === 'submitted'
                          ? 'Submitted & Published Decks'
                          : 'Your Presentations'}
                  </span>
                </h2>
                <span className="text-xs text-[var(--lc-text-muted)]">{filteredProjects.length} decks</span>
              </div>
              {filteredProjects.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" />}
          title={projects.length === 0 ? 'No presentations yet' : 'No matching presentations'}
          description={
            projects.length === 0
              ? 'Start with a blank worship canvas or pick a professionally designed template.'
              : 'Try adjusting your search query or publication status filter.'
          }
          action={
            <Link
              to="/studio?blank=1"
              className="inline-flex rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
            >
              Create Blank Presentation
            </Link>
          }
        />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {filteredProjects.map((item) => {
                    const deck = item.deck
                    const pubStatus = getPresentationPublicationStatus(deck)
                    const badge = STATUS_BADGES[pubStatus]
                    const BadgeIcon = badge.icon
                    const lockInfo = isPresentationContentLocked({ deck, userId })
                    const submitCheck = canSubmitPresentationForReview({
                      deck,
                      userId,
                      isOnline,
                      isSuspended,
                    })
                    const withdrawCheck = canWithdrawPresentation({ deck, userId, isOnline, isSuspended })
                    const canDelete = pubStatus === 'draft' || pubStatus === 'rejected'
                    const isBusy = busyId === deck.id

                    return (
                      <div
                        key={deck.id}
                        className="lc-card lc-hover-card p-4 flex flex-col justify-between gap-4 border-[var(--lc-border)]"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="font-bold text-base truncate" title={deck.title}>
                                {deck.title}
                              </h3>
                              <p className="text-[11px] text-[var(--lc-text-muted)]">
                                {deck.slides.length} {deck.slides.length === 1 ? 'slide' : 'slides'} • {deck.aspectRatio} ({deck.width}×{deck.height})
                              </p>
                            </div>

                            {item.syncStatus === 'conflict' ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 shrink-0">
                                Version Conflict — Open Notifications
                              </span>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                            >
                              <BadgeIcon className="h-3 w-3" />
                              {badge.label}
                            </span>
                            <span className="text-[11px] text-[var(--lc-text-muted)]">
                              Updated {deck.updatedAt ? new Date(deck.updatedAt).toLocaleDateString() : '—'}
                            </span>
                          </div>

                          {pubStatus === 'rejected' && deck.reviewNote ? (
                            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-2.5 text-[11px] text-red-200">
                              <span className="font-semibold">Reviewer Feedback:</span> {deck.reviewNote}
                            </div>
                          ) : null}

                          {item.syncStatus === 'conflict' && item.syncError ? (
                            <p className="text-[11px] text-amber-300">{item.syncError}</p>
                          ) : null}
                        </div>

                        <div className="space-y-2 pt-2 border-t border-[var(--lc-border)] text-xs">
                          <div className="flex flex-wrap gap-1.5">
                            <Link
                              to={`/studio?deck=${deck.id}`}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-2 font-semibold transition"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              {lockInfo.locked ? 'Inspect in Editor' : 'Open Editor'}
                            </Link>
                            <Link
                              to={`/present/${deck.id}`}
                              className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 font-semibold transition"
                            >
                              <Maximize2 className="h-3.5 w-3.5 text-[#C4A5FF]" />
                              Present
                            </Link>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex flex-wrap gap-1">
                              <button
                                type="button"
                                disabled={isBusy || lockInfo.locked}
                                title={lockInfo.reason || 'Rename presentation'}
                                onClick={() => {
                                  setRenameTarget(deck)
                                  setRenameDraft(deck.title)
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] px-2 py-1 text-[11px] hover:border-[#8B5CF6] disabled:opacity-40"
                              >
                                <Pencil className="h-3 w-3" />
                                Rename
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDuplicate(deck)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] px-2 py-1 text-[11px] hover:border-[#8B5CF6] disabled:opacity-40"
                              >
                                <Copy className="h-3 w-3" />
                                Duplicate
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || !canDelete}
                                title={
                                  canDelete
                                    ? 'Delete presentation'
                                    : 'Withdraw published or in-review presentation to draft before deleting'
                                }
                                onClick={() => setDeleteTarget(deck)}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 text-red-300 px-2 py-1 text-[11px] hover:bg-red-500/15 disabled:opacity-40"
                              >
                                <Trash2 className="h-3 w-3" />
                                Delete
                              </button>
                            </div>

                            {pubStatus === 'draft' || pubStatus === 'rejected' ? (
                              <button
                                type="button"
                                disabled={isBusy || !submitCheck.allowed}
                                title={submitCheck.reason || 'Submit this presentation for public review & publishing'}
                                onClick={() => void handleSubmitForReview(deck)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/25 border border-emerald-500/40 text-emerald-200 px-2.5 py-1 text-[11px] font-semibold hover:bg-emerald-600/35 disabled:opacity-45"
                              >
                                <Send className="h-3 w-3" />
                                {pubStatus === 'rejected' ? 'Resubmit Review' : 'Submit Review'}
                              </button>
                            ) : withdrawCheck.allowed ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleWithdraw(deck)}
                                className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 px-2.5 py-1 text-[11px] font-semibold hover:bg-amber-500/30 disabled:opacity-40"
                              >
                                <Undo2 className="h-3 w-3" />
                                Withdraw to Draft
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          ) : null}

          {(sectionTab === 'all' || sectionTab === 'liked_songs') ? (
            <section className="space-y-3 pt-2 border-t border-[var(--lc-border)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Heart className="h-4 w-4 text-pink-400 fill-current" />
                  Favourite &amp; Liked Songs ({favouriteOrLikedSongs.length})
                </h2>
                <Link to="/songs" className="text-xs font-semibold text-[#C4A5FF] hover:underline">
                  Explore All Worship Songs →
                </Link>
              </div>
              {favouriteOrLikedSongs.length === 0 ? (
                <div className="lc-card p-6 text-center space-y-2 text-xs text-[var(--lc-text-muted)]">
                  <p>No favourite or liked songs yet. Heart or like any worship song in Song Library to pin it here for quick Sunday prep.</p>
                  <Link to="/songs" className="inline-flex items-center gap-1 rounded-xl bg-[#7041A5] text-white px-3.5 py-2 font-semibold">
                    <Music2 className="h-3.5 w-3.5" /> Browse Song Library
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {favouriteOrLikedSongs.map((song) => {
                    const isFav = favSongIds.has(song.id)
                    const isLiked = likedSongIds.has(song.id)
                    return (
                      <div key={song.id} className="lc-card lc-hover-card p-4 flex flex-col justify-between gap-3">
                        <div className="flex items-start gap-3">
                          {song.cover_url ? (
                            <img src={song.cover_url} alt={song.title} className="h-12 w-12 rounded-xl object-cover border border-white/10 shrink-0" />
                          ) : (
                            <div className="h-12 w-12 rounded-xl bg-[#7041A5]/20 flex items-center justify-center text-[#C4A5FF] shrink-0">
                              <Music2 className="h-5 w-5" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <h3 className="font-bold text-sm truncate">{song.title}</h3>
                            <p className="text-xs text-[var(--lc-text-muted)] truncate">
                              {song.artist_name} • Key {song.original_key}
                            </p>
                            <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                              {isFav ? (
                                <span className="rounded-full bg-pink-500/20 border border-pink-400/35 text-pink-300 px-2 py-0.5">
                                  Favourited
                                </span>
                              ) : null}
                              {isLiked ? (
                                <span className="rounded-full bg-[#7041A5]/25 border border-[#8B5CF6]/40 text-[#C4A5FF] px-2 py-0.5">
                                  Liked
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--lc-border)] text-xs">
                          <Link
                            to={`/songs/${song.slug}`}
                            className="flex-1 text-center rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] py-1.5 font-semibold"
                          >
                            View Lyrics &amp; Chords
                          </Link>
                          <Link
                            to={`/studio?song=${song.slug}`}
                            className="inline-flex items-center gap-1 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 font-semibold"
                          >
                            <Sparkles className="h-3.5 w-3.5" /> Slides
                          </Link>
                          {isFav && userId ? (
                            <button
                              type="button"
                              title="Remove from Favourites"
                              onClick={async () => {
                                await toggleFavouriteSongUnified(song.id, userId)
                                setFavSongIds((prev) => {
                                  const next = new Set(prev)
                                  next.delete(song.id)
                                  return next
                                })
                                showToast(`Removed "${song.title}" from favourites.`, 'info')
                              }}
                              className="p-1.5 rounded-lg border border-pink-500/35 text-pink-300 hover:bg-pink-500/15"
                            >
                              <Heart className="h-3.5 w-3.5 fill-current" />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          ) : null}

          {(sectionTab === 'all' || sectionTab === 'liked_templates') ? (
            <section className="space-y-3 pt-2 border-t border-[var(--lc-border)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <LayoutTemplate className="h-4 w-4 text-[#C4A5FF]" />
                  Favourite &amp; Liked Templates ({favouriteOrLikedTemplates.length})
                </h2>
                <Link to="/templates" className="text-xs font-semibold text-[#C4A5FF] hover:underline">
                  Explore All Templates →
                </Link>
              </div>
              {favouriteOrLikedTemplates.length === 0 ? (
                <div className="lc-card p-6 text-center space-y-2 text-xs text-[var(--lc-text-muted)]">
                  <p>No favourite or liked presentation templates yet. Heart or like any template to keep it one click away.</p>
                  <Link to="/templates" className="inline-flex items-center gap-1 rounded-xl bg-[#7041A5] text-white px-3.5 py-2 font-semibold">
                    <LayoutTemplate className="h-3.5 w-3.5" /> Browse Templates
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {favouriteOrLikedTemplates.map((tpl) => {
                    const isFav = favTemplateIds.has(tpl.id)
                    const isLiked = likedTemplateIds.has(tpl.id)
                    const canEditTpl =
                      Boolean(userId && !isSuspended) &&
                      (canGlobalEditTemplates ||
                        (!isStarterTemplateId(tpl.id) && tpl.creator_id === userId && !tpl.is_featured && !tpl.is_platform_approved))
                    return (
                      <div key={tpl.id} className="lc-card lc-hover-card p-4 flex flex-col justify-between gap-3">
                        <div className="space-y-2.5">
                          <TemplateThumbnail template={tpl} />
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="font-bold text-sm truncate">{tpl.title}</h3>
                              <p className="text-[11px] text-[var(--lc-text-muted)]">
                                {tpl.category} • {tpl.slide_count} slides
                              </p>
                            </div>
                            <div className="flex flex-wrap gap-1 text-[10px] font-semibold">
                              {isFav ? (
                                <span className="rounded-full bg-pink-500/20 border border-pink-400/35 text-pink-300 px-2 py-0.5">
                                  Favourited
                                </span>
                              ) : null}
                              {isLiked ? (
                                <span className="rounded-full bg-[#7041A5]/25 border border-[#8B5CF6]/40 text-[#C4A5FF] px-2 py-0.5">
                                  Liked
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--lc-border)] text-xs">
                          <button
                            type="button"
                            onClick={() => void handleApplyTemplateNew(tpl)}
                            className="flex-1 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white py-1.5 px-3 font-semibold"
                          >
                            Use Template
                          </button>
                          {canEditTpl ? (
                            <button
                              type="button"
                              onClick={() => setEditTemplateTarget(tpl)}
                              className="inline-flex items-center gap-1 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 text-[#C4A5FF] px-3 py-1.5 font-semibold"
                            >
                              <Edit3 className="h-3.5 w-3.5" /> Edit
                            </button>
                          ) : null}
                          {isFav && userId ? (
                            <button
                              type="button"
                              title="Remove from Favourites"
                              onClick={async () => {
                                await toggleFavouriteTemplateUnified(tpl.id, userId)
                                setFavTemplateIds((prev) => {
                                  const next = new Set(prev)
                                  next.delete(tpl.id)
                                  return next
                                })
                                showToast(`Removed "${tpl.title}" from favourites.`, 'info')
                              }}
                              className="p-1.5 rounded-lg border border-pink-500/35 text-pink-300 hover:bg-pink-500/15"
                            >
                              <Heart className="h-3.5 w-3.5 fill-current" />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          ) : null}
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget ? (
        <div role="dialog" aria-modal="true" aria-label="Rename presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-sm w-full p-5 space-y-4">
            <h2 className="font-bold text-base">Rename Presentation</h2>
            <input
              type="text"
              maxLength={140}
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded-xl border border-[var(--lc-border)] px-3.5 py-2"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => void handleRenameSubmit()}
                className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold"
              >
                Save Title
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Delete Confirm Modal */}
      {deleteTarget ? (
        <div role="dialog" aria-modal="true" aria-label="Delete presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-sm w-full p-5 space-y-4">
            <h2 className="font-bold text-base text-red-300">Delete Presentation?</h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Remove <strong>{deleteTarget.title}</strong> from your library and cloud drafts? This cannot be undone.
            </p>
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-[var(--lc-border)] px-3.5 py-2"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => void handleConfirmDelete()}
                className="rounded-xl bg-red-600 hover:bg-red-500 text-white px-4 py-2 font-semibold"
              >
                Delete Presentation
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {templatesOpen ? (
        <StudioTemplateGalleryModal
          templates={templates}
          targetDeckTitle="New Presentation"
          willReplaceContent={false}
          canEditTemplate={(tpl) =>
            Boolean(
              userId &&
                !isSuspended &&
                (canGlobalEditTemplates || (!isStarterTemplateId(tpl.id) && tpl.creator_id === userId && !tpl.is_featured && !tpl.is_platform_approved))
            )
          }
          onEditTemplate={(tpl) => setEditTemplateTarget(tpl)}
          onApplyTemplate={(tpl) => void handleApplyTemplateNew(tpl)}
          onClose={() => setTemplatesOpen(false)}
        />
      ) : null}

      {editTemplateTarget && userId ? (
        <TemplateEditorModal
          initialTemplate={editTemplateTarget}
          canEditOriginal={Boolean(
            canGlobalEditTemplates ||
              (!isStarterTemplateId(editTemplateTarget.id) &&
                editTemplateTarget.creator_id === userId &&
                !editTemplateTarget.is_featured &&
                !editTemplateTarget.is_platform_approved)
          )}
          isAdminMode={canGlobalEditTemplates}
          onClose={() => setEditTemplateTarget(null)}
          onSave={async (input, asNewCopy) => {
            const saved = await saveUserTemplateUnified(
              { ...input, id: asNewCopy ? undefined : input.id },
              userId,
              { isAdmin: canGlobalEditTemplates }
            )
            const overriddenSeedId = getSeedOverrideTargetId(saved)
            setTemplates((prev) => [
              saved,
              ...prev.filter((item) => item.id !== saved.id && (!overriddenSeedId || item.id !== overriddenSeedId)),
            ])
            showToast(asNewCopy ? `Saved copy "${saved.title}".` : `Updated template "${saved.title}".`, 'success')
          }}
        />
      ) : null}
    </div>
  )
}
