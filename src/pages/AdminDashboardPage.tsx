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
  Headphones,
  HeartHandshake,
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
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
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
  adminRestoreArchivedSong,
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
  fetchPlatformRoleCapacities,
  fetchPlatformSettings,
  fetchSongCategories,
  fetchSuperadminSlots,
  ownerCompactSuperadminSlots,
  ownerManageSuperadminSlot,
  ownerSetAdminCapacity,
  ownerSetSuperadminCapacity,
  uploadPlatformHeroImage,
  type AdminOverviewStats,
  type AdminPresentationReviewRow,
  type AdminUserRecord,
  type PlatformRoleCapacities,
} from '../services/adminStore'
import {
  ADMIN_CAPACITY_MAX,
  ADMIN_CAPACITY_MIN,
  canReviewDeletionRequests,
  PLATFORM_PERMISSION_MATRIX,
  SUPERADMIN_CAPACITY_MAX,
  SUPERADMIN_CAPACITY_MIN,
} from '../lib/permissionMatrix'
import {
  cancelDeletionRequest,
  fetchDeletionRequests,
  reviewDeletionRequest,
  submitDeletionRequest,
  type DeletionRequestRecord,
  type DeletionResourceType,
} from '../services/deletionRequestsStore'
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
import { ImageCropperModal } from '../components/media/ImageCropperModal'
import { AdminOverviewCharts } from '../components/admin/AdminOverviewCharts'
import { ContactPageManager } from '../components/admin/ContactPageManager'
import { DuplicateSongsManager } from '../components/admin/DuplicateSongsManager'
import { DuplicateTemplatesManager } from '../components/admin/DuplicateTemplatesManager'
import { OwnerHymnbookLibraryPanel } from '../components/admin/OwnerHymnbookLibraryPanel'
import { PrayerAudioLibraryPanel } from '../components/admin/PrayerAudioLibraryPanel'
import { PrayerManager } from '../components/admin/PrayerManager'
import { TemplateEditorModal } from '../components/studio/TemplateEditorModal'
import {
  DEFAULT_SONG_SECTION_PRESETS,
  mapSectionLabelToDbType,
  type SongSectionPreset,
} from '../lib/songSectionsConfig'
import {
  fetchAdminMinistrySuggestions,
  reviewMinistrySuggestion,
  type MinistrySuggestionRecord,
} from '../services/ministrySuggestionsStore'
import {
  fetchConfiguredSongSectionPresets,
  saveConfiguredSongSectionPresets,
} from '../services/platformConfigService'
import {
  DEFAULT_CONTACT_PAGE_CONFIG,
  DEFAULT_PLATFORM_UI_CONFIG,
  cacheContactPageConfig,
  cachePlatformUiConfig,
  fetchContactPageConfig,
  fetchPlatformUiConfig,
  resolveContactPageConfig,
  resolvePlatformUiConfig,
  type ContactPageConfig,
  type PlatformUiConfig,
} from '../lib/platformUiSettings'
import { reviewSongSuggestion } from '../services/communityStore'
import {
  createSongUnified,
  fetchSuppressedStarterTemplateIds,
  getSeedOverrideTargetId,
  isStarterTemplateId,
  mergeTemplatesCatalog,
  publishReviewedSongToPublicLibrary,
  returnSongSubmissionWithFeedback,
  saveUserTemplateUnified,
  updateSongDetailsUnified,
} from '../services/songStore'
import { parseSongVariantMeta } from '../lib/songVariants'
import { findDuplicateSongClusters } from '../lib/songDuplicates'
import { findDuplicateTemplateClusters, getTemplatePermissions } from '../lib/templateDuplicates'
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
import {
  buildAccountCleanupImpactReport,
  buildSystemContentCleanupReport,
  validateCapacityAdjustment,
  type AccountCleanupImpactReport,
  type SystemContentCleanupImpactReport,
} from '../lib/governanceCleanupAudit'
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
  | 'deletions'
  | 'reports'
  | 'prayers'
  | 'prayer-audio'
  | 'contact'
  | 'settings'

interface ConfirmModalState {
  title: string
  description: string
  confirmLabel: string
  danger?: boolean
  onConfirm: () => Promise<void>
}

export function AdminDashboardPage() {
  const { user, profile, isPlatformOwner, superadminSlot, isSuperAdmin, isPlatformAdmin } = useAuth()
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState<AdminTab>(() => {
    const req = searchParams.get('tab') as AdminTab | null
    if (
      req &&
      ['overview', 'governance', 'audit', 'users', 'songs', 'presentations', 'templates', 'suggestions', 'deletions', 'reports', 'prayers', 'prayer-audio', 'contact', 'settings'].includes(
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
  const [roleCapacities, setRoleCapacities] = useState<PlatformRoleCapacities | null>(null)
  const [slotAssignDraft, setSlotAssignDraft] = useState<Record<number, string>>({})
  const [deletionRequests, setDeletionRequests] = useState<DeletionRequestRecord[]>([])
  const [deletion032Ready, setDeletion032Ready] = useState(false)
  const [deletionReviewNotes, setDeletionReviewNotes] = useState<Record<string, string>>({})
  const [deletionSubmitTarget, setDeletionSubmitTarget] = useState<{
    resourceType: DeletionResourceType
    resourceId: string
    resourceTitle: string
  } | null>(null)
  const [deletionReasonDraft, setDeletionReasonDraft] = useState('')
  const [manualDelType, setManualDelType] = useState<DeletionResourceType>('song')
  const [manualDelId, setManualDelId] = useState('')
  const [manualDelReason, setManualDelReason] = useState('')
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
  const [songReviewFeedback, setSongReviewFeedback] = useState<Record<string, string>>({})
  const [reviewPresentations, setReviewPresentations] = useState<AdminPresentationReviewRow[]>([])
  const [presReviewNotes, setPresReviewNotes] = useState<Record<string, string>>({})
  const [templates, setTemplates] = useState<Template[]>([])
  const [masterSlides, setMasterSlides] = useState<MasterSlideTemplateRecord[]>([])
  const [backgrounds, setBackgrounds] = useState<BackgroundAssetRecord[]>([])
  const [heroDraft, setHeroDraft] = useState<HeroBrandingConfig>(() => ({ ...DEFAULT_HERO_BRANDING }))
  const [heroCopyDraft, setHeroCopyDraft] = useState<HomepageCopyConfig>(() => ({ ...DEFAULT_HOMEPAGE_COPY }))
  const [heroUploading, setHeroUploading] = useState(false)
  const [heroCropFile, setHeroCropFile] = useState<File | null>(null)
  const [uiConfigDraft, setUiConfigDraft] = useState<PlatformUiConfig>(() => ({ ...DEFAULT_PLATFORM_UI_CONFIG }))
  const [contactDraft, setContactDraft] = useState<ContactPageConfig>(() => ({ ...DEFAULT_CONTACT_PAGE_CONFIG }))
  const [systemCleanupReport, setSystemCleanupReport] = useState<SystemContentCleanupImpactReport | null>(null)
  const [accountCleanupReport, setAccountCleanupReport] = useState<AccountCleanupImpactReport | null>(null)
  const [editTemplateTarget, setEditTemplateTarget] = useState<Template | null>(null)
  const [suggestions, setSuggestions] = useState<Array<SongEditSuggestion & { song_title?: string; song_slug?: string }>>([])
  const [ministrySuggestions, setMinistrySuggestions] = useState<MinistrySuggestionRecord[]>([])
  const [ministrySugNotes, setMinistrySugNotes] = useState<Record<string, string>>({})
  const [sectionPresets, setSectionPresets] = useState<SongSectionPreset[]>(DEFAULT_SONG_SECTION_PRESETS)
  const [newPresetLabel, setNewPresetLabel] = useState('')
  const [newPresetType, setNewPresetType] = useState<SongSectionPreset['sectionType']>('verse')
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null)
  const [editingPresetLabel, setEditingPresetLabel] = useState('')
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
  const [showDuplicateScanner, setShowDuplicateScanner] = useState(false)
  const [showDuplicateTemplateScanner, setShowDuplicateTemplateScanner] = useState(false)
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
    const [slotRes, ownerOvRes, uRes, capRes] = await Promise.all([
      isPlatformOwner ? fetchSuperadminSlots() : Promise.resolve({ slots: [], error: null }),
      isPlatformOwner ? fetchOwnerGovernanceOverview() : Promise.resolve({ overview: null, error: null }),
      isPlatformAdmin ? fetchAdminUsers() : Promise.resolve({ users: [], error: null }),
      isPlatformAdmin ? fetchPlatformRoleCapacities() : Promise.resolve({ capacities: null, error: null }),
    ])
    setSlots(slotRes.slots)
    setOwnerOverview(ownerOvRes.overview)
    if (capRes.capacities) setRoleCapacities(capRes.capacities)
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
        uiCfg,
        contactCfg,
        minSugRes,
        secPresetsCfg,
        capRes,
        delReqRes,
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
        fetchPlatformUiConfig(),
        fetchContactPageConfig(),
        isPlatformAdmin
          ? fetchAdminMinistrySuggestions()
          : Promise.resolve({ suggestions: [] as MinistrySuggestionRecord[], migration031Ready: false, error: null }),
        fetchConfiguredSongSectionPresets(),
        isPlatformAdmin ? fetchPlatformRoleCapacities() : Promise.resolve({ capacities: null, error: null }),
        isPlatformAdmin
          ? fetchDeletionRequests()
          : Promise.resolve({ requests: [] as DeletionRequestRecord[], migration032Ready: false, error: null }),
      ])

      const firstErr = ovRes.error || uRes.error || sRes.error || tRes.error || sugRes.error || repRes.error
      if (firstErr) {
        setError(firstErr)
      }
      if (ovRes.stats) setOverview(ovRes.stats)
      setUsers(uRes.users)
      setSongs(sRes.songs)
      setReviewPresentations(presRes.presentations)
      const suppressedTpls = await fetchSuppressedStarterTemplateIds()
      setTemplates(mergeTemplatesCatalog(tRes.templates, [], SEED_TEMPLATES, suppressedTpls))
      setMasterSlides(catalogRes.masterSlides)
      setBackgrounds(catalogRes.backgrounds)
      setHeroDraft(heroCfg)
      setHeroCopyDraft(heroCopyCfg)
      setUiConfigDraft(uiCfg)
      setContactDraft(contactCfg)
      setSuggestions(sugRes.suggestions)
      setMinistrySuggestions(minSugRes.suggestions)
      setSectionPresets(secPresetsCfg)
      if (capRes.capacities) setRoleCapacities(capRes.capacities)
      setDeletionRequests(delReqRes.requests)
      setDeletion032Ready(delReqRes.migration032Ready)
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

  // Match database internal_user_authority_rank (024/032): Owner 0, Slots 1..10, Admin 100, Moderator 200, User 1000
  const getRankValue = useCallback(
    (rec: AdminUserRecord): number => {
      if (rec.roles.includes('owner')) return 0
      const slot = slots.find((sl) => sl.user_id === rec.profile.id)
      if (slot) return slot.slot_number
      // Non-Owners cannot see the Owner role or peer superadmin_slots under RLS;
      // treat any super_admin conservatively as protected rank 0 for non-Owner sessions.
      if (rec.roles.includes('super_admin')) return isPlatformOwner ? SUPERADMIN_CAPACITY_MAX : 0
      if (rec.roles.includes('admin')) return 100
      if (rec.roles.includes('moderator')) return 200
      return 1000
    },
    [slots, isPlatformOwner]
  )

  const callerRank = isPlatformOwner
    ? 0
    : superadminSlot && superadminSlot >= 1
      ? superadminSlot
      : isSuperAdmin
        ? SUPERADMIN_CAPACITY_MAX
        : isPlatformAdmin
          ? 100
          : 1000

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

  const duplicateClusters = useMemo(() => findDuplicateSongClusters(songs), [songs])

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
        const [res, suppressedTpls] = await Promise.all([
          fetchAdminTemplates(),
          fetchSuppressedStarterTemplateIds(),
        ])
        if (!res.error) setTemplates(mergeTemplatesCatalog(res.templates, [], SEED_TEMPLATES, suppressedTpls))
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
              ? `Full Owner authority across Superadmin slots (1–${SUPERADMIN_CAPACITY_MAX}), Admin capacity (1–${ADMIN_CAPACITY_MAX}), Deletion Review, complete sanitized audit history, and platform configuration.`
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
                  ['governance', `Owner Governance (${slots.filter((s) => s.user_id).length}/${Math.min(SUPERADMIN_CAPACITY_MAX, Math.max(1, slots.length || contactDraft.superadminCapacity || 5))})`, Crown],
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
            ...(isPlatformAdmin
              ? ([['deletions', `Deletion Review (${deletionRequests.filter((d) => d.status === 'pending').length})`, Trash2]] as Array<[AdminTab, string, typeof Activity]>)
              : []),
            ['reports', `Reports (${overview?.pending_reports ?? reports.filter((r) => r.status === 'pending').length})`, Flag],
            ...(isSuperAdmin
              ? ([
                  ['prayers', 'Prayer Management', Sparkles],
                  ['prayer-audio', 'Prayer Audio Library', Headphones],
                ] as Array<[AdminTab, string, typeof Activity]>)
              : []),
            ...(isPlatformAdmin ? ([['contact', 'Contact Page', HeartHandshake], ['settings', 'Platform Settings', Settings]] as Array<[AdminTab, string, typeof Activity]>) : []),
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

          <AdminOverviewCharts
            users={users}
            songs={songs}
            templates={templates}
            reviewPresentations={reviewPresentations}
            suggestions={suggestions}
            reports={reports}
            auditLogs={auditLogs}
            baselineIso={uiConfigDraft.analyticsBaselineIso}
            canManageBaseline={isSuperAdmin}
            onSetBaselineNow={() => {
              const nowIso = new Date().toISOString()
              const nextUi = resolvePlatformUiConfig({
                ...uiConfigDraft,
                analyticsBaselineIso: nowIso,
                analyticsBaselineLabel: `From ${new Date(nowIso).toLocaleDateString()}`,
              })
              setUiConfigDraft(nextUi)
              cachePlatformUiConfig(nextUi)
              window.dispatchEvent(new Event('lc:ui-config-updated'))
              void runAction(
                () =>
                  adminUpsertPlatformSetting(
                    'platform_ui_config',
                    nextUi as unknown as Record<string, unknown>,
                    'Platform UI hover glow and non-destructive overview tracking baseline',
                    true,
                    user?.id || ''
                  ),
                'Overview change tracking started fresh from this moment onwards (stored logs preserved).'
              )
            }}
            onClearBaseline={() => {
              const nextUi = resolvePlatformUiConfig({
                ...uiConfigDraft,
                analyticsBaselineIso: null,
                analyticsBaselineLabel: 'All Recorded Activity',
              })
              setUiConfigDraft(nextUi)
              cachePlatformUiConfig(nextUi)
              window.dispatchEvent(new Event('lc:ui-config-updated'))
              void runAction(
                () =>
                  adminUpsertPlatformSetting(
                    'platform_ui_config',
                    nextUi as unknown as Record<string, unknown>,
                    'Platform UI hover glow and non-destructive overview tracking baseline',
                    true,
                    user?.id || ''
                  ),
                'Overview chart restored to all recorded activity.'
              )
            }}
          />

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
                  Verified from Supabase Auth governance records. No superadmin, admin, or RPC can remove, demote, replace, or suspend this account. Only you can appoint, rank, resize, or remove additional Superadmin positions.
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
                  <p className="text-xl font-bold mt-0.5">
                    {slots.filter((s) => Boolean(s.user_id)).length} / {Math.max(contactDraft.superadminCapacity || 5, slots.length)}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--lc-border)] bg-black/25 p-3">
                  <p className="text-[11px] text-[var(--lc-text-muted)]">Vacant Slots</p>
                  <p className="text-xl font-bold mt-0.5">
                    {Math.max(0, Math.max(contactDraft.superadminCapacity || 5, slots.length) - slots.filter((s) => Boolean(s.user_id)).length)}
                  </p>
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

          {/* Dynamic Admin & Superadmin Capacities (Superadmin 1-10, Admin 1-20; 0 active supported) */}
          {(() => {
            const occupiedSuperSlots = slots.filter((s) => Boolean(s.user_id))
            const highestSuperSlot = occupiedSuperSlots.reduce((m, s) => Math.max(m, s.slot_number), 0)
            const rawSuperCap = roleCapacities?.superadmin_capacity ?? contactDraft.superadminCapacity ?? 5
            const effectiveSuperCap = Math.min(
              SUPERADMIN_CAPACITY_MAX,
              Math.max(SUPERADMIN_CAPACITY_MIN, Math.max(rawSuperCap, highestSuperSlot))
            )
            const occupiedAdminsCount = users.filter((u) => u.roles.includes('admin') || u.roles.includes('moderator')).length
            const rawAdminCap = roleCapacities?.admin_capacity ?? contactDraft.adminCapacity ?? 10
            const effectiveAdminCap = Math.min(
              ADMIN_CAPACITY_MAX,
              Math.max(ADMIN_CAPACITY_MIN, Math.max(rawAdminCap, occupiedAdminsCount))
            )
            const slotNumbers = Array.from({ length: effectiveSuperCap }, (_, idx) => idx + 1)

            const saveDynamicCapacities = async (nextSuperCap: number, nextAdminCap: number) => {
              await runAction(
                async () => {
                  if (nextSuperCap !== effectiveSuperCap) {
                    const dbCapRes = await ownerSetSuperadminCapacity(nextSuperCap)
                    if (dbCapRes.error) return { error: dbCapRes.error }
                  }
                  if (nextAdminCap !== effectiveAdminCap) {
                    const dbAdminRes = await ownerSetAdminCapacity(nextAdminCap)
                    if (dbAdminRes.error) return { error: dbAdminRes.error }
                  }
                  const cleanContact = resolveContactPageConfig({
                    ...contactDraft,
                    superadminCapacity: nextSuperCap,
                    adminCapacity: nextAdminCap,
                  })
                  const settingRes = await adminUpsertPlatformSetting(
                    'contact_page_config',
                    cleanContact as unknown as Record<string, unknown>,
                    'Public Owner bio, motto, story, quote, dynamic capacities, leadership tree, and website rights',
                    true,
                    user?.id || ''
                  )
                  if (settingRes.error) return settingRes
                  setContactDraft(cleanContact)
                  cacheContactPageConfig(cleanContact)
                  window.dispatchEvent(new Event('lc:ui-config-updated'))
                  return { error: null }
                },
                `Updated leadership capacities (Superadmin: ${nextSuperCap}/${SUPERADMIN_CAPACITY_MAX}, Admin: ${nextAdminCap}/${ADMIN_CAPACITY_MAX}).`,
                refreshGovernanceSlice
              )
            }

            return (
              <div className="space-y-4">
                <div className="lc-card p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs border-[#8B5CF6]/35">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm">
                        Superadmin Capacity ({occupiedSuperSlots.length} active • Max {SUPERADMIN_CAPACITY_MAX})
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy || effectiveSuperCap <= SUPERADMIN_CAPACITY_MIN}
                          title="Decrease Superadmin slot capacity (min 1)"
                          onClick={() => {
                            const check = validateCapacityAdjustment({
                              nextCapacity: effectiveSuperCap - 1,
                              occupiedCount: occupiedSuperSlots.length,
                              highestOccupiedIndex: highestSuperSlot,
                              minAllowed: SUPERADMIN_CAPACITY_MIN,
                              maxAllowed: SUPERADMIN_CAPACITY_MAX,
                              label: 'Superadmin',
                            })
                            if (!check.ok) {
                              showToast(check.error || 'Vacate highest slot first.')
                              return
                            }
                            void saveDynamicCapacities(effectiveSuperCap - 1, effectiveAdminCap)
                          }}
                          className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1 font-bold disabled:opacity-40"
                        >
                          − Decrease
                        </button>
                        <span className="px-2 font-mono font-bold text-[#C4A5FF]">{effectiveSuperCap}</span>
                        <button
                          type="button"
                          disabled={busy || effectiveSuperCap >= SUPERADMIN_CAPACITY_MAX}
                          title="Increase Superadmin slot capacity (max 10)"
                          onClick={() => void saveDynamicCapacities(effectiveSuperCap + 1, effectiveAdminCap)}
                          className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1 font-bold disabled:opacity-40"
                        >
                          + Increase
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-[var(--lc-text-muted)]">
                      Permanent Owner sits above slots (Rank 0). Zero active Superadmins is supported cleanly; slots 1–{SUPERADMIN_CAPACITY_MAX} are optional capacity limits.
                    </p>
                  </div>

                  <div className="space-y-2 border-t md:border-t-0 md:border-l border-[var(--lc-border)] pt-3 md:pt-0 md:pl-4">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm">
                        Admin Capacity ({occupiedAdminsCount} active • Max {ADMIN_CAPACITY_MAX})
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy || effectiveAdminCap <= ADMIN_CAPACITY_MIN}
                          title="Decrease Admin capacity (min 1)"
                          onClick={() => {
                            const check = validateCapacityAdjustment({
                              nextCapacity: effectiveAdminCap - 1,
                              occupiedCount: occupiedAdminsCount,
                              minAllowed: ADMIN_CAPACITY_MIN,
                              maxAllowed: ADMIN_CAPACITY_MAX,
                              label: 'Admin',
                            })
                            if (!check.ok) {
                              showToast(check.error || 'Remove or reassign admin role first.')
                              return
                            }
                            void saveDynamicCapacities(effectiveSuperCap, effectiveAdminCap - 1)
                          }}
                          className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1 font-bold disabled:opacity-40"
                        >
                          − Decrease
                        </button>
                        <span className="px-2 font-mono font-bold text-[#C4A5FF]">{effectiveAdminCap}</span>
                        <button
                          type="button"
                          disabled={busy || effectiveAdminCap >= ADMIN_CAPACITY_MAX}
                          title="Increase Admin capacity (max 20)"
                          onClick={() => void saveDynamicCapacities(effectiveSuperCap, effectiveAdminCap + 1)}
                          className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1 font-bold disabled:opacity-40"
                        >
                          + Increase
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-[var(--lc-text-muted)]">
                      Zero active Admins is fully supported. Direct API & RPC role grants strictly enforce 1–{ADMIN_CAPACITY_MAX} capacity limits.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-base">Additional Superadmin Slots (1–{effectiveSuperCap})</h3>
                    <p className="text-xs text-[var(--lc-text-muted)]">
                      Slot #1 holds the highest superadmin rank below the Owner; Slot #{effectiveSuperCap} holds the lowest configured slot.
                    </p>
                  </div>
                  {occupiedSuperSlots.length > 0 ? (
                    <button
                      type="button"
                      disabled={busy}
                      title="Automatically rearrange occupied Superadmin slots into top positions without gaps or unique collisions"
                      onClick={() =>
                        void runAction(
                          () => ownerCompactSuperadminSlots(),
                          'Automatically rearranged occupied Superadmin slots cleanly.',
                          refreshGovernanceSlice
                        )
                      }
                      className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 text-[#C4A5FF] px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                    >
                      Auto-Rearrange / Compact Slots
                    </button>
                  ) : null}
                </div>

                {slotNumbers.map((slotNum) => {
                  const slotRow = slots.find((s) => s.slot_number === slotNum)
                  const occupant = slotRow?.user_id ? userById.get(slotRow.user_id) : undefined
                  const eligibleUsers = users.filter(
                    (u) => !u.roles.includes('owner') && u.profile.account_status !== 'suspended' && u.profile.id !== slotRow?.user_id
                  )
                  const slotPersistedInDb = slots.some((s) => s.slot_number === slotNum)
                  return (
                    <div key={slotNum} className="lc-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-lg bg-[#7041A5]/30 border border-[#8B5CF6]/45 px-2.5 py-0.5 font-bold text-[#C4A5FF]">
                            Superadmin Slot #{slotNum}
                          </span>
                          <span className="text-[11px] text-[var(--lc-text-muted)]">
                            {slotNum === 1
                              ? 'Highest Additional Superadmin'
                              : slotNum === effectiveSuperCap
                                ? 'Lowest Additional Superadmin'
                                : `Authority Rank #${slotNum}`}
                            {!slotPersistedInDb ? ' • Pending Migration 032 slot sync' : ''}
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

                      <div
                    data-admin-row-actions="true"
                    className="flex flex-wrap lg:flex-nowrap items-center justify-end gap-1.5 shrink-0"
                  >
                        <select
                          disabled={!slotPersistedInDb}
                          value={slotAssignDraft[slotNum] ?? ''}
                          onChange={(e) => setSlotAssignDraft((p) => ({ ...p, [slotNum]: e.target.value }))}
                          className="w-full sm:w-auto sm:min-w-[200px] rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 disabled:opacity-45"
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
                          disabled={busy || !slotPersistedInDb || !slotAssignDraft[slotNum]}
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
                            {slotNum < effectiveSuperCap ? (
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
            )
          })()}

          {isPlatformOwner ? (
            <OwnerHymnbookLibraryPanel isPlatformOwner={isPlatformOwner} onToast={showToast} />
          ) : null}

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

          {/* Non-Destructive Governance Cleanup Impact Reports (3.10 & 3.11) */}
          <div className="lc-card p-5 space-y-4 text-xs border-amber-500/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm flex items-center gap-1.5 text-amber-200">
                  <AlertTriangle className="h-4 w-4" />
                  Fresh-Start Cleanup Impact Reports (Read-Only • Zero Automatic Deletions)
                </h3>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Inspect exact provenance and foreign-key dependencies before approving any system-content or non-Owner account cleanup. Separate operations; nothing is deleted automatically.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSystemCleanupReport(buildSystemContentCleanupReport({ songs, templates }))
                  }
                  className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 text-[#C4A5FF] px-3 py-1.5 font-semibold"
                >
                  Inspect System vs User Content (3.10)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ownerRow = users.find((u) => u.roles.includes('owner'))
                    setAccountCleanupReport(
                      buildAccountCleanupImpactReport({
                        users,
                        songs,
                        templates,
                        permanentOwnerId: ownerRow?.profile.id ?? user?.id ?? null,
                      })
                    )
                  }}
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 px-3 py-1.5 font-semibold"
                >
                  Inspect Account Cleanup Impact (3.11)
                </button>
              </div>
            </div>

            {systemCleanupReport ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">System-Created vs User Content Impact Summary</p>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(systemCleanupReport, null, 2)], { type: 'application/json' })
                      const u = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = u
                      a.download = 'lyricalchurch-system-content-impact-report.json'
                      a.click()
                      URL.revokeObjectURL(u)
                    }}
                    className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 text-[11px] hover:border-[#8B5CF6]"
                  >
                    Download JSON Report
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="rounded-lg bg-black/25 p-2">
                    Proposed System Songs: <strong>{systemCleanupReport.proposedSystemSongs.length}</strong>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-200">
                    Protected User Songs: <strong>{systemCleanupReport.preservedUserSongs.length}</strong>
                  </div>
                  <div className="rounded-lg bg-black/25 p-2">
                    Proposed System Templates: <strong>{systemCleanupReport.proposedSystemTemplates.length}</strong>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-200">
                    Protected User Templates: <strong>{systemCleanupReport.preservedUserTemplates.length}</strong>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Protected uploaded artwork: {systemCleanupReport.preservedUploadedArtworkCount} • Protected child variants: {systemCleanupReport.preservedChildVariantsCount}. {systemCleanupReport.backupRecommendation}
                </p>
              </div>
            ) : null}

            {accountCleanupReport ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">
                    Account Cleanup Impact Summary ({accountCleanupReport.accountsToRemoveCount} non-Owner account(s) vs 1 Protected Owner)
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(accountCleanupReport, null, 2)], { type: 'application/json' })
                      const u = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = u
                      a.download = 'lyricalchurch-account-cleanup-impact-report.json'
                      a.click()
                      URL.revokeObjectURL(u)
                    }}
                    className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 text-[11px] hover:border-[#8B5CF6]"
                  >
                    Download JSON Report
                  </button>
                </div>
                <div className="space-y-1 text-[11px] text-amber-200">
                  {accountCleanupReport.foreignKeyDependencies.map((fk) => (
                    <p key={fk.table}>• <strong>{fk.table}</strong> ({fk.behavior}): {fk.impactNote}</p>
                  ))}
                </div>
                <div className="space-y-1 text-[11px] text-[var(--lc-text-muted)]">
                  {accountCleanupReport.backupStrategyChecklist.map((step) => (
                    <p key={step}>{step}</p>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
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
                <div key={rec.profile.id} className="lc-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                  <div className="min-w-0 flex-1 space-y-1.5">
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

                  <div
                    data-admin-row-actions="true"
                    className="flex flex-wrap lg:flex-nowrap items-center justify-end gap-1.5 shrink-0 overflow-x-auto max-w-full"
                  >
                    {isSuperAdmin && !isProtectedGovernanceTarget ? (
                      <div className="flex flex-wrap lg:flex-nowrap items-center gap-1 shrink-0">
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
                              className={`rounded-lg px-2 py-1 text-[11px] font-medium border transition whitespace-nowrap shrink-0 disabled:opacity-40 ${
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
                            className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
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
                            className={`rounded-lg px-2.5 py-1.5 font-semibold border whitespace-nowrap shrink-0 ${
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
                            className="rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 px-2.5 py-1.5 font-semibold whitespace-nowrap shrink-0"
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
                            className="rounded-lg border border-red-600/50 bg-red-600/15 hover:bg-red-600/30 text-red-200 px-2.5 py-1.5 font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-40"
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

          {/* Non-Destructive Governance Cleanup Impact Reports (3.10 & 3.11) */}
          <div className="lc-card p-5 space-y-4 text-xs border-amber-500/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm flex items-center gap-1.5 text-amber-200">
                  <AlertTriangle className="h-4 w-4" />
                  Fresh-Start Cleanup Impact Reports (Read-Only • Zero Automatic Deletions)
                </h3>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Inspect exact provenance and foreign-key dependencies before approving any system-content or non-Owner account cleanup. Separate operations; nothing is deleted automatically.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSystemCleanupReport(buildSystemContentCleanupReport({ songs, templates }))
                  }
                  className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 text-[#C4A5FF] px-3 py-1.5 font-semibold"
                >
                  Inspect System vs User Content (3.10)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ownerRow = users.find((u) => u.roles.includes('owner'))
                    setAccountCleanupReport(
                      buildAccountCleanupImpactReport({
                        users,
                        songs,
                        templates,
                        permanentOwnerId: ownerRow?.profile.id ?? user?.id ?? null,
                      })
                    )
                  }}
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 px-3 py-1.5 font-semibold"
                >
                  Inspect Account Cleanup Impact (3.11)
                </button>
              </div>
            </div>

            {systemCleanupReport ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">System-Created vs User Content Impact Summary</p>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(systemCleanupReport, null, 2)], { type: 'application/json' })
                      const u = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = u
                      a.download = 'lyricalchurch-system-content-impact-report.json'
                      a.click()
                      URL.revokeObjectURL(u)
                    }}
                    className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 text-[11px] hover:border-[#8B5CF6]"
                  >
                    Download JSON Report
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="rounded-lg bg-black/25 p-2">
                    Proposed System Songs: <strong>{systemCleanupReport.proposedSystemSongs.length}</strong>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-200">
                    Protected User Songs: <strong>{systemCleanupReport.preservedUserSongs.length}</strong>
                  </div>
                  <div className="rounded-lg bg-black/25 p-2">
                    Proposed System Templates: <strong>{systemCleanupReport.proposedSystemTemplates.length}</strong>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-200">
                    Protected User Templates: <strong>{systemCleanupReport.preservedUserTemplates.length}</strong>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Protected uploaded artwork: {systemCleanupReport.preservedUploadedArtworkCount} • Protected child variants: {systemCleanupReport.preservedChildVariantsCount}. {systemCleanupReport.backupRecommendation}
                </p>
              </div>
            ) : null}

            {accountCleanupReport ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">
                    Account Cleanup Impact Summary ({accountCleanupReport.accountsToRemoveCount} non-Owner account(s) vs 1 Protected Owner)
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(accountCleanupReport, null, 2)], { type: 'application/json' })
                      const u = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = u
                      a.download = 'lyricalchurch-account-cleanup-impact-report.json'
                      a.click()
                      URL.revokeObjectURL(u)
                    }}
                    className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 text-[11px] hover:border-[#8B5CF6]"
                  >
                    Download JSON Report
                  </button>
                </div>
                <div className="space-y-1 text-[11px] text-amber-200">
                  {accountCleanupReport.foreignKeyDependencies.map((fk) => (
                    <p key={fk.table}>• <strong>{fk.table}</strong> ({fk.behavior}): {fk.impactNote}</p>
                  ))}
                </div>
                <div className="space-y-1 text-[11px] text-[var(--lc-text-muted)]">
                  {accountCleanupReport.backupStrategyChecklist.map((step) => (
                    <p key={step}>{step}</p>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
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
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowDuplicateScanner((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 font-semibold ${
                    duplicateClusters.length > 0
                      ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                      : 'border-[var(--lc-border)] text-[var(--lc-text-muted)]'
                  }`}
                >
                  <FileDiff className="h-3.5 w-3.5" />
                  Duplicate Scanner ({duplicateClusters.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCreateSongOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-4 py-2 font-semibold"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Song
                </button>
              </div>
            ) : null}
          </div>

          {showDuplicateScanner && isPlatformAdmin ? (
            <DuplicateSongsManager
              songs={songs}
              users={users}
              ownerProfile={
                users.find((u) => u.roles.includes('owner'))?.profile
                  ? {
                      id: users.find((u) => u.roles.includes('owner'))!.profile.id,
                      username: users.find((u) => u.roles.includes('owner'))!.profile.username || 'ashlon-braganca',
                      display_name: users.find((u) => u.roles.includes('owner'))!.profile.display_name,
                      avatar_url: users.find((u) => u.roles.includes('owner'))!.profile.avatar_url,
                      church_name: users.find((u) => u.roles.includes('owner'))!.profile.church_name,
                      role_title: users.find((u) => u.roles.includes('owner'))!.profile.role_title,
                      bio: users.find((u) => u.roles.includes('owner'))!.profile.bio,
                      country_region: users.find((u) => u.roles.includes('owner'))!.profile.country_region || '',
                      ministry_interests: users.find((u) => u.roles.includes('owner'))!.profile.ministry_interests || [],
                      is_public: true,
                      created_at: users.find((u) => u.roles.includes('owner'))!.profile.created_at,
                    }
                  : null
              }
              onClose={() => setShowDuplicateScanner(false)}
              onMergedOrRestored={loadAll}
              onToast={showToast}
            />
          ) : null}

          <div className="space-y-2.5">
            {filteredSongs.map((s) => {
              const creator = s.created_by ? userById.get(s.created_by) : undefined
              const vs = songVoteStats[s.id]
              const mod = s.moderation_status || 'published'
              const variantMeta = parseSongVariantMeta(s)
              const isPendingPublicReview = variantMeta.reviewStatus === 'pending_review'
              return (
                <div key={s.id} className="lc-card p-4 space-y-2.5 text-xs">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/songs/${s.slug || s.id}`} className="font-bold text-sm hover:text-[#C4A5FF] truncate">
                          {s.title}
                        </Link>
                        {s.is_featured ? (
                          <span className="rounded bg-amber-500/20 text-amber-300 px-1.5 py-0.5 text-[10px] font-semibold">
                            Featured
                          </span>
                        ) : null}
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase">{mod}</span>
                        {s.is_public === false ? (
                          <span className="rounded bg-slate-500/20 text-slate-300 px-1.5 py-0.5 text-[10px] font-semibold">
                            Private Library
                          </span>
                        ) : null}
                        {isPendingPublicReview ? (
                          <span className="rounded bg-amber-500/20 border border-amber-500/35 text-amber-200 px-1.5 py-0.5 text-[10px] font-semibold">
                            Pending Public Review (v{variantMeta.versionNumber})
                          </span>
                        ) : variantMeta.reviewStatus === 'changes_requested' ? (
                          <span className="rounded bg-rose-500/20 border border-rose-500/35 text-rose-200 px-1.5 py-0.5 text-[10px] font-semibold">
                            Feedback Returned (v{variantMeta.versionNumber})
                          </span>
                        ) : null}
                        {variantMeta.reviewNote ? (
                          <span className="text-[10px] text-[#C4A5FF] truncate max-w-xs" title={variantMeta.reviewNote}>
                            Note: {variantMeta.reviewNote}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[var(--lc-text-muted)]">
                        {s.artist_name} • {s.category_name} • Key {s.original_key} •{' '}
                        {s.is_public !== false ? 'Platform Catalog' : 'Private / Review'} • Attribution:{' '}
                        {creator ? (
                          <Link to={`/creator/${creator.profile.username}`} className="text-[#C4A5FF] hover:underline">
                            @{creator.profile.username}
                            {creator.roles.includes('owner') ? ' (Owner)' : ''}
                          </Link>
                        ) : s.created_by ? (
                          s.created_by
                        ) : (
                          <Link to="/creator/ashlon-braganca" className="text-amber-200 hover:underline">
                            @ashlon-braganca (Owner)
                          </Link>
                        )}
                        {vs ? ` • Votes: +${vs.upvote_count} / -${vs.downvote_count} (admin only)` : ''}
                      </p>
                    </div>

                    {isPlatformAdmin ? (() => {
                      const creatorRecord = s.created_by ? userById.get(s.created_by) : undefined
                      const songOwnerProtected = Boolean(
                        !isPlatformOwner && (!s.created_by || creatorRecord?.roles.includes('owner'))
                      )
                      const creatorRankProtected = Boolean(
                        !isPlatformOwner &&
                          s.created_by !== user?.id &&
                          (songOwnerProtected || (creatorRecord && getRankValue(creatorRecord) <= callerRank))
                      )
                      const canArchiveOrRestore = Boolean((isPlatformOwner || isSuperAdmin) && !creatorRankProtected)
                      const modLockedForCaller = Boolean(
                        creatorRankProtected || (mod === 'removed' && !canArchiveOrRestore)
                      )
                      const protectedTitle = songOwnerProtected
                        ? 'Owner-stewarded or unattributed songs are protected by the Owner.'
                        : creatorRankProtected
                          ? 'Protected by Superadmin rank hierarchy.'
                          : ''
                      return (
                        <div
                          data-admin-row-actions="true"
                          className="flex flex-wrap lg:flex-nowrap items-center justify-end gap-1.5 shrink-0"
                        >
                          <button
                            type="button"
                            disabled={busy || creatorRankProtected}
                            title={protectedTitle || undefined}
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
                            className="h-8 rounded-lg border border-[var(--lc-border)] hover:border-amber-400 px-2.5 inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-40"
                          >
                            <Star className={`h-3 w-3 ${s.is_featured ? 'fill-amber-400 text-amber-400' : ''}`} />
                            {s.is_featured ? 'Unfeature' : 'Feature'}
                          </button>
                          <select
                            aria-label={`Moderation status for ${s.title}`}
                            disabled={busy || modLockedForCaller}
                            title={
                              protectedTitle ||
                              (mod === 'removed' && !canArchiveOrRestore
                                ? 'Only the Owner or authorized Superadmins can restore archived songs.'
                                : undefined)
                            }
                            value={mod}
                            onChange={(e) => {
                              const nextMod = e.target.value as ModerationStatus
                              if (nextMod === 'removed') {
                                void runAction(
                                  () =>
                                    adminDeleteSong(s.id, {
                                      slug: s.slug,
                                      title: s.title,
                                      actorId: user?.id,
                                      permanent: false,
                                    }),
                                  'Song archived cleanly.',
                                  () => {
                                    setSongs((prev) => patchSongModerationInList(prev, s.id, 'removed', false))
                                  }
                                )
                                return
                              }
                              if (mod === 'removed') {
                                void runAction(
                                  () => adminRestoreArchivedSong(s.id, { slug: s.slug, actorId: user?.id }),
                                  'Archived song restored cleanly.'
                                )
                                return
                              }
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
                            className="h-8 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 text-xs shrink-0 disabled:opacity-45"
                          >
                            <option value="published">Published</option>
                            <option value="unpublished">Unpublished</option>
                            <option value="hidden">Hidden</option>
                            <option value="removed" disabled={!canArchiveOrRestore && mod !== 'removed'}>
                              Removed
                            </option>
                          </select>
                          <button
                            type="button"
                            disabled={busy || creatorRankProtected}
                            title={protectedTitle || undefined}
                            onClick={() => setEditSongTarget({ ...s })}
                            className="h-8 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 inline-flex items-center justify-center whitespace-nowrap shrink-0 disabled:opacity-40"
                          >
                            Edit
                          </button>
                          {canArchiveOrRestore ? (
                            mod === 'removed' ? (
                              <button
                                type="button"
                                disabled={busy}
                                aria-label={`Restore song ${s.title}`}
                                title="Restore archived song and its previous visibility & version states"
                                onClick={() =>
                                  void runAction(
                                    () =>
                                      adminRestoreArchivedSong(s.id, {
                                        slug: s.slug,
                                        actorId: user?.id,
                                      }),
                                    'Archived song restored cleanly.'
                                  )
                                }
                                className="h-8 rounded-lg border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/15 px-2.5 inline-flex items-center justify-center whitespace-nowrap shrink-0 disabled:opacity-35"
                              >
                                Restore
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                aria-label={`Archive song ${s.title}`}
                                title="Keep in archive (mark Removed so users cannot see it)"
                                onClick={() =>
                                  setConfirmState({
                                    title: 'Archive song as Removed?',
                                    description: `Remove "${s.title}" from all public libraries while keeping it recoverable in the database archive?`,
                                    confirmLabel: 'Archive (Keep)',
                                    onConfirm: async () => {
                                      await runAction(
                                        () =>
                                          adminDeleteSong(s.id, {
                                            slug: s.slug,
                                            title: s.title,
                                            actorId: user?.id,
                                            permanent: false,
                                          }),
                                        'Song archived cleanly.',
                                        () => {
                                          setSongs((prev) =>
                                            patchSongModerationInList(prev, s.id, 'removed', false)
                                          )
                                        }
                                      )
                                    },
                                  })
                                }
                                className="h-8 rounded-lg border border-amber-500/35 text-amber-200 hover:bg-amber-500/15 px-2.5 inline-flex items-center justify-center whitespace-nowrap shrink-0 disabled:opacity-35"
                              >
                                Archive
                              </button>
                            )
                          ) : null}
                          {isPlatformOwner || isSuperAdmin ? (
                            <button
                              type="button"
                              disabled={busy || !canArchiveOrRestore}
                              aria-label={`Delete song ${s.title}`}
                              title={
                                songOwnerProtected
                                  ? 'Owner-stewarded songs can only be deleted permanently by the Owner'
                                  : creatorRankProtected
                                    ? 'Protected by Superadmin rank hierarchy'
                                    : 'Permanently delete song & all associated versions'
                              }
                              onClick={() =>
                                setConfirmState({
                                  title: 'Delete song permanently?',
                                  description: `Permanently delete "${s.title}" and all linked musical versions? This suppresses built-in seed fallback and clears cached copies immediately. Use Archive instead to keep it recoverable.`,
                                  confirmLabel: 'Delete Permanently',
                                  danger: true,
                                  onConfirm: async () => {
                                    await runAction(
                                      () =>
                                        adminDeleteSong(s.id, {
                                          slug: s.slug,
                                          title: s.title,
                                          actorId: user?.id,
                                          permanent: true,
                                        }),
                                      'Song permanently deleted and cleared from all libraries.',
                                      () => {
                                        setSongs((prev) => removeEntityById(prev, s.id))
                                        setOverview((prev) =>
                                          adjustAdminOverviewCounts(prev, { total_songs: -1 })
                                        )
                                      }
                                    )
                                  },
                                })
                              }
                              className="h-8 w-8 rounded-lg border border-red-500/35 text-red-300 hover:bg-red-500/15 inline-flex items-center justify-center shrink-0 disabled:opacity-35"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy || songOwnerProtected || creatorRankProtected}
                              title={
                                protectedTitle ||
                                'Submit permanent deletion request for Owner or Superadmin review (Admins cannot delete permanently)'
                              }
                              onClick={() => {
                                setDeletionReasonDraft('')
                                setDeletionSubmitTarget({
                                  resourceType: 'song',
                                  resourceId: s.id,
                                  resourceTitle: s.title,
                                })
                              }}
                              className="h-8 rounded-lg border border-amber-500/35 text-amber-200 hover:bg-amber-500/15 px-2.5 inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-35"
                            >
                              <Trash2 className="h-3 w-3" />
                              Request Delete
                            </button>
                          )}
                        </div>
                      )
                    })() : null}
                  </div>

                  {isPlatformAdmin && (s.is_public === false || isPendingPublicReview) ? (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--lc-border)]/60">
                      <input
                        type="text"
                        value={songReviewFeedback[s.id] ?? ''}
                        onChange={(e) =>
                          setSongReviewFeedback((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                        placeholder="Optional review note..."
                        className="h-8 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 text-[11px] flex-1 min-w-[180px]"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            async () => {
                              const published = await publishReviewedSongToPublicLibrary(
                                s,
                                user?.id,
                                songReviewFeedback[s.id]
                              )
                              setSongs((prev) => patchSongInAdminList(prev, published))
                              return { error: null }
                            },
                            'Song approved and published to the public library.'
                          )
                        }
                        className="h-8 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 font-semibold whitespace-nowrap"
                      >
                        Approve &amp; Publish
                      </button>
                      {isPendingPublicReview ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              async () => {
                                const returned = await returnSongSubmissionWithFeedback(
                                  s,
                                  songReviewFeedback[s.id] || 'Please review notes and submit an updated version.',
                                  user?.id
                                )
                                setSongs((prev) => patchSongInAdminList(prev, returned))
                                return { error: null }
                              },
                              'Returned song submission with reviewer feedback.'
                            )
                          }
                          className="h-8 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 px-3 font-semibold whitespace-nowrap"
                        >
                          Return w/ Feedback
                        </button>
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

          {/* Non-Destructive Governance Cleanup Impact Reports (3.10 & 3.11) */}
          <div className="lc-card p-5 space-y-4 text-xs border-amber-500/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm flex items-center gap-1.5 text-amber-200">
                  <AlertTriangle className="h-4 w-4" />
                  Fresh-Start Cleanup Impact Reports (Read-Only • Zero Automatic Deletions)
                </h3>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Inspect exact provenance and foreign-key dependencies before approving any system-content or non-Owner account cleanup. Separate operations; nothing is deleted automatically.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSystemCleanupReport(buildSystemContentCleanupReport({ songs, templates }))
                  }
                  className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 text-[#C4A5FF] px-3 py-1.5 font-semibold"
                >
                  Inspect System vs User Content (3.10)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ownerRow = users.find((u) => u.roles.includes('owner'))
                    setAccountCleanupReport(
                      buildAccountCleanupImpactReport({
                        users,
                        songs,
                        templates,
                        permanentOwnerId: ownerRow?.profile.id ?? user?.id ?? null,
                      })
                    )
                  }}
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 px-3 py-1.5 font-semibold"
                >
                  Inspect Account Cleanup Impact (3.11)
                </button>
              </div>
            </div>

            {systemCleanupReport ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">System-Created vs User Content Impact Summary</p>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(systemCleanupReport, null, 2)], { type: 'application/json' })
                      const u = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = u
                      a.download = 'lyricalchurch-system-content-impact-report.json'
                      a.click()
                      URL.revokeObjectURL(u)
                    }}
                    className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 text-[11px] hover:border-[#8B5CF6]"
                  >
                    Download JSON Report
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="rounded-lg bg-black/25 p-2">
                    Proposed System Songs: <strong>{systemCleanupReport.proposedSystemSongs.length}</strong>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-200">
                    Protected User Songs: <strong>{systemCleanupReport.preservedUserSongs.length}</strong>
                  </div>
                  <div className="rounded-lg bg-black/25 p-2">
                    Proposed System Templates: <strong>{systemCleanupReport.proposedSystemTemplates.length}</strong>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-200">
                    Protected User Templates: <strong>{systemCleanupReport.preservedUserTemplates.length}</strong>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Protected uploaded artwork: {systemCleanupReport.preservedUploadedArtworkCount} • Protected child variants: {systemCleanupReport.preservedChildVariantsCount}. {systemCleanupReport.backupRecommendation}
                </p>
              </div>
            ) : null}

            {accountCleanupReport ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">
                    Account Cleanup Impact Summary ({accountCleanupReport.accountsToRemoveCount} non-Owner account(s) vs 1 Protected Owner)
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(accountCleanupReport, null, 2)], { type: 'application/json' })
                      const u = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = u
                      a.download = 'lyricalchurch-account-cleanup-impact-report.json'
                      a.click()
                      URL.revokeObjectURL(u)
                    }}
                    className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 text-[11px] hover:border-[#8B5CF6]"
                  >
                    Download JSON Report
                  </button>
                </div>
                <div className="space-y-1 text-[11px] text-amber-200">
                  {accountCleanupReport.foreignKeyDependencies.map((fk) => (
                    <p key={fk.table}>• <strong>{fk.table}</strong> ({fk.behavior}): {fk.impactNote}</p>
                  ))}
                </div>
                <div className="space-y-1 text-[11px] text-[var(--lc-text-muted)]">
                  {accountCleanupReport.backupStrategyChecklist.map((step) => (
                    <p key={step}>{step}</p>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* TAB 4: TEMPLATES MANAGEMENT */}
      {tab === 'templates' ? (
        <div className="space-y-4">
          {isPlatformAdmin ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDuplicateTemplateScanner((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200 px-3.5 py-2 text-xs font-semibold"
              >
                <FileDiff className="h-3.5 w-3.5" />
                Inspect Duplicate Templates ({findDuplicateTemplateClusters(templates).length})
              </button>
              <button
                type="button"
                onClick={() => setCreateTplOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Create Template
              </button>
            </div>
          ) : null}

          {showDuplicateTemplateScanner ? (
            <DuplicateTemplatesManager
              templates={templates}
              users={users}
              ownerProfile={users.find((u) => u.roles.includes('owner'))?.profile ?? null}
              userId={user?.id}
              onClose={() => setShowDuplicateTemplateScanner(false)}
              onToast={showToast}
              onMergedOrRestored={async () => {
                const [res, suppressedTpls] = await Promise.all([
                  fetchAdminTemplates(),
                  fetchSuppressedStarterTemplateIds(),
                ])
                if (!res.error) setTemplates(mergeTemplatesCatalog(res.templates, [], SEED_TEMPLATES, suppressedTpls))
              }}
            />
          ) : null}

          <div className="space-y-2.5">
            {templates.map((t) => {
              const creator = t.creator_id ? userById.get(t.creator_id) : undefined
              const ownerUserId = users.find((u) => u.roles.includes('owner'))?.profile.id ?? null
              const mod = t.moderation_status || 'published'
              const isSeedTpl = isStarterTemplateId(t.id)
              const creatorSlot = creator ? (slots.find((sl) => sl.user_id === creator.profile.id)?.slot_number ?? null) : null
              const perms = getTemplatePermissions(t, {
                userId: user?.id,
                ownerUserId,
                isPlatformOwner,
                isSuperAdmin,
                isPlatformAdmin,
                isSuspended: profile?.account_status === 'suspended',
                callerSuperadminSlot: superadminSlot,
                creatorSuperadminSlot: creatorSlot,
              })
              return (
                <div key={t.id} className="lc-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm truncate">{t.title}</span>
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
                      {t.category} • {t.slide_count} slides • {t.use_count} uses • Origin:{' '}
                      {creator ? `@${creator.profile.username}` : isSeedTpl ? 'Built-in Starter' : '@ashlon-braganca (Owner)'}
                    </p>
                  </div>

                  {isPlatformAdmin ? (
                    <div
                      data-admin-row-actions="true"
                      className="flex flex-wrap lg:flex-nowrap items-center justify-end gap-1.5 shrink-0"
                    >
                      {!isSeedTpl ? (
                        <button
                          type="button"
                          disabled={busy || !perms.canApproveOrFeature}
                          title={perms.reasonIfLocked || undefined}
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
                          className={`h-8 rounded-lg border px-2.5 inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-40 ${
                            t.is_platform_approved
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : 'border-[var(--lc-border)]'
                          }`}
                        >
                          <Check className="h-3 w-3" />
                          {t.is_platform_approved ? 'Revoke' : 'Approve'}
                        </button>
                      ) : null}
                      {!isSeedTpl ? (
                        <button
                          type="button"
                          disabled={busy || !perms.canApproveOrFeature}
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
                          className="h-8 rounded-lg border border-[var(--lc-border)] hover:border-amber-400 px-2.5 inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-40"
                        >
                          <Sparkles className="h-3 w-3 text-[#C4A5FF]" />
                          {t.is_featured ? 'Unfeature' : 'Feature'}
                        </button>
                      ) : null}
                      {!isSeedTpl ? (
                        <select
                          aria-label={`Moderation status for ${t.title}`}
                          disabled={busy || (!perms.canEditDirect && !isPlatformOwner)}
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
                          className="h-8 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 text-xs shrink-0 disabled:opacity-40"
                        >
                          <option value="published">Published</option>
                          <option value="unpublished">Unpublished</option>
                          <option value="hidden">Hidden</option>
                          <option value="removed">Removed</option>
                        </select>
                      ) : null}
                      <button
                        type="button"
                        disabled={!perms.canEditDirect}
                        title={perms.reasonIfLocked || (isSeedTpl ? 'Edit starter globally' : 'Edit template slides')}
                        onClick={() => setEditTemplateTarget(t)}
                        className="h-8 rounded-lg border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-2.5 inline-flex items-center justify-center gap-1 text-[#C4A5FF] whitespace-nowrap shrink-0 disabled:opacity-40"
                      >
                        <Edit3 className="h-3 w-3" />
                        {isSeedTpl ? 'Edit Starter Globally' : 'Edit Slides'}
                      </button>
                      {isPlatformOwner || isSuperAdmin || isSeedTpl ? (
                        <button
                          type="button"
                          disabled={busy || !perms.canDelete}
                          title={perms.reasonIfLocked || (isSeedTpl ? 'Archive starter template globally' : 'Delete template')}
                          aria-label={`Delete template ${t.title}`}
                          onClick={() =>
                            setConfirmState({
                              title: isSeedTpl ? 'Archive Built-In Starter Template?' : 'Delete template permanently?',
                              description: isSeedTpl
                                ? `Archive "${t.title}" so it no longer appears in the active catalog?`
                                : `Permanently delete "${t.title}"?`,
                              confirmLabel: isSeedTpl ? 'Archive Starter' : 'Delete Template',
                              danger: true,
                              onConfirm: async () => {
                                await runAction(
                                  () => adminDeleteTemplate(t.id, user?.id),
                                  isSeedTpl ? 'Starter template archived.' : 'Template deleted.',
                                  () => {
                                    setTemplates((prev) => removeEntityById(prev, t.id))
                                    setOverview((prev) => adjustAdminOverviewCounts(prev, { total_templates: -1 }))
                                  }
                                )
                              },
                            })
                          }
                          className="h-8 w-8 rounded-lg border border-red-500/35 text-red-300 hover:bg-red-500/15 inline-flex items-center justify-center shrink-0 disabled:opacity-35"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          title="Submit permanent deletion request for Owner or Superadmin review (Admins cannot delete permanently)"
                          onClick={() => {
                            setDeletionReasonDraft('')
                            setDeletionSubmitTarget({
                              resourceType: 'template',
                              resourceId: t.id,
                              resourceTitle: t.title,
                            })
                          }}
                          className="h-8 rounded-lg border border-amber-500/35 text-amber-200 hover:bg-amber-500/15 px-2.5 inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-35"
                        >
                          <Trash2 className="h-3 w-3" />
                          Request Delete
                        </button>
                      )}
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

          {/* Non-Destructive Governance Cleanup Impact Reports (3.10 & 3.11) */}
          <div className="lc-card p-5 space-y-4 text-xs border-amber-500/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm flex items-center gap-1.5 text-amber-200">
                  <AlertTriangle className="h-4 w-4" />
                  Fresh-Start Cleanup Impact Reports (Read-Only • Zero Automatic Deletions)
                </h3>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Inspect exact provenance and foreign-key dependencies before approving any system-content or non-Owner account cleanup. Separate operations; nothing is deleted automatically.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSystemCleanupReport(buildSystemContentCleanupReport({ songs, templates }))
                  }
                  className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 text-[#C4A5FF] px-3 py-1.5 font-semibold"
                >
                  Inspect System vs User Content (3.10)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ownerRow = users.find((u) => u.roles.includes('owner'))
                    setAccountCleanupReport(
                      buildAccountCleanupImpactReport({
                        users,
                        songs,
                        templates,
                        permanentOwnerId: ownerRow?.profile.id ?? user?.id ?? null,
                      })
                    )
                  }}
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 px-3 py-1.5 font-semibold"
                >
                  Inspect Account Cleanup Impact (3.11)
                </button>
              </div>
            </div>

            {systemCleanupReport ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">System-Created vs User Content Impact Summary</p>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(systemCleanupReport, null, 2)], { type: 'application/json' })
                      const u = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = u
                      a.download = 'lyricalchurch-system-content-impact-report.json'
                      a.click()
                      URL.revokeObjectURL(u)
                    }}
                    className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 text-[11px] hover:border-[#8B5CF6]"
                  >
                    Download JSON Report
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="rounded-lg bg-black/25 p-2">
                    Proposed System Songs: <strong>{systemCleanupReport.proposedSystemSongs.length}</strong>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-200">
                    Protected User Songs: <strong>{systemCleanupReport.preservedUserSongs.length}</strong>
                  </div>
                  <div className="rounded-lg bg-black/25 p-2">
                    Proposed System Templates: <strong>{systemCleanupReport.proposedSystemTemplates.length}</strong>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-200">
                    Protected User Templates: <strong>{systemCleanupReport.preservedUserTemplates.length}</strong>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Protected uploaded artwork: {systemCleanupReport.preservedUploadedArtworkCount} • Protected child variants: {systemCleanupReport.preservedChildVariantsCount}. {systemCleanupReport.backupRecommendation}
                </p>
              </div>
            ) : null}

            {accountCleanupReport ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">
                    Account Cleanup Impact Summary ({accountCleanupReport.accountsToRemoveCount} non-Owner account(s) vs 1 Protected Owner)
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(accountCleanupReport, null, 2)], { type: 'application/json' })
                      const u = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = u
                      a.download = 'lyricalchurch-account-cleanup-impact-report.json'
                      a.click()
                      URL.revokeObjectURL(u)
                    }}
                    className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 text-[11px] hover:border-[#8B5CF6]"
                  >
                    Download JSON Report
                  </button>
                </div>
                <div className="space-y-1 text-[11px] text-amber-200">
                  {accountCleanupReport.foreignKeyDependencies.map((fk) => (
                    <p key={fk.table}>• <strong>{fk.table}</strong> ({fk.behavior}): {fk.impactNote}</p>
                  ))}
                </div>
                <div className="space-y-1 text-[11px] text-[var(--lc-text-muted)]">
                  {accountCleanupReport.backupStrategyChecklist.map((step) => (
                    <p key={step}>{step}</p>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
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

          {/* Ministry Suggestions Review Queue */}
          <div className="pt-4 border-t border-[var(--lc-border)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-base">
                  Ministry Suggestions ({ministrySuggestions.filter((m) => m.status === 'pending').length} pending)
                </h3>
                <p className="text-xs text-[var(--lc-text-muted)]">
                  Community proposals to add or update church ministries. Reviewing applies approved updates atomically without modifying historical references.
                </p>
              </div>
              <Link to="/ministries" className="text-xs text-[#C4A5FF] hover:underline">
                Open Ministries Directory →
              </Link>
            </div>
            {ministrySuggestions.length === 0 ? (
              <EmptyState
                title="No ministry suggestions yet"
                description="When users propose a new ministry or update to an existing ministry, it will appear here for review."
              />
            ) : (
              <div className="space-y-3">
                {ministrySuggestions.map((ms) => (
                  <div key={ms.id} className="lc-card p-4 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="rounded bg-[#7041A5]/25 text-[#C4A5FF] px-2 py-0.5 text-[10px] font-semibold uppercase mr-2">
                          {ms.suggestion_type === 'new' ? 'New Ministry' : 'Ministry Edit'}
                        </span>
                        <span className="font-bold text-sm">{ms.proposed_name}</span>
                        {ms.target_ministry_name ? (
                          <span className="text-[var(--lc-text-muted)] ml-1.5">
                            (from &ldquo;{ms.target_ministry_name}&rdquo;)
                          </span>
                        ) : null}
                        <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5">
                          Submitted by {ms.submitter_name || ms.submitted_by}{' '}
                          {ms.submitter_username ? `@${ms.submitter_username}` : ''} •{' '}
                          {new Date(ms.created_at).toLocaleString()}
                        </p>
                      </div>
                      <span className="rounded-lg bg-white/10 px-2.5 py-1 uppercase font-semibold">{ms.status}</span>
                    </div>
                    <p className="text-[var(--lc-text-muted)]">
                      <strong>Reason:</strong> {ms.reason}
                    </p>
                    {ms.proposed_description ? (
                      <p className="text-[var(--lc-text-muted)]">
                        <strong>Proposed Description:</strong> {ms.proposed_description}
                      </p>
                    ) : null}
                    {ms.status === 'pending' && isPlatformAdmin ? (
                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <input
                          value={ministrySugNotes[ms.id] || ''}
                          onChange={(e) => setMinistrySugNotes((p) => ({ ...p, [ms.id]: e.target.value }))}
                          placeholder="Review note (optional)..."
                          className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const note = ministrySugNotes[ms.id] || ''
                            void runAction(
                              () => reviewMinistrySuggestion(ms.id, 'approved', note, true),
                              `Approved and applied ministry suggestion "${ms.proposed_name}".`,
                              async () => {
                                const res = await fetchAdminMinistrySuggestions()
                                setMinistrySuggestions(res.suggestions)
                              }
                            )
                          }}
                          className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 font-semibold"
                        >
                          <Check className="h-3.5 w-3.5" /> Approve &amp; Apply
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const note = ministrySugNotes[ms.id] || ''
                            void runAction(
                              () => reviewMinistrySuggestion(ms.id, 'rejected', note, false),
                              `Rejected ministry suggestion "${ms.proposed_name}".`,
                              async () => {
                                const res = await fetchAdminMinistrySuggestions()
                                setMinistrySuggestions(res.suggestions)
                              }
                            )
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-red-500/40 bg-red-500/15 text-red-300 px-4 py-2 font-semibold"
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </button>
                      </div>
                    ) : ms.review_note ? (
                      <p className="text-[11px] text-[var(--lc-text-muted)]">Reviewer note: {ms.review_note}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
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

      {/* TAB: DEDICATED PRAYER MANAGEMENT & TESTIMONY MODERATION (4.2) */}
      {tab === 'prayers' && isSuperAdmin ? (
        <PrayerManager
          actorId={user?.id || ''}
          isSuperAdmin={isSuperAdmin}
          onToast={(msg) => showToast(msg)}
        />
      ) : null}

      {/* TAB: DEDICATED PRAYER AUDIO LIBRARY (Owner & Superadmin Upload/Replace/Remove) */}
      {tab === 'prayer-audio' && isSuperAdmin ? (
        <PrayerAudioLibraryPanel
          actorId={user?.id || ''}
          isSuperAdmin={isSuperAdmin}
          onToast={showToast}
        />
      ) : null}

      {/* TAB: DEDICATED CONTACT PAGE MANAGEMENT (3.5-3.7) */}
      {tab === 'contact' && isPlatformAdmin ? (
        <ContactPageManager
          draft={contactDraft}
          onChange={setContactDraft}
          ownerAccountProfile={users.find((u) => u.roles.includes('owner'))?.profile ?? (isPlatformOwner ? profile : null)}
          isSuperAdmin={isSuperAdmin}
          busy={busy}
          users={users}
          slots={slots}
          onSave={async () => {
            await runAction(
              async () => {
                const cleanContact = resolveContactPageConfig(contactDraft)
                setContactDraft(cleanContact)
                cacheContactPageConfig(cleanContact)
                window.dispatchEvent(new Event('lc:ui-config-updated'))
                return adminUpsertPlatformSetting(
                  'contact_page_config',
                  cleanContact as unknown as Record<string, unknown>,
                  'Public Owner bio, motto, story, quote, dynamic capacities, leadership tree, and website rights',
                  true,
                  user?.id || ''
                )
              },
              'Contact Page story, section themes, imagery, and leadership configuration saved.'
            )
          }}
        />
      ) : null}

      {/* TAB 7: PLATFORM SETTINGS, CATEGORIES & AUDIT LOGS */}
      {tab === 'settings' && isPlatformAdmin ? (
        <div className="space-y-6">
          {/* Extensible Song Lyric Section Presets */}
          <div className="lc-card p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base flex items-center gap-2">
                  <Music2 className="h-4 w-4 text-[#C4A5FF]" />
                  Global Song Section Presets ({sectionPresets.length})
                </h2>
                <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5">
                  Add, rename, or organize lyric section buttons (Intro, Verse, Pre-Chorus, Chorus, Bridge, Instrumental, Interlude, or custom sections) available across song editors.
                </p>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                const label = newPresetLabel.trim().slice(0, 48)
                if (!label) return
                if (sectionPresets.some((p) => p.label.toLowerCase() === label.toLowerCase())) {
                  showToast(`Section "${label}" already exists.`)
                  return
                }
                const next: SongSectionPreset[] = [
                  ...sectionPresets,
                  {
                    id: `${label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}-${Date.now().toString(36)}`,
                    label,
                    sectionType: mapSectionLabelToDbType(label, newPresetType),
                    order: sectionPresets.length + 1,
                  },
                ]
                void runAction(
                  () => saveConfiguredSongSectionPresets(next, user?.id),
                  `Added custom lyric section "${label}".`,
                  () => {
                    setSectionPresets(next)
                    setNewPresetLabel('')
                  }
                )
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                required
                value={newPresetLabel}
                onChange={(e) => setNewPresetLabel(e.target.value)}
                placeholder="New section label (e.g. Altar Call, Vamp, Refrain)"
                className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <select
                aria-label="New section base role"
                value={newPresetType}
                onChange={(e) => setNewPresetType(e.target.value as SongSectionPreset['sectionType'])}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              >
                <option value="verse">Verse</option>
                <option value="chorus">Chorus</option>
                <option value="pre_chorus">Pre-Chorus</option>
                <option value="bridge">Bridge</option>
                <option value="intro">Intro</option>
                <option value="interlude">Instrumental / Interlude</option>
                <option value="tag">Tag</option>
                <option value="outro">Outro</option>
                <option value="ending">Ending</option>
              </select>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold"
              >
                + Add Section
              </button>
            </form>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {sectionPresets.map((preset) => (
                <div
                  key={preset.id}
                  className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex items-center justify-between gap-2"
                >
                  {editingPresetId === preset.id ? (
                    <div className="flex items-center gap-1.5 flex-1">
                      <input
                        value={editingPresetLabel}
                        onChange={(e) => setEditingPresetLabel(e.target.value)}
                        className="flex-1 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const clean = editingPresetLabel.trim()
                          if (!clean) return
                          const next = sectionPresets.map((p) =>
                            p.id === preset.id ? { ...p, label: clean } : p
                          )
                          void runAction(
                            () => saveConfiguredSongSectionPresets(next, user?.id),
                            `Renamed section to "${clean}".`,
                            () => {
                              setSectionPresets(next)
                              setEditingPresetId(null)
                            }
                          )
                        }}
                        className="rounded-lg bg-[#7041A5] text-white px-2 py-1 font-semibold"
                      >
                        Save
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{preset.label}</p>
                        <p className="text-[10px] text-[var(--lc-text-muted)] uppercase">
                          Type: {preset.sectionType}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPresetId(preset.id)
                            setEditingPresetLabel(preset.label)
                          }}
                          title="Rename section preset"
                          className="p-1 rounded-lg hover:bg-[#7041A5]/20 text-[var(--lc-text-muted)] hover:text-white"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        {!preset.isDefault ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              const next = sectionPresets.filter((p) => p.id !== preset.id)
                              void runAction(
                                () => saveConfiguredSongSectionPresets(next, user?.id),
                                `Removed custom section "${preset.label}".`,
                                () => setSectionPresets(next)
                              )
                            }}
                            title="Remove custom section preset"
                            className="p-1 rounded-lg text-red-400 hover:bg-red-500/15"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>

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
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          e.target.value = ''
                          if (file) setHeroCropFile(file)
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
                <AutoResizeTextarea
                  minRows={2}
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

          {/* Library Card Hover Effects (Owner / Superadmin) */}
          <div className="lc-card p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base">Library Card Effects</h2>
                <p className="text-[var(--lc-text-muted)]">
                  Control the global library card hover enlarge + glow animation. Contact Page customization now lives in its own dedicated Contact Page tab.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isSuperAdmin}
                  checked={uiConfigDraft.libraryHoverGlow}
                  onChange={(e) => {
                    const nextUi = resolvePlatformUiConfig({
                      ...uiConfigDraft,
                      libraryHoverGlow: e.target.checked,
                    })
                    setUiConfigDraft(nextUi)
                    cachePlatformUiConfig(nextUi)
                    window.dispatchEvent(new Event('lc:ui-config-updated'))
                  }}
                />
                <span>Enable Library Card Hover Enlarge &amp; Glow</span>
              </label>
            </div>

            {isSuperAdmin ? (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setTab('contact')}
                  className="text-[#C4A5FF] hover:underline font-semibold"
                >
                  Open Dedicated Contact Page Management →
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      async () => {
                        const cleanUi = resolvePlatformUiConfig(uiConfigDraft)
                        cachePlatformUiConfig(cleanUi)
                        window.dispatchEvent(new Event('lc:ui-config-updated'))
                        return adminUpsertPlatformSetting(
                          'platform_ui_config',
                          cleanUi as unknown as Record<string, unknown>,
                          'Global library card hover glow and overview analytics baseline',
                          true,
                          user?.id || ''
                        )
                      },
                      'Library hover effects saved.'
                    )
                  }
                  className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold"
                >
                  Save Library Effects
                </button>
              </div>
            ) : null}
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
              <AutoResizeTextarea
                minRows={6}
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

      {/* TAB: PERMANENT DELETION REVIEW & PERMISSION MATRIX */}
      {tab === 'deletions' && isPlatformAdmin ? (
        <div className="space-y-6">
          <div className="lc-card p-5 border-[#8B5CF6]/35 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base">Governed Permanent Deletion Review Queue</h2>
                <p className="text-xs text-[var(--lc-text-muted)]">
                  {canReviewDeletionRequests({
                    isPlatformOwner,
                    isSuperAdmin,
                    isSuspended: profile?.account_status === 'suspended',
                  })
                    ? 'Owner and Superadmins can approve & execute permanent deletions or reject to preserve content. Creator display names are always preserved cleanly.'
                    : 'Admins may submit deletion requests for review, but ONLY the Owner or authorized Superadmins can approve and execute permanent deletions.'}
                </p>
              </div>
              {!deletion032Ready ? (
                <span className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold text-amber-200">
                  Migration 032 SQL Pending Approval
                </span>
              ) : null}
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault()
                setBusy(true)
                try {
                  const res = await submitDeletionRequest({
                    resourceType: manualDelType,
                    resourceId: manualDelId,
                    reason: manualDelReason,
                  })
                  if (res.error) setError(res.error)
                  else {
                    setManualDelId('')
                    setManualDelReason('')
                    const refreshed = await fetchDeletionRequests()
                    setDeletionRequests(refreshed.requests)
                    setDeletion032Ready(refreshed.migration032Ready)
                    showToast('Permanent deletion request submitted for Owner/Superadmin review.')
                  }
                } finally {
                  setBusy(false)
                }
              }}
              className="grid grid-cols-1 md:grid-cols-12 gap-2 pt-3 border-t border-[var(--lc-border)] text-xs"
            >
              <select
                aria-label="Resource type for deletion request"
                value={manualDelType}
                onChange={(e) => setManualDelType(e.target.value as DeletionResourceType)}
                className="md:col-span-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              >
                <option value="song">Song</option>
                <option value="song_version">Song Version</option>
                <option value="template">Template</option>
                <option value="presentation">Presentation</option>
                <option value="ministry">Ministry</option>
                <option value="prayer">Prayer</option>
                <option value="quote">Quote</option>
                <option value="testimony">Testimony</option>
              </select>
              <input
                value={manualDelId}
                onChange={(e) => setManualDelId(e.target.value)}
                placeholder="Target resource UUID or ministry ID..."
                className="md:col-span-4 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <input
                value={manualDelReason}
                onChange={(e) => setManualDelReason(e.target.value)}
                placeholder="Reason for permanent deletion (min 5 chars)..."
                className="md:col-span-4 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <button
                type="submit"
                disabled={busy || !manualDelId.trim() || manualDelReason.trim().length < 5}
                className="md:col-span-2 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-2 font-semibold disabled:opacity-45"
              >
                Request Review
              </button>
            </form>
          </div>

          {deletionRequests.length === 0 ? (
            <EmptyState
              title="No deletion requests recorded"
              description="Submitted deletion requests across songs, templates, presentations, ministries, prayers, quotes, and testimonies appear here."
            />
          ) : (
            <div className="space-y-2.5 text-xs">
              {deletionRequests.map((req) => {
                const canApprove = canReviewDeletionRequests({
                  isPlatformOwner,
                  isSuperAdmin,
                  isSuspended: profile?.account_status === 'suspended',
                })
                return (
                  <div key={req.id} className="lc-card p-4 space-y-2">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-[#7041A5]/25 text-[#C4A5FF] px-2 py-0.5 text-[10px] font-bold uppercase">
                            {req.resource_type}
                          </span>
                          <span className="font-bold text-sm truncate">{req.resource_title}</span>
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                              req.status === 'pending'
                                ? 'bg-amber-500/20 text-amber-200'
                                : req.status === 'approved'
                                  ? 'bg-red-500/20 text-red-300'
                                  : 'bg-white/10 text-[var(--lc-text-muted)]'
                            }`}
                          >
                            {req.status}
                          </span>
                        </div>
                        <p className="text-[var(--lc-text-muted)]">
                          Creator: <strong>{req.creator_display_name}</strong> • Requested by{' '}
                          <strong>{req.requester_display_name || 'User'}</strong> •{' '}
                          {new Date(req.created_at).toLocaleString()}
                        </p>
                        <p>Reason: {req.reason}</p>
                        {req.review_note ? (
                          <p className="text-[11px] text-[#C4A5FF]">Reviewer Note: {req.review_note}</p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap lg:flex-nowrap items-center justify-end gap-1.5 shrink-0">
                        {req.status === 'pending' && canApprove ? (
                          <>
                            <input
                              type="text"
                              value={deletionReviewNotes[req.id] ?? ''}
                              onChange={(e) =>
                                setDeletionReviewNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                              }
                              placeholder="Review note..."
                              className="h-8 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 text-xs"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              title="Approve and permanently execute deletion"
                              onClick={() =>
                                setConfirmState({
                                  title: 'Approve Permanent Deletion?',
                                  description: `Permanently delete ${req.resource_type} "${req.resource_title}"? Linked presentations/plans remain safe with nullified references.`,
                                  confirmLabel: 'Approve & Delete Permanently',
                                  danger: true,
                                  onConfirm: async () => {
                                    await runAction(
                                      async () => {
                                        const res = await reviewDeletionRequest({
                                          requestId: req.id,
                                          decision: 'approved',
                                          reviewNote: deletionReviewNotes[req.id] || '',
                                        })
                                        return { error: res.error }
                                      },
                                      'Permanent deletion approved and executed.',
                                      loadAll
                                    )
                                  },
                                })
                              }
                              className="h-8 rounded-lg bg-red-600 hover:bg-red-500 text-white px-2.5 font-semibold whitespace-nowrap shrink-0 disabled:opacity-40"
                            >
                              Approve &amp; Delete
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              title="Reject permanent deletion and preserve content"
                              onClick={() =>
                                void runAction(
                                  async () => {
                                    const res = await reviewDeletionRequest({
                                      requestId: req.id,
                                      decision: 'rejected',
                                      reviewNote: deletionReviewNotes[req.id] || 'Content preserved.',
                                    })
                                    return { error: res.error }
                                  },
                                  'Deletion request rejected; content preserved.',
                                  loadAll
                                )
                              }
                              className="h-8 rounded-lg border border-[var(--lc-border)] hover:border-emerald-400 px-2.5 font-semibold whitespace-nowrap shrink-0 disabled:opacity-40"
                            >
                              Reject (Preserve)
                            </button>
                          </>
                        ) : req.status === 'pending' && req.requested_by === user?.id ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                async () => {
                                  const res = await cancelDeletionRequest(req.id)
                                  return { error: res.error }
                                },
                                'Deletion request cancelled.',
                                loadAll
                              )
                            }
                            className="h-8 rounded-lg border border-[var(--lc-border)] px-2.5 font-semibold"
                          >
                            Cancel Request
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Authoritative 4-Role Permission Matrix Reference */}
          <div className="lc-card p-5 space-y-3 text-xs">
            <h3 className="font-bold text-sm">Platform 4-Role Permission Matrix (Database Enforced)</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--lc-border)] text-[11px] text-[var(--lc-text-muted)]">
                    <th className="py-2 pr-3">Module &amp; Action</th>
                    <th className="py-2 pr-3">Owner</th>
                    <th className="py-2 pr-3">Superadmin</th>
                    <th className="py-2 pr-3">Admin</th>
                    <th className="py-2">User</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--lc-border)]/60">
                  {PLATFORM_PERMISSION_MATRIX.map((row) => (
                    <tr key={`${row.module}:${row.action}`}>
                      <td className="py-2 pr-3">
                        <p className="font-semibold">{row.module}</p>
                        <p className="text-[11px] text-[var(--lc-text-muted)]">{row.action}</p>
                      </td>
                      <td className="py-2 pr-3 text-amber-200">{row.owner}</td>
                      <td className="py-2 pr-3 text-[#C4A5FF]">{row.superadmin}</td>
                      <td className="py-2 pr-3">{row.admin}</td>
                      <td className="py-2 text-[var(--lc-text-muted)]">{row.user}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* Modal: Request Permanent Deletion (for Admins & Creators) */}
      {deletionSubmitTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <h2 className="font-bold text-base">Request Permanent Deletion</h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Item: <strong>{deletionSubmitTarget.resourceTitle}</strong> ({deletionSubmitTarget.resourceType}). Only the permanent Owner or an authorized Superadmin can approve and execute permanent deletions.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                const target = deletionSubmitTarget
                setBusy(true)
                try {
                  const res = await submitDeletionRequest({
                    resourceType: target.resourceType,
                    resourceId: target.resourceId,
                    reason: deletionReasonDraft,
                  })
                  if (res.error) {
                    setError(res.error)
                  } else {
                    setDeletionSubmitTarget(null)
                    setDeletionReasonDraft('')
                    const refreshed = await fetchDeletionRequests()
                    setDeletionRequests(refreshed.requests)
                    setDeletion032Ready(refreshed.migration032Ready)
                    showToast('Permanent deletion request submitted for Owner/Superadmin review.')
                  }
                } finally {
                  setBusy(false)
                }
              }}
              className="space-y-3 text-xs"
            >
              <AutoResizeTextarea
                minRows={3}
                required
                minLength={5}
                value={deletionReasonDraft}
                onChange={(e) => setDeletionReasonDraft(e.target.value)}
                placeholder="Explain why permanent deletion is requested (minimum 5 characters)..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletionSubmitTarget(null)}
                  className="rounded-xl border border-[var(--lc-border)] px-4 py-2"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || deletionReasonDraft.trim().length < 5}
                  className="rounded-xl bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 font-semibold disabled:opacity-45"
                >
                  Submit Request
                </button>
              </div>
            </form>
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
              <AutoResizeTextarea
                minRows={3}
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
              <AutoResizeTextarea
                minRows={2}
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
              Original creator attribution (<code>{editSongTarget.created_by || '@ashlon-braganca (Owner)'}</code>) is preserved permanently.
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
              <AutoResizeTextarea
                minRows={2}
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

      {heroCropFile ? (
        <ImageCropperModal
          initialFile={heroCropFile}
          initialAspect="landscape"
          lockAspect
          title="Crop Homepage Hero Background (16:9 Fixed Ratio)"
          maxDimension={1920}
          onCancel={() => setHeroCropFile(null)}
          onApply={async ({ file }) => {
            setHeroCropFile(null)
            setHeroUploading(true)
            try {
              const res = await uploadPlatformHeroImage(file)
              if (res.error) setError(res.error)
              else if (res.url) {
                setHeroDraft((prev) => ({ ...prev, imageUrl: res.url!, source: 'platform_approved' }))
                showToast('Cropped & uploaded hero image to platform-branding bucket.')
              }
            } finally {
              setHeroUploading(false)
            }
          }}
        />
      ) : null}

      {editTemplateTarget && user ? (
        <TemplateEditorModal
          initialTemplate={editTemplateTarget}
          canEditOriginal={
            getTemplatePermissions(editTemplateTarget, {
              userId: user.id,
              ownerUserId: users.find((u) => u.roles.includes('owner'))?.profile.id ?? null,
              isPlatformOwner,
              isSuperAdmin,
              isPlatformAdmin,
              isSuspended: profile?.account_status === 'suspended',
            }).canEditDirect
          }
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
