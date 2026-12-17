import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Activity,
  Church,
  Compass,
  Download,
  Eye,
  Flag,
  Folder,
  FolderKanban,
  HardDrive,
  Heart,
  LayoutTemplate,
  Loader2,
  MailPlus,
  MessageSquare,
  Plus,
  Presentation,
  Search,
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
import { TemplatePreviewModal, TemplateThumbnail } from '../components/studio/TemplatePreviewModal'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { getShareOrigin } from '../lib/appOrigin'
import { validateEmailAddress, validateRequiredText } from '../lib/formValidation'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import { DEFAULT_MINISTRIES, slugify, WORSHIP_OCCASIONS } from '../lib/utils'
import { fetchPublicCreatorsMap, fetchLikeSummaries, fetchVoteSummaries } from '../services/communityStore'
import { estimateCacheUsageMB, listStudioDrafts } from '../services/localCache'
import { getFavouriteSongIds, listSongsUnified, listTemplatesUnified } from '../services/songStore'
import { persistDeck } from '../services/studioStore'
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
  const [templates, setTemplates] = useState<Template[]>([])
  const [favIds, setFavIds] = useState<Set<string>>(new Set())
  const [worshipSet, setWorshipSet] = useState<Song[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setQuery(searchParams.get('q') || '')
    const occParam = searchParams.get('occasion')
    if (occParam) setOccasion(occParam)
  }, [searchParams])

  useEffect(() => {
    void (async () => {
      try {
        const [sList, tList, favs] = await Promise.all([
          listSongsUnified(user?.id),
          listTemplatesUnified(),
          getFavouriteSongIds(user?.id),
        ])
        setSongs(sList)
        setTemplates(tList)
        setFavIds(favs)
      } finally {
        setLoading(false)
      }
    })()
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
  const matchedSongs = songs.filter((s) => {
    if (!qLower) return true
    return (
      s.title.toLowerCase().includes(qLower) ||
      s.artist_name.toLowerCase().includes(qLower) ||
      s.category_name.toLowerCase().includes(qLower) ||
      s.bible_references.toLowerCase().includes(qLower)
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

      {/* Global Search */}
      <div className="lc-card p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--lc-text-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSearchParams((prev) => {
                if (e.target.value) prev.set('q', e.target.value)
                else prev.delete('q')
                return prev
              })
            }}
            placeholder="Global search: songs, artists, templates, scripture..."
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-10 pr-4 py-2.5 text-sm"
          />
        </div>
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
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="font-bold text-lg">All Matching Songs ({matchedSongs.length})</h2>
            {matchedSongs.length === 0 ? (
              <EmptyState title="No matching songs" description="Try another keyword." />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {matchedSongs.slice(0, 12).map((s, i) => (
                  <SongCard key={s.id} song={s} index={i} />
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="font-bold text-lg">Templates ({matchedTemplates.length})</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {matchedTemplates.map((t) => (
                <Link key={t.id} to="/templates" className="lc-card p-4 space-y-2 hover:border-[#8B5CF6]">
                  <p className="font-semibold text-sm">{t.title}</p>
                  <p className="text-xs text-[var(--lc-text-muted)] line-clamp-2">{t.description}</p>
                  <span className="inline-block text-[11px] text-[#C4A5FF]">{t.category}</span>
                </Link>
              ))}
            </div>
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
                      await supabase.from('workspaces').update({ is_archived: true }).eq('id', ws.id)
                      setWorkspaces((prev) => prev.filter((x) => x.id !== ws.id))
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
  const { user, isSuspended } = useAuth()
  const navigate = useNavigate()
  const [templates, setTemplates] = useState<Template[]>([])
  const [creatorsMap, setCreatorsMap] = useState<Record<string, PublicCreatorProfile>>({})
  const [likeSummaries, setLikeSummaries] = useState<Record<string, LikeSummary>>({})
  const [voteSummaries, setVoteSummaries] = useState<Record<string, VoteSummary>>({})
  const [favIds, setFavIds] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [previewTarget, setPreviewTarget] = useState<Template | null>(null)
  const [reportTarget, setReportTarget] = useState<Template | null>(null)
  const [commentsTarget, setCommentsTarget] = useState<Template | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const tplUserId = user?.id

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const list = await listTemplatesUnified()
        if (!active) return
        setTemplates(list)
        const tplIds = list.map((t) => t.id)
        const creatorIds = list
          .map((t) => t.creator_id)
          .filter((cid): cid is string => Boolean(cid))
        const [creators, likes, votes, favRes] = await Promise.all([
          creatorIds.length > 0 ? fetchPublicCreatorsMap(creatorIds) : Promise.resolve({}),
          tplIds.length > 0 ? fetchLikeSummaries('template', tplIds) : Promise.resolve({}),
          tplIds.length > 0 ? fetchVoteSummaries('template', tplIds) : Promise.resolve({}),
          supabase && tplUserId
            ? supabase.from('template_favourites').select('template_id').eq('user_id', tplUserId)
            : Promise.resolve({ data: null }),
        ])
        if (!active) return
        setCreatorsMap(creators)
        setLikeSummaries(likes)
        setVoteSummaries(votes)
        if (favRes && 'data' in favRes && favRes.data) {
          setFavIds(new Set(favRes.data.map((f) => f.template_id as string)))
        }
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [tplUserId])

  const toggleFav = async (tplId: string) => {
    if (!supabase || !user || isSuspended) return
    const exists = favIds.has(tplId)
    if (exists) {
      await supabase.from('template_favourites').delete().eq('user_id', user.id).eq('template_id', tplId)
      setFavIds((prev) => {
        const next = new Set(prev)
        next.delete(tplId)
        return next
      })
    } else {
      await supabase.from('template_favourites').insert({ user_id: user.id, template_id: tplId })
      setFavIds((prev) => new Set(prev).add(tplId))
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <LayoutTemplate className="h-6 w-6 text-[#8B5CF6]" />
          Presentation & Worship Templates
        </h1>
        <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
          Selecting “Use Template” creates a completely independent editable copy in your account — never altering the original.
        </p>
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
      ) : templates.length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate className="h-6 w-6" />}
          title="No templates available yet"
          description="Apply supabase/ALL_MIGRATIONS.sql to load starter templates."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {templates.map((tpl) => {
            const isFav = favIds.has(tpl.id)
            const creator = tpl.creator_id ? creatorsMap[tpl.creator_id] : undefined
            return (
              <div key={tpl.id} className="lc-card p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2.5">
                  <div className="relative">
                    <TemplateThumbnail template={tpl} />
                    {tpl.is_featured ? (
                      <span className="absolute top-2 left-2 rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-bold text-black shadow">
                        Featured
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
                        Platform Template
                      </span>
                    )}
                    {user && tpl.creator_id !== user.id && !isSuspended ? (
                      <button
                        type="button"
                        onClick={() => setReportTarget(tpl)}
                        title="Report template"
                        className="p-1 rounded hover:bg-red-500/15 hover:text-red-300"
                      >
                        <Flag className="h-3 w-3" />
                      </button>
                    ) : null}
                  </div>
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
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewTarget(tpl)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold transition"
                  >
                    <Eye className="h-3.5 w-3.5 text-[#C4A5FF]" />
                    Preview
                  </button>
                  <Link
                    to={`/studio?template=${tpl.id}`}
                    className="flex-1 text-center rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white py-2 text-xs font-semibold transition"
                  >
                    Use Template
                  </Link>
                  <button
                    type="button"
                    onClick={() => setCommentsTarget(tpl)}
                    title="Comments & Replies"
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold transition"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-[#C4A5FF]" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {previewTarget ? (
        <TemplatePreviewModal
          template={previewTarget}
          applyLabel="Use Template"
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
  const { showToast } = useToast()
  const [customMinistries, setCustomMinistries] = useState<Array<{ name: string; description: string; color: string }>>([])
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')

  const handleAddCustom = (e: FormEvent) => {
    e.preventDefault()
    const nameCheck = validateRequiredText(newName, 'Ministry name', { minLength: 2, maxLength: 80 })
    if (!nameCheck.ok) {
      showToast(nameCheck.error || 'Ministry name cannot be empty.', 'error')
      return
    }
    setCustomMinistries((prev) => [
      { name: nameCheck.value, description: newDesc.trim() || 'Custom church ministry section.', color: '#8B5CF6' },
      ...prev,
    ])
    showToast(`Ministry "${nameCheck.value}" added locally.`, 'success')
    setNewName('')
    setNewDesc('')
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Church className="h-6 w-6 text-[#8B5CF6]" />
          Church Ministries
        </h1>
        <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
          Dedicated ministry workspaces for Song, Dance, Media, Music, Youth, Prayer & Adoration, Liturgy, Events, plus your own custom ministries.
        </p>
      </div>

      <form onSubmit={handleAddCustom} className="lc-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
        <input
          required
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Custom Ministry Name (e.g. Choir / Outreach)"
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
        />
        <input
          value={newDesc}
          onChange={(e) => setNewDesc(e.target.value)}
          placeholder="Description & ministry focus..."
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-xl bg-[#7041A5] text-white py-2.5 font-semibold">
          + Add Custom Ministry
        </button>
      </form>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[...customMinistries, ...DEFAULT_MINISTRIES].map((m, idx) => (
          <div key={`${m.name}-${idx}`} className="lc-card p-5 space-y-3">
            <div
              className="h-10 w-10 rounded-xl flex items-center justify-center text-white font-bold"
              style={{ backgroundColor: m.color }}
            >
              {m.name[0]}
            </div>
            <h2 className="font-bold text-base">{m.name}</h2>
            <p className="text-xs text-[var(--lc-text-muted)] leading-relaxed">{m.description}</p>
            <Link to="/workspaces" className="inline-block text-xs font-semibold text-[#C4A5FF] hover:underline">
              Manage in Workspace →
            </Link>
          </div>
        ))}
      </div>
    </div>
  )
}

export function CollaborationPage() {
  const { user } = useAuth()
  const [searchParams] = useSearchParams()
  const inviteToken = searchParams.get('invite')
  const [invitations, setInvitations] = useState<Array<{ id: string; invited_email: string; role: string; status: string; workspace_id: string | null }>>([])
  const [inviteStatus, setInviteStatus] = useState<string | null>(null)

  const collabUserId = user?.id

  useEffect(() => {
    if (!supabase || !collabUserId) return
    void (async () => {
      if (inviteToken) {
        const { data: inv } = await supabase
          .from('invitations')
          .select('*')
          .eq('token', inviteToken)
          .eq('status', 'pending')
          .maybeSingle()
        if (inv) {
          await supabase
            .from('invitations')
            .update({ status: 'accepted', accepted_by: collabUserId })
            .eq('id', inv.id)
          if (inv.workspace_id) {
            await supabase.from('workspace_members').upsert({
              workspace_id: inv.workspace_id,
              user_id: collabUserId,
              role: inv.role === 'manage' ? 'admin' : inv.role === 'edit' ? 'editor' : 'viewer',
            })
          }
          setInviteStatus('Invitation accepted! You now have collaborative access.')
        }
      }
      const { data } = await supabase.from('invitations').select('*').order('created_at', { ascending: false }).limit(20)
      if (data) setInvitations(data as typeof invitations)
    })()
  }, [collabUserId, inviteToken])

  if (!user) {
    return (
      <EmptyState
        icon={<Users className="h-6 w-6" />}
        title="Sign in to collaborate in real time"
        description="Authenticated teammates can co-edit presentations simultaneously with live named cursors, presence indicators, and workspace invitations."
        action={
          <Link to="/auth" className="rounded-xl bg-[#7041A5] text-white px-5 py-2.5 text-xs font-semibold">
            Sign In to Collaborate
          </Link>
        }
      />
    )
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Users className="h-6 w-6 text-[#8B5CF6]" />
          Real-Time Team Collaboration
        </h1>
        <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
          Manage invitations, join shared workspaces, and launch live multi-user Presentation Studio sessions.
        </p>
      </div>

      {inviteStatus ? (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/15 p-4 text-xs text-emerald-300">
          {inviteStatus}
        </div>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="lc-card p-5 space-y-3">
          <h2 className="font-bold text-base">Live Presentation Co-Editing</h2>
          <p className="text-xs text-[var(--lc-text-muted)]">
            Open any presentation in Presentation Studio with teammates to see live colored named cursors, instant slide
            synchronization, and online presence indicators via Supabase Realtime.
          </p>
          <Link to="/studio" className="inline-block rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold">
            Open Presentation Studio
          </Link>
        </div>

        <div className="lc-card p-5 space-y-3">
          <h2 className="font-bold text-base">Active & Sent Invitations ({invitations.length})</h2>
          {invitations.length === 0 ? (
            <p className="text-xs text-[var(--lc-text-muted)]">
              No invitations yet. Open any Workspace to invite teammates by email or shareable link.
            </p>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto text-xs">
              {invitations.map((inv) => (
                <div key={inv.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 flex justify-between">
                  <span>{inv.invited_email || 'Shareable Link Invite'}</span>
                  <span className="text-[#C4A5FF] font-semibold">
                    {inv.role} • {inv.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
