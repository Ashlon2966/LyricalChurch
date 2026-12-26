import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Activity,
  Church,
  Compass,
  Copy,
  Download,
  Edit3,
  Eye,
  Flag,
  Folder,
  FolderKanban,
  HardDrive,
  Heart,
  LayoutTemplate,
  Link2,
  Loader2,
  MailPlus,
  MessageSquare,
  Plus,
  Presentation,
  Smartphone,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react'
import { CommentsSection } from '../components/community/CommentsSection'
import { EngagementBar } from '../components/community/EngagementBar'
import { ReportContentModal } from '../components/community/ReportContentModal'
import { SongCard } from '../components/songs/SongCard'
import { TemplateEditorModal } from '../components/studio/TemplateEditorModal'
import { TemplatePreviewModal, TemplateThumbnail } from '../components/studio/TemplatePreviewModal'
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
import { SearchAutocomplete, type SearchSuggestionItem } from '../components/ui/SearchAutocomplete'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { getShareOrigin } from '../lib/appOrigin'
import { validateEmailAddress, validateRequiredText } from '../lib/formValidation'
import { createBlankDeck } from '../lib/studioLifecycle'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import {
  filterAndSortTemplates,
  type TemplateScopeFilter,
  type TemplateSortMode,
} from '../lib/templateSorting'
import {
  DEFAULT_PLATFORM_MINISTRIES,
  type PlatformMinistryConfig,
} from '../lib/plannerConfig'
import {
  checkMinistryUsageCount,
  fetchConfiguredMinistries,
  saveConfiguredMinistries,
} from '../services/platformConfigService'
import {
  fetchAdminMinistrySuggestions,
  fetchUserMinistrySuggestions,
  reviewMinistrySuggestion,
  submitMinistrySuggestion,
  type MinistrySuggestionRecord,
} from '../services/ministrySuggestionsStore'
import { DEFAULT_MINISTRIES, slugify, WORSHIP_OCCASIONS } from '../lib/utils'
import {
  acceptCollaborationInvitation,
  createPresentationCollabInvitation,
  endLiveRemoteSession,
  fetchActiveCollaborators,
  parseJoinSessionInput,
  upsertCollaborationPresence,
  type ActiveCollaboratorRow,
  type CollaborationInviteRecord,
  type LiveRemoteSessionRecord,
} from '../services/collaborationService'
import { fetchPublicCreatorsMap, fetchLikeSummaries, fetchVoteSummaries } from '../services/communityStore'
import { estimateCacheUsageMB, listStudioDrafts } from '../services/localCache'
import {
  deleteUserTemplateUnified,
  getFavouriteSongIds,
  getFavouriteTemplateIds,
  getSeedOverrideTargetId,
  isStarterTemplateId,
  listCanonicalSongsUnified,
  listTemplatesUnified,
  saveUserTemplateUnified,
  toggleFavouriteTemplateUnified,
} from '../services/songStore'
import type { CanonicalSongEntry } from '../lib/songCanonical'
import { getTemplatePermissions } from '../lib/templateDuplicates'
import { listDeckProjectsUnified, persistDeck, saveDeckExplicit } from '../services/studioStore'
import type { LikeSummary, Ministry, MinistryType, PublicCreatorProfile, Song, Template, VoteSummary, Workspace } from '../types/database'
import { createDefaultSlide, type PresentationDeck } from '../types/studio'

function scoreSongForOccasion(song: Song, occasion: string, lang: string, favIds: Set<string>): { score: number; reason: string } {
  let score = song.popularity_score * 0.25
  const reasons: string[] = []

  if (occasion !== 'All' && (song.occasion_tags || []).includes(occasion)) {
    score += 45
    reasons.push(`Matches "${occasion}"`)
  }
  if (lang !== 'All' && song.language === lang) {
    score += 20
    reasons.push(song.language)
  }
  if (occasion === 'Adoration' || occasion === 'Prayer Meeting' || occasion === 'Night Prayer') {
    if ((song.tempo_bpm ?? 75) <= 76) {
      score += 18
      reasons.push('Reflective tempo')
    }
  } else if (occasion === 'Youth Retreat' || occasion === 'Praise and Worship' || occasion === 'Youth Gathering') {
    if ((song.tempo_bpm ?? 80) >= 78) {
      score += 18
      reasons.push('Energetic praise tempo')
    }
  }
  if (favIds.has(song.id)) {
    score += 15
    reasons.push('Saved favourite')
  }

  return {
    score,
    reason: reasons.length > 0 ? reasons.join(' • ') : `${song.category_name} • Key ${song.original_key}`,
  }
}

export function DiscoverPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [query, setQuery] = useState(searchParams.get('q') || '')
  const [occasion, setOccasion] = useState(searchParams.get('occasion') || 'Sunday Worship')
  const [recLang, setRecLang] = useState('All')
  const [songs, setSongs] = useState<Song[]>([])
  const [canonicalEntries, setCanonicalEntries] = useState<CanonicalSongEntry[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [favIds, setFavIds] = useState<Set<string>>(new Set())
  const [worshipSet, setWorshipSet] = useState<Song[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    setQuery(searchParams.get('q') || '')
    const occParam = searchParams.get('occasion')
    if (occParam) setOccasion(occParam)
  }, [searchParams])

  useEffect(() => {
    let active = true
    void (async () => {
      setLoading(true)
      setLoadError(null)
      try {
        const [cList, tList, favs] = await Promise.all([
          listCanonicalSongsUnified(user?.id),
          listTemplatesUnified(user?.id),
          getFavouriteSongIds(user?.id),
        ])
        if (!active) return
        setCanonicalEntries(cList)
        setSongs(cList.map((e) => e.canonicalSong))
        setTemplates(tList)
        setFavIds(favs)
      } catch (err) {
        if (active) setLoadError(err instanceof Error ? err.message : 'Unable to load discovery library.')
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [user?.id])

  const recommendations = useMemo(() => {
    return songs
      .map((song) => ({ song, ...scoreSongForOccasion(song, occasion, recLang, favIds) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
  }, [songs, occasion, recLang, favIds])

  const generatePresentationFromSet = async () => {
    const selected = worshipSet.length > 0 ? worshipSet : recommendations.slice(0, 4).map((r) => r.song)
    if (selected.length === 0) return
    const slides = selected.map((s, idx) =>
      createDefaultSlide(
        `${idx + 1}. ${s.title}`,
        s.title,
        `${s.artist_name} • Key ${s.original_key}${s.bible_references ? ` • ${s.bible_references}` : ''}`
      )
    )
    const deck: PresentationDeck = {
      id: crypto.randomUUID(),
      title: `${occasion} — Worship Set`,
      contentCategory: 'worship_lyrics',
      aspectRatio: '16:9',
      width: 1920,
      height: 1080,
      unit: 'px',
      headerFooter: { showFooter: true, eventName: occasion },
      slides,
      updatedAt: new Date().toISOString(),
    }
    await persistDeck(deck, user?.id)
    navigate(`/studio?deck=${deck.id}`)
  }

  const qLower = query.trim().toLowerCase()
  const matchedEntries = canonicalEntries.filter((entry) => {
    if (!qLower) return true
    const s = entry.canonicalSong
    return (
      s.title.toLowerCase().includes(qLower) ||
      s.artist_name.toLowerCase().includes(qLower) ||
      s.category_name.toLowerCase().includes(qLower) ||
      s.bible_references.toLowerCase().includes(qLower) ||
      entry.versions.some(
        (v) =>
          v.musicalKey.toLowerCase() === qLower ||
          (v.tempoBpm && String(v.tempoBpm) === qLower) ||
          v.versionLabel.toLowerCase().includes(qLower)
      )
    )
  })

  const matchedTemplates = templates.filter((t) => {
    if (!qLower) return true
    return t.title.toLowerCase().includes(qLower) || t.description.toLowerCase().includes(qLower)
  })

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Compass className="h-6 w-6 text-[#8B5CF6]" />
          Discover & Smart Worship Sets
        </h1>
        <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
          Rule-based worship set recommendations tailored by occasion, mood, tempo, key, and favourites, plus global search.
        </p>
      </div>

      {/* Global Search with Instant Suggestions */}
      <div className="lc-card p-4 flex flex-col sm:flex-row gap-3">
        <SearchAutocomplete
          className="flex-1"
          ariaLabel="Search worship songs and templates"
          value={query}
          onChange={(next) => {
            setQuery(next)
            setSearchParams((prev) => {
              if (next) prev.set('q', next)
              else prev.delete('q')
              return prev
            })
          }}
          suggestions={[
            ...canonicalEntries.map((entry): SearchSuggestionItem => ({
              id: `song:${entry.canonicalSong.slug || entry.canonicalSong.id}`,
              label: entry.canonicalSong.title,
              sublabel: `${entry.canonicalSong.artist_name} • ${entry.versions.map((v) => v.musicalKey).join(', ')}`,
              badge: 'Song',
              keywords: `${entry.canonicalSong.category_name} ${entry.canonicalSong.bible_references}`,
            })),
            ...templates.map((t): SearchSuggestionItem => ({
              id: `tpl:${t.id}`,
              label: t.title,
              sublabel: t.category || 'Presentation Template',
              badge: 'Template',
              keywords: t.description,
            })),
          ]}
          onSelectSuggestion={(item) => {
            if (item.id.startsWith('song:')) {
              navigate(`/songs/${encodeURIComponent(item.id.slice(5))}`)
            } else if (item.id.startsWith('tpl:')) {
              navigate(`/studio?template=${encodeURIComponent(item.id.slice(4))}`)
            }
          }}
          emptySuggestionText="No songs or templates match your search yet."
          emptyActionLabel="Browse Full Song Library"
          onEmptyAction={(q) => navigate(`/songs?q=${encodeURIComponent(q)}`)}
          placeholder="Global search: songs, artists, templates, scripture..."
        />
        <select
          aria-label="Select occasion"
          value={occasion}
          onChange={(e) => setOccasion(e.target.value)}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2.5 text-xs font-semibold"
        >
          {WORSHIP_OCCASIONS.map((occ) => (
            <option key={occ} value={occ}>
              Occasion: {occ}
            </option>
          ))}
        </select>
        <select
          aria-label="Language preference"
          value={recLang}
          onChange={(e) => setRecLang(e.target.value)}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2.5 text-xs"
        >
          <option value="All">All Languages</option>
          <option value="English">English</option>
          <option value="Hindi">Hindi</option>
        </select>
      </div>

      {/* Smart Worship Sets Recommendation Engine */}
      <section className="lc-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-base flex items-center gap-2">
              <Sparkles className="h-4.5 w-4.5 text-[#C4A5FF]" />
              Recommended Worship Set for “{occasion}”
            </h2>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Transparent metadata scoring (occasion tags, tempo range, language, and saved favourites).
            </p>
          </div>
          <button
            type="button"
            onClick={generatePresentationFromSet}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
          >
            <Presentation className="h-3.5 w-3.5" />
            Generate Set Slides ({worshipSet.length || Math.min(4, recommendations.length)})
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {recommendations.map(({ song, reason }) => {
            const inSet = worshipSet.some((w) => w.id === song.id)
            return (
              <div key={song.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 flex flex-col justify-between gap-2 text-xs">
                <div>
                  <Link to={`/songs/${song.slug || song.id}`} className="font-bold text-sm hover:text-[#C4A5FF]">
                    {song.title}
                  </Link>
                  <p className="text-[var(--lc-text-muted)]">{song.artist_name} • Key {song.original_key}</p>
                  <p className="text-[11px] text-emerald-400 mt-1">{reason}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setWorshipSet((prev) =>
                      inSet ? prev.filter((x) => x.id !== song.id) : [...prev, song]
                    )
                  }
                  className={`rounded-lg py-1.5 font-semibold border ${
                    inSet
                      ? 'bg-[#7041A5] border-[#7041A5] text-white'
                      : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
                  }`}
                >
                  {inSet ? 'Added to Set ✓' : '+ Add to Worship Set'}
                </button>
              </div>
            )
          })}
        </div>
      </section>

      {loading ? (
        <LoadingState label="Searching worship resources..." />
      ) : loadError ? (
        <ErrorState message={loadError} />
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="font-bold text-lg">All Matching Songs ({matchedEntries.length})</h2>
            {matchedEntries.length === 0 ? (
              <EmptyState
                title="No songs found in the library."
                description="Try another keyword, or add this worship song to the library."
                action={
                  <Link
                    to="/songs"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Song in Library
                  </Link>
                }
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {matchedEntries.slice(0, 12).map((entry, i) => (
                  <SongCard
                    key={entry.canonicalSong.id}
                    song={entry.canonicalSong}
                    index={i}
                    versions={entry.versions}
                    canonicalSlug={entry.canonicalSong.slug}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="font-bold text-lg">Templates ({matchedTemplates.length})</h2>
            {matchedTemplates.length === 0 ? (
              <EmptyState
                title="No matching templates found."
                description="Try broadening your keyword or create a custom presentation template."
                action={
                  <Link
                    to="/templates"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 text-[#C4A5FF] hover:bg-[#7041A5]/20 px-4 py-2 text-xs font-semibold"
                  >
                    Browse All Templates
                  </Link>
                }
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {matchedTemplates.map((t) => (
                  <Link key={t.id} to={`/studio?template=${encodeURIComponent(t.id)}`} className="lc-card lc-hover-card p-4 space-y-2">
                    <p className="font-semibold text-sm">{t.title}</p>
                    <p className="text-xs text-[var(--lc-text-muted)] line-clamp-2">{t.description}</p>
                    <span className="inline-block text-[11px] text-[#C4A5FF]">{t.category}</span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

export function WorkspacesPage() {
  const { user } = useAuth()
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [selectedWs, setSelectedWs] = useState<Workspace | null>(null)
  const [folders, setFolders] = useState<Array<{ id: string; name: string }>>([])
  const [ministries, setMinistries] = useState<Ministry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [name, setName] = useState('')
  const [churchName, setChurchName] = useState('')
  const [folderName, setFolderName] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<'view' | 'edit' | 'manage'>('edit')
  const [inviteLink, setInviteLink] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [addingFolder, setAddingFolder] = useState(false)
  const [inviting, setInviting] = useState(false)
  const { showToast } = useToast()
  const [cacheInfo, setCacheInfo] = useState<{ usedMB: number; quotaMB: number } | null>(null)
  const [localDraftCount, setLocalDraftCount] = useState(0)

  const userId = user?.id
  const selectedWorkspaceId = selectedWs?.id

  const loadWorkspaces = useCallback(async () => {
    const est = await estimateCacheUsageMB()
    setCacheInfo(est)
    setLocalDraftCount(userId ? (await listStudioDrafts(userId)).length : 0)

    if (!supabase || !userId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const { data, error: wsErr } = await supabase
        .from('workspaces')
        .select('*')
        .eq('is_archived', false)
        .order('updated_at', { ascending: false })
      if (wsErr) throw wsErr
      const list = (data ?? []) as Workspace[]
      setWorkspaces(list)
      setSelectedWs((prev) => {
        if (list.length === 0) return null
        if (prev && list.some((w) => w.id === prev.id)) return prev
        return list[0]
      })
    } catch (err) {
      setError(getSupabaseErrorMessage(err, 'Failed to load workspaces.'))
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => {
    void loadWorkspaces()
  }, [loadWorkspaces])

  useEffect(() => {
    if (!supabase || !selectedWorkspaceId) return
    void (async () => {
      const [fRes, mRes] = await Promise.all([
        supabase.from('workspace_folders').select('id, name').eq('workspace_id', selectedWorkspaceId).order('sort_order'),
        supabase.from('ministries').select('*').eq('workspace_id', selectedWorkspaceId).order('name'),
      ])
      if (fRes.data) setFolders(fRes.data as Array<{ id: string; name: string }>)
      if (mRes.data) setMinistries(mRes.data as Ministry[])
    })()
  }, [selectedWorkspaceId])

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault()
    if (!supabase || !user || creating) return
    const nameCheck = validateRequiredText(name, 'Workspace name', { minLength: 2, maxLength: 100 })
    if (!nameCheck.ok) {
      const msg = nameCheck.error || 'Workspace name is required.'
      setError(msg)
      showToast(msg, 'error')
      return
    }
    setCreating(true)
    setError(null)
    try {
      const slug = `${slugify(nameCheck.value)}-${Date.now().toString(36)}`
      const { data, error: insErr } = await supabase
        .from('workspaces')
        .insert({
          name: nameCheck.value,
          slug,
          church_name: churchName.trim(),
          owner_id: user.id,
        })
        .select()
        .single()
      if (insErr) throw insErr
      const created = data as Workspace
      // Seed default 8 ministries for the workspace
      await supabase.from('ministries').insert(
        DEFAULT_MINISTRIES.map((m) => ({
          workspace_id: created.id,
          slug: m.type,
          name: m.name,
          ministry_type: m.type as MinistryType,
          description: m.description,
          color: m.color,
          is_default: true,
          created_by: user.id,
        }))
      )
      setWorkspaces((prev) => [created, ...prev])
      setSelectedWs(created)
      setName('')
      setChurchName('')
      showToast(`Workspace "${created.name}" created.`, 'success')
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not create workspace.')
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setCreating(false)
    }
  }

  const handleAddFolder = async (e: FormEvent) => {
    e.preventDefault()
    if (!supabase || !user || !selectedWs || addingFolder) return
    const folderCheck = validateRequiredText(folderName, 'Folder name', { minLength: 1, maxLength: 80 })
    if (!folderCheck.ok) {
      const msg = folderCheck.error || 'Folder name is required.'
      setError(msg)
      showToast(msg, 'error')
      return
    }
    setAddingFolder(true)
    setError(null)
    try {
      const { data, error: folderErr } = await supabase
        .from('workspace_folders')
        .insert({ workspace_id: selectedWs.id, name: folderCheck.value, created_by: user.id })
        .select('id, name')
        .single()
      if (folderErr) throw folderErr
      if (data) setFolders((prev) => [...prev, data as { id: string; name: string }])
      setFolderName('')
      showToast(`Folder "${folderCheck.value}" added.`, 'success')
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not add folder.')
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setAddingFolder(false)
    }
  }

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault()
    if (!supabase || !user || !selectedWs || inviting) return
    const trimmedEmail = inviteEmail.trim()
    if (trimmedEmail) {
      const emailCheck = validateEmailAddress(trimmedEmail)
      if (!emailCheck.ok) {
        const msg = emailCheck.error || 'Please enter a valid invitee email address.'
        setError(msg)
        showToast(msg, 'error')
        return
      }
    }
    setInviting(true)
    setError(null)
    try {
      const { data, error: invErr } = await supabase
        .from('invitations')
        .insert({
          workspace_id: selectedWs.id,
          invited_email: trimmedEmail,
          role: inviteRole,
          invited_by: user.id,
        })
        .select('token')
        .single()
      if (invErr) throw invErr
      if (data?.token) {
        setInviteLink(`${getShareOrigin()}/collaboration?invite=${data.token}`)
        setInviteEmail('')
        showToast(
          trimmedEmail ? `Invitation generated for ${trimmedEmail}.` : 'Shareable invite link created.',
          'success'
        )
      }
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not create invitation.')
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setInviting(false)
    }
  }

  const handleExportBackup = async () => {
    const drafts = user?.id ? await listStudioDrafts(user.id) : []
    const payload = {
      exportedAt: new Date().toISOString(),
      workspaces,
      presentations: drafts.map((d) => d.payload),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `lyricalchurch-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!user) {
    return (
      <EmptyState
        icon={<FolderKanban className="h-6 w-6" />}
        title="Sign in to access Church Workspaces"
        description="Workspaces organize your church's songs, ministries, folders, presentations, and real-time team permissions."
        action={
          <Link to="/auth" className="rounded-xl bg-[#7041A5] text-white px-5 py-2.5 text-xs font-semibold">
            Sign In / Create Account
          </Link>
        }
      />
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Workspaces & Team Hub</h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Manage church workspaces, folders, ministries, team invitations, and zero-budget backups.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportBackup}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-4 py-2 text-xs font-semibold"
        >
          <Download className="h-3.5 w-3.5 text-[#C4A5FF]" />
          Download Backup (.json)
        </button>
      </div>

      {/* Zero-Budget Storage Monitor */}
      <div className="lc-card p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5">
          <HardDrive className="h-4 w-4 text-[#C4A5FF]" />
          <span>
            Local Offline Cache: <strong>{localDraftCount} presentation draft(s)</strong>
            {cacheInfo ? ` • ${cacheInfo.usedMB} MB used` : ''}
          </span>
        </div>
        <span className="text-[11px] text-[var(--lc-text-muted)]">
          Zero-budget optimized • Images auto-compressed before upload
        </span>
      </div>

      {error ? <ErrorState message={error} onRetry={loadWorkspaces} /> : null}

      <form onSubmit={handleCreate} className="lc-card p-5 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
        <div className="space-y-1">
          <label className="text-xs font-medium">Workspace Name *</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Grace Sunday Worship Team"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium">Church / Parish Name</label>
          <input
            value={churchName}
            onChange={(e) => setChurchName(e.target.value)}
            placeholder="e.g. St. Mary's Parish"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2.5 text-xs font-semibold"
        >
          {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Create Workspace
        </button>
      </form>

      {loading ? (
        <LoadingState label="Loading workspaces..." />
      ) : workspaces.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" />}
          title="No workspaces yet"
          description="Create your first church workspace above to automatically provision all 8 default ministries."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-2.5">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                onClick={() => setSelectedWs(ws)}
                className={`lc-card p-4 cursor-pointer transition space-y-1 ${
                  selectedWs?.id === ws.id ? 'border-[#8B5CF6] bg-[#7041A5]/15' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-bold text-sm">{ws.name}</h2>
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation()
                      if (!supabase) return
                      const { error: archErr } = await supabase
                        .from('workspaces')
                        .update({ is_archived: true })
                        .eq('id', ws.id)
                      if (archErr) {
                        const msg = getSupabaseErrorMessage(archErr, 'Could not archive workspace.')
                        setError(msg)
                        showToast(msg, 'error')
                        return
                      }
                      setWorkspaces((prev) => {
                        const remaining = prev.filter((x) => x.id !== ws.id)
                        setSelectedWs((cur) => (cur?.id === ws.id ? (remaining[0] ?? null) : cur))
                        return remaining
                      })
                      showToast(`Workspace "${ws.name}" archived.`, 'info')
                    }}
                    title="Archive workspace"
                    className="p-1 text-red-400 hover:bg-red-500/15 rounded"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {ws.church_name ? <p className="text-xs text-[var(--lc-text-muted)]">{ws.church_name}</p> : null}
              </div>
            ))}
          </div>

          {selectedWs ? (
            <div className="lg:col-span-8 space-y-4">
              {/* Folders & Quick Actions */}
              <div className="lc-card p-5 space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-base">{selectedWs.name} — Folders & Resources</h3>
                  <Link
                    to={`/studio?workspace=${selectedWs.id}`}
                    className="rounded-xl bg-[#7041A5] text-white px-3.5 py-1.5 font-semibold"
                  >
                    New Presentation
                  </Link>
                </div>

                <form onSubmit={handleAddFolder} className="flex flex-col sm:flex-row gap-2">
                  <input
                    required
                    value={folderName}
                    onChange={(e) => setFolderName(e.target.value)}
                    placeholder="Create folder (e.g. Easter 2026, Choir Sheets)..."
                    className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                  <button
                    type="submit"
                    disabled={addingFolder}
                    className="rounded-xl border border-[var(--lc-border)] px-3.5 py-2 font-semibold disabled:opacity-50"
                  >
                    {addingFolder ? 'Adding...' : '+ Folder'}
                  </button>
                </form>

                <div className="flex flex-wrap gap-2">
                  {folders.map((f) => (
                    <span
                      key={f.id}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 font-medium"
                    >
                      <Folder className="h-3.5 w-3.5 text-[#C4A5FF]" />
                      {f.name}
                    </span>
                  ))}
                </div>
              </div>

              {/* Invite Collaborators */}
              <form onSubmit={handleInvite} className="lc-card p-5 space-y-3 text-xs">
                <h3 className="font-bold text-sm flex items-center gap-1.5">
                  <MailPlus className="h-4 w-4 text-[#C4A5FF]" />
                  Invite Team Member to {selectedWs.name}
                </h3>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@church.org (or leave blank for link invite)"
                    className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'view' | 'edit' | 'manage')}
                    className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  >
                    <option value="view">Invite to View</option>
                    <option value="edit">Invite to Edit</option>
                    <option value="manage">Invite to Manage</option>
                  </select>
                  <button
                    type="submit"
                    disabled={inviting}
                    className="rounded-xl bg-[#7041A5] text-white px-4 py-2 font-semibold disabled:opacity-50"
                  >
                    {inviting ? 'Creating...' : 'Create Invite'}
                  </button>
                </div>
                {inviteLink ? (
                  <p className="rounded-xl bg-emerald-500/15 border border-emerald-500/35 p-2.5 text-emerald-300 break-all">
                    Invitation link created: <code className="font-mono">{inviteLink}</code>
                  </p>
                ) : null}
              </form>

              {/* Ministries inside workspace */}
              <div className="lc-card p-5 space-y-3 text-xs">
                <h3 className="font-bold text-sm flex items-center gap-1.5">
                  <Activity className="h-4 w-4 text-[#C4A5FF]" />
                  Ministries in Workspace ({ministries.length})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {ministries.map((m) => (
                    <div key={m.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3">
                      <p className="font-bold text-[#C4A5FF]">{m.name}</p>
                      <p className="text-[11px] text-[var(--lc-text-muted)]">{m.description}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

export function TemplatesPage() {
  const { user, isSuperAdmin, isPlatformAdmin, isPlatformOwner, isSuspended } = useAuth()
  const { showToast } = useToast()
  const canGlobalEditTemplates = isSuperAdmin || isPlatformOwner
  const navigate = useNavigate()
  const [templates, setTemplates] = useState<Template[]>([])
  const [creatorsMap, setCreatorsMap] = useState<Record<string, PublicCreatorProfile>>({})
  const [likeSummaries, setLikeSummaries] = useState<Record<string, LikeSummary>>({})
  const [voteSummaries, setVoteSummaries] = useState<Record<string, VoteSummary>>({})
  const [favIds, setFavIds] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [scopeFilter, setScopeFilter] = useState<TemplateScopeFilter>('all')
  const [sortMode, setSortMode] = useState<TemplateSortMode>('newest')
  const [previewTarget, setPreviewTarget] = useState<Template | null>(null)
  const [editorTarget, setEditorTarget] = useState<{ template: Template | null; open: boolean }>({
    template: null,
    open: false,
  })
  const [reportTarget, setReportTarget] = useState<Template | null>(null)
  const [commentsTarget, setCommentsTarget] = useState<Template | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const tplUserId = user?.id

  const reloadTemplates = useCallback(async () => {
    setLoading(true)
    try {
      const list = await listTemplatesUnified(tplUserId)
      setTemplates(list)
      const tplIds = list.map((t) => t.id)
      const creatorIds = list
        .map((t) => t.creator_id)
        .filter((cid): cid is string => Boolean(cid))
      const [creators, likes, votes, favSet] = await Promise.all([
        creatorIds.length > 0 ? fetchPublicCreatorsMap(creatorIds) : Promise.resolve({}),
        tplIds.length > 0 ? fetchLikeSummaries('template', tplIds) : Promise.resolve({}),
        tplIds.length > 0 ? fetchVoteSummaries('template', tplIds) : Promise.resolve({}),
        tplUserId ? getFavouriteTemplateIds(tplUserId) : Promise.resolve(new Set<string>()),
      ])
      setCreatorsMap(creators)
      setLikeSummaries(likes)
      setVoteSummaries(votes)
      setFavIds(favSet)
    } finally {
      setLoading(false)
    }
  }, [tplUserId])

  useEffect(() => {
    void reloadTemplates()
  }, [reloadTemplates])

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(templates.map((t) => t.category).filter(Boolean)))],
    [templates]
  )

  const filteredTemplates = useMemo(
    () =>
      filterAndSortTemplates(templates, {
        query,
        category: categoryFilter,
        scope: scopeFilter,
        sort: sortMode,
        userId: tplUserId,
      }),
    [templates, query, categoryFilter, scopeFilter, sortMode, tplUserId]
  )

  const toggleFav = async (tplId: string) => {
    if (!user || isSuspended) return
    const nextFav = await toggleFavouriteTemplateUnified(tplId, user.id)
    setFavIds((prev) => {
      const next = new Set(prev)
      if (nextFav) next.add(tplId)
      else next.delete(tplId)
      return next
    })
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <LayoutTemplate className="h-6 w-6 text-[#8B5CF6]" />
            Presentation & Worship Templates
          </h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Use any template as-is, edit your own templates directly, or customize any available template into your own editable version.
          </p>
        </div>

        {user && !isSuspended ? (
          <button
            type="button"
            onClick={() => setEditorTarget({ template: null, open: true })}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2.5 text-xs font-semibold shadow self-start"
          >
            <Plus className="h-4 w-4" />
            Create Custom Template
          </button>
        ) : null}
      </div>

      {/* Filter & Time / Alphabetical Sequence Sort Controls */}
      <div className="lc-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
        <SearchAutocomplete
          className="lg:col-span-2"
          ariaLabel="Search templates"
          value={query}
          onChange={setQuery}
          suggestions={templates.map((t): SearchSuggestionItem => ({
            id: t.id,
            label: t.title,
            sublabel: `${t.category} • ${t.slide_count || (Array.isArray((t.payload as { slides?: unknown[] } | undefined)?.slides) ? (t.payload as { slides: unknown[] }).slides.length : 1)} slides`,
            badge: t.is_featured ? 'Featured' : 'Template',
            keywords: t.description,
          }))}
          onSelectSuggestion={(item) => {
            const matchedTpl = templates.find((t) => t.id === item.id)
            if (matchedTpl) setPreviewTarget(matchedTpl)
          }}
          emptySuggestionText="No matching templates found."
          emptyActionLabel={user && !isSuspended ? 'Create Custom Template' : undefined}
          onEmptyAction={() => setEditorTarget({ template: null, open: true })}
          inputClassName="py-2 text-xs"
          placeholder="Search templates by title or theme..."
        />
        <select
          aria-label="Filter template category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
        >
          {categories.map((c) => (
            <option key={c} value={c}>
              {c === 'All' ? 'All Categories' : c}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter template ownership"
          value={scopeFilter}
          onChange={(e) => setScopeFilter(e.target.value as TemplateScopeFilter)}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
        >
          <option value="all">All Available</option>
          {user ? <option value="mine">My Custom Templates</option> : null}
          <option value="featured">Featured</option>
          <option value="platform">Platform Templates</option>
        </select>
        <select
          aria-label="Sort templates by time or alphabet"
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as TemplateSortMode)}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-semibold"
        >
          <option value="newest">Time: Newest First</option>
          <option value="oldest">Time: Oldest First</option>
          <option value="title_asc">Alphabetical: A → Z</option>
          <option value="title_desc">Alphabetical: Z → A</option>
          <option value="slides_desc">Most Slides</option>
        </select>
      </div>

      {notice ? (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline">
            Dismiss
          </button>
        </div>
      ) : null}

      {loading ? (
        <LoadingState label="Loading templates..." />
      ) : filteredTemplates.length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate className="h-6 w-6" />}
          title="No matching templates found."
          description="Try clearing search or category filters, or create your own reusable worship template."
          action={
            user && !isSuspended ? (
              <button
                type="button"
                onClick={() => setEditorTarget({ template: null, open: true })}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Create Custom Template
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {filteredTemplates.map((tpl) => {
            const isFav = favIds.has(tpl.id)
            const creator = tpl.creator_id ? creatorsMap[tpl.creator_id] : undefined
            const isStarterTpl = isStarterTemplateId(tpl.id)
            const perms = getTemplatePermissions(tpl, {
              userId: user?.id,
              ownerUserId: null,
              isPlatformOwner,
              isSuperAdmin,
              isPlatformAdmin,
              isSuspended,
            })
            const canEditDirect = perms.canEditDirect
            return (
              <div key={tpl.id} className="lc-card lc-hover-card p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2.5">
                  <div className="relative">
                    <TemplateThumbnail template={tpl} />
                    {tpl.is_featured ? (
                      <span className="absolute top-2 left-2 rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-bold text-black shadow">
                        Featured
                      </span>
                    ) : tpl.creator_id && tpl.creator_id === user?.id ? (
                      <span className="absolute top-2 left-2 rounded-full bg-emerald-500/90 px-2 py-0.5 text-[10px] font-bold text-black shadow">
                        My Template
                      </span>
                    ) : null}
                    {user ? (
                      <button
                        type="button"
                        onClick={() => toggleFav(tpl.id)}
                        title={isFav ? 'Remove favourite' : 'Save template'}
                        className={`absolute top-2 right-2 p-1.5 rounded-lg bg-black/60 ${
                          isFav ? 'text-pink-400' : 'text-white/80'
                        }`}
                      >
                        <Heart className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
                      </button>
                    ) : null}
                  </div>
                  <h3 className="font-bold text-sm truncate">{tpl.title}</h3>
                  <div className="flex justify-between text-[11px] text-[#C4A5FF]">
                    <span>{tpl.category}</span>
                    <span>{tpl.slide_count} slides</span>
                  </div>
                  <p className="text-xs text-[var(--lc-text-muted)] line-clamp-2">{tpl.description}</p>
                  <div className="flex items-center justify-between text-[11px] text-[var(--lc-text-muted)] pt-1 border-t border-[var(--lc-border)]/70">
                    {creator?.username ? (
                      <Link
                        to={`/creator/${creator.username}`}
                        className="inline-flex items-center gap-1 text-[#C4A5FF] hover:underline truncate"
                      >
                        <User className="h-3 w-3 shrink-0" />
                        <span className="truncate">{creator.display_name || creator.username}</span>
                      </Link>
                    ) : (
                      <span className="inline-flex items-center gap-1 truncate">
                        <User className="h-3 w-3 shrink-0" />
                        {perms.originKind === 'starter' ? 'Built-in Starter' : 'Platform Template'}
                      </span>
                    )}
                    <div className="flex items-center gap-1 shrink-0">
                      {perms.canDelete ? (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`Delete template "${tpl.title}"?`)) return
                            try {
                              await deleteUserTemplateUnified(tpl.id, user!.id, {
                                isAdmin: isPlatformAdmin,
                                isSuperAdmin,
                                isPlatformOwner,
                              })
                              setTemplates((prev) => prev.filter((item) => item.id !== tpl.id))
                              showToast(`Deleted template "${tpl.title}".`, 'success')
                            } catch (err) {
                              showToast(
                                err instanceof Error ? err.message : 'Could not delete template.',
                                'error'
                              )
                            }
                          }}
                          title="Delete template"
                          aria-label={`Delete ${tpl.title}`}
                          className="p-1.5 rounded hover:bg-red-500/15 text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : perms.originKind === 'mine' && perms.reasonIfLocked ? (
                        <span
                          title={perms.reasonIfLocked}
                          className="text-[10px] text-amber-300/90 px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/25"
                        >
                          Approved
                        </span>
                      ) : null}
                      {user && tpl.creator_id !== user.id && !isSuspended ? (
                        <button
                          type="button"
                          onClick={() => setReportTarget(tpl)}
                          title="Report template"
                          aria-label={`Report ${tpl.title}`}
                          className="p-1.5 rounded hover:bg-red-500/15 hover:text-red-300"
                        >
                          <Flag className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {!isStarterTpl ? (
                    <EngagementBar
                      contentType="template"
                      contentId={tpl.id}
                      compact
                      initialLikeCount={likeSummaries[tpl.id]?.like_count ?? 0}
                      initialLiked={likeSummaries[tpl.id]?.liked_by_me ?? false}
                      initialUpvoteCount={voteSummaries[tpl.id]?.upvote_count ?? 0}
                      initialVote={voteSummaries[tpl.id]?.my_vote ?? 0}
                      onNotify={(msg) => setNotice(msg)}
                    />
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewTarget(tpl)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-2 text-xs font-semibold transition"
                  >
                    <Eye className="h-3.5 w-3.5 text-[#C4A5FF]" />
                    Preview
                  </button>
                  {user && !isSuspended ? (
                    <button
                      type="button"
                      onClick={() => setEditorTarget({ template: tpl, open: true })}
                      title={canEditDirect ? 'Edit template slides & styling' : 'Customize as your own editable template'}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-2.5 py-2 text-xs font-semibold text-[#C4A5FF] transition"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      {canEditDirect ? 'Edit' : 'Customize'}
                    </button>
                  ) : null}
                  <Link
                    to={`/studio?template=${tpl.id}`}
                    className="flex-1 text-center rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white py-2 px-3 text-xs font-semibold transition"
                  >
                    Use Template
                  </Link>
                  <button
                    type="button"
                    onClick={() => setCommentsTarget(tpl)}
                    title="Comments & Replies"
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-2 text-xs font-semibold transition"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-[#C4A5FF]" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {editorTarget.open && user ? (
        <TemplateEditorModal
          initialTemplate={editorTarget.template}
          canEditOriginal={Boolean(
            editorTarget.template &&
              getTemplatePermissions(editorTarget.template, {
                userId: user.id,
                isPlatformOwner,
                isSuperAdmin,
                isPlatformAdmin,
                isSuspended,
              }).canEditDirect
          )}
          isAdminMode={canGlobalEditTemplates}
          onClose={() => setEditorTarget({ template: null, open: false })}
          onSave={async (input, asNewCopy) => {
            const saved = await saveUserTemplateUnified(
              {
                ...input,
                id: asNewCopy ? undefined : input.id,
              },
              user.id,
              { isAdmin: canGlobalEditTemplates }
            )
            const overriddenSeedId = getSeedOverrideTargetId(saved)
            setTemplates((prev) => [
              saved,
              ...prev.filter((item) => item.id !== saved.id && (!overriddenSeedId || item.id !== overriddenSeedId)),
            ])
            setEditorTarget({ template: null, open: false })
            setPreviewTarget(saved)
            showToast(
              asNewCopy
                ? `Saved customizable template "${saved.title}" to your library.`
                : `Updated template "${saved.title}".`,
              'success'
            )
          }}
        />
      ) : null}

      {previewTarget ? (
        <TemplatePreviewModal
          template={previewTarget}
          applyLabel="Use Template"
          canEdit={Boolean(user && !isSuspended)}
          onEdit={(tpl) => {
            setPreviewTarget(null)
            setEditorTarget({ template: tpl, open: true })
          }}
          onCancel={() => setPreviewTarget(null)}
          onApply={(tpl) => {
            setPreviewTarget(null)
            navigate(`/studio?template=${tpl.id}`)
          }}
        />
      ) : null}

      {commentsTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-2xl w-full p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[var(--lc-border)] pb-3">
              <div>
                <h2 className="font-bold text-base">{commentsTarget.title}</h2>
                <p className="text-xs text-[var(--lc-text-muted)]">{commentsTarget.category} Template Discussion</p>
              </div>
              <button type="button" onClick={() => setCommentsTarget(null)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <CommentsSection
              resourceType="template"
              resourceId={commentsTarget.id}
              resourceTitle={commentsTarget.title}
              compact
            />
          </div>
        </div>
      ) : null}

      {reportTarget ? (
        <ReportContentModal
          contentType="template"
          contentId={reportTarget.id}
          contentLabel={reportTarget.title}
          reportedUserId={reportTarget.creator_id}
          onClose={() => setReportTarget(null)}
          onSubmitted={(msg) => setNotice(msg)}
        />
      ) : null}
    </div>
  )
}

export function MinistriesPage() {
  const { user, isSuperAdmin, isPlatformAdmin, isSuspended } = useAuth()
  const { showToast } = useToast()
  const [ministries, setMinistries] = useState<PlatformMinistryConfig[]>(DEFAULT_PLATFORM_MINISTRIES)
  const [workspaceMinistries, setWorkspaceMinistries] = useState<Ministry[]>([])
  const [mySuggestions, setMySuggestions] = useState<MinistrySuggestionRecord[]>([])
  const [adminSuggestions, setAdminSuggestions] = useState<MinistrySuggestionRecord[]>([])
  const [minSearch, setMinSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newColor, setNewColor] = useState('#8B5CF6')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState({ name: '', description: '', color: '#7041A5' })
  const [focusedMinistryId, setFocusedMinistryId] = useState<string | null>(null)

  // Suggestion modal state for ordinary users (and admins proposing reviewable changes)
  const [suggestModalOpen, setSuggestModalOpen] = useState(false)
  const [suggestType, setSuggestType] = useState<'new' | 'edit'>('new')
  const [suggestTargetId, setSuggestTargetId] = useState<string | null>(null)
  const [suggestTargetName, setSuggestTargetName] = useState('')
  const [suggestName, setSuggestName] = useState('')
  const [suggestDesc, setSuggestDesc] = useState('')
  const [suggestColor, setSuggestColor] = useState('#8B5CF6')
  const [suggestReason, setSuggestReason] = useState('')
  const [submittingSug, setSubmittingSug] = useState(false)
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})

  const loadSuggestions = useCallback(async () => {
    if (!user?.id) {
      setMySuggestions([])
      setAdminSuggestions([])
      return
    }
    const own = await fetchUserMinistrySuggestions(user.id)
    setMySuggestions(own)
    if (isPlatformAdmin) {
      const adm = await fetchAdminMinistrySuggestions()
      setAdminSuggestions(adm.suggestions)
    }
  }, [user?.id, isPlatformAdmin])

  useEffect(() => {
    let active = true
    const load = async () => {
      setLoading(true)
      const list = await fetchConfiguredMinistries()
      if (!active) return
      setMinistries(list)
      if (supabase && user?.id) {
        const { data } = await supabase.from('ministries').select('*').order('name')
        if (active && Array.isArray(data)) {
          setWorkspaceMinistries(data as Ministry[])
        }
      }
      await loadSuggestions()
      if (active) setLoading(false)
    }
    void load()
    const onUpdated = () => {
      void fetchConfiguredMinistries().then((list) => {
        if (active) setMinistries(list)
      })
      void loadSuggestions()
    }
    window.addEventListener('lc-ministries-updated', onUpdated)
    return () => {
      active = false
      window.removeEventListener('lc-ministries-updated', onUpdated)
    }
  }, [user?.id, loadSuggestions])

  const persistList = async (next: PlatformMinistryConfig[], successMsg: string) => {
    setSaving(true)
    const res = await saveConfiguredMinistries(next, user?.id)
    setMinistries(res.ministries)
    setSaving(false)
    if (res.error) {
      showToast(res.error, 'error')
    } else {
      showToast(successMsg, 'success')
    }
  }

  const handleAddMinistry = (e: FormEvent) => {
    e.preventDefault()
    if (!isSuperAdmin || saving) return
    const nameCheck = validateRequiredText(newName, 'Ministry name', { minLength: 2, maxLength: 80 })
    if (!nameCheck.ok) {
      showToast(nameCheck.error || 'Ministry name cannot be empty.', 'error')
      return
    }
    const added: PlatformMinistryConfig = {
      id: `min-${Date.now().toString(36)}`,
      slug: slugify(nameCheck.value) || `ministry-${Date.now()}`,
      name: nameCheck.value,
      ministryType: 'custom',
      description: newDesc.trim() || 'Church ministry workspace & team.',
      color: /^#[0-9a-fA-F]{6}$/.test(newColor) ? newColor : '#8B5CF6',
      isActive: true,
      order: ministries.length + 1,
    }
    setNewName('')
    setNewDesc('')
    setFocusedMinistryId(added.id)
    void persistList([...ministries, added], `Ministry "${added.name}" added and synced.`)
  }

  const handleRemoveMinistry = async (min: PlatformMinistryConfig) => {
    if (!isSuperAdmin || saving) return
    const refs = await checkMinistryUsageCount(min, user?.id)
    if (refs > 0) {
      await persistList(
        ministries.map((m) => (m.id === min.id ? { ...m, isActive: false } : m)),
        `"${min.name}" is referenced (${refs} record(s)); archived safely instead of deleting historical data.`
      )
      return
    }
    await persistList(
      ministries.filter((m) => m.id !== min.id),
      `Removed unused ministry "${min.name}".`
    )
  }

  const openSuggestNew = (prefillName = '') => {
    setSuggestType('new')
    setSuggestTargetId(null)
    setSuggestTargetName('')
    setSuggestName(prefillName)
    setSuggestDesc('')
    setSuggestColor('#8B5CF6')
    setSuggestReason('')
    setSuggestModalOpen(true)
  }

  const openSuggestEdit = (m: PlatformMinistryConfig) => {
    setSuggestType('edit')
    setSuggestTargetId(m.id)
    setSuggestTargetName(m.name)
    setSuggestName(m.name)
    setSuggestDesc(m.description)
    setSuggestColor(m.color || '#8B5CF6')
    setSuggestReason('')
    setSuggestModalOpen(true)
  }

  const handleSubmitSuggestion = async (e: FormEvent) => {
    e.preventDefault()
    if (!user?.id || submittingSug) return
    setSubmittingSug(true)
    try {
      const res = await submitMinistrySuggestion({
        userId: user.id,
        suggestionType: suggestType,
        targetMinistryId: suggestTargetId,
        targetMinistryName: suggestTargetName,
        proposedName: suggestName,
        proposedDescription: suggestDesc,
        proposedColor: suggestColor,
        reason: suggestReason,
      })
      if (res.error) {
        showToast(res.error, 'error')
      } else {
        setSuggestModalOpen(false)
        showToast('Ministry suggestion submitted for authorized review.', 'success')
        await loadSuggestions()
      }
    } finally {
      setSubmittingSug(false)
    }
  }

  const visibleMinistries = useMemo(() => {
    const q = minSearch.trim().toLowerCase()
    return ministries.filter((m) => {
      if (!showArchived && !m.isActive) return false
      if (focusedMinistryId && q === '' && m.id === focusedMinistryId) return true
      if (!q) return true
      return (
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.ministryType.toLowerCase().includes(q)
      )
    })
  }, [ministries, showArchived, minSearch, focusedMinistryId])

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Church className="h-6 w-6 text-[#8B5CF6]" />
            Church Ministries
          </h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Ministry directories synchronized across Creator Profiles, Worship Service Plans, and Workspaces.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {user && !isSuspended ? (
            <button
              type="button"
              onClick={() => openSuggestNew('')}
              className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/20 hover:bg-[#7041A5]/35 text-[#E2D2FF] px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              Suggest New Ministry
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="rounded-xl border border-[var(--lc-border)] px-3 py-1.5 text-xs font-semibold hover:border-[#8B5CF6]"
          >
            {showArchived ? 'Hide Archived' : `Show Archived (${ministries.filter((m) => !m.isActive).length})`}
          </button>
        </div>
      </div>

      {/* Live Search & Instant Ministry Suggestions */}
      <div className="lc-card p-3.5">
        <SearchAutocomplete
          ariaLabel="Search ministries"
          value={minSearch}
          onChange={(val) => {
            setMinSearch(val)
            setFocusedMinistryId(null)
          }}
          suggestions={ministries
            .filter((m) => showArchived || m.isActive)
            .map((m): SearchSuggestionItem => ({
              id: m.id,
              label: m.name,
              sublabel: m.description,
              badge: m.isActive ? 'Ministry' : 'Archived',
              keywords: m.ministryType,
            }))}
          onSelectSuggestion={(item) => {
            setMinSearch(item.label)
            setFocusedMinistryId(item.id)
          }}
          emptySuggestionText="We couldn't find a matching ministry."
          emptyActionLabel={user && !isSuspended ? 'Suggest This Ministry' : undefined}
          onEmptyAction={(q) => openSuggestNew(q)}
          placeholder="Search ministries by name or focus..."
        />
      </div>

      {isSuperAdmin ? (
        <form onSubmit={handleAddMinistry} className="lc-card p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs">
          <div className="sm:col-span-4 space-y-1">
            <label className="font-semibold">Ministry Name *</label>
            <input
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Choir / Outreach / Hospitality"
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-5 space-y-1">
            <label className="font-semibold">Description</label>
            <input
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Ministry focus & responsibilities..."
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-1 space-y-1">
            <label className="font-semibold">Color</label>
            <input
              type="color"
              value={newColor}
              onChange={(e) => setNewColor(e.target.value)}
              className="h-9 w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] p-1 cursor-pointer"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="sm:col-span-2 rounded-xl bg-[#7041A5] text-white py-2.5 font-semibold disabled:opacity-50"
          >
            + Add Ministry
          </button>
        </form>
      ) : null}

      {loading ? (
        <LoadingState label="Loading ministries..." />
      ) : visibleMinistries.length === 0 ? (
        <EmptyState
          icon={<Church className="h-6 w-6" />}
          title="We couldn't find a matching ministry."
          description="Try another keyword, or propose a new ministry for review by authorized administrators."
          action={
            user && !isSuspended ? (
              <button
                type="button"
                onClick={() => openSuggestNew(minSearch.trim())}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Suggest &ldquo;{minSearch.trim() || 'New Ministry'}&rdquo;
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {visibleMinistries.map((m) => {
            const isEditing = editingId === m.id
            const isHighlighted = focusedMinistryId === m.id
            return (
              <div
                key={m.id}
                className={`lc-card p-5 space-y-3 ${!m.isActive ? 'opacity-70 border-amber-500/35' : ''} ${isHighlighted ? 'ring-2 ring-[#8B5CF6]' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className="h-10 w-10 rounded-xl flex items-center justify-center text-white font-bold shrink-0"
                    style={{ backgroundColor: m.color }}
                  >
                    {m.name[0]}
                  </div>
                  {!m.isActive ? (
                    <span className="rounded-full bg-amber-500/20 text-amber-200 px-2 py-0.5 text-[10px] font-semibold">
                      Archived
                    </span>
                  ) : null}
                </div>

                {isEditing && isSuperAdmin ? (
                  <div className="space-y-2 text-xs">
                    <input
                      value={editDraft.name}
                      onChange={(e) => setEditDraft((d) => ({ ...d, name: e.target.value }))}
                      className="w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5 font-semibold"
                    />
                    <AutoResizeTextarea
                      minRows={2}
                      value={editDraft.description}
                      onChange={(e) => setEditDraft((d) => ({ ...d, description: e.target.value }))}
                      className="w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
                    />
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setEditingId(null)
                          void persistList(
                            ministries.map((x) =>
                              x.id === m.id
                                ? { ...x, name: editDraft.name.trim() || x.name, description: editDraft.description.trim(), color: editDraft.color }
                                : x
                            ),
                            `Updated "${editDraft.name || m.name}".`
                          )
                        }}
                        className="rounded-lg bg-[#7041A5] text-white px-2.5 py-1 font-semibold"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <h2 className="font-bold text-base">{m.name}</h2>
                    <p className="text-xs text-[var(--lc-text-muted)] leading-relaxed">{m.description}</p>
                    {isSuperAdmin ? (
                      <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--lc-border)] text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(m.id)
                            setEditDraft({ name: m.name, description: m.description, color: m.color })
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2 py-1 hover:border-[#8B5CF6]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() =>
                            void persistList(
                              ministries.map((x) => (x.id === m.id ? { ...x, isActive: !x.isActive } : x)),
                              m.isActive ? `Archived "${m.name}". Historical references preserved.` : `Reactivated "${m.name}".`
                            )
                          }
                          className="rounded-lg border border-amber-500/35 text-amber-200 px-2 py-1 hover:bg-amber-500/15"
                        >
                          {m.isActive ? 'Archive' : 'Reactivate'}
                        </button>
                        {!m.isDefault ? (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleRemoveMinistry(m)}
                            className="rounded-lg border border-red-500/35 text-red-300 px-2 py-1 hover:bg-red-500/15"
                          >
                            Remove
                          </button>
                        ) : null}
                      </div>
                    ) : user && !isSuspended ? (
                      <div className="pt-2 border-t border-[var(--lc-border)]">
                        <button
                          type="button"
                          onClick={() => openSuggestEdit(m)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1 text-[11px] font-medium text-[#C4A5FF]"
                        >
                          <Edit3 className="h-3 w-3" /> Suggest Change
                        </button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Ordinary User Submitted Ministry Suggestions Status */}
      {user && mySuggestions.length > 0 ? (
        <div className="lc-card p-5 space-y-3 text-xs">
          <h2 className="font-bold text-sm">My Submitted Ministry Suggestions ({mySuggestions.length})</h2>
          <div className="space-y-2">
            {mySuggestions.map((ms) => (
              <div key={ms.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="font-semibold text-sm">
                    {ms.suggestion_type === 'new' ? 'New:' : `Edit (${ms.target_ministry_name || 'Existing'}):`} {ms.proposed_name}
                  </p>
                  <p className="text-[11px] text-[var(--lc-text-muted)]">Reason: {ms.reason}</p>
                  {ms.review_note ? (
                    <p className="text-[11px] text-[#C4A5FF]">Reviewer note: {ms.review_note}</p>
                  ) : null}
                </div>
                <div className="flex flex-col sm:items-end gap-1 shrink-0">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                      ms.status === 'approved'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : ms.status === 'rejected'
                          ? 'bg-red-500/20 text-red-300'
                          : 'bg-amber-500/20 text-amber-200'
                    }`}
                  >
                    {ms.status}
                  </span>
                  <span className="text-[10px] text-[var(--lc-text-muted)]">
                    {new Date(ms.created_at).toLocaleDateString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Authorized Higher-Ups Review Panel */}
      {isPlatformAdmin && adminSuggestions.filter((s) => s.status === 'pending').length > 0 ? (
        <div className="lc-card p-5 space-y-3 text-xs border-[#8B5CF6]/40">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-sm text-[#C4A5FF]">
              Pending Ministry Suggestions for Review ({adminSuggestions.filter((s) => s.status === 'pending').length})
            </h2>
            <Link to="/admin" className="text-[11px] text-[#C4A5FF] hover:underline">
              Full Admin Console →
            </Link>
          </div>
          <div className="space-y-2.5">
            {adminSuggestions
              .filter((s) => s.status === 'pending')
              .map((ms) => (
                <div key={ms.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm">
                        {ms.suggestion_type === 'new' ? 'New Ministry:' : `Update ${ms.target_ministry_name}:`} {ms.proposed_name}
                      </p>
                      <p className="text-[11px] text-[var(--lc-text-muted)]">
                        Submitted by {ms.submitter_name || ms.submitted_by}{' '}
                        {ms.submitter_username ? `@${ms.submitter_username}` : ''} •{' '}
                        {new Date(ms.created_at).toLocaleString()}
                      </p>
                    </div>
                  </div>
                  <p className="text-[var(--lc-text-muted)]">Reason: {ms.reason}</p>
                  {ms.proposed_description ? (
                    <p className="text-[var(--lc-text-muted)]">Description: {ms.proposed_description}</p>
                  ) : null}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      value={reviewNotes[ms.id] || ''}
                      onChange={(e) => setReviewNotes((p) => ({ ...p, [ms.id]: e.target.value }))}
                      placeholder="Review note (optional)..."
                      className="flex-1 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2.5 py-1.5"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void reviewMinistrySuggestion(ms.id, 'approved', reviewNotes[ms.id] || '', true).then((r) => {
                          if (r.error) showToast(r.error, 'error')
                          else {
                            showToast(`Approved & applied "${ms.proposed_name}".`, 'success')
                            void fetchConfiguredMinistries().then(setMinistries)
                            void loadSuggestions()
                          }
                        })
                      }
                      className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 font-semibold"
                    >
                      Approve &amp; Apply
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void reviewMinistrySuggestion(ms.id, 'rejected', reviewNotes[ms.id] || '', false).then((r) => {
                          if (r.error) showToast(r.error, 'error')
                          else {
                            showToast(`Rejected suggestion "${ms.proposed_name}".`, 'info')
                            void loadSuggestions()
                          }
                        })
                      }
                      className="rounded-lg border border-red-500/40 text-red-300 px-3 py-1.5 font-semibold"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>
      ) : null}

      {/* Ministry Suggestion Modal */}
      {suggestModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-lg w-full p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">
                {suggestType === 'new' ? 'Suggest a New Ministry' : `Suggest Update: ${suggestTargetName}`}
              </h2>
              <button
                type="button"
                aria-label="Close ministry suggestion dialog"
                onClick={() => setSuggestModalOpen(false)}
                className="p-1 rounded-lg hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[var(--lc-text-muted)]">
              Changes go through authorized administrator review so existing church records and team links stay safe.
            </p>
            <form onSubmit={handleSubmitSuggestion} className="space-y-3">
              <div className="space-y-1">
                <label className="font-semibold">Proposed Ministry Name *</label>
                <input
                  required
                  value={suggestName}
                  onChange={(e) => setSuggestName(e.target.value)}
                  placeholder="e.g. Hospitality & Ushering"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Proposed Description</label>
                <AutoResizeTextarea
                  minRows={2}
                  value={suggestDesc}
                  onChange={(e) => setSuggestDesc(e.target.value)}
                  placeholder="Describe ministry purpose and responsibilities..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Why is this change needed? *</label>
                <AutoResizeTextarea
                  required
                  minRows={2}
                  value={suggestReason}
                  onChange={(e) => setSuggestReason(e.target.value)}
                  placeholder="Explain why this ministry should be added or updated..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSuggestModalOpen(false)}
                  className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingSug}
                  className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-50"
                >
                  {submittingSug ? 'Submitting...' : 'Submit Suggestion'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {workspaceMinistries.length > 0 ? (
        <div className="lc-card p-5 space-y-3">
          <h2 className="font-bold text-sm">Your Workspace Ministries ({workspaceMinistries.length})</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {workspaceMinistries.map((wm) => (
              <div key={wm.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3">
                <p className="font-semibold">{wm.name}</p>
                <p className="text-[11px] text-[var(--lc-text-muted)]">{wm.description || wm.ministry_type}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export function CollaborationPage() {
  const { user, profile } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const inviteToken = searchParams.get('invite')
  const inviteDeckId = searchParams.get('deck')

  const [invitations, setInvitations] = useState<CollaborationInviteRecord[]>([])
  const [activeSessions, setActiveSessions] = useState<ActiveCollaboratorRow[]>([])
  const [liveRemotes, setLiveRemotes] = useState<LiveRemoteSessionRecord[]>([])
  const [decks, setDecks] = useState<PresentationDeck[]>([])
  const [loadingHub, setLoadingHub] = useState(true)
  const [inviteStatus, setInviteStatus] = useState<string | null>(null)

  // Dedicated Session Creator State
  const [sessionMode, setSessionMode] = useState<'existing' | 'new'>('new')
  const [selectedDeckId, setSelectedDeckId] = useState('')
  const [newSessionTitle, setNewSessionTitle] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<'edit' | 'view'>('edit')
  const [creatingSession, setCreatingSession] = useState(false)
  const [createdSessionInfo, setCreatedSessionInfo] = useState<{
    deckId: string
    studioUrl: string
    inviteUrl?: string
  } | null>(null)

  // Join Session / Remote Code State
  const [joinInput, setJoinInput] = useState('')
  const [joining, setJoining] = useState(false)

  const collabUserId = user?.id

  const loadHub = useCallback(async () => {
    if (!collabUserId) {
      setLoadingHub(false)
      return
    }
    setLoadingHub(true)
    try {
      const [projectsRes, activeCollabs] = await Promise.all([
        listDeckProjectsUnified(collabUserId),
        fetchActiveCollaborators(),
      ])
      const loadedDecks = projectsRes.map((item) => item.deck)
      setDecks(loadedDecks)
      if (loadedDecks.length > 0) {
        setSelectedDeckId((cur) => cur || loadedDecks[0].id)
      }
      setActiveSessions(activeCollabs)

      if (supabase) {
        const [{ data: invRows }, { data: remoteRows }] = await Promise.all([
          supabase.from('invitations').select('*').order('created_at', { ascending: false }).limit(25),
          supabase
            .from('live_presentation_sessions')
            .select('*')
            .eq('is_active', true)
            .order('updated_at', { ascending: false })
            .limit(10),
        ])
        if (invRows) setInvitations(invRows as CollaborationInviteRecord[])
        if (remoteRows) setLiveRemotes(remoteRows as LiveRemoteSessionRecord[])
      }
    } finally {
      setLoadingHub(false)
    }
  }, [collabUserId])

  useEffect(() => {
    if (!collabUserId) return
    void (async () => {
      if (inviteToken) {
        const acc = await acceptCollaborationInvitation({ token: inviteToken, userId: collabUserId })
        if (acc.ok) {
          setInviteStatus('Invitation accepted! You now have collaborative access.')
          showToast('Collaboration invitation accepted!', 'success')
          const targetDeck = acc.presentationId || inviteDeckId
          if (targetDeck) {
            navigate(`/studio/${targetDeck}`, { replace: true })
            return
          }
        } else if (acc.error) {
          setInviteStatus(acc.error)
        }
      }
      await loadHub()
    })()
  }, [collabUserId, inviteToken, inviteDeckId, loadHub, navigate, showToast])

  const handleCreateSession = async (e: FormEvent) => {
    e.preventDefault()
    if (!collabUserId || creatingSession) return
    setCreatingSession(true)
    try {
      let targetDeck: PresentationDeck | null = null
      if (sessionMode === 'new') {
        const cleanTitle = newSessionTitle.trim() || `${profile?.display_name || 'Team'} Live Session`
        const blank = createBlankDeck({ title: cleanTitle })
        blank.createdBy = collabUserId
        const res = await saveDeckExplicit(blank, collabUserId)
        if (!res.ok || !res.savedDeck) {
          showToast(res.error || 'Could not create session presentation.', 'error')
          return
        }
        targetDeck = res.savedDeck
        setDecks((prev) => [targetDeck!, ...prev])
        setNewSessionTitle('')
      } else {
        targetDeck = decks.find((d) => d.id === selectedDeckId) ?? null
        if (!targetDeck) {
          showToast('Select a presentation or switch to Create New Session.', 'error')
          return
        }
        if (!targetDeck.remoteUpdatedAt) {
          const synced = await saveDeckExplicit(targetDeck, collabUserId)
          if (synced.savedDeck) targetDeck = synced.savedDeck
        }
      }

      await upsertCollaborationPresence({
        resourceType: 'presentation',
        resourceId: targetDeck.id,
        userId: collabUserId,
        cursorColor: '#8B5CF6',
      })

      let inviteUrl: string | undefined
      if (inviteEmail.trim()) {
        const invRes = await createPresentationCollabInvitation({
          presentationId: targetDeck.id,
          invitedBy: collabUserId,
          invitedEmail: inviteEmail,
          role: inviteRole,
          workspaceId: targetDeck.workspaceId ?? null,
        })
        if (!invRes.ok) {
          showToast(invRes.error || 'Session created, but teammate email invite failed.', 'warning')
        } else {
          inviteUrl = invRes.inviteUrl
          setInviteEmail('')
        }
      }

      const studioUrl = `${getShareOrigin()}/studio/${targetDeck.id}`
      setCreatedSessionInfo({ deckId: targetDeck.id, studioUrl, inviteUrl })
      await navigator.clipboard?.writeText(inviteUrl || studioUrl)
      showToast('Dedicated collaboration session is live and link copied!', 'success')
      await loadHub()
    } finally {
      setCreatingSession(false)
    }
  }

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!collabUserId || joining) return
    const parsed = parseJoinSessionInput(joinInput)
    if (parsed.kind === 'empty') {
      showToast('Paste a 6-character remote code, session invite link/token, or Studio deck link.', 'error')
      return
    }
    if (parsed.kind === 'remote_code') {
      navigate(`/remote/${encodeURIComponent(parsed.value)}${parsed.deckIdHint ? `?deck=${parsed.deckIdHint}` : ''}`)
      return
    }
    if (parsed.kind === 'deck_id') {
      navigate(`/studio/${parsed.value}`)
      return
    }

    setJoining(true)
    const acc = await acceptCollaborationInvitation({ token: parsed.value, userId: collabUserId })
    setJoining(false)
    if (!acc.ok) {
      showToast(acc.error || 'Could not join invitation.', 'error')
      return
    }
    showToast('Joined collaborative presentation session!', 'success')
    const targetDeck = acc.presentationId || parsed.deckIdHint
    if (targetDeck) navigate(`/studio/${targetDeck}`)
    else await loadHub()
  }

  const handleRevokeInvite = async (id: string) => {
    if (!supabase) return
    const { error } = await supabase.from('invitations').update({ status: 'revoked' }).eq('id', id)
    if (error) {
      showToast(getSupabaseErrorMessage(error, 'Could not revoke invitation.'), 'error')
      return
    }
    setInvitations((prev) => prev.map((item) => (item.id === id ? { ...item, status: 'revoked' } : item)))
    showToast('Invitation revoked.', 'success')
  }

  if (!user) {
    return (
      <EmptyState
        icon={<Users className="h-6 w-6" />}
        title="Sign in to collaborate in real time"
        description="Authenticated teammates can create dedicated sessions, co-edit presentations simultaneously, or pair mobile remotes."
        action={
          <Link to="/auth" className="rounded-xl bg-[#7041A5] text-white px-5 py-2.5 text-xs font-semibold">
            Sign In to Collaborate
          </Link>
        }
      />
    )
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Users className="h-6 w-6 text-[#8B5CF6]" />
            Real-Time Team Collaboration & Remote
          </h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Start a dedicated co-editing session, invite teammates by email, join a shared session link, or connect mobile remote control.
          </p>
        </div>
        <Link
          to="/remote"
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/50 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-3.5 py-2 text-xs font-semibold text-[#C4A5FF]"
        >
          <Smartphone className="h-4 w-4" />
          Open Mobile Remote (/remote)
        </Link>
      </div>

      {inviteStatus ? (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/15 p-4 text-xs text-emerald-300">
          {inviteStatus}
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Create Dedicated Collaboration Session */}
        <form onSubmit={handleCreateSession} className="lc-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-base">Start Dedicated Session</h2>
            <div className="inline-flex rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSessionMode('new')}
                className={`rounded-lg px-2.5 py-1 font-semibold ${sessionMode === 'new' ? 'bg-[#7041A5] text-white' : ''}`}
              >
                New Deck
              </button>
              <button
                type="button"
                onClick={() => setSessionMode('existing')}
                className={`rounded-lg px-2.5 py-1 font-semibold ${sessionMode === 'existing' ? 'bg-[#7041A5] text-white' : ''}`}
              >
                Existing Deck
              </button>
            </div>
          </div>

          {sessionMode === 'new' ? (
            <div className="space-y-1 text-xs">
              <label className="font-medium">Session Presentation Title</label>
              <input
                type="text"
                value={newSessionTitle}
                onChange={(e) => setNewSessionTitle(e.target.value)}
                placeholder="e.g. Sunday Morning Live Rehearsal"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
            </div>
          ) : (
            <div className="space-y-1 text-xs">
              <label className="font-medium">Choose Presentation</label>
              <select
                aria-label="Select presentation for collaboration"
                value={selectedDeckId}
                onChange={(e) => setSelectedDeckId(e.target.value)}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              >
                {decks.length === 0 ? (
                  <option value="">No saved presentations yet</option>
                ) : (
                  decks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.slides.length} slides)
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          <div className="space-y-1.5 text-xs">
            <label className="font-medium">Invite Teammate Email (recommended for instant edit access)</label>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@church.org (optional)"
                className="sm:col-span-3 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
              <select
                aria-label="Teammate permission"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'edit' | 'view')}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              >
                <option value="edit">Can Edit</option>
                <option value="view">View Only</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={creatingSession}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2.5 text-xs font-semibold shadow"
          >
            {creatingSession ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Create Session & Copy Link
          </button>

          {createdSessionInfo ? (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs space-y-2">
              <p className="font-semibold text-emerald-300">Session Active!</p>
              <p className="font-mono text-[11px] break-all text-emerald-100">
                {createdSessionInfo.inviteUrl || createdSessionInfo.studioUrl}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => navigate(`/studio/${createdSessionInfo.deckId}`)}
                  className="rounded-lg bg-[#7041A5] text-white px-3 py-1 font-semibold"
                >
                  Enter Session Studio
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(createdSessionInfo.inviteUrl || createdSessionInfo.studioUrl)
                    showToast('Session link copied.', 'success')
                  }}
                  className="rounded-lg border border-emerald-400/40 px-3 py-1 font-semibold text-emerald-200 inline-flex items-center gap-1"
                >
                  <Copy className="h-3 w-3" /> Copy
                </button>
              </div>
            </div>
          ) : null}
        </form>

        {/* Join Session or Mobile Remote Pairing */}
        <div className="space-y-5">
          <form onSubmit={handleJoinSubmit} className="lc-card p-5 space-y-3">
            <h2 className="font-bold text-base flex items-center gap-2">
              <Link2 className="h-4 w-4 text-[#C4A5FF]" />
              Join Session or Enter Remote Code
            </h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Paste a 6-character Mobile Remote code (e.g. <span className="font-mono text-[#C4A5FF]">A7F9C2</span>), a Collaboration Invite link/token, or a Presentation Studio URL.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value)}
                placeholder="Remote code, invite URL, or session token..."
                className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={joining}
                className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
              >
                {joining ? 'Joining...' : 'Join / Connect'}
              </button>
            </div>
          </form>

          {/* Active Live Collaboration & Remote Rooms */}
          <div className="lc-card p-5 space-y-3">
            <h2 className="font-bold text-base">Active Live Rooms & Remote Sessions</h2>
            {loadingHub ? (
              <p className="text-xs text-[var(--lc-text-muted)]">Checking active sessions...</p>
            ) : (
              <>
                {liveRemotes.length > 0 ? (
                  <div className="space-y-2 text-xs">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#C4A5FF]">Active Mobile Remotes</p>
                    {liveRemotes.map((rm) => (
                      <div key={rm.id} className="rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/10 p-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-sm text-[#C4A5FF]">{rm.remote_code}</span>
                          <span className="ml-2 text-[11px] text-[var(--lc-text-muted)]">Slide #{(rm.current_slide_index || 0) + 1}</span>
                        </div>
                        <div className="flex gap-1.5">
                          <Link
                            to={`/remote/${rm.remote_code}`}
                            className="rounded-lg bg-[#7041A5] text-white px-2.5 py-1 font-semibold"
                          >
                            Open Remote
                          </Link>
                          <Link
                            to={`/studio/${rm.presentation_id}`}
                            className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold"
                          >
                            Open Studio
                          </Link>
                          {collabUserId && rm.host_user_id === collabUserId ? (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await endLiveRemoteSession({
                                  presentationId: rm.presentation_id,
                                  hostUserId: collabUserId,
                                  code: rm.remote_code,
                                })
                                if (!res.ok) {
                                  showToast(res.error || 'Could not end active remote session.', 'error')
                                  return
                                }
                                setLiveRemotes((prev) => prev.filter((item) => item.id !== rm.id))
                                showToast(`Ended remote session ${rm.remote_code}.`, 'info')
                              }}
                              className="rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/15 px-2.5 py-1 font-semibold"
                            >
                              End Session
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}

                {activeSessions.length > 0 ? (
                  <div className="space-y-2 text-xs pt-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">Active Teammates in Studio</p>
                    {activeSessions.map((row) => (
                      <div key={row.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: row.cursor_color }} />
                          <span className="font-semibold truncate">
                            {row.profile?.display_name || row.profile?.username || 'Worship Teammate'}
                          </span>
                        </div>
                        {row.resource_type === 'presentation' ? (
                          <Link
                            to={`/studio/${row.resource_id}`}
                            className="rounded-lg border border-[#8B5CF6]/45 px-2.5 py-1 text-[11px] font-semibold text-[#C4A5FF] shrink-0"
                          >
                            Join Deck
                          </Link>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {liveRemotes.length === 0 && activeSessions.length === 0 ? (
                  <p className="text-xs text-[var(--lc-text-muted)]">
                    No active remote or studio sessions right now. Start a session on the left to co-edit live.
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Sent & Received Invitations */}
      <div className="lc-card p-5 space-y-3">
        <h2 className="font-bold text-base">Active & Sent Invitations ({invitations.length})</h2>
        {invitations.length === 0 ? (
          <p className="text-xs text-[var(--lc-text-muted)]">
            No invitations yet. Invite a teammate above, inside any Workspace, or inside Presentation Studio.
          </p>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
            {invitations.map((inv) => {
              const targetDeckId = inv.presentation_id
              return (
                <div key={inv.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="font-semibold">{inv.invited_email || 'Shareable Link Invite'}</p>
                    <p className="text-[11px] text-[#C4A5FF]">
                      Role: {inv.role} • Status: {inv.status}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {inv.status === 'pending' && inv.invited_by !== collabUserId ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const acc = await acceptCollaborationInvitation({ token: inv.token, userId: collabUserId! })
                          if (acc.ok) {
                            showToast('Invitation accepted!', 'success')
                            if (acc.presentationId) navigate(`/studio/${acc.presentationId}`)
                            else await loadHub()
                          } else {
                            showToast(acc.error || 'Could not accept invite.', 'error')
                          }
                        }}
                        className="rounded-lg bg-[#7041A5] text-white px-3 py-1 font-semibold"
                      >
                        Accept & Join
                      </button>
                    ) : null}
                    {inv.status === 'accepted' && targetDeckId ? (
                      <Link
                        to={`/studio/${targetDeckId}`}
                        className="rounded-lg bg-[#7041A5] text-white px-3 py-1 font-semibold"
                      >
                        Open Deck
                      </Link>
                    ) : null}
                    {inv.status === 'pending' && inv.invited_by === collabUserId ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            const url = `${getShareOrigin()}/collaboration?invite=${encodeURIComponent(inv.token)}${
                              targetDeckId ? `&deck=${targetDeckId}` : ''
                            }`
                            await navigator.clipboard?.writeText(url)
                            showToast('Invite link copied.', 'success')
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold"
                        >
                          Copy Link
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRevokeInvite(inv.id)}
                          className="rounded-lg border border-red-500/40 text-red-300 px-2.5 py-1 font-semibold"
                        >
                          Revoke
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
