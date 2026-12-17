import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Crown,
  Edit3,
  Eye,
  FileDiff,
  Flag,
  FolderCog,
  History,
  LayoutTemplate,
  Loader2,
  Lock,
  Music2,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import {
  adminAuthDeleteUser,
  adminAuthSetBan,
  adminCreateCategory,
  adminCreateTemplate,
  adminDeleteCategory,
  adminDeleteSong,
  adminDeleteTemplate,
  adminModerateContent,
  adminResolveReport,
  adminReviewPresentation,
  adminSetAccountStatus,
  adminSetCuratedResourceApproval,
  adminSetHomepageContent,
  adminSetHomepageHero,
  adminSetUserRole,
  adminUpdateUserProfile,
  adminUpsertPlatformSetting,
  fetchAdminAuditLogs,
  fetchAdminCuratedCatalogs,
  fetchAdminOverview,
  fetchAdminReports,
  fetchAdminReviewPresentations,
  fetchAdminSongs,
  fetchAdminSuggestions,
  fetchAdminTemplates,
  fetchAdminUsers,
  fetchAdminVoteStats,
  fetchOwnerAuditLogs,
  fetchOwnerGovernanceOverview,
  fetchPlatformSettings,
  fetchSongCategories,
  fetchSuperadminSlots,
  ownerManageSuperadminSlot,
  uploadPlatformHeroImage,
  type AdminOverviewStats,
  type AdminPresentationReviewRow,
  type AdminUserRecord,
} from '../services/adminStore'
import {
  DEFAULT_HERO_BRANDING,
  DEFAULT_HOMEPAGE_COPY,
  fetchPublicHeroBranding,
  fetchPublicHomepageContent,
  hexToRgbTuple,
  resolveHeroBrandingConfig,
  type HeroBrandingConfig,
  type HeroFocalPoint,
  type HomepageCopyConfig,
} from '../lib/heroBranding'
import { SEED_TEMPLATES } from '../data/seedSongs'
import { TemplateEditorModal } from '../components/studio/TemplateEditorModal'
import { reviewSongSuggestion } from '../services/communityStore'
import {
  createSongUnified,
  getSeedOverrideTargetId,
  isStarterTemplateId,
  mergeTemplatesCatalog,
  saveUserTemplateUnified,
  updateSongDetailsUnified,
} from '../services/songStore'
import {
  adjustAdminOverviewCounts,
  patchAdminUserProfileInList,
  patchAdminUserRoleInList,
  patchAdminUserStatusInList,
  patchReportResolutionInList,
  patchSongInAdminList,
  patchSongModerationInList,
  patchSuggestionDecisionInList,
  patchTemplateModerationInList,
  removeEntityById,
  upsertPlatformSettingInList,
} from '../lib/adminStateHelpers'
import { ALL_MUSICAL_KEYS } from '../lib/chords'
import type {
  ActivityLogItem,
  AdminVoteStats,
  AuditActorType,
  BackgroundAssetRecord,
  ContentReport,
  MasterSlideTemplateRecord,
  ModerationStatus,
  OwnerGovernanceOverview,
  PlatformAuditLog,
  PlatformRole,
  PlatformSetting,
  ReportStatus,
  Song,
  SongCategoryItem,
  SongEditSuggestion,
  SuperadminSlot,
  Template,
} from '../types/database'

type AdminTab =
  | 'overview'
  | 'governance'
  | 'audit'
  | 'users'
  | 'songs'
  | 'presentations'
  | 'templates'
  | 'suggestions'
  | 'reports'
  | 'settings'

interface ConfirmModalState {
  title: string
  description: string
  confirmLabel: string
  danger?: boolean
  onConfirm: () => Promise<void>
}

export function AdminDashboardPage() {
  const { user, isPlatformOwner, superadminSlot, isSuperAdmin, isPlatformAdmin } = useAuth()
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState<AdminTab>(() => {
    const req = searchParams.get('tab') as AdminTab | null
    if (
      req &&
      ['overview', 'audit', 'users', 'songs', 'presentations', 'templates', 'suggestions', 'reports', 'settings'].includes(
        req
      )
    ) {
      return req
    }
    return 'overview'
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Data stores
  const [overview, setOverview] = useState<AdminOverviewStats | null>(null)
  const [ownerOverview, setOwnerOverview] = useState<OwnerGovernanceOverview | null>(null)
  const [slots, setSlots] = useState<SuperadminSlot[]>([])
  const [slotAssignDraft, setSlotAssignDraft] = useState<Record<number, string>>({})
  const [completeAuditLogs, setCompleteAuditLogs] = useState<PlatformAuditLog[]>([])
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditSearch, setAuditSearch] = useState('')
  const [debouncedAuditSearch, setDebouncedAuditSearch] = useState('')
  const [auditActorType, setAuditActorType] = useState<AuditActorType | ''>('')
  const [auditEntityTable, setAuditEntityTable] = useState('')
  const [auditActionQuery, setAuditActionQuery] = useState('')
  const [debouncedAuditActionQuery, setDebouncedAuditActionQuery] = useState('')
  const [auditFromDate, setAuditFromDate] = useState('')
  const [auditToDate, setAuditToDate] = useState('')
  const [selectedAuditRow, setSelectedAuditRow] = useState<PlatformAuditLog | null>(null)
  const [users, setUsers] = useState<AdminUserRecord[]>([])
  const [songs, setSongs] = useState<Song[]>([])
  const [reviewPresentations, setReviewPresentations] = useState<AdminPresentationReviewRow[]>([])
  const [presReviewNotes, setPresReviewNotes] = useState<Record<string, string>>({})
  const [templates, setTemplates] = useState<Template[]>([])
  const [masterSlides, setMasterSlides] = useState<MasterSlideTemplateRecord[]>([])
  const [backgrounds, setBackgrounds] = useState<BackgroundAssetRecord[]>([])
  const [heroDraft, setHeroDraft] = useState<HeroBrandingConfig>(() => ({ ...DEFAULT_HERO_BRANDING }))
  const [heroCopyDraft, setHeroCopyDraft] = useState<HomepageCopyConfig>(() => ({ ...DEFAULT_HOMEPAGE_COPY }))
  const [heroUploading, setHeroUploading] = useState(false)
  const [editTemplateTarget, setEditTemplateTarget] = useState<Template | null>(null)
  const [suggestions, setSuggestions] = useState<Array<SongEditSuggestion & { song_title?: string; song_slug?: string }>>([])
  const [reports, setReports] = useState<ContentReport[]>([])
  const [categories, setCategories] = useState<SongCategoryItem[]>([])
  const [settings, setSettings] = useState<PlatformSetting[]>([])
  const [auditLogs, setAuditLogs] = useState<ActivityLogItem[]>([])
  const [songVoteStats, setSongVoteStats] = useState<Record<string, AdminVoteStats>>({})

  // Filters
  const [userSearch, setUserSearch] = useState('')
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | PlatformRole>('all')
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'suspended'>('all')
  const [songSearch, setSongSearch] = useState('')
  const [songModFilter, setSongModFilter] = useState<'all' | ModerationStatus>('all')
  const [sugStatusFilter, setSugStatusFilter] = useState<'all' | 'pending' | 'accepted' | 'rejected'>('pending')
  const [repStatusFilter, setRepStatusFilter] = useState<'all' | ReportStatus>('all')

  // Dialogs & Inline Editors
  const [confirmState, setConfirmState] = useState<ConfirmModalState | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<AdminUserRecord | null>(null)
  const [suspendReason, setSuspendReason] = useState('')
  const [authBanTarget, setAuthBanTarget] = useState<AdminUserRecord | null>(null)
  const [authBanDuration, setAuthBanDuration] = useState('168h')
  const [editUserTarget, setEditUserTarget] = useState<AdminUserRecord | null>(null)
  const [editUserDraft, setEditUserDraft] = useState({
    display_name: '',
    full_name: '',
    church_name: '',
    role_title: '',
    country_region: '',
    bio: '',
    is_public: true,
  })
  const [editSongTarget, setEditSongTarget] = useState<Song | null>(null)
  const [createSongOpen, setCreateSongOpen] = useState(false)
  const [newSongForm, setNewSongForm] = useState({
    title: '',
    artist_name: '',
    worship_band: '',
    original_key: 'C',
    language: 'English',
    category_name: 'Contemporary Worship',
    bible_references: '',
    youtube_url: '',
  })
  const [createTplOpen, setCreateTplOpen] = useState(false)
  const [newTplForm, setNewTplForm] = useState({
    title: '',
    description: '',
    category: 'Sunday Worship',
    template_type: 'presentation' as Template['template_type'],
    slide_count: 4,
    is_featured: false,
  })
  const [sugNotes, setSugNotes] = useState<Record<string, string>>({})
  const [repNotes, setRepNotes] = useState<Record<string, { action: string; note: string }>>({})
  const [newCatName, setNewCatName] = useState('')
  const [newCatDesc, setNewCatDesc] = useState('')
  const [settingKey, setSettingKey] = useState('community_policy')
  const [settingJson, setSettingJson] = useState('')
  const [settingPublic, setSettingPublic] = useState(true)

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500)
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedAuditSearch(auditSearch)
      setDebouncedAuditActionQuery(auditActionQuery)
    }, 300)
    return () => clearTimeout(timer)
  }, [auditSearch, auditActionQuery])

  const loadAuditHistory = useCallback(async () => {
    if (!isPlatformOwner) return
    setAuditLoading(true)
    try {
      const { logs, error: auditErr } = await fetchOwnerAuditLogs({
        limit: 150,
        actorType: auditActorType,
        entityTable: auditEntityTable,
        actionQuery: debouncedAuditActionQuery,
        search: debouncedAuditSearch,
        fromTs: auditFromDate ? new Date(`${auditFromDate}T00:00:00`).toISOString() : null,
        toTs: auditToDate ? new Date(`${auditToDate}T23:59:59`).toISOString() : null,
      })
      if (auditErr) setError(auditErr)
      setCompleteAuditLogs(logs)
    } finally {
      setAuditLoading(false)
    }
  }, [
    isPlatformOwner,
    auditActorType,
    auditEntityTable,
    debouncedAuditActionQuery,
    debouncedAuditSearch,
    auditFromDate,
    auditToDate,
  ])

  const refreshGovernanceSlice = useCallback(async () => {
    const [slotRes, ownerOvRes, uRes] = await Promise.all([
      isPlatformOwner ? fetchSuperadminSlots() : Promise.resolve({ slots: [], error: null }),
      isPlatformOwner ? fetchOwnerGovernanceOverview() : Promise.resolve({ overview: null, error: null }),
      isPlatformAdmin ? fetchAdminUsers() : Promise.resolve({ users: [], error: null }),
    ])
    setSlots(slotRes.slots)
    setOwnerOverview(ownerOvRes.overview)
    if (!uRes.error) setUsers(uRes.users)
  }, [isPlatformAdmin, isPlatformOwner])

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [
        ovRes,
        uRes,
        sRes,
        tRes,
        sugRes,
        repRes,
        catList,
        setRes,
        logRes,
        slotRes,
        ownerOvRes,
        presRes,
        catalogRes,
        heroCfg,
        heroCopyCfg,
      ] = await Promise.all([
        isPlatformAdmin ? fetchAdminOverview() : Promise.resolve({ stats: null, error: null }),
        isPlatformAdmin ? fetchAdminUsers() : Promise.resolve({ users: [], error: null }),
        fetchAdminSongs(),
        fetchAdminTemplates(),
        fetchAdminSuggestions(),
        fetchAdminReports(),
        fetchSongCategories(),
        isPlatformAdmin ? fetchPlatformSettings() : Promise.resolve({ settings: [], error: null }),
        isPlatformAdmin ? fetchAdminAuditLogs(40) : Promise.resolve({ logs: [], error: null }),
        isPlatformOwner ? fetchSuperadminSlots() : Promise.resolve({ slots: [], error: null }),
        isPlatformOwner ? fetchOwnerGovernanceOverview() : Promise.resolve({ overview: null, error: null }),
        isPlatformAdmin ? fetchAdminReviewPresentations() : Promise.resolve({ presentations: [], error: null }),
        isPlatformAdmin ? fetchAdminCuratedCatalogs() : Promise.resolve({ masterSlides: [], backgrounds: [], error: null }),
        fetchPublicHeroBranding(),
        fetchPublicHomepageContent(),
      ])

      const firstErr = ovRes.error || uRes.error || sRes.error || tRes.error || sugRes.error || repRes.error
      if (firstErr) {
        setError(firstErr)
      }
      if (ovRes.stats) setOverview(ovRes.stats)
      setUsers(uRes.users)
      setSongs(sRes.songs)
      setReviewPresentations(presRes.presentations)
      setTemplates(mergeTemplatesCatalog(tRes.templates, [], SEED_TEMPLATES))
      setMasterSlides(catalogRes.masterSlides)
      setBackgrounds(catalogRes.backgrounds)
      setHeroDraft(heroCfg)
      setHeroCopyDraft(heroCopyCfg)
      setSuggestions(sugRes.suggestions)
      setReports(repRes.reports)
      setCategories(catList)
      setSettings(setRes.settings)
      setAuditLogs(logRes.logs)
      setSlots(slotRes.slots)
      setOwnerOverview(ownerOvRes.overview)

      if (sRes.songs.length > 0) {
        const vs = await fetchAdminVoteStats('song', sRes.songs.slice(0, 60).map((s) => s.id))
        setSongVoteStats(vs)
      }
      if (setRes.settings.length > 0) {
        const first = setRes.settings[0]
        setSettingKey(first.key)
        setSettingJson(JSON.stringify(first.value, null, 2))
        setSettingPublic(first.is_public)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Admin Console.')
    } finally {
      setLoading(false)
    }
  }, [isPlatformAdmin, isPlatformOwner])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  useEffect(() => {
    if (tab === 'audit' && isPlatformOwner) {
      void loadAuditHistory()
    }
  }, [tab, isPlatformOwner, loadAuditHistory])

  const getRankValue = useCallback(
    (rec: AdminUserRecord): number => {
      if (rec.roles.includes('owner')) return 0
      const slot = slots.find((sl) => sl.user_id === rec.profile.id)
      if (slot) return slot.slot_number
      // Non-Owners cannot see the Owner role or peer superadmin_slots under RLS;
      // treat any super_admin conservatively as protected rank 0 for non-Owner sessions.
      if (rec.roles.includes('super_admin')) return isPlatformOwner ? 5 : 0
      if (rec.roles.includes('admin')) return 10
      if (rec.roles.includes('moderator')) return 20
      return 100
    },
    [slots, isPlatformOwner]
  )

  const callerRank = isPlatformOwner
    ? 0
    : superadminSlot && superadminSlot >= 1
      ? superadminSlot
      : isSuperAdmin
        ? 5
        : isPlatformAdmin
          ? 10
          : 20

  const userById = useMemo(() => {
    const map = new Map<string, AdminUserRecord>()
    for (const u of users) map.set(u.profile.id, u)
    return map
  }, [users])

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase()
    return users.filter((u) => {
      if (userRoleFilter !== 'all' && !u.roles.includes(userRoleFilter)) return false
      if (userStatusFilter !== 'all' && (u.profile.account_status || 'active') !== userStatusFilter) return false
      if (!q) return true
      return (
        u.profile.email.toLowerCase().includes(q) ||
        u.profile.display_name.toLowerCase().includes(q) ||
        (u.profile.username || '').toLowerCase().includes(q) ||
        u.profile.church_name.toLowerCase().includes(q)
      )
    })
  }, [users, userSearch, userRoleFilter, userStatusFilter])

  const filteredSongs = useMemo(() => {
    const q = songSearch.trim().toLowerCase()
    return songs.filter((s) => {
      const mod = s.moderation_status || 'published'
      if (songModFilter !== 'all' && mod !== songModFilter) return false
      if (!q) return true
      return (
        s.title.toLowerCase().includes(q) ||
        s.artist_name.toLowerCase().includes(q) ||
        s.category_name.toLowerCase().includes(q)
      )
    })
  }, [songs, songSearch, songModFilter])

  const filteredSuggestions = useMemo(() => {
    return suggestions.filter((s) => {
      if (sugStatusFilter === 'all') return true
      if (sugStatusFilter === 'accepted') return s.status === 'accepted' || s.status === 'approved'
      return s.status === sugStatusFilter
    })
  }, [suggestions, sugStatusFilter])

  const filteredReports = useMemo(() => {
    return reports.filter((r) => (repStatusFilter === 'all' ? true : r.status === repStatusFilter))
  }, [reports, repStatusFilter])

  const runAction = async (
    fn: () => Promise<{ error: string | null }>,
    successMsg: string,
    onSuccess?: () => void | Promise<void>
  ) => {
    setBusy(true)
    try {
      const res = await fn()
      if (res.error) {
        setError(res.error)
      } else {
        showToast(successMsg)
        if (onSuccess) {
          await onSuccess()
        } else {
          await loadAll()
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const handleRoleToggle = (target: AdminUserRecord, role: PlatformRole) => {
    const has = target.roles.includes(role)
    const action = has ? 'revoke' : 'grant'
    setConfirmState({
      title: `${has ? 'Revoke' : 'Grant'} ${role} role`,
      description: `${has ? 'Remove' : 'Assign'} the "${role}" role for ${target.profile.display_name || target.profile.email}?`,
      confirmLabel: has ? 'Revoke Role' : 'Grant Role',
      danger: has && role === 'super_admin',
      onConfirm: async () => {
        await runAction(
          () => adminSetUserRole(target.profile.id, role, action),
          `Updated ${role} role cleanly.`,
          () => {
            setUsers((prev) => patchAdminUserRoleInList(prev, target.profile.id, role, action))
          }
        )
      },
    })
  }

  const handleSaveUserEdit = async (e: FormEvent) => {
    e.preventDefault()
    if (!editUserTarget) return
    const targetId = editUserTarget.profile.id
    const draftCopy = { ...editUserDraft }
    await runAction(
      () => adminUpdateUserProfile(targetId, draftCopy),
      'User profile updated.',
      () => {
        setUsers((prev) => patchAdminUserProfileInList(prev, targetId, draftCopy))
      }
    )
    setEditUserTarget(null)
  }

  const handleConfirmSuspend = async (e: FormEvent) => {
    e.preventDefault()
    if (!suspendTarget) return
    const targetId = suspendTarget.profile.id
    const nextStatus = suspendTarget.profile.account_status === 'suspended' ? 'active' : 'suspended'
    const reason = suspendReason
    await runAction(
      () => adminSetAccountStatus(targetId, nextStatus, reason),
      nextStatus === 'suspended' ? 'Account suspended (content preserved).' : 'Account restored.',
      () => {
        setUsers((prev) => patchAdminUserStatusInList(prev, targetId, nextStatus, reason))
        setOverview((prev) =>
          adjustAdminOverviewCounts(
            prev,
            nextStatus === 'suspended'
              ? { active_users: -1, suspended_users: 1 }
              : { active_users: 1, suspended_users: -1 }
          )
        )
      }
    )
    setSuspendTarget(null)
    setSuspendReason('')
  }

  const handleConfirmAuthBan = async (e: FormEvent) => {
    e.preventDefault()
    if (!authBanTarget) return
    const targetId = authBanTarget.profile.id
    const dur = authBanDuration
    await runAction(
      () => adminAuthSetBan(targetId, dur),
      dur === 'none' ? 'Supabase Auth login ban cleared.' : `Supabase Auth login locked for ${dur}.`,
      async () => {
        if (isPlatformAdmin) {
          const logRes = await fetchAdminAuditLogs(40)
          if (!logRes.error) setAuditLogs(logRes.logs)
        }
      }
    )
    setAuthBanTarget(null)
  }

  const handleAdminCreateSong = async (e: FormEvent) => {
    e.preventDefault()
    if (!user || !newSongForm.title.trim()) return
    setBusy(true)
    try {
      const created = await createSongUnified(
        {
          title: newSongForm.title,
          artist_name: newSongForm.artist_name || 'Church Worship Team',
          worship_band: newSongForm.worship_band,
          original_key: newSongForm.original_key,
          tempo_bpm: 72,
          time_signature: '4/4',
          language: newSongForm.language,
          category_name: newSongForm.category_name,
          bible_references: newSongForm.bible_references,
          youtube_url: newSongForm.youtube_url,
        },
        user.id
      )
      setCreateSongOpen(false)
      setNewSongForm({
        title: '',
        artist_name: '',
        worship_band: '',
        original_key: 'C',
        language: 'English',
        category_name: 'Contemporary Worship',
        bible_references: '',
        youtube_url: '',
      })
      setSongs((prev) => patchSongInAdminList(prev, created))
      setOverview((prev) => adjustAdminOverviewCounts(prev, { total_songs: 1 }))
      showToast('Song created.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create song.')
    } finally {
      setBusy(false)
    }
  }

  const handleAdminSaveSongEdit = async (e: FormEvent) => {
    e.preventDefault()
    if (!editSongTarget || !user) return
    setBusy(true)
    try {
      const updated = await updateSongDetailsUnified(
        editSongTarget,
        {
          title: editSongTarget.title,
          artist_name: editSongTarget.artist_name,
          worship_band: editSongTarget.worship_band,
          original_key: editSongTarget.original_key,
          language: editSongTarget.language,
          category_name: editSongTarget.category_name,
          bible_references: editSongTarget.bible_references,
          youtube_url: editSongTarget.youtube_url,
        },
        user.id
      )
      setEditSongTarget(null)
      setSongs((prev) => patchSongInAdminList(prev, updated))
      showToast('Song updated while preserving creator attribution.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update song.')
    } finally {
      setBusy(false)
    }
  }

  const handleAdminCreateTemplate = async (e: FormEvent) => {
    e.preventDefault()
    if (!user || !newTplForm.title.trim()) return
    await runAction(
      () =>
        adminCreateTemplate({
          ...newTplForm,
          is_public: true,
          creator_id: user.id,
        }),
      'Template created.',
      async () => {
        const res = await fetchAdminTemplates()
        if (!res.error) setTemplates(mergeTemplatesCatalog(res.templates, [], SEED_TEMPLATES))
        setOverview((prev) => adjustAdminOverviewCounts(prev, { total_templates: 1 }))
      }
    )
    setCreateTplOpen(false)
  }

  const handleSaveSetting = async (e: FormEvent) => {
    e.preventDefault()
    if (!user) return
    try {
      const parsed = JSON.parse(settingJson) as Record<string, unknown>
      const key = settingKey
      const isPub = settingPublic
      const actorId = user.id
      await runAction(
        () => adminUpsertPlatformSetting(key, parsed, '', isPub, actorId),
        'Platform setting saved.',
        () => {
          setSettings((prev) => upsertPlatformSettingInList(prev, key, parsed, isPub, actorId))
        }
      )
    } catch {
      setError('Settings value must be valid JSON.')
    }
  }

  if (loading) return <LoadingState label="Loading Super Admin Management Console..." />

  return (
    <div className="space-y-6 pb-10">
      {toast ? (
        <div className="fixed bottom-20 lg:bottom-6 right-6 z-50 rounded-xl bg-[#7041A5] text-white px-4 py-2.5 text-xs font-semibold shadow-2xl flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{toast}</span>
        </div>
      ) : null}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#7041A5]/20 border border-[#8B5CF6]/40 px-3 py-0.5 text-[11px] font-semibold text-[#C4A5FF] mb-2">
            {isPlatformOwner ? <Crown className="h-3.5 w-3.5 text-amber-300" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            {isPlatformOwner
              ? 'Permanent Platform Owner Console'
              : isSuperAdmin
                ? `Superadmin Console${superadminSlot ? ` (Slot #${superadminSlot})` : ''}`
                : isPlatformAdmin
                  ? 'Platform Admin Console'
                  : 'Moderator Console'}
          </span>
          <h1 className="text-2xl font-bold tracking-tight">Platform Governance & Moderation</h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            {isPlatformOwner
              ? 'Full Owner authority across the 5 superadmin slots, complete sanitized audit history, user moderation, and platform configuration.'
              : 'Database-enforced administration scoped strictly to your rank and role permissions.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={busy}
          className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-4 py-2 text-xs font-semibold self-start"
        >
          Refresh Data
        </button>
      </div>

      {error ? <ErrorState message={error} onRetry={() => void loadAll()} /> : null}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[var(--lc-border)] pb-3">
        {(
          [
            ['overview', 'Overview', Activity],
            ...(isPlatformOwner
              ? ([
                  ['governance', `Owner Governance (${slots.filter((s) => s.user_id).length}/5)`, Crown],
                  ['audit', 'Complete Audit History', History],
                ] as Array<[AdminTab, string, typeof Activity]>)
              : []),
            ...(isPlatformAdmin
              ? ([
                  ['users', `Users (${users.length})`, Users],
                  [
                    'presentations',
                    `Deck Reviews (${reviewPresentations.filter((p) => p.publication_status === 'under_review').length})`,
                    Eye,
                  ],
                ] as Array<[AdminTab, string, typeof Activity]>)
              : []),
            ['songs', `Songs (${songs.length})`, Music2],
            ['templates', `Templates (${templates.length})`, LayoutTemplate],
            ['suggestions', `Suggestions (${overview?.pending_suggestions ?? suggestions.filter((s) => s.status === 'pending').length})`, FileDiff],
            ['reports', `Reports (${overview?.pending_reports ?? reports.filter((r) => r.status === 'pending').length})`, Flag],
            ...(isPlatformAdmin ? ([['settings', 'Platform Settings', Settings]] as Array<[AdminTab, string, typeof Activity]>) : []),
          ] as Array<[AdminTab, string, typeof Activity]>
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold border transition ${
              tab === key
                ? 'bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] border-[#8B5CF6] text-white shadow'
                : 'border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              ['Total Users', overview?.total_users ?? users.length],
              ['Active Users', overview?.active_users ?? users.filter((u) => u.profile.account_status !== 'suspended').length],
              ['Suspended Users', overview?.suspended_users ?? users.filter((u) => u.profile.account_status === 'suspended').length],
              ['Total Songs', overview?.total_songs ?? songs.length],
              ['Total Templates', overview?.total_templates ?? templates.length],
              ['Contributions', overview?.total_contributions ?? 0],
              ['Total Likes', overview?.total_likes ?? 0],
              ['Total Suggestions', suggestions.length],
              ['Pending Suggestions', overview?.pending_suggestions ?? 0],
              ['Pending Reports', overview?.pending_reports ?? 0],
            ].map(([label, val]) => (
              <div key={String(label)} className="lc-card p-4">
                <p className="text-[11px] text-[var(--lc-text-muted)]">{label}</p>
                <p className="text-2xl font-bold mt-1">{val}</p>
              </div>
            ))}
          </div>

          <div className="lc-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-sm flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#C4A5FF]" />
                Recent Administrative Actions
              </h2>
              {isPlatformOwner ? (
                <button
                  type="button"
                  onClick={() => setTab('audit')}
                  className="text-xs text-[#C4A5FF] hover:underline font-semibold"
                >
                  Open Complete Owner Audit History →
                </button>
              ) : null}
            </div>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-[var(--lc-text-muted)]">No administrative actions recorded yet.</p>
            ) : (
              <div className="divide-y divide-[var(--lc-border)] text-xs">
                {auditLogs.slice(0, 15).map((log) => {
                  const actor = log.actor_id ? userById.get(log.actor_id) : undefined
                  return (
                    <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <span className="rounded bg-[#7041A5]/20 text-[#C4A5FF] px-1.5 py-0.5 font-mono text-[10px] mr-2">
                          {log.action}
                        </span>
                        <span className="font-medium">{log.summary}</span>
                        <span className="text-[var(--lc-text-muted)] ml-2">
                          by {actor?.profile.display_name || actor?.profile.email || log.actor_id || 'System'}
                        </span>
                      </div>
                      <span className="text-[11px] text-[var(--lc-text-muted)]">
                        {new Date(log.created_at).toLocaleString()}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* OWNER-ONLY TAB: GOVERNANCE & 5 SUPERADMIN SLOTS */}
      {tab === 'governance' && isPlatformOwner ? (
        <div className="space-y-6">
          <div className="lc-card p-5 border-amber-500/35 bg-gradient-to-br from-[#231538] to-[#14141b] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  <Crown className="h-3.5 w-3.5" />
                  Rank 0 • Permanent Platform Owner (Protected)
                </span>
                <h2 className="text-lg font-bold">Immutable Owner Governance</h2>
                <p className="text-xs text-[var(--lc-text-muted)]">
                  Verified from Supabase Auth governance records. No superadmin, admin, or RPC can remove, demote, replace, or suspend this account. Only you can appoint, rank, or remove the 5 additional Superadmin positions.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200">
                <Lock className="h-3.5 w-3.5" /> Owner Status Locked
              </span>
            </div>

            {ownerOverview ? (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2">
                <div className="rounded-xl border border-[var(--lc-border)] bg-black/25 p-3">
                  <p className="text-[11px] text-[var(--lc-text-muted)]">Occupied Slots</p>
                  <p className="text-xl font-bold mt-0.5">{ownerOverview.occupied_superadmin_slots} / 5</p>
                </div>
                <div className="rounded-xl border border-[var(--lc-border)] bg-black/25 p-3">
                  <p className="text-[11px] text-[var(--lc-text-muted)]">Vacant Slots</p>
                  <p className="text-xl font-bold mt-0.5">{ownerOverview.vacant_superadmin_slots}</p>
                </div>
                <div className="rounded-xl border border-[var(--lc-border)] bg-black/25 p-3">
                  <p className="text-[11px] text-[var(--lc-text-muted)]">Complete Audit Rows</p>
                  <p className="text-xl font-bold mt-0.5">{ownerOverview.total_audit_events}</p>
                </div>
                <div className="rounded-xl border border-[var(--lc-border)] bg-black/25 p-3">
                  <p className="text-[11px] text-[var(--lc-text-muted)]">Guest Suggestions</p>
                  <p className="text-xl font-bold mt-0.5">{ownerOverview.guest_suggestions_count}</p>
                </div>
                <div className="rounded-xl border border-[var(--lc-border)] bg-black/25 p-3">
                  <p className="text-[11px] text-[var(--lc-text-muted)]">Comments Recorded</p>
                  <p className="text-xl font-bold mt-0.5">{ownerOverview.total_comments}</p>
                </div>
              </div>
            ) : null}
          </div>

          {/* 5 Ranked Superadmin Slots */}
          <div className="space-y-3">
            <div>
              <h3 className="font-bold text-base">Additional Superadmin Slots (Max 5)</h3>
              <p className="text-xs text-[var(--lc-text-muted)]">
                Slot #1 holds the highest superadmin rank below the Owner; Slot #5 holds the lowest superadmin rank. Lower slots can never alter higher slots.
              </p>
            </div>

            {([1, 2, 3, 4, 5] as const).map((slotNum) => {
              const slotRow = slots.find((s) => s.slot_number === slotNum)
              const occupant = slotRow?.user_id ? userById.get(slotRow.user_id) : undefined
              const eligibleUsers = users.filter(
                (u) => !u.roles.includes('owner') && u.profile.account_status !== 'suspended' && u.profile.id !== slotRow?.user_id
              )
              return (
                <div key={slotNum} className="lc-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-[#7041A5]/30 border border-[#8B5CF6]/45 px-2.5 py-0.5 font-bold text-[#C4A5FF]">
                        Superadmin Slot #{slotNum}
                      </span>
                      <span className="text-[11px] text-[var(--lc-text-muted)]">
                        {slotNum === 1 ? 'Highest Additional Superadmin' : slotNum === 5 ? 'Lowest Additional Superadmin' : `Authority Rank #${slotNum}`}
                      </span>
                    </div>
                    {occupant ? (
                      <p className="text-sm font-semibold">
                        {occupant.profile.display_name || occupant.profile.email}{' '}
                        <span className="text-xs font-mono text-[#C4A5FF]">@{occupant.profile.username}</span>{' '}
                        <span className="text-[11px] font-normal text-[var(--lc-text-muted)]">({occupant.profile.email})</span>
                      </p>
                    ) : (
                      <p className="text-xs text-[var(--lc-text-muted)] italic">Vacant — ready for Owner appointment</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={slotAssignDraft[slotNum] ?? ''}
                      onChange={(e) => setSlotAssignDraft((p) => ({ ...p, [slotNum]: e.target.value }))}
                      className="w-full sm:w-auto sm:min-w-[200px] rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5"
                    >
                      <option value="">{occupant ? 'Replace occupant with...' : 'Appoint user to Slot #' + slotNum}</option>
                      {eligibleUsers.map((eu) => (
                        <option key={eu.profile.id} value={eu.profile.id}>
                          {eu.profile.display_name || eu.profile.email} (@{eu.profile.username})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy || !slotAssignDraft[slotNum]}
                      onClick={() => {
                        const targetId = slotAssignDraft[slotNum]
                        if (!targetId) return
                        setConfirmState({
                          title: `${occupant ? 'Replace' : 'Appoint'} Superadmin Slot #${slotNum}?`,
                          description: `Assign selected user as Superadmin Slot #${slotNum}.`,
                          confirmLabel: occupant ? 'Replace Occupant' : 'Appoint Superadmin',
                          onConfirm: async () => {
                            await runAction(
                              () => ownerManageSuperadminSlot(slotNum, 'assign', targetId),
                              `Superadmin Slot #${slotNum} updated.`,
                              refreshGovernanceSlice
                            )
                            setSlotAssignDraft((p) => ({ ...p, [slotNum]: '' }))
                          },
                        })
                      }}
                      className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 font-semibold disabled:opacity-40"
                    >
                      {occupant ? 'Replace' : 'Appoint'}
                    </button>

                    {occupant ? (
                      <>
                        {slotNum > 1 ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () => ownerManageSuperadminSlot(slotNum, 'move_up'),
                                `Promoted occupant to Slot #${slotNum - 1}.`,
                                refreshGovernanceSlice
                              )
                            }
                            title="Promote rank (swap up)"
                            className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 inline-flex items-center gap-1"
                          >
                            <ArrowUp className="h-3.5 w-3.5" /> Promote
                          </button>
                        ) : null}
                        {slotNum < 5 ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () => ownerManageSuperadminSlot(slotNum, 'move_down'),
                                `Demoted occupant to Slot #${slotNum + 1}.`,
                                refreshGovernanceSlice
                              )
                            }
                            title="Demote rank (swap down)"
                            className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 inline-flex items-center gap-1"
                          >
                            <ArrowDown className="h-3.5 w-3.5" /> Demote
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setConfirmState({
                              title: `Vacate Superadmin Slot #${slotNum}?`,
                              description: `Remove ${occupant.profile.display_name || occupant.profile.email} from Slot #${slotNum}? They will lose all superadmin privileges immediately.`,
                              confirmLabel: 'Vacate Slot',
                              danger: true,
                              onConfirm: async () => {
                                await runAction(
                                  () => ownerManageSuperadminSlot(slotNum, 'vacate'),
                                  `Superadmin Slot #${slotNum} is now vacant.`,
                                  refreshGovernanceSlice
                                )
                              },
                            })
                          }
                          className="rounded-xl border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-300 px-2.5 py-1.5 font-semibold"
                        >
                          Remove
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>


          {isPlatformAdmin ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-4">
              <div className="lc-card p-4 space-y-3 text-xs">
                <h3 className="font-bold text-sm">Master Slide Layouts ({masterSlides.length})</h3>
                {masterSlides.length === 0 ? (
                  <p className="text-[var(--lc-text-muted)]">No cloud master slide templates found.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {masterSlides.map((m) => (
                      <div key={m.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{m.title}</p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            {m.category} • {m.is_platform_approved ? 'Approved' : 'Pending'}
                            {m.is_builtin ? ' • Built-in' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextApproved = !m.is_platform_approved
                            void runAction(
                              () =>
                                adminSetCuratedResourceApproval('master_slide_templates', m.id, {
                                  isPlatformApproved: nextApproved,
                                  isBuiltin: nextApproved,
                                  isPublic: nextApproved,
                                }),
                              nextApproved ? 'Master layout approved.' : 'Master layout approval removed.',
                              () => {
                                setMasterSlides((prev) =>
                                  prev.map((x) =>
                                    x.id === m.id
                                      ? { ...x, is_platform_approved: nextApproved, is_builtin: nextApproved, is_public: nextApproved }
                                      : x
                                  )
                                )
                              }
                            )
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold shrink-0"
                        >
                          {m.is_platform_approved ? 'Revoke' : 'Approve & Built-In'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lc-card p-4 space-y-3 text-xs">
                <h3 className="font-bold text-sm">Background Assets ({backgrounds.length})</h3>
                {backgrounds.length === 0 ? (
                  <p className="text-[var(--lc-text-muted)]">No cloud background assets found.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {backgrounds.map((b) => (
                      <div key={b.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{b.title}</p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            {b.category} • {b.is_platform_approved ? 'Approved' : 'Pending'}
                            {b.is_builtin ? ' • Built-in' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextApproved = !b.is_platform_approved
                            void runAction(
                              () =>
                                adminSetCuratedResourceApproval('background_assets', b.id, {
                                  isPlatformApproved: nextApproved,
                                  isBuiltin: nextApproved,
                                }),
                              nextApproved ? 'Background asset approved.' : 'Background approval removed.',
                              () => {
                                setBackgrounds((prev) =>
                                  prev.map((x) =>
                                    x.id === b.id
                                      ? { ...x, is_platform_approved: nextApproved, is_builtin: nextApproved }
                                      : x
                                  )
                                )
                              }
                            )
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold shrink-0"
                        >
                          {b.is_platform_approved ? 'Revoke' : 'Approve & Built-In'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4B: PRESENTATION PUBLICATION REVIEWS */}
      {tab === 'presentations' && isPlatformAdmin ? (
        <div className="space-y-3">
          {reviewPresentations.length === 0 ? (
            <EmptyState
              title="No presentation submissions"
              description="Submitted presentations awaiting review (draft -> under_review) will appear here."
            />
          ) : (
            reviewPresentations.map((pres) => {
              const creator = userById.get(pres.created_by)
              const pubStatus = pres.publication_status || (pres.is_public ? 'published' : 'draft')
              const noteDraft = presReviewNotes[pres.id] ?? ''
              return (
                <div key={pres.id} className="lc-card p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm">{pres.title}</span>
                        <span
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            pubStatus === 'under_review'
                              ? 'bg-amber-500/20 text-amber-300'
                              : pubStatus === 'published'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-red-500/20 text-red-300'
                          }`}
                        >
                          {pubStatus.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="text-[var(--lc-text-muted)]">
                        Creator: {creator?.profile.display_name || pres.created_by} • {pres.aspect_ratio} ({pres.canvas_width}×{pres.canvas_height})
                        {pres.submitted_at ? ` • Submitted ${new Date(pres.submitted_at).toLocaleString()}` : ''}
                      </p>
                      {pres.review_note ? (
                        <p className="text-red-200">Review note: {pres.review_note}</p>
                      ) : null}
                    </div>

                    <Link
                      to={`/present/${pres.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold"
                    >
                      <Eye className="h-3.5 w-3.5 text-[#C4A5FF]" />
                      Inspect Slides
                    </Link>
                  </div>

                  {pubStatus === 'under_review' ? (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={noteDraft}
                        onChange={(e) => setPresReviewNotes((prev) => ({ ...prev, [pres.id]: e.target.value }))}
                        placeholder="Optional approval note, or required reason when rejecting..."
                        className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            () => adminReviewPresentation(pres.id, 'published', noteDraft),
                            'Presentation approved and published.',
                            () => {
                              setReviewPresentations((prev) =>
                                prev.map((x) =>
                                  x.id === pres.id
                                    ? { ...x, publication_status: 'published', is_public: true, review_note: noteDraft }
                                    : x
                                )
                              )
                            }
                          )
                        }
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 font-semibold"
                      >
                        Approve & Publish
                      </button>
                      <button
                        type="button"
                        disabled={busy || !noteDraft.trim()}
                        onClick={() =>
                          void runAction(
                            () => adminReviewPresentation(pres.id, 'rejected', noteDraft),
                            'Presentation rejected with feedback.',
                            () => {
                              setReviewPresentations((prev) =>
                                prev.map((x) =>
                                  x.id === pres.id
                                    ? { ...x, publication_status: 'rejected', is_public: false, review_note: noteDraft }
                                    : x
                                )
                              )
                            }
                          )
                        }
                        className="rounded-xl bg-red-600/80 hover:bg-red-500 text-white px-4 py-2 font-semibold disabled:opacity-45"
                      >
                        Reject
                      </button>
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      ) : null}

      {/* OWNER-ONLY TAB: COMPLETE PLATFORM AUDIT HISTORY */}
      {tab === 'audit' && isPlatformOwner ? (
        <div className="space-y-4">
          <div className="lc-card p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base flex items-center gap-2">
                  <History className="h-4 w-4 text-[#C4A5FF]" />
                  Owner-Only Complete Platform Audit History
                </h2>
                <p className="text-[var(--lc-text-muted)]">
                  Append-only, PII-sanitised audit trail covering guests, creators, moderators, admins, slots 1–5, and Owner actions. Invisible to admins and superadmins.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadAuditHistory()}
                disabled={auditLoading}
                className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold"
              >
                {auditLoading ? 'Searching...' : 'Apply Filters'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <div className="lg:col-span-2 relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
                <input
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Search ID, action, entity, guest ID, diff..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-8 pr-3 py-2"
                />
              </div>
              <select
                value={auditActorType}
                onChange={(e) => setAuditActorType(e.target.value as AuditActorType | '')}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              >
                <option value="">All Actor Types</option>
                <option value="owner">Owner</option>
                <option value="superadmin">Superadmin</option>
                <option value="admin">Admin</option>
                <option value="moderator">Moderator</option>
                <option value="creator">Creator</option>
                <option value="user">User</option>
                <option value="guest">Guest Submissions</option>
                <option value="system">System</option>
              </select>
              <select
                value={auditEntityTable}
                onChange={(e) => setAuditEntityTable(e.target.value)}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              >
                <option value="">All Entities</option>
                {[
                  'songs',
                  'lyrics',
                  'lyric_sections',
                  'chords',
                  'song_edit_suggestions',
                  'templates',
                  'christian_quotes',
                  'comments',
                  'content_likes',
                  'content_votes',
                  'content_reports',
                  'profiles',
                  'user_roles',
                  'superadmin_slots',
                  'auth.users',
                  'storage.objects',
                  'platform_settings',
                  'song_categories',
                  'workspaces',
                  'presentations',
                ].map((tbl) => (
                  <option key={tbl} value={tbl}>
                    {tbl}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={auditFromDate}
                onChange={(e) => setAuditFromDate(e.target.value)}
                title="From date"
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              />
              <input
                type="date"
                value={auditToDate}
                onChange={(e) => setAuditToDate(e.target.value)}
                title="To date"
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                value={auditActionQuery}
                onChange={(e) => setAuditActionQuery(e.target.value)}
                placeholder="Filter by action verb (e.g. created, updated, deleted, slot)..."
                className="w-full sm:flex-1 sm:min-w-[240px] rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5"
              />
              {(auditSearch || auditActorType || auditEntityTable || auditActionQuery || auditFromDate || auditToDate) ? (
                <button
                  type="button"
                  onClick={() => {
                    setAuditSearch('')
                    setAuditActorType('')
                    setAuditEntityTable('')
                    setAuditActionQuery('')
                    setAuditFromDate('')
                    setAuditToDate('')
                  }}
                  className="rounded-xl border border-[var(--lc-border)] px-3 py-1.5"
                >
                  Clear Filters
                </button>
              ) : null}
            </div>
          </div>

          {auditLoading ? (
            <LoadingState label="Loading complete audit history..." />
          ) : completeAuditLogs.length === 0 ? (
            <EmptyState
              title="No matching audit events"
              description="Database actions across songs, comments, suggestions, roles, and moderation will appear here."
            />
          ) : (
            <div className="space-y-2 text-xs">
              {completeAuditLogs.map((log) => {
                const actor = log.actor_id ? userById.get(log.actor_id) : undefined
                return (
                  <div
                    key={log.id}
                    className="lc-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[#7041A5]/25 text-[#C4A5FF] px-2 py-0.5 font-mono text-[10px] font-semibold">
                          {log.action}
                        </span>
                        <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] uppercase font-semibold">
                          {log.actor_type}
                        </span>
                        <span className="text-[11px] font-mono text-[var(--lc-text-muted)]">
                          {log.entity_table}:{log.entity_id || '—'}
                        </span>
                        <span className="rounded bg-emerald-500/15 text-emerald-300 px-1.5 py-0.5 text-[10px]">
                          {log.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--lc-text-muted)] truncate">
                        Actor:{' '}
                        {log.actor_type === 'guest'
                          ? `Guest (${log.guest_identifier || 'anonymous'})`
                          : actor?.profile.display_name || actor?.profile.username || log.actor_id || 'System'}{' '}
                        • Source: {log.source_context} • {new Date(log.created_at).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedAuditRow(log)}
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold shrink-0"
                    >
                      <Eye className="h-3.5 w-3.5" /> Inspect Diff
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 2: USER MANAGEMENT */}
      {tab === 'users' && isPlatformAdmin ? (
        <div className="space-y-4">
          <div className="lc-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
              <input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search name, @username, email, church..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-8 pr-3 py-2"
              />
            </div>
            <select
              value={userRoleFilter}
              onChange={(e) => setUserRoleFilter(e.target.value as 'all' | PlatformRole)}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="all">All Roles</option>
              <option value="super_admin">Super Admin</option>
              <option value="admin">Admin</option>
              <option value="moderator">Moderator</option>
              <option value="creator">Creator</option>
            </select>
            <select
              value={userStatusFilter}
              onChange={(e) => setUserStatusFilter(e.target.value as 'all' | 'active' | 'suspended')}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>

          <div className="space-y-3">
            {filteredUsers.map((rec) => {
              const isSusp = rec.profile.account_status === 'suspended'
              const isTargetOwner = rec.roles.includes('owner')
              const isProtectedGovernanceTarget =
                isTargetOwner || (!isPlatformOwner && rec.roles.includes('super_admin'))
              const targetSlot = slots.find((sl) => sl.user_id === rec.profile.id)?.slot_number
              const targetRank = getRankValue(rec)
              const canModifyTarget =
                !isProtectedGovernanceTarget && rec.profile.id !== user?.id && callerRank < targetRank
              return (
                <div key={rec.profile.id} className="lc-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm">{rec.profile.display_name || rec.profile.full_name || 'Member'}</span>
                      {rec.profile.username ? (
                        <Link to={`/creator/${rec.profile.username}`} className="text-[#C4A5FF] hover:underline font-mono">
                          @{rec.profile.username}
                        </Link>
                      ) : null}
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          isSusp ? 'bg-red-500/20 text-red-300' : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {rec.profile.account_status || 'active'}
                      </span>
                      {isTargetOwner ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200 px-2 py-0.5 text-[10px] font-bold">
                          <Crown className="h-3 w-3" /> Permanent Owner (Protected)
                        </span>
                      ) : isProtectedGovernanceTarget ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-200 px-2 py-0.5 text-[10px] font-bold">
                          <Lock className="h-3 w-3" /> Protected Governance Account
                        </span>
                      ) : null}
                      {targetSlot ? (
                        <span className="rounded-md bg-[#7041A5]/35 border border-[#8B5CF6]/50 text-[#C4A5FF] px-2 py-0.5 text-[10px] font-bold">
                          Slot #{targetSlot} Superadmin
                        </span>
                      ) : null}
                      {rec.roles
                        .filter((r) => r !== 'owner')
                        .map((r) => (
                          <span key={r} className="rounded-md bg-[#7041A5]/25 text-[#C4A5FF] px-2 py-0.5 text-[10px] font-semibold">
                            {r}
                          </span>
                        ))}
                    </div>
                    <p className="text-[var(--lc-text-muted)]">
                      {rec.profile.email} • Joined {new Date(rec.profile.created_at).toLocaleDateString()} • {rec.songCount} songs, {rec.templateCount} templates
                    </p>
                    {isSusp && rec.profile.suspended_reason ? (
                      <p className="text-red-300">Suspension reason: {rec.profile.suspended_reason}</p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isSuperAdmin && !isProtectedGovernanceTarget ? (
                      <div className="flex flex-wrap gap-1">
                        {(
                          (isPlatformOwner
                            ? ['super_admin', 'admin', 'moderator', 'creator']
                            : ['admin', 'moderator', 'creator']) as PlatformRole[]
                        ).map((role) => {
                          const active = rec.roles.includes(role)
                          const disabledForRank =
                            busy || (role !== 'super_admin' && !canModifyTarget)
                          return (
                            <button
                              key={role}
                              type="button"
                              disabled={disabledForRank}
                              onClick={() => handleRoleToggle(rec, role)}
                              className={`rounded-lg px-2 py-1 text-[11px] font-medium border transition disabled:opacity-40 ${
                                active
                                  ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                                  : 'border-[var(--lc-border)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6]'
                              }`}
                            >
                              {active ? `✓ ${role}` : `+ ${role}`}
                            </button>
                          )
                        })}
                      </div>
                    ) : null}

                    {isPlatformAdmin ? (
                      <>
                        {rec.profile.id === user?.id || canModifyTarget ? (
                          <button
                            type="button"
                            onClick={() => {
                              setEditUserTarget(rec)
                              setEditUserDraft({
                                display_name: rec.profile.display_name || '',
                                full_name: rec.profile.full_name || '',
                                church_name: rec.profile.church_name || '',
                                role_title: rec.profile.role_title || '',
                                country_region: rec.profile.country_region || '',
                                bio: rec.profile.bio || '',
                                is_public: rec.profile.is_public,
                              })
                            }}
                            className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 font-medium inline-flex items-center gap-1"
                          >
                            <Edit3 className="h-3 w-3" /> Edit
                          </button>
                        ) : null}
                        {canModifyTarget ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSuspendTarget(rec)
                              setSuspendReason('')
                            }}
                            className={`rounded-lg px-2.5 py-1.5 font-semibold border ${
                              isSusp
                                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                : 'border-red-500/40 bg-red-500/15 text-red-300'
                            }`}
                          >
                            {isSusp ? 'Restore' : 'Suspend'}
                          </button>
                        ) : null}
                        {isSuperAdmin && canModifyTarget && !targetSlot && !rec.roles.includes('super_admin') ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAuthBanTarget(rec)
                              setAuthBanDuration('168h')
                            }}
                            title="Lock or unlock Supabase Auth sign-in session via admin-auth Edge Function"
                            className="rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 px-2.5 py-1.5 font-semibold"
                          >
                            Auth Ban
                          </button>
                        ) : null}
                        {isPlatformOwner && !isTargetOwner && rec.profile.id !== user?.id ? (
                          <button
                            type="button"
                            disabled={busy || Boolean(targetSlot) || rec.roles.includes('super_admin')}
                            title={
                              targetSlot || rec.roles.includes('super_admin')
                                ? 'Vacate Superadmin slot before deleting Auth account'
                                : 'Owner-only: Permanently delete Supabase Auth account'
                            }
                            onClick={() =>
                              setConfirmState({
                                title: 'Permanently Delete Auth User?',
                                description: `This permanently deletes the Supabase Auth account for ${rec.profile.display_name || rec.profile.email} (@${rec.profile.username}) and cascades profile removal. Audit records remain preserved. This cannot be undone.`,
                                confirmLabel: 'Delete Auth User',
                                danger: true,
                                onConfirm: async () => {
                                  const deletedId = rec.profile.id
                                  const wasSuspended = rec.profile.account_status === 'suspended'
                                  await runAction(
                                    () => adminAuthDeleteUser(deletedId),
                                    'Auth user permanently deleted via Owner Edge Function.',
                                    () => {
                                      setUsers((prev) => prev.filter((u) => u.profile.id !== deletedId))
                                      setOverview((prev) =>
                                        adjustAdminOverviewCounts(prev, {
                                          total_users: -1,
                                          active_users: wasSuspended ? 0 : -1,
                                          suspended_users: wasSuspended ? -1 : 0,
                                        })
                                      )
                                    }
                                  )
                                },
                              })
                            }
                            className="rounded-lg border border-red-600/50 bg-red-600/15 hover:bg-red-600/30 text-red-200 px-2.5 py-1.5 font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                          >
                            <Trash2 className="h-3 w-3" /> Delete Auth
                          </button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>


          {isPlatformAdmin ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-4">
              <div className="lc-card p-4 space-y-3 text-xs">
                <h3 className="font-bold text-sm">Master Slide Layouts ({masterSlides.length})</h3>
                {masterSlides.length === 0 ? (
                  <p className="text-[var(--lc-text-muted)]">No cloud master slide templates found.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {masterSlides.map((m) => (
                      <div key={m.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{m.title}</p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            {m.category} • {m.is_platform_approved ? 'Approved' : 'Pending'}
                            {m.is_builtin ? ' • Built-in' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextApproved = !m.is_platform_approved
                            void runAction(
                              () =>
                                adminSetCuratedResourceApproval('master_slide_templates', m.id, {
                                  isPlatformApproved: nextApproved,
                                  isBuiltin: nextApproved,
                                  isPublic: nextApproved,
                                }),
                              nextApproved ? 'Master layout approved.' : 'Master layout approval removed.',
                              () => {
                                setMasterSlides((prev) =>
                                  prev.map((x) =>
                                    x.id === m.id
                                      ? { ...x, is_platform_approved: nextApproved, is_builtin: nextApproved, is_public: nextApproved }
                                      : x
                                  )
                                )
                              }
                            )
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold shrink-0"
                        >
                          {m.is_platform_approved ? 'Revoke' : 'Approve & Built-In'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lc-card p-4 space-y-3 text-xs">
                <h3 className="font-bold text-sm">Background Assets ({backgrounds.length})</h3>
                {backgrounds.length === 0 ? (
                  <p className="text-[var(--lc-text-muted)]">No cloud background assets found.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {backgrounds.map((b) => (
                      <div key={b.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{b.title}</p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            {b.category} • {b.is_platform_approved ? 'Approved' : 'Pending'}
                            {b.is_builtin ? ' • Built-in' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextApproved = !b.is_platform_approved
                            void runAction(
                              () =>
                                adminSetCuratedResourceApproval('background_assets', b.id, {
                                  isPlatformApproved: nextApproved,
                                  isBuiltin: nextApproved,
                                }),
                              nextApproved ? 'Background asset approved.' : 'Background approval removed.',
                              () => {
                                setBackgrounds((prev) =>
                                  prev.map((x) =>
                                    x.id === b.id
                                      ? { ...x, is_platform_approved: nextApproved, is_builtin: nextApproved }
                                      : x
                                  )
                                )
                              }
                            )
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold shrink-0"
                        >
                          {b.is_platform_approved ? 'Revoke' : 'Approve & Built-In'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4B: PRESENTATION PUBLICATION REVIEWS */}
      {tab === 'presentations' && isPlatformAdmin ? (
        <div className="space-y-3">
          {reviewPresentations.length === 0 ? (
            <EmptyState
              title="No presentation submissions"
              description="Submitted presentations awaiting review (draft -> under_review) will appear here."
            />
          ) : (
            reviewPresentations.map((pres) => {
              const creator = userById.get(pres.created_by)
              const pubStatus = pres.publication_status || (pres.is_public ? 'published' : 'draft')
              const noteDraft = presReviewNotes[pres.id] ?? ''
              return (
                <div key={pres.id} className="lc-card p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm">{pres.title}</span>
                        <span
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            pubStatus === 'under_review'
                              ? 'bg-amber-500/20 text-amber-300'
                              : pubStatus === 'published'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-red-500/20 text-red-300'
                          }`}
                        >
                          {pubStatus.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="text-[var(--lc-text-muted)]">
                        Creator: {creator?.profile.display_name || pres.created_by} • {pres.aspect_ratio} ({pres.canvas_width}×{pres.canvas_height})
                        {pres.submitted_at ? ` • Submitted ${new Date(pres.submitted_at).toLocaleString()}` : ''}
                      </p>
                      {pres.review_note ? (
                        <p className="text-red-200">Review note: {pres.review_note}</p>
                      ) : null}
                    </div>

                    <Link
                      to={`/present/${pres.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold"
                    >
                      <Eye className="h-3.5 w-3.5 text-[#C4A5FF]" />
                      Inspect Slides
                    </Link>
                  </div>

                  {pubStatus === 'under_review' ? (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={noteDraft}
                        onChange={(e) => setPresReviewNotes((prev) => ({ ...prev, [pres.id]: e.target.value }))}
                        placeholder="Optional approval note, or required reason when rejecting..."
                        className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            () => adminReviewPresentation(pres.id, 'published', noteDraft),
                            'Presentation approved and published.',
                            () => {
                              setReviewPresentations((prev) =>
                                prev.map((x) =>
                                  x.id === pres.id
                                    ? { ...x, publication_status: 'published', is_public: true, review_note: noteDraft }
                                    : x
                                )
                              )
                            }
                          )
                        }
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 font-semibold"
                      >
                        Approve & Publish
                      </button>
                      <button
                        type="button"
                        disabled={busy || !noteDraft.trim()}
                        onClick={() =>
                          void runAction(
                            () => adminReviewPresentation(pres.id, 'rejected', noteDraft),
                            'Presentation rejected with feedback.',
                            () => {
                              setReviewPresentations((prev) =>
                                prev.map((x) =>
                                  x.id === pres.id
                                    ? { ...x, publication_status: 'rejected', is_public: false, review_note: noteDraft }
                                    : x
                                )
                              )
                            }
                          )
                        }
                        className="rounded-xl bg-red-600/80 hover:bg-red-500 text-white px-4 py-2 font-semibold disabled:opacity-45"
                      >
                        Reject
                      </button>
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      ) : null}

      {/* TAB 3: SONG MANAGEMENT */}
      {tab === 'songs' ? (
        <div className="space-y-4">
          <div className="lc-card p-4 flex flex-col sm:flex-row gap-3 justify-between text-xs">
            <div className="flex flex-1 gap-2">
              <input
                value={songSearch}
                onChange={(e) => setSongSearch(e.target.value)}
                placeholder="Filter songs by title, artist, category..."
                className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <select
                value={songModFilter}
                onChange={(e) => setSongModFilter(e.target.value as 'all' | ModerationStatus)}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              >
                <option value="all">All Status</option>
                <option value="published">Published</option>
                <option value="unpublished">Unpublished</option>
                <option value="hidden">Hidden</option>
                <option value="removed">Removed</option>
              </select>
            </div>
            {isPlatformAdmin ? (
              <button
                type="button"
                onClick={() => setCreateSongOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-4 py-2 font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Add Song
              </button>
            ) : null}
          </div>

          <div className="space-y-2.5">
            {filteredSongs.map((s) => {
              const creator = s.created_by ? userById.get(s.created_by) : undefined
              const vs = songVoteStats[s.id]
              const mod = s.moderation_status || 'published'
              return (
                <div key={s.id} className="lc-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to={`/songs/${s.slug || s.id}`} className="font-bold text-sm hover:text-[#C4A5FF]">
                        {s.title}
                      </Link>
                      {s.is_featured ? (
                        <span className="rounded bg-amber-500/20 text-amber-300 px-1.5 py-0.5 text-[10px] font-semibold">
                          Featured
                        </span>
                      ) : null}
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase">{mod}</span>
                    </div>
                    <p className="text-[var(--lc-text-muted)]">
                      {s.artist_name} • {s.category_name} • Key {s.original_key} • Creator:{' '}
                      {creator ? (
                        <Link to={`/creator/${creator.profile.username}`} className="text-[#C4A5FF] hover:underline">
                          @{creator.profile.username}
                        </Link>
                      ) : s.created_by ? (
                        s.created_by
                      ) : (
                        'Platform Catalog'
                      )}
                      {vs ? ` • Votes: +${vs.upvote_count} / -${vs.downvote_count} (admin only)` : ''}
                    </p>
                  </div>

                  {isPlatformAdmin ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const nextFeatured = !s.is_featured
                          void runAction(
                            () => adminModerateContent('song', s.id, mod, nextFeatured),
                            nextFeatured ? 'Featured song.' : 'Unfeatured song.',
                            () => {
                              setSongs((prev) => patchSongModerationInList(prev, s.id, mod, nextFeatured))
                            }
                          )
                        }}
                        className="rounded-lg border border-[var(--lc-border)] hover:border-amber-400 px-2.5 py-1.5 inline-flex items-center gap-1"
                      >
                        <Star className={`h-3 w-3 ${s.is_featured ? 'fill-amber-400 text-amber-400' : ''}`} />
                        {s.is_featured ? 'Unfeature' : 'Feature'}
                      </button>
                      <select
                        value={mod}
                        onChange={(e) => {
                          const nextMod = e.target.value as ModerationStatus
                          void runAction(
                            () => adminModerateContent('song', s.id, nextMod, null),
                            `Song status updated to ${nextMod}.`,
                            () => {
                              setSongs((prev) =>
                                patchSongModerationInList(prev, s.id, nextMod, Boolean(s.is_featured))
                              )
                            }
                          )
                        }}
                        className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1.5"
                      >
                        <option value="published">Published</option>
                        <option value="unpublished">Unpublished</option>
                        <option value="hidden">Hidden</option>
                        <option value="removed">Removed</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => setEditSongTarget({ ...s })}
                        className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: 'Delete song permanently?',
                            description: `Permanently delete "${s.title}"? Consider setting status to "Hidden" or "Removed" instead unless permanent deletion is required.`,
                            confirmLabel: 'Delete Song',
                            danger: true,
                            onConfirm: async () => {
                              await runAction(
                                () => adminDeleteSong(s.id),
                                'Song deleted.',
                                () => {
                                  setSongs((prev) => removeEntityById(prev, s.id))
                                  setOverview((prev) => adjustAdminOverviewCounts(prev, { total_songs: -1 }))
                                }
                              )
                            },
                          })
                        }
                        className="rounded-lg border border-red-500/35 text-red-300 hover:bg-red-500/15 p-1.5"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>


          {isPlatformAdmin ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-4">
              <div className="lc-card p-4 space-y-3 text-xs">
                <h3 className="font-bold text-sm">Master Slide Layouts ({masterSlides.length})</h3>
                {masterSlides.length === 0 ? (
                  <p className="text-[var(--lc-text-muted)]">No cloud master slide templates found.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {masterSlides.map((m) => (
                      <div key={m.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{m.title}</p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            {m.category} • {m.is_platform_approved ? 'Approved' : 'Pending'}
                            {m.is_builtin ? ' • Built-in' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextApproved = !m.is_platform_approved
                            void runAction(
                              () =>
                                adminSetCuratedResourceApproval('master_slide_templates', m.id, {
                                  isPlatformApproved: nextApproved,
                                  isBuiltin: nextApproved,
                                  isPublic: nextApproved,
                                }),
                              nextApproved ? 'Master layout approved.' : 'Master layout approval removed.',
                              () => {
                                setMasterSlides((prev) =>
                                  prev.map((x) =>
                                    x.id === m.id
                                      ? { ...x, is_platform_approved: nextApproved, is_builtin: nextApproved, is_public: nextApproved }
                                      : x
                                  )
                                )
                              }
                            )
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold shrink-0"
                        >
                          {m.is_platform_approved ? 'Revoke' : 'Approve & Built-In'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lc-card p-4 space-y-3 text-xs">
                <h3 className="font-bold text-sm">Background Assets ({backgrounds.length})</h3>
                {backgrounds.length === 0 ? (
                  <p className="text-[var(--lc-text-muted)]">No cloud background assets found.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {backgrounds.map((b) => (
                      <div key={b.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{b.title}</p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            {b.category} • {b.is_platform_approved ? 'Approved' : 'Pending'}
                            {b.is_builtin ? ' • Built-in' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextApproved = !b.is_platform_approved
                            void runAction(
                              () =>
                                adminSetCuratedResourceApproval('background_assets', b.id, {
                                  isPlatformApproved: nextApproved,
                                  isBuiltin: nextApproved,
                                }),
                              nextApproved ? 'Background asset approved.' : 'Background approval removed.',
                              () => {
                                setBackgrounds((prev) =>
                                  prev.map((x) =>
                                    x.id === b.id
                                      ? { ...x, is_platform_approved: nextApproved, is_builtin: nextApproved }
                                      : x
                                  )
                                )
                              }
                            )
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold shrink-0"
                        >
                          {b.is_platform_approved ? 'Revoke' : 'Approve & Built-In'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4B: PRESENTATION PUBLICATION REVIEWS */}
      {tab === 'presentations' && isPlatformAdmin ? (
        <div className="space-y-3">
          {reviewPresentations.length === 0 ? (
            <EmptyState
              title="No presentation submissions"
              description="Submitted presentations awaiting review (draft -> under_review) will appear here."
            />
          ) : (
            reviewPresentations.map((pres) => {
              const creator = userById.get(pres.created_by)
              const pubStatus = pres.publication_status || (pres.is_public ? 'published' : 'draft')
              const noteDraft = presReviewNotes[pres.id] ?? ''
              return (
                <div key={pres.id} className="lc-card p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm">{pres.title}</span>
                        <span
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            pubStatus === 'under_review'
                              ? 'bg-amber-500/20 text-amber-300'
                              : pubStatus === 'published'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-red-500/20 text-red-300'
                          }`}
                        >
                          {pubStatus.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="text-[var(--lc-text-muted)]">
                        Creator: {creator?.profile.display_name || pres.created_by} • {pres.aspect_ratio} ({pres.canvas_width}×{pres.canvas_height})
                        {pres.submitted_at ? ` • Submitted ${new Date(pres.submitted_at).toLocaleString()}` : ''}
                      </p>
                      {pres.review_note ? (
                        <p className="text-red-200">Review note: {pres.review_note}</p>
                      ) : null}
                    </div>

                    <Link
                      to={`/present/${pres.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold"
                    >
                      <Eye className="h-3.5 w-3.5 text-[#C4A5FF]" />
                      Inspect Slides
                    </Link>
                  </div>

                  {pubStatus === 'under_review' ? (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={noteDraft}
                        onChange={(e) => setPresReviewNotes((prev) => ({ ...prev, [pres.id]: e.target.value }))}
                        placeholder="Optional approval note, or required reason when rejecting..."
                        className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            () => adminReviewPresentation(pres.id, 'published', noteDraft),
                            'Presentation approved and published.',
                            () => {
                              setReviewPresentations((prev) =>
                                prev.map((x) =>
                                  x.id === pres.id
                                    ? { ...x, publication_status: 'published', is_public: true, review_note: noteDraft }
                                    : x
                                )
                              )
                            }
                          )
                        }
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 font-semibold"
                      >
                        Approve & Publish
                      </button>
                      <button
                        type="button"
                        disabled={busy || !noteDraft.trim()}
                        onClick={() =>
                          void runAction(
                            () => adminReviewPresentation(pres.id, 'rejected', noteDraft),
                            'Presentation rejected with feedback.',
                            () => {
                              setReviewPresentations((prev) =>
                                prev.map((x) =>
                                  x.id === pres.id
                                    ? { ...x, publication_status: 'rejected', is_public: false, review_note: noteDraft }
                                    : x
                                )
                              )
                            }
                          )
                        }
                        className="rounded-xl bg-red-600/80 hover:bg-red-500 text-white px-4 py-2 font-semibold disabled:opacity-45"
                      >
                        Reject
                      </button>
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      ) : null}

      {/* TAB 4: TEMPLATES MANAGEMENT */}
      {tab === 'templates' ? (
        <div className="space-y-4">
          {isPlatformAdmin ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setCreateTplOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Create Template
              </button>
            </div>
          ) : null}
          <div className="space-y-2.5">
            {templates.map((t) => {
              const creator = t.creator_id ? userById.get(t.creator_id) : undefined
              const mod = t.moderation_status || 'published'
              const isSeedTpl = isStarterTemplateId(t.id)
              return (
                <div key={t.id} className="lc-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm">{t.title}</span>
                      {isSeedTpl ? (
                        <span className="rounded bg-[#7041A5]/25 text-[#C4A5FF] px-1.5 py-0.5 text-[10px] font-semibold">
                          Built-in Starter
                        </span>
                      ) : t.is_platform_approved ? (
                        <span className="rounded bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 text-[10px] font-semibold">
                          Platform Approved
                        </span>
                      ) : (
                        <span className="rounded bg-white/10 text-[var(--lc-text-muted)] px-1.5 py-0.5 text-[10px]">
                          Community Unapproved
                        </span>
                      )}
                      {t.is_featured ? (
                        <span className="rounded bg-amber-500/20 text-amber-300 px-1.5 py-0.5 text-[10px]">Featured</span>
                      ) : null}
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase">{mod}</span>
                    </div>
                    <p className="text-[var(--lc-text-muted)]">
                      {t.category} • {t.slide_count} slides • {t.use_count} uses • Creator:{' '}
                      {creator ? `@${creator.profile.username}` : 'Platform Starter'}
                    </p>
                  </div>
                  {isPlatformAdmin ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isSeedTpl ? (
                        <button
                          type="button"
                          onClick={() => {
                            const nextApproved = !t.is_platform_approved
                            void runAction(
                              () =>
                                adminSetCuratedResourceApproval('templates', t.id, {
                                  isPlatformApproved: nextApproved,
                                }),
                              nextApproved ? 'Template platform-approved.' : 'Template approval revoked.',
                              () => {
                                setTemplates((prev) =>
                                  prev.map((item) =>
                                    item.id === t.id
                                      ? {
                                          ...item,
                                          is_platform_approved: nextApproved,
                                          is_featured: nextApproved ? item.is_featured : false,
                                        }
                                      : item
                                  )
                                )
                              }
                            )
                          }}
                          className={`rounded-lg border px-2.5 py-1.5 inline-flex items-center gap-1 ${
                            t.is_platform_approved
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : 'border-[var(--lc-border)]'
                          }`}
                        >
                          <Check className="h-3 w-3" />
                          {t.is_platform_approved ? 'Revoke Approval' : 'Approve'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setEditTemplateTarget(t)}
                        className="rounded-lg border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-2.5 py-1.5 inline-flex items-center gap-1 text-[#C4A5FF]"
                      >
                        <Edit3 className="h-3 w-3" />
                        {isSeedTpl ? 'Edit Starter Globally' : 'Edit Slides'}
                      </button>
                      {!isSeedTpl ? (
                        <>
                      <button
                        type="button"
                        onClick={() => {
                          const nextFeatured = !t.is_featured
                          void runAction(
                            () => adminModerateContent('template', t.id, mod, nextFeatured),
                            nextFeatured ? 'Featured template.' : 'Unfeatured template.',
                            () => {
                              setTemplates((prev) => patchTemplateModerationInList(prev, t.id, mod, nextFeatured))
                            }
                          )
                        }}
                        className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1.5 inline-flex items-center gap-1"
                      >
                        <Sparkles className="h-3 w-3 text-[#C4A5FF]" />
                        {t.is_featured ? 'Unfeature' : 'Feature'}
                      </button>
                      <select
                        value={mod}
                        onChange={(e) => {
                          const nextMod = e.target.value as ModerationStatus
                          void runAction(
                            () => adminModerateContent('template', t.id, nextMod, null),
                            `Template status set to ${nextMod}.`,
                            () => {
                              setTemplates((prev) =>
                                patchTemplateModerationInList(prev, t.id, nextMod, Boolean(t.is_featured))
                              )
                            }
                          )
                        }}
                        className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1.5"
                      >
                        <option value="published">Published</option>
                        <option value="unpublished">Unpublished</option>
                        <option value="hidden">Hidden</option>
                        <option value="removed">Removed</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: 'Delete template?',
                            description: `Delete "${t.title}" permanently?`,
                            confirmLabel: 'Delete Template',
                            danger: true,
                            onConfirm: async () => {
                              await runAction(
                                () => adminDeleteTemplate(t.id),
                                'Template deleted.',
                                () => {
                                  setTemplates((prev) => removeEntityById(prev, t.id))
                                  setOverview((prev) => adjustAdminOverviewCounts(prev, { total_templates: -1 }))
                                }
                              )
                            },
                          })
                        }
                        className="rounded-lg border border-red-500/35 text-red-300 p-1.5"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>

          {isPlatformAdmin ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-4">
              <div className="lc-card p-4 space-y-3 text-xs">
                <h3 className="font-bold text-sm">Master Slide Layouts ({masterSlides.length})</h3>
                {masterSlides.length === 0 ? (
                  <p className="text-[var(--lc-text-muted)]">No cloud master slide templates found.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {masterSlides.map((m) => (
                      <div key={m.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{m.title}</p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            {m.category} • {m.is_platform_approved ? 'Approved' : 'Pending'}
                            {m.is_builtin ? ' • Built-in' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextApproved = !m.is_platform_approved
                            void runAction(
                              () =>
                                adminSetCuratedResourceApproval('master_slide_templates', m.id, {
                                  isPlatformApproved: nextApproved,
                                  isBuiltin: nextApproved,
                                  isPublic: nextApproved,
                                }),
                              nextApproved ? 'Master layout approved.' : 'Master layout approval removed.',
                              () => {
                                setMasterSlides((prev) =>
                                  prev.map((x) =>
                                    x.id === m.id
                                      ? { ...x, is_platform_approved: nextApproved, is_builtin: nextApproved, is_public: nextApproved }
                                      : x
                                  )
                                )
                              }
                            )
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold shrink-0"
                        >
                          {m.is_platform_approved ? 'Revoke' : 'Approve & Built-In'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lc-card p-4 space-y-3 text-xs">
                <h3 className="font-bold text-sm">Background Assets ({backgrounds.length})</h3>
                {backgrounds.length === 0 ? (
                  <p className="text-[var(--lc-text-muted)]">No cloud background assets found.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {backgrounds.map((b) => (
                      <div key={b.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{b.title}</p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            {b.category} • {b.is_platform_approved ? 'Approved' : 'Pending'}
                            {b.is_builtin ? ' • Built-in' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextApproved = !b.is_platform_approved
                            void runAction(
                              () =>
                                adminSetCuratedResourceApproval('background_assets', b.id, {
                                  isPlatformApproved: nextApproved,
                                  isBuiltin: nextApproved,
                                }),
                              nextApproved ? 'Background asset approved.' : 'Background approval removed.',
                              () => {
                                setBackgrounds((prev) =>
                                  prev.map((x) =>
                                    x.id === b.id
                                      ? { ...x, is_platform_approved: nextApproved, is_builtin: nextApproved }
                                      : x
                                  )
                                )
                              }
                            )
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold shrink-0"
                        >
                          {b.is_platform_approved ? 'Revoke' : 'Approve & Built-In'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4B: PRESENTATION PUBLICATION REVIEWS */}
      {tab === 'presentations' && isPlatformAdmin ? (
        <div className="space-y-3">
          {reviewPresentations.length === 0 ? (
            <EmptyState
              title="No presentation submissions"
              description="Submitted presentations awaiting review (draft -> under_review) will appear here."
            />
          ) : (
            reviewPresentations.map((pres) => {
              const creator = userById.get(pres.created_by)
              const pubStatus = pres.publication_status || (pres.is_public ? 'published' : 'draft')
              const noteDraft = presReviewNotes[pres.id] ?? ''
              return (
                <div key={pres.id} className="lc-card p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm">{pres.title}</span>
                        <span
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            pubStatus === 'under_review'
                              ? 'bg-amber-500/20 text-amber-300'
                              : pubStatus === 'published'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-red-500/20 text-red-300'
                          }`}
                        >
                          {pubStatus.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="text-[var(--lc-text-muted)]">
                        Creator: {creator?.profile.display_name || pres.created_by} • {pres.aspect_ratio} ({pres.canvas_width}×{pres.canvas_height})
                        {pres.submitted_at ? ` • Submitted ${new Date(pres.submitted_at).toLocaleString()}` : ''}
                      </p>
                      {pres.review_note ? (
                        <p className="text-red-200">Review note: {pres.review_note}</p>
                      ) : null}
                    </div>

                    <Link
                      to={`/present/${pres.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold"
                    >
                      <Eye className="h-3.5 w-3.5 text-[#C4A5FF]" />
                      Inspect Slides
                    </Link>
                  </div>

                  {pubStatus === 'under_review' ? (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={noteDraft}
                        onChange={(e) => setPresReviewNotes((prev) => ({ ...prev, [pres.id]: e.target.value }))}
                        placeholder="Optional approval note, or required reason when rejecting..."
                        className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            () => adminReviewPresentation(pres.id, 'published', noteDraft),
                            'Presentation approved and published.',
                            () => {
                              setReviewPresentations((prev) =>
                                prev.map((x) =>
                                  x.id === pres.id
                                    ? { ...x, publication_status: 'published', is_public: true, review_note: noteDraft }
                                    : x
                                )
                              )
                            }
                          )
                        }
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 font-semibold"
                      >
                        Approve & Publish
                      </button>
                      <button
                        type="button"
                        disabled={busy || !noteDraft.trim()}
                        onClick={() =>
                          void runAction(
                            () => adminReviewPresentation(pres.id, 'rejected', noteDraft),
                            'Presentation rejected with feedback.',
                            () => {
                              setReviewPresentations((prev) =>
                                prev.map((x) =>
                                  x.id === pres.id
                                    ? { ...x, publication_status: 'rejected', is_public: false, review_note: noteDraft }
                                    : x
                                )
                              )
                            }
                          )
                        }
                        className="rounded-xl bg-red-600/80 hover:bg-red-500 text-white px-4 py-2 font-semibold disabled:opacity-45"
                      >
                        Reject
                      </button>
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      ) : null}

      {/* TAB 5: SUGGESTIONS MANAGEMENT */}
      {tab === 'suggestions' ? (
        <div className="space-y-4">
          <div className="flex gap-2 text-xs">
            {(['pending', 'accepted', 'rejected', 'all'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setSugStatusFilter(st)}
                className={`rounded-xl px-3 py-1.5 capitalize border font-semibold ${
                  sugStatusFilter === st ? 'bg-[#7041A5] border-[#8B5CF6] text-white' : 'border-[var(--lc-border)]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          {filteredSuggestions.length === 0 ? (
            <EmptyState title="No suggestions in this view" description="Community song edit suggestions will appear here." />
          ) : (
            <div className="space-y-3">
              {filteredSuggestions.map((sug) => {
                const subUser = sug.suggested_by ? userById.get(sug.suggested_by) : undefined
                return (
                  <div key={sug.id} className="lc-card p-5 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="rounded bg-[#7041A5]/25 text-[#C4A5FF] px-2 py-0.5 text-[10px] font-semibold uppercase mr-2">
                          {sug.suggestion_category || 'metadata'}
                        </span>
                        <span className="font-bold text-sm">{sug.summary}</span>
                        <p className="text-[var(--lc-text-muted)] mt-0.5">
                          Song: <Link to={`/songs/${sug.song_slug || sug.song_id}`} className="text-[#C4A5FF] hover:underline">{sug.song_title || sug.song_id}</Link> • Submitter:{' '}
                          {sug.submitter_type === 'guest'
                            ? `Guest (${sug.guest_identifier || 'anonymous'})`
                            : subUser?.profile.display_name || sug.suggested_by}{' '}
                          • {new Date(sug.created_at).toLocaleString()}
                        </p>
                      </div>
                      <span className="rounded-lg bg-white/10 px-2.5 py-1 uppercase font-semibold">{sug.status}</span>
                    </div>

                    {sug.explanation ? <p className="text-[var(--lc-text-muted)]">Explanation: {sug.explanation}</p> : null}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3">
                        <p className="text-[10px] uppercase font-bold text-[var(--lc-text-muted)] mb-1">Before (Original)</p>
                        <pre className="whitespace-pre-wrap text-[11px] font-mono overflow-x-auto">
                          {JSON.stringify(sug.original_value || {}, null, 2)}
                        </pre>
                      </div>
                      <div className="rounded-xl border border-[#8B5CF6]/35 bg-[#7041A5]/10 p-3">
                        <p className="text-[10px] uppercase font-bold text-[#C4A5FF] mb-1">After (Proposed)</p>
                        <pre className="whitespace-pre-wrap text-[11px] font-mono overflow-x-auto">
                          {JSON.stringify(
                            Object.keys(sug.proposed_value || {}).length > 0 ? sug.proposed_value : sug.proposed_payload,
                            null,
                            2
                          )}
                        </pre>
                      </div>
                    </div>

                    {sug.status === 'pending' && isPlatformAdmin ? (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2">
                        <input
                          value={sugNotes[sug.id] || ''}
                          onChange={(e) => setSugNotes((p) => ({ ...p, [sug.id]: e.target.value }))}
                          placeholder="Internal moderation / review note (optional)..."
                          className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const note = sugNotes[sug.id] || ''
                            void runAction(
                              () => reviewSongSuggestion(sug.id, 'accepted', note),
                              'Suggestion accepted & applied while preserving creator attribution.',
                              async () => {
                                setSuggestions((prev) =>
                                  patchSuggestionDecisionInList(prev, sug.id, 'accepted', note, user?.id)
                                )
                                setOverview((prev) => adjustAdminOverviewCounts(prev, { pending_suggestions: -1 }))
                                const sRes = await fetchAdminSongs()
                                if (!sRes.error) setSongs(sRes.songs)
                              }
                            )
                          }}
                          className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 font-semibold"
                        >
                          <Check className="h-3.5 w-3.5" /> Accept & Apply
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const note = sugNotes[sug.id] || ''
                            void runAction(
                              () => reviewSongSuggestion(sug.id, 'rejected', note),
                              'Suggestion rejected.',
                              () => {
                                setSuggestions((prev) =>
                                  patchSuggestionDecisionInList(prev, sug.id, 'rejected', note, user?.id)
                                )
                                setOverview((prev) => adjustAdminOverviewCounts(prev, { pending_suggestions: -1 }))
                              }
                            )
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-red-500/40 bg-red-500/15 text-red-300 px-4 py-2 font-semibold"
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </button>
                      </div>
                    ) : sug.moderation_note ? (
                      <p className="text-[11px] text-[var(--lc-text-muted)]">Moderation note: {sug.moderation_note}</p>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 6: REPORTS & MODERATION */}
      {tab === 'reports' ? (
        <div className="space-y-4">
          <div className="flex gap-2 text-xs">
            {(['all', 'pending', 'investigating', 'resolved', 'rejected'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setRepStatusFilter(st)}
                className={`rounded-xl px-3 py-1.5 capitalize border font-semibold ${
                  repStatusFilter === st ? 'bg-[#7041A5] border-[#8B5CF6] text-white' : 'border-[var(--lc-border)]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          {filteredReports.length === 0 ? (
            <EmptyState title="No reports match filter" description="Moderation queue is clean." />
          ) : (
            <div className="space-y-3">
              {filteredReports.map((rep) => {
                const draft = repNotes[rep.id] ?? { action: rep.action_taken || '', note: rep.moderation_note || '' }
                return (
                  <div key={rep.id} className="lc-card p-5 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="rounded bg-amber-500/20 text-amber-300 px-2 py-0.5 text-[10px] font-semibold uppercase mr-2">
                          {rep.content_type}
                        </span>
                        <span className="font-bold text-sm">{rep.reason}</span>
                        <p className="text-[var(--lc-text-muted)]">
                          Target ID: <code>{rep.content_id}</code> • Filed {new Date(rep.created_at).toLocaleString()}
                        </p>
                      </div>
                      <span className="rounded-lg bg-white/10 px-2.5 py-1 uppercase font-semibold">{rep.status}</span>
                    </div>
                    {rep.details ? <p className="text-[var(--lc-text-muted)]">{rep.details}</p> : null}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        value={draft.action}
                        onChange={(e) =>
                          setRepNotes((p) => ({ ...p, [rep.id]: { ...draft, action: e.target.value } }))
                        }
                        placeholder="Action taken (e.g. Hid inaccurate content)"
                        className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                      />
                      <input
                        value={draft.note}
                        onChange={(e) =>
                          setRepNotes((p) => ({ ...p, [rep.id]: { ...draft, note: e.target.value } }))
                        }
                        placeholder="Internal moderation note"
                        className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(['investigating', 'resolved', 'rejected'] as const).map((nextSt) => (
                        <button
                          key={nextSt}
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => adminResolveReport(rep.id, nextSt, draft.action, draft.note),
                              `Report marked ${nextSt}.`,
                              () => {
                                setReports((prev) =>
                                  patchReportResolutionInList(prev, rep.id, nextSt, draft.action, draft.note)
                                )
                                if (
                                  (rep.status === 'pending' || rep.status === 'investigating') &&
                                  (nextSt === 'resolved' || nextSt === 'rejected')
                                ) {
                                  setOverview((prev) => adjustAdminOverviewCounts(prev, { pending_reports: -1 }))
                                }
                              }
                            )
                          }
                          className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 capitalize font-semibold"
                        >
                          Mark {nextSt}
                        </button>
                      ))}
                      {(rep.content_type === 'song' || rep.content_type === 'template') && isPlatformAdmin ? (
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(
                              () =>
                                adminModerateContent(
                                  rep.content_type as 'song' | 'template',
                                  rep.content_id,
                                  'hidden',
                                  null,
                                  draft.note || rep.reason
                                ),
                              'Reported content hidden.',
                              () => {
                                if (rep.content_type === 'song') {
                                  setSongs((prev) =>
                                    prev.map((item) =>
                                      item.id === rep.content_id ? { ...item, moderation_status: 'hidden' } : item
                                    )
                                  )
                                } else if (rep.content_type === 'template') {
                                  setTemplates((prev) =>
                                    prev.map((item) =>
                                      item.id === rep.content_id ? { ...item, moderation_status: 'hidden' } : item
                                    )
                                  )
                                }
                              }
                            )
                          }
                          className="rounded-xl border border-red-500/40 bg-red-500/15 text-red-300 px-3 py-1.5 font-semibold"
                        >
                          Hide Reported Content
                        </button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 7: PLATFORM SETTINGS, CATEGORIES & AUDIT LOGS */}
      {tab === 'settings' && isPlatformAdmin ? (
        <div className="space-y-6">
          {/* Categories */}
          <div className="lc-card p-5 space-y-4 text-xs">
            <h2 className="font-bold text-base flex items-center gap-2">
              <FolderCog className="h-4 w-4 text-[#C4A5FF]" />
              Song Categories ({categories.length})
            </h2>
            {isPlatformAdmin ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!newCatName.trim()) return
                  void runAction(
                    () => adminCreateCategory(newCatName, newCatDesc, categories.length + 1),
                    'Category added.',
                    async () => {
                      const catList = await fetchSongCategories()
                      setCategories(catList)
                    }
                  ).then(() => {
                    setNewCatName('')
                    setNewCatDesc('')
                  })
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  required
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Category name"
                  className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
                <input
                  value={newCatDesc}
                  onChange={(e) => setNewCatDesc(e.target.value)}
                  placeholder="Short description..."
                  className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
                <button type="submit" className="rounded-xl bg-[#7041A5] text-white px-4 py-2 font-semibold">
                  + Category
                </button>
              </form>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {categories.map((cat) => (
                <div key={cat.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{cat.name}</p>
                    <p className="text-[11px] text-[var(--lc-text-muted)]">{cat.slug}</p>
                  </div>
                  {isPlatformAdmin ? (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: 'Delete song category?',
                          description: `Remove category "${cat.name}"? Existing songs keep their text category_name.`,
                          confirmLabel: 'Delete Category',
                          danger: true,
                          onConfirm: async () => {
                            await runAction(
                              () => adminDeleteCategory(cat.id),
                              'Category deleted.',
                              () => {
                                setCategories((prev) => removeEntityById(prev, cat.id))
                              }
                            )
                          },
                        })
                      }
                      className="text-red-400 hover:bg-red-500/15 p-1 rounded"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          {/* Homepage Hero Branding & Written Dashboard Copy Manager (Owner / Superadmin) */}
          <div id="homepage-editor" className="lc-card p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base">Homepage Hero Background & Written Copy (Owner / Superadmin)</h2>
                <p className="text-[var(--lc-text-muted)]">
                  Customize both the homepage background image and what is written on the Sanctuary Hero & Featured section.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {heroDraft.imageUrl !== DEFAULT_HERO_BRANDING.imageUrl ? (
                  <button
                    type="button"
                    disabled={!isSuperAdmin}
                    onClick={() => setHeroDraft((prev) => ({ ...prev, imageUrl: DEFAULT_HERO_BRANDING.imageUrl, source: 'default_local' }))}
                    className="rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-semibold"
                  >
                    Reset Image
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={!isSuperAdmin}
                  onClick={() => setHeroCopyDraft({ ...DEFAULT_HOMEPAGE_COPY })}
                  className="rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-semibold"
                >
                  Reset Copy to Defaults
                </button>
              </div>
            </div>

            {/* Live Preview */}
            <div className="relative overflow-hidden rounded-2xl border border-[#8B5CF6]/35 bg-[#14111D] p-6 text-white">
              <img
                src={resolveHeroBrandingConfig(heroDraft).imageUrl}
                alt={heroDraft.altText}
                className="absolute inset-0 h-full w-full object-cover pointer-events-none"
                style={{
                  filter: `blur(${resolveHeroBrandingConfig(heroDraft).blurPx}px)`,
                  objectPosition: heroDraft.focalPoint,
                }}
              />
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background: `linear-gradient(105deg, rgba(${hexToRgbTuple(heroDraft.overlayColor)}, ${Math.min(0.95, resolveHeroBrandingConfig(heroDraft).overlayOpacity + 0.16)}) 0%, rgba(${hexToRgbTuple(heroDraft.overlayColor)}, ${resolveHeroBrandingConfig(heroDraft).overlayOpacity}) 100%)`,
                }}
              />
              <div className="relative z-10 max-w-xl space-y-2">
                {heroCopyDraft.announcementBanner ? (
                  <div className="rounded-lg bg-amber-500/20 border border-amber-300/40 px-2.5 py-1 text-[11px] text-amber-100">
                    {heroCopyDraft.announcementBanner}
                  </div>
                ) : null}
                <p className="text-[11px] font-semibold text-[#E2D4FF]">{heroCopyDraft.badgeText}</p>
                <p className="text-lg font-bold">
                  {heroCopyDraft.headingLinePrefix}{' '}
                  <span className="text-[#C4A5FF]">{heroCopyDraft.headingHighlight}</span>{' '}
                  {heroCopyDraft.headingLineSuffix}
                </p>
                <p className="text-[11px] text-zinc-200/85 line-clamp-2">{heroCopyDraft.subtitle}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1 sm:col-span-2">
                <label className="font-semibold">Approved Image URL or Upload</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    disabled={!isSuperAdmin}
                    value={heroDraft.imageUrl}
                    onChange={(e) => setHeroDraft((prev) => ({ ...prev, imageUrl: e.target.value }))}
                    className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-mono text-[11px]"
                  />
                  {isSuperAdmin ? (
                    <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/20 px-3 py-2 font-semibold text-[#C4A5FF] cursor-pointer shrink-0">
                      {heroUploading ? 'Uploading...' : 'Upload'}
                      <input
                        type="file"
                        accept="image/png,image/webp,image/jpeg,image/avif"
                        disabled={heroUploading}
                        onChange={async (e) => {
                          const file = e.target.files?.[0]
                          if (!file) return
                          setHeroUploading(true)
                          try {
                            const res = await uploadPlatformHeroImage(file)
                            if (res.error) setError(res.error)
                            else if (res.url) {
                              setHeroDraft((prev) => ({ ...prev, imageUrl: res.url!, source: 'platform_approved' }))
                              showToast('Uploaded hero image to platform-branding bucket.')
                            }
                          } finally {
                            setHeroUploading(false)
                          }
                        }}
                        className="hidden"
                      />
                    </label>
                  ) : null}
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Overlay Opacity ({Math.round(heroDraft.overlayOpacity * 100)}%)</label>
                <input
                  type="range"
                  min={0.45}
                  max={0.92}
                  step={0.01}
                  disabled={!isSuperAdmin}
                  value={heroDraft.overlayOpacity}
                  onChange={(e) => setHeroDraft((prev) => ({ ...prev, overlayOpacity: Number(e.target.value) }))}
                  className="w-full accent-[#7041A5]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Blur ({heroDraft.blurPx}px)</label>
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  disabled={!isSuperAdmin}
                  value={heroDraft.blurPx}
                  onChange={(e) => setHeroDraft((prev) => ({ ...prev, blurPx: Number(e.target.value) }))}
                  className="w-full accent-[#7041A5]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Focal Point</label>
                <select
                  disabled={!isSuperAdmin}
                  value={heroDraft.focalPoint}
                  onChange={(e) => setHeroDraft((prev) => ({ ...prev, focalPoint: e.target.value as HeroFocalPoint }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                >
                  <option value="center">Center</option>
                  <option value="top">Top</option>
                  <option value="bottom">Bottom</option>
                  <option value="left">Left</option>
                  <option value="right">Right</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Overlay Color (#RRGGBB)</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={heroDraft.overlayColor}
                  onChange={(e) => setHeroDraft((prev) => ({ ...prev, overlayColor: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-mono"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label className="font-semibold">Alt Text Description</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={200}
                  value={heroDraft.altText}
                  onChange={(e) => setHeroDraft((prev) => ({ ...prev, altText: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label className="font-semibold">Top Sanctuary Announcement Banner (optional)</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={240}
                  placeholder="Leave blank to hide banner, or announce upcoming Sunday worship events..."
                  value={heroCopyDraft.announcementBanner}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, announcementBanner: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label className="font-semibold">Hero Badge Pill Text</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={120}
                  value={heroCopyDraft.badgeText}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, badgeText: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Headline Prefix</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={100}
                  value={heroCopyDraft.headingLinePrefix}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, headingLinePrefix: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Gradient Highlight</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={80}
                  value={heroCopyDraft.headingHighlight}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, headingHighlight: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Headline Suffix</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={80}
                  value={heroCopyDraft.headingLineSuffix}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, headingLineSuffix: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Search Placeholder</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={140}
                  value={heroCopyDraft.searchPlaceholder}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, searchPlaceholder: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1 sm:col-span-4">
                <label className="font-semibold">Hero Subtitle Description</label>
                <textarea
                  rows={2}
                  disabled={!isSuperAdmin}
                  maxLength={420}
                  value={heroCopyDraft.subtitle}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, subtitle: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Primary CTA Label</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={60}
                  value={heroCopyDraft.primaryCtaLabel}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, primaryCtaLabel: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Secondary CTA Label</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={60}
                  value={heroCopyDraft.secondaryCtaLabel}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, secondaryCtaLabel: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Featured Section Heading</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={90}
                  value={heroCopyDraft.featuredTitle}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, featuredTitle: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Featured Section Subtitle</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  maxLength={200}
                  value={heroCopyDraft.featuredSubtitle}
                  onChange={(e) => setHeroCopyDraft((prev) => ({ ...prev, featuredSubtitle: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
            </div>

            {isSuperAdmin ? (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      async () => {
                        const heroRes = await adminSetHomepageHero(resolveHeroBrandingConfig(heroDraft))
                        if (heroRes.branding) setHeroDraft(heroRes.branding)
                        const copyRes = user
                          ? await adminSetHomepageContent(heroCopyDraft, user.id)
                          : { copy: null, error: 'Authenticated Superadmin session required.' }
                        if (copyRes.copy) setHeroCopyDraft(copyRes.copy)
                        return { error: heroRes.error || copyRes.error }
                      },
                      'Homepage hero branding and written dashboard copy updated.'
                    )
                  }
                  className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold"
                >
                  Save Homepage Background & Copy
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-[var(--lc-text-muted)]">
                Only the permanent Owner and active Superadmins may update homepage hero branding.
              </p>
            )}
          </div>

          {/* Platform Settings (Super Admin edits) */}
          <div className="lc-card p-5 space-y-4 text-xs">
            <h2 className="font-bold text-base">Platform Settings & Role Matrix</h2>
            <div className="flex flex-wrap gap-2">
              {settings.map((st) => (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => {
                    setSettingKey(st.key)
                    setSettingJson(JSON.stringify(st.value, null, 2))
                    setSettingPublic(st.is_public)
                  }}
                  className={`rounded-xl px-3 py-1.5 border font-mono ${
                    settingKey === st.key ? 'bg-[#7041A5] border-[#8B5CF6] text-white' : 'border-[var(--lc-border)]'
                  }`}
                >
                  {st.key} ({st.is_public ? 'public' : 'admin-only'})
                </button>
              ))}
            </div>
            <form onSubmit={handleSaveSetting} className="space-y-3">
              <textarea
                rows={6}
                disabled={!isSuperAdmin}
                value={settingJson}
                onChange={(e) => setSettingJson(e.target.value)}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 font-mono text-[11px]"
              />
              {isSuperAdmin ? (
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settingPublic}
                      onChange={(e) => setSettingPublic(e.target.checked)}
                      className="accent-[#7041A5]"
                    />
                    <span>Publicly readable community setting</span>
                  </label>
                  <button type="submit" disabled={busy} className="rounded-xl bg-[#7041A5] text-white px-4 py-2 font-semibold">
                    Save Setting
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-[var(--lc-text-muted)]">Only a Super Admin can modify global platform settings.</p>
              )}
            </form>
          </div>

          {/* Admin Moderation Activity Logs (Complete Audit History is Owner-Exclusive) */}
          <div className="lc-card p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-base">Admin Moderation Logs</h2>
              {isPlatformOwner ? (
                <button
                  type="button"
                  onClick={() => setTab('audit')}
                  className="text-xs text-[#C4A5FF] hover:underline font-semibold"
                >
                  View Owner-Only Complete History →
                </button>
              ) : (
                <span className="text-[11px] text-[var(--lc-text-muted)]">
                  Complete platform audit history is restricted to the permanent Owner.
                </span>
              )}
            </div>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {auditLogs.map((log) => {
                const actor = log.actor_id ? userById.get(log.actor_id) : undefined
                return (
                  <div key={log.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-1">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-semibold text-[#C4A5FF]">{log.action}</span>
                      <span className="text-[11px] text-[var(--lc-text-muted)]">{new Date(log.created_at).toLocaleString()}</span>
                    </div>
                    <p>{log.summary}</p>
                    <p className="text-[11px] text-[var(--lc-text-muted)]">
                      Actor: {actor?.profile.display_name || actor?.profile.email || log.actor_id || 'System'} • Resource: {log.resource_type} {log.resource_id || ''}
                    </p>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Owner Audit Before/After Diff Inspector Modal */}
      {selectedAuditRow && isPlatformOwner ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto text-xs">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-bold text-base">{selectedAuditRow.action}</h2>
                <p className="text-[var(--lc-text-muted)]">
                  {selectedAuditRow.entity_table}:{selectedAuditRow.entity_id || '—'} • Actor Type:{' '}
                  {selectedAuditRow.actor_type} • {new Date(selectedAuditRow.created_at).toLocaleString()}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedAuditRow(null)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3">
                <p className="font-bold text-[10px] uppercase text-[var(--lc-text-muted)] mb-1">Before Snapshot (Sanitised)</p>
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] max-h-80 overflow-y-auto">
                  {JSON.stringify(selectedAuditRow.before_data || {}, null, 2)}
                </pre>
              </div>
              <div className="rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/10 p-3">
                <p className="font-bold text-[10px] uppercase text-[#C4A5FF] mb-1">After Snapshot (Sanitised)</p>
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] max-h-80 overflow-y-auto">
                  {JSON.stringify(selectedAuditRow.after_data || {}, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Confirmation Modal */}
      {confirmState ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <h2 className="font-bold text-base inline-flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              {confirmState.title}
            </h2>
            <p className="text-xs text-[var(--lc-text-muted)] leading-relaxed">{confirmState.description}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmState(null)}
                className="rounded-xl border border-[var(--lc-border)] px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const fn = confirmState.onConfirm
                  setConfirmState(null)
                  await fn()
                }}
                className={`rounded-xl px-4 py-2 text-xs font-semibold text-white ${
                  confirmState.danger ? 'bg-red-600 hover:bg-red-500' : 'bg-[#7041A5] hover:bg-[#8B5CF6]'
                }`}
              >
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Suspend / Restore Modal */}
      {suspendTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <h2 className="font-bold text-base">
              {suspendTarget.profile.account_status === 'suspended' ? 'Restore Account' : 'Suspend Account'}
            </h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Target: <strong>{suspendTarget.profile.display_name || suspendTarget.profile.email}</strong>. Existing songs, workspaces, and data are always preserved.
            </p>
            <form onSubmit={handleConfirmSuspend} className="space-y-3 text-xs">
              <textarea
                rows={3}
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="Reason / audit note..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setSuspendTarget(null)} className="rounded-xl border border-[var(--lc-border)] px-4 py-2">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`rounded-xl px-4 py-2 font-semibold text-white ${
                    suspendTarget.profile.account_status === 'suspended' ? 'bg-emerald-600' : 'bg-red-600'
                  }`}
                >
                  Confirm
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Auth Ban / Unlock Modal (Edge Function admin-auth update_auth_ban) */}
      {authBanTarget && isSuperAdmin ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <h2 className="font-bold text-base">Supabase Auth Login Ban</h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Enforce or clear an authentication-level sign-in ban for{' '}
              <strong>{authBanTarget.profile.display_name || authBanTarget.profile.email}</strong> via the privileged{' '}
              <code>admin-auth</code> Edge Function.
            </p>
            <form onSubmit={handleConfirmAuthBan} className="space-y-3 text-xs">
              <select
                value={authBanDuration}
                onChange={(e) => setAuthBanDuration(e.target.value)}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              >
                <option value="24h">Ban sign-in for 24 hours (24h)</option>
                <option value="168h">Ban sign-in for 7 days (168h)</option>
                <option value="720h">Ban sign-in for 30 days (720h)</option>
                <option value="876000h">Indefinite Auth Ban (~100 years / 876000h)</option>
                <option value="none">Clear Auth Ban (Unlock sign-in)</option>
              </select>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAuthBanTarget(null)}
                  className="rounded-xl border border-[var(--lc-border)] px-4 py-2"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl bg-amber-600 hover:bg-amber-500 px-4 py-2 font-semibold text-white"
                >
                  Apply Auth Ban
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Edit Permitted Profile Fields Modal */}
      {editUserTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Edit Profile ({editUserTarget.profile.email})</h2>
              <button type="button" onClick={() => setEditUserTarget(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveUserEdit} className="space-y-3 text-xs">
              <input
                value={editUserDraft.display_name}
                onChange={(e) => setEditUserDraft((d) => ({ ...d, display_name: e.target.value }))}
                placeholder="Display Name"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <input
                value={editUserDraft.church_name}
                onChange={(e) => setEditUserDraft((d) => ({ ...d, church_name: e.target.value }))}
                placeholder="Church / Parish"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <input
                value={editUserDraft.country_region}
                onChange={(e) => setEditUserDraft((d) => ({ ...d, country_region: e.target.value }))}
                placeholder="Country / Region"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <textarea
                rows={2}
                value={editUserDraft.bio}
                onChange={(e) => setEditUserDraft((d) => ({ ...d, bio: e.target.value }))}
                placeholder="Bio"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
              />
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={editUserDraft.is_public}
                  onChange={(e) => setEditUserDraft((d) => ({ ...d, is_public: e.target.checked }))}
                />
                <span>Public profile enabled</span>
              </label>
              <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#7041A5] text-white py-2.5 font-semibold">
                Save Profile Changes
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {/* Create Song Modal */}
      {createSongOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Admin: Create Worship Song</h2>
              <button type="button" onClick={() => setCreateSongOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAdminCreateSong} className="space-y-3 text-xs">
              <input
                required
                value={newSongForm.title}
                onChange={(e) => setNewSongForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Song Title"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <input
                required
                value={newSongForm.artist_name}
                onChange={(e) => setNewSongForm((f) => ({ ...f, artist_name: e.target.value }))}
                placeholder="Artist / Worship Band"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newSongForm.original_key}
                  onChange={(e) => setNewSongForm((f) => ({ ...f, original_key: e.target.value }))}
                  className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                >
                  {ALL_MUSICAL_KEYS.map((k) => (
                    <option key={k} value={k}>
                      Key {k}
                    </option>
                  ))}
                </select>
                <input
                  value={newSongForm.language}
                  onChange={(e) => setNewSongForm((f) => ({ ...f, language: e.target.value }))}
                  placeholder="Language"
                  className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
              <input
                value={newSongForm.category_name}
                onChange={(e) => setNewSongForm((f) => ({ ...f, category_name: e.target.value }))}
                placeholder="Category"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#7041A5] text-white py-2.5 font-semibold">
                {busy ? <Loader2 className="h-4 w-4 animate-spin inline" /> : 'Create Song'}
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {/* Edit Song Modal (Preserves created_by) */}
      {editSongTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Admin Override: Edit Song</h2>
              <button type="button" onClick={() => setEditSongTarget(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Original creator attribution (<code>{editSongTarget.created_by || 'Platform Catalog'}</code>) is preserved permanently.
            </p>
            <form onSubmit={handleAdminSaveSongEdit} className="space-y-3 text-xs">
              <input
                required
                value={editSongTarget.title}
                onChange={(e) => setEditSongTarget((s) => (s ? { ...s, title: e.target.value } : s))}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <input
                required
                value={editSongTarget.artist_name}
                onChange={(e) => setEditSongTarget((s) => (s ? { ...s, artist_name: e.target.value } : s))}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={editSongTarget.original_key}
                  onChange={(e) => setEditSongTarget((s) => (s ? { ...s, original_key: e.target.value } : s))}
                  className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
                <input
                  value={editSongTarget.category_name}
                  onChange={(e) => setEditSongTarget((s) => (s ? { ...s, category_name: e.target.value } : s))}
                  className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
              <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#7041A5] text-white py-2.5 font-semibold">
                Save Changes
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {/* Create Template Modal */}
      {createTplOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Create Presentation Template</h2>
              <button type="button" onClick={() => setCreateTplOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAdminCreateTemplate} className="space-y-3 text-xs">
              <input
                required
                value={newTplForm.title}
                onChange={(e) => setNewTplForm((t) => ({ ...t, title: e.target.value }))}
                placeholder="Template Title"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <textarea
                rows={2}
                value={newTplForm.description}
                onChange={(e) => setNewTplForm((t) => ({ ...t, description: e.target.value }))}
                placeholder="Description"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
              />
              <input
                value={newTplForm.category}
                onChange={(e) => setNewTplForm((t) => ({ ...t, category: e.target.value }))}
                placeholder="Category"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={newTplForm.is_featured}
                  onChange={(e) => setNewTplForm((t) => ({ ...t, is_featured: e.target.checked }))}
                />
                <span>Feature immediately</span>
              </label>
              <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#7041A5] text-white py-2.5 font-semibold">
                Create Template
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {editTemplateTarget && user ? (
        <TemplateEditorModal
          initialTemplate={editTemplateTarget}
          canEditOriginal={isSuperAdmin || isPlatformOwner || !isStarterTemplateId(editTemplateTarget.id)}
          isAdminMode={isSuperAdmin || isPlatformOwner || isPlatformAdmin}
          onClose={() => setEditTemplateTarget(null)}
          onSave={async (input, asNewCopy) => {
            const saved = await saveUserTemplateUnified(
              {
                ...input,
                id: asNewCopy ? undefined : input.id,
              },
              user.id,
              { isAdmin: true }
            )
            const overriddenSeedId = getSeedOverrideTargetId(saved)
            setTemplates((prev) => [
              saved,
              ...prev.filter((item) => item.id !== saved.id && (!overriddenSeedId || item.id !== overriddenSeedId)),
            ])
            showToast(asNewCopy ? `Created copy "${saved.title}".` : `Updated template "${saved.title}".`)
          }}
        />
      ) : null}
    </div>
  )
}
