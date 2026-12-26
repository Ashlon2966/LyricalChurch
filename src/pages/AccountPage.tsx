import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Camera,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  Music2,
  Plus,
  Presentation,
  Save,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserCircle2,
} from 'lucide-react'
import { BibleProgressSection } from '../components/bible/BibleProgressSection'
import { ImageCropperModal } from '../components/media/ImageCropperModal'
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import {
  loadBibleSharePreference,
  loadOwnBibleProfileSummary,
  saveBibleSharePreference,
  type BibleProfileSummary,
} from '../lib/bibleProgress'
import { validateEmailChangeInputs, validatePasswordPair } from '../lib/formValidation'
import { DEFAULT_PLATFORM_MINISTRIES, type PlatformMinistryConfig } from '../lib/plannerConfig'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import { suggestUsernameCandidates, validateUsernameFormat } from '../lib/username'
import { fetchConfiguredMinistries } from '../services/platformConfigService'
import { getBibleLocalKV, setBibleLocalKV } from '../services/localCache'
import {
  checkUsernameAvailability,
  fetchCreatorPublicContent,
  fetchOwnCreatorContacts,
  INTERNATIONAL_PHONE_CODES,
  saveOwnCreatorContacts,
  type CreatorPublicContent,
  type CreatorShowcaseIds,
} from '../services/communityStore'
import type { CreatorContacts } from '../types/database'

type AccountSection = 'profile' | 'showcase' | 'contacts' | 'security'

const ACCOUNT_SECTIONS: Array<{ id: AccountSection; label: string }> = [
  { id: 'profile', label: 'Profile & Visibility' },
  { id: 'showcase', label: 'Top 9 Showcase' },
  { id: 'contacts', label: 'Creator Contacts' },
  { id: 'security', label: 'Account Security' },
]

export function AccountPage() {
  const {
    user,
    profile,
    roles,
    isPlatformModerator,
    isSuspended,
    loading,
    signOut,
    updateProfile,
    updatePassword,
    requestEmailChange,
  } = useAuth()
  const { showToast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawSection = searchParams.get('section')
  const activeSection: AccountSection =
    rawSection === 'security' || rawSection === 'contacts' || rawSection === 'showcase'
      ? rawSection
      : 'profile'

  const [fullName, setFullName] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [countryRegion, setCountryRegion] = useState('')
  const [churchName, setChurchName] = useState('')
  const [roleTitle, setRoleTitle] = useState('')
  const [bio, setBio] = useState('')
  const [ministryInterests, setMinistryInterests] = useState<string[]>([])
  const [configuredMinistries, setConfiguredMinistries] = useState<PlatformMinistryConfig[]>(DEFAULT_PLATFORM_MINISTRIES)
  const [isPublic, setIsPublic] = useState(true)
  const [shareBibleProgress, setShareBibleProgress] = useState(false)
  const [bibleSummary, setBibleSummary] = useState<BibleProfileSummary | null>(null)
  const [ownPublicContent, setOwnPublicContent] = useState<CreatorPublicContent>({
    songs: [],
    templates: [],
    quotes: [],
    presentations: [],
  })
  const [showcaseSongIds, setShowcaseSongIds] = useState<string[]>([])
  const [showcasePresIds, setShowcasePresIds] = useState<string[]>([])
  const [savingShowcase, setSavingShowcase] = useState(false)

  const [contacts, setContacts] = useState<CreatorContacts>({
    phone_country_code: '+1',
    phone_number: '',
    show_phone: false,
    contact_email: '',
    show_email: false,
    linkedin_url: '',
    show_linkedin: false,
    website_url: '',
    show_website: false,
    instagram_url: '',
    show_instagram: false,
    youtube_url: '',
    show_youtube: false,
    other_links: [],
    show_other_links: false,
  })
  const [contactsLoaded, setContactsLoaded] = useState(false)
  const [savingContacts, setSavingContacts] = useState(false)

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordSaving, setPasswordSaving] = useState(false)

  const [newEmail, setNewEmail] = useState('')
  const [confirmNewEmail, setConfirmNewEmail] = useState('')
  const [emailCurrentPassword, setEmailCurrentPassword] = useState('')
  const [emailSaving, setEmailSaving] = useState(false)
  const [pendingEmailChangeTo, setPendingEmailChangeTo] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const [usernameStatus, setUsernameStatus] = useState<{
    checking: boolean
    available?: boolean
    message?: string
    suggestions?: string[]
  }>({ checking: false })
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [avatarCropFile, setAvatarCropFile] = useState<File | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    if (!rawSection) return
    const target = document.getElementById(activeSection)
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [activeSection, rawSection])

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || '')
      setDisplayName(profile.display_name || '')
      setUsername(profile.username || '')
      setCountryRegion(profile.country_region || '')
      setChurchName(profile.church_name || '')
      setRoleTitle(profile.role_title || '')
      setBio(profile.bio || '')
      setMinistryInterests(Array.isArray(profile.ministry_interests) ? profile.ministry_interests : [])
      setIsPublic(profile.is_public)
      if (typeof profile.share_bible_progress === 'boolean') {
        setShareBibleProgress(profile.share_bible_progress)
      }
    }
  }, [profile])

  useEffect(() => {
    if (!user?.id) return
    let active = true
    void (async () => {
      const [loaded, sum, pref, mins, pubContent, localSc] = await Promise.all([
        fetchOwnCreatorContacts(user.id),
        loadOwnBibleProfileSummary(user.id),
        loadBibleSharePreference(user.id),
        fetchConfiguredMinistries(),
        fetchCreatorPublicContent(user.id),
        getBibleLocalKV<CreatorShowcaseIds>(`showcase:${user.id}`),
      ])
      if (active) {
        setContacts(loaded)
        setContactsLoaded(true)
        setBibleSummary(sum)
        setConfiguredMinistries(mins)
        setOwnPublicContent(pubContent)
        setShowcaseSongIds(
          Array.isArray(profile?.showcase_song_ids) && profile.showcase_song_ids.length > 0
            ? profile.showcase_song_ids.slice(0, 9)
            : (localSc?.showcase_song_ids ?? []).slice(0, 9)
        )
        setShowcasePresIds(
          Array.isArray(profile?.showcase_presentation_ids) && profile.showcase_presentation_ids.length > 0
            ? profile.showcase_presentation_ids.slice(0, 9)
            : (localSc?.showcase_presentation_ids ?? []).slice(0, 9)
        )
        if (profile?.share_bible_progress === undefined) {
          setShareBibleProgress(pref)
        }
      }
    })()
    const onMinistriesUpdated = () => {
      void fetchConfiguredMinistries().then((mins) => {
        if (active) setConfiguredMinistries(mins)
      })
    }
    window.addEventListener('lc-ministries-updated', onMinistriesUpdated)
    return () => {
      active = false
      window.removeEventListener('lc-ministries-updated', onMinistriesUpdated)
    }
  }, [user?.id])

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-[#8B5CF6]" />
      </div>
    )
  }

  if (!user) {
    return (
      <div className="max-w-lg mx-auto lc-card p-8 text-center space-y-4 my-8">
        <UserCircle2 className="h-12 w-12 mx-auto text-[#C4A5FF]" />
        <h1 className="text-xl font-bold">Sign in to manage your LyricalChurch account</h1>
        <p className="text-sm text-[var(--lc-text-muted)]">
          Save favourite worship songs, customize your ministry profile, create workspaces, and collaborate in real time.
        </p>
        <div className="flex justify-center gap-3 pt-2">
          <Link
            to="/auth"
            className="rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-5 py-2.5 text-sm font-semibold"
          >
            Sign In
          </Link>
          <Link
            to="/auth?mode=signup"
            className="rounded-xl border border-[var(--lc-border)] px-5 py-2.5 text-sm font-semibold"
          >
            Create Account
          </Link>
        </div>
      </div>
    )
  }

  const toggleMinistryInterest = (name: string) => {
    setMinistryInterests((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
    )
  }

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    if (isSuspended) {
      const msg = 'Suspended accounts cannot modify profile settings.'
      setFeedback({ type: 'err', text: msg })
      showToast(msg, 'error')
      return
    }
    const userCheck = validateUsernameFormat(username)
    if (!userCheck.ok) {
      const msg = userCheck.error || 'Please choose a valid username.'
      setFeedback({ type: 'err', text: msg })
      showToast(msg, 'error')
      return
    }
    const cleanUsername = userCheck.normalized
    if (cleanUsername) {
      const avail = await checkUsernameAvailability(cleanUsername, user.id)
      if (!avail.available) {
        setUsernameStatus({
          checking: false,
          available: false,
          message: avail.reason,
          suggestions: avail.suggestions,
        })
        const msg = avail.reason || 'That username is already taken.'
        setFeedback({ type: 'err', text: msg })
        showToast(msg, 'error')
        return
      }
    }

    setSaving(true)
    setFeedback(null)
    await saveBibleSharePreference(user.id, shareBibleProgress)
    const res = await updateProfile({
      full_name: fullName.trim(),
      display_name: displayName.trim(),
      username: cleanUsername || null,
      country_region: countryRegion.trim(),
      church_name: churchName.trim(),
      role_title: roleTitle.trim(),
      bio: bio.trim(),
      ministry_interests: ministryInterests,
      is_public: isPublic,
      share_bible_progress: shareBibleProgress,
    })
    setSaving(false)
    if (res.error) {
      setFeedback({ type: 'err', text: res.error })
      showToast(res.error, 'error')
    } else if (res.warning) {
      setFeedback({ type: 'ok', text: res.warning })
      showToast(res.warning, 'info')
    } else {
      const msg = 'Profile and privacy settings saved.'
      setFeedback({ type: 'ok', text: msg })
      showToast(msg, 'success')
    }
  }

  const handleSaveContacts = async (e: FormEvent) => {
    e.preventDefault()
    if (savingContacts) return
    if (isSuspended) {
      const msg = 'Suspended accounts cannot modify contact details.'
      setFeedback({ type: 'err', text: msg })
      showToast(msg, 'error')
      return
    }
    setSavingContacts(true)
    setFeedback(null)
    const res = await saveOwnCreatorContacts(user.id, contacts)
    setSavingContacts(false)
    if (res.error) {
      setFeedback({ type: 'err', text: res.error })
      showToast(res.error, 'error')
    } else {
      const msg = 'Creator contact preferences updated.'
      setFeedback({ type: 'ok', text: msg })
      showToast(msg, 'success')
    }
  }

  const handleAvatarUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !supabase || uploadingAvatar) return
    if (isSuspended) {
      const msg = 'Suspended accounts cannot upload or modify profile images.'
      setFeedback({ type: 'err', text: msg })
      showToast(msg, 'error')
      return
    }
    if (!file.type.startsWith('image/')) {
      const msg = 'Please select a valid image file (PNG, JPG, WEBP, GIF).'
      setFeedback({ type: 'err', text: msg })
      showToast(msg, 'error')
      return
    }
    setAvatarCropFile(file)
  }

  const handleUploadCroppedAvatar = async (croppedFile: File) => {
    setAvatarCropFile(null)
    if (!supabase || uploadingAvatar) return
    if (croppedFile.size > 5 * 1024 * 1024) {
      const msg = 'Profile image must be 5 MB or smaller.'
      setFeedback({ type: 'err', text: msg })
      showToast(msg, 'error')
      return
    }
    setUploadingAvatar(true)
    setFeedback(null)
    try {
      const ext = croppedFile.name.split('.').pop() || 'webp'
      const path = `${user.id}/avatar-${Date.now()}.${ext}`
      const { error: uploadErr } = await supabase.storage
        .from('avatars')
        .upload(path, croppedFile, { upsert: true })
      if (uploadErr) throw uploadErr
      void supabase.rpc('record_storage_audit_event', {
        p_bucket_id: 'avatars',
        p_object_path: path,
        p_operation: 'upload',
      }).then(() => {}, () => {})

      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path)
      const res = await updateProfile({ avatar_url: pub.publicUrl })
      if (res.error) throw new Error(res.error)
      const msg = 'Cropped profile picture updated.'
      setFeedback({ type: 'ok', text: msg })
      showToast(msg, 'success')
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Avatar upload failed.')
      setFeedback({ type: 'err', text: msg })
      showToast(msg, 'error')
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handleEmailChange = async (e: FormEvent) => {
    e.preventDefault()
    if (emailSaving) return
    const check = validateEmailChangeInputs(user.email, newEmail, confirmNewEmail)
    if (!check.ok) {
      const msg = check.error || 'Please check your email inputs.'
      setFeedback({ type: 'err', text: msg })
      showToast(msg, 'error')
      return
    }
    setEmailSaving(true)
    setFeedback(null)
    const res = await requestEmailChange(check.value, emailCurrentPassword)
    setEmailSaving(false)
    if (res.error) {
      setFeedback({ type: 'err', text: res.error })
      showToast(res.error, 'error')
      return
    }
    setPendingEmailChangeTo(check.value)
    setNewEmail('')
    setConfirmNewEmail('')
    setEmailCurrentPassword('')
    const msg = `Confirmation email sent to ${check.value}. Your login email updates once confirmed.`
    setFeedback({ type: 'ok', text: msg })
    showToast(msg, 'info')
  }

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault()
    if (passwordSaving) return
    const pwCheck = validatePasswordPair(newPassword, confirmPassword, 6)
    if (!pwCheck.ok) {
      const msg = pwCheck.error || 'Invalid password.'
      setFeedback({ type: 'err', text: msg })
      showToast(msg, 'error')
      return
    }
    setPasswordSaving(true)
    setFeedback(null)
    const res = await updatePassword(newPassword)
    setPasswordSaving(false)
    if (res.error) {
      setFeedback({ type: 'err', text: res.error })
      showToast(res.error, 'error')
    } else {
      setNewPassword('')
      setConfirmPassword('')
      const msg = 'Password updated successfully.'
      setFeedback({ type: 'ok', text: msg })
      showToast(msg, 'success')
    }
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">My Account</h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Manage your ministry profile, opt-in creator contacts, and authentication security.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <Link
            to="/settings"
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-4 py-2 text-xs font-semibold transition"
          >
            <Settings className="h-4 w-4 text-[#C4A5FF]" />
            App Settings
          </Link>
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 px-4 py-2 text-xs font-semibold text-red-300 transition"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Section Navigation */}
      <nav aria-label="Account sections" className="flex flex-wrap gap-2">
        {ACCOUNT_SECTIONS.map((sec) => {
          const active = activeSection === sec.id
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => {
                setSearchParams({ section: sec.id })
                const el = document.getElementById(sec.id)
                if (el && typeof el.scrollIntoView === 'function') {
                  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
              }}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold border transition ${
                active
                  ? 'bg-[#7041A5] border-[#7041A5] text-white'
                  : 'border-[var(--lc-border)] bg-[var(--lc-surface)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6] hover:text-[var(--lc-text)]'
              }`}
            >
              {sec.label}
            </button>
          )
        })}
      </nav>

      {isSuspended ? (
        <div className="rounded-2xl border border-red-500/40 bg-red-500/10 p-4 flex items-start gap-3 text-xs text-red-200">
          <AlertTriangle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold text-sm text-white">Your account is currently suspended</p>
            <p>
              {profile?.suspended_reason ||
                'Interactive uploads, song edits, suggestions, votes, and workspace writes are temporarily restricted by a platform administrator. Your existing data remains preserved.'}
            </p>
          </div>
        </div>
      ) : null}

      {feedback ? (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : 'border-red-500/35 bg-red-500/10 text-red-300'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Profile Card */}
        <div className="lc-card p-6 space-y-4">
          <div className="flex flex-col items-center text-center gap-3">
            <div className="relative">
              {profile?.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt={displayName || user.email || 'Avatar'}
                  className="h-24 w-24 rounded-full object-cover border-2 border-[#8B5CF6]"
                />
              ) : (
                <div className="h-24 w-24 rounded-full bg-gradient-to-br from-[#7041A5] to-[#8B5CF6] text-white text-2xl font-bold flex items-center justify-center">
                  {(displayName || user.email || 'U')[0].toUpperCase()}
                </div>
              )}
              {!isSuspended ? (
                <label
                  className="absolute bottom-0 right-0 h-8 w-8 rounded-full bg-[#7041A5] hover:bg-[#8B5CF6] text-white flex items-center justify-center cursor-pointer shadow-lg"
                  title="Upload profile picture"
                >
                  {uploadingAvatar ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingAvatar || isSuspended}
                    onChange={handleAvatarUpload}
                    className="hidden"
                  />
                </label>
              ) : null}
            </div>
            <div>
              <h2 className="font-bold text-base">{displayName || fullName || 'Worship Member'}</h2>
              <p className="text-xs text-[var(--lc-text-muted)]">{user.email}</p>
              {churchName ? <p className="text-xs text-[#C4A5FF] mt-1">{churchName}</p> : null}
              <div className="flex flex-wrap justify-center gap-1.5 mt-2">
                {roles.map((r) => (
                  <span
                    key={r}
                    className="rounded-full bg-[#7041A5]/25 border border-[#8B5CF6]/40 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#C4A5FF]"
                  >
                    {r.replace('_', ' ')}
                  </span>
                ))}
              </div>
            </div>
            <div className="w-full space-y-2 pt-2">
              {profile?.is_public && (profile?.username || username) ? (
                <Link
                  to={`/creator/${profile?.username || username}`}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 py-2 text-xs font-semibold text-[#C4A5FF] transition"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  View Public Creator Profile
                </Link>
              ) : null}
              {isPlatformModerator && !isSuspended ? (
                <Link
                  to="/admin"
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2 text-xs font-semibold transition"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Open Admin Console
                </Link>
              ) : null}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--lc-border)] space-y-1.5 text-[11px] text-[var(--lc-text-muted)]">
            <p className="font-semibold text-[var(--lc-text)]">Account Privacy</p>
            <p>
              Your authentication email is kept private and is never published automatically on your creator profile.
            </p>
          </div>
        </div>

        {/* Organized Account Sections */}
        <div className="lg:col-span-2 space-y-6">
          <form id="profile" onSubmit={handleSaveProfile} className="lc-card p-6 space-y-4 scroll-mt-24">
            <h2 className="font-bold text-base">Profile & Privacy Settings</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium">Full Name</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Display Name (shown on live cursors)</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Church / Parish</label>
                <input
                  type="text"
                  value={churchName}
                  onChange={(e) => setChurchName(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Ministry Role</label>
                <input
                  type="text"
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  placeholder="e.g. Worship Leader / Media Operator"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium" htmlFor="account-username">
                    Public Creator Username
                  </label>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={async () => {
                        const seed = displayName || fullName || user.email?.split('@')[0] || 'worshipper'
                        const candidates = suggestUsernameCandidates(seed, 'worshipper', user.id.slice(0, 4))
                        for (const cand of candidates) {
                          const check = await checkUsernameAvailability(cand, user.id)
                          if (check.available) {
                            setUsername(check.normalized)
                            setUsernameStatus({ checking: false, available: true, message: `@${check.normalized} is available.` })
                            return
                          }
                        }
                        if (candidates[0]) setUsername(candidates[0])
                      }}
                      className="font-semibold text-[#C4A5FF] hover:underline"
                    >
                      Auto-suggest
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setUsernameStatus({ checking: true })
                        const check = await checkUsernameAvailability(username, user.id)
                        setUsernameStatus({
                          checking: false,
                          available: check.available,
                          message: check.available
                            ? `@${check.normalized} is available!`
                            : check.reason,
                          suggestions: check.suggestions,
                        })
                      }}
                      className="font-semibold text-[var(--lc-text-muted)] hover:text-[#C4A5FF]"
                    >
                      Check
                    </button>
                  </div>
                </div>
                <input
                  id="account-username"
                  type="text"
                  value={username}
                  onChange={(e) => {
                    setUsernameStatus({ checking: false })
                    setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))
                  }}
                  placeholder="e.g. john-worship (leave blank to auto-generate)"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
                {username ? (
                  <p className="text-[11px] text-[var(--lc-text-muted)]">/creator/{username}</p>
                ) : null}
                {usernameStatus.checking ? (
                  <p className="text-[11px] text-[var(--lc-text-muted)]">Checking availability...</p>
                ) : usernameStatus.message ? (
                  <div className="text-[11px] space-y-1">
                    <p className={usernameStatus.available ? 'text-emerald-300' : 'text-amber-300'}>
                      {usernameStatus.message}
                    </p>
                    {!usernameStatus.available && usernameStatus.suggestions?.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {usernameStatus.suggestions.map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            onClick={() => {
                              setUsername(sug)
                              setUsernameStatus({ checking: false })
                            }}
                            className="rounded-md border border-[#8B5CF6]/40 px-2 py-0.5 text-[10px] text-[#C4A5FF] hover:bg-[#7041A5]/20"
                          >
                            @{sug}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Country / Region (Optional Public)</label>
                <input
                  type="text"
                  value={countryRegion}
                  onChange={(e) => setCountryRegion(e.target.value)}
                  placeholder="e.g. Goa, India"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium">Ministry Fields of Interest (select one or more)</label>
              <div className="flex flex-wrap gap-2">
                {configuredMinistries
                  .filter((m) => m.isActive || ministryInterests.includes(m.name))
                  .map((m) => {
                    const selected = ministryInterests.includes(m.name)
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleMinistryInterest(m.name)}
                        className={`rounded-full px-3 py-1.5 text-xs font-medium border transition ${
                          selected
                            ? 'border-[#8B5CF6] bg-[#7041A5]/30 text-white'
                            : 'border-[var(--lc-border)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6]/60'
                        }`}
                      >
                        {m.name}
                        {!m.isActive ? ' (Archived)' : ''}
                      </button>
                    )
                  })}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">Bio</label>
              <AutoResizeTextarea
                minRows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="rounded accent-[#7041A5]"
              />
              <Shield className="h-4 w-4 text-[#C4A5FF]" />
              <span>Make my profile visible to church teammates and on shared templates</span>
            </label>

            <label className="flex items-center gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={shareBibleProgress}
                onChange={(e) => setShareBibleProgress(e.target.checked)}
                className="rounded accent-[#7041A5]"
              />
              <span>Share my Bible reading progress, completed books, and current chapter on my public profile</span>
            </label>

            <button
              type="submit"
              disabled={saving || isSuspended}
              className="inline-flex items-center gap-2 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-5 py-2.5 text-xs font-semibold transition disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Changes
            </button>
          </form>

          {bibleSummary ? <BibleProgressSection summary={bibleSummary} isOwnProfile /> : null}

          {/* Curated Top 9 Creator Showcase Manager */}
          <div id="showcase" className="lc-card p-6 space-y-5 scroll-mt-24">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h2 className="font-bold text-base flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#C4A5FF]" />
                  Public Creator Showcase (Top 9 Songs &amp; Presentations)
                </h2>
                <p className="text-xs text-[var(--lc-text-muted)]">
                  Pick up to 9 public songs and 9 public presentations to highlight at the top of your public creator profile. Visitors can click “View All” for your complete sorted catalog.
                </p>
              </div>
              {profile?.username ? (
                <Link
                  to={`/creator/${profile.username}`}
                  className="text-xs font-semibold text-[#C4A5FF] hover:underline shrink-0"
                >
                  Preview Profile →
                </Link>
              ) : null}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {/* Top 9 Songs Picker */}
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="font-bold flex items-center gap-1.5">
                    <Music2 className="h-3.5 w-3.5 text-[#C4A5FF]" />
                    Showcase Songs ({showcaseSongIds.length}/9)
                  </p>
                </div>

                {showcaseSongIds.length > 0 ? (
                  <div className="space-y-1.5">
                    {showcaseSongIds.map((sid, idx) => {
                      const song = ownPublicContent.songs.find((s) => s.id === sid)
                      if (!song) return null
                      return (
                        <div
                          key={sid}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#8B5CF6]/35 bg-[#7041A5]/10 px-2.5 py-1.5"
                        >
                          <span className="truncate font-semibold">
                            #{idx + 1} {song.title}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label="Move showcase song up"
                              disabled={idx === 0}
                              onClick={() => {
                                setShowcaseSongIds((prev) => {
                                  const next = [...prev]
                                  const tmp = next[idx]
                                  next[idx] = next[idx - 1]
                                  next[idx - 1] = tmp
                                  return next
                                })
                              }}
                              className="p-1 rounded border border-[var(--lc-border)] disabled:opacity-35"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Move showcase song down"
                              disabled={idx === showcaseSongIds.length - 1}
                              onClick={() => {
                                setShowcaseSongIds((prev) => {
                                  const next = [...prev]
                                  const tmp = next[idx]
                                  next[idx] = next[idx + 1]
                                  next[idx + 1] = tmp
                                  return next
                                })
                              }}
                              className="p-1 rounded border border-[var(--lc-border)] disabled:opacity-35"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Remove showcase song"
                              onClick={() => setShowcaseSongIds((prev) => prev.filter((id) => id !== sid))}
                              className="p-1 rounded text-red-300 hover:bg-red-500/15"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-[var(--lc-text-muted)]">
                    No custom selection saved yet (defaults cleanly to your top 9 featured/recent public songs).
                  </p>
                )}

                {ownPublicContent.songs.length > 0 ? (
                  <select
                    aria-label="Add public song to Top 9 showcase"
                    value=""
                    disabled={showcaseSongIds.length >= 9}
                    onChange={(e) => {
                      const val = e.target.value
                      if (!val) return
                      setShowcaseSongIds((prev) =>
                        prev.includes(val) || prev.length >= 9 ? prev : [...prev, val]
                      )
                    }}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2 text-xs disabled:opacity-50"
                  >
                    <option value="">
                      {showcaseSongIds.length >= 9
                        ? 'Maximum 9 showcase songs reached'
                        : '+ Add public song to Top 9...'}
                    </option>
                    {ownPublicContent.songs
                      .filter((s) => !showcaseSongIds.includes(s.id))
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title} ({s.language})
                        </option>
                      ))}
                  </select>
                ) : (
                  <p className="text-[11px] text-[var(--lc-text-muted)]">Publish songs to feature them here.</p>
                )}
              </div>

              {/* Top 9 Presentations Picker */}
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="font-bold flex items-center gap-1.5">
                    <Presentation className="h-3.5 w-3.5 text-[#C4A5FF]" />
                    Showcase Presentations ({showcasePresIds.length}/9)
                  </p>
                </div>

                {showcasePresIds.length > 0 ? (
                  <div className="space-y-1.5">
                    {showcasePresIds.map((pid, idx) => {
                      const pres = ownPublicContent.presentations.find((p) => p.id === pid)
                      if (!pres) return null
                      return (
                        <div
                          key={pid}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#8B5CF6]/35 bg-[#7041A5]/10 px-2.5 py-1.5"
                        >
                          <span className="truncate font-semibold">
                            #{idx + 1} {pres.title}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label="Move showcase presentation up"
                              disabled={idx === 0}
                              onClick={() => {
                                setShowcasePresIds((prev) => {
                                  const next = [...prev]
                                  const tmp = next[idx]
                                  next[idx] = next[idx - 1]
                                  next[idx - 1] = tmp
                                  return next
                                })
                              }}
                              className="p-1 rounded border border-[var(--lc-border)] disabled:opacity-35"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Move showcase presentation down"
                              disabled={idx === showcasePresIds.length - 1}
                              onClick={() => {
                                setShowcasePresIds((prev) => {
                                  const next = [...prev]
                                  const tmp = next[idx]
                                  next[idx] = next[idx + 1]
                                  next[idx + 1] = tmp
                                  return next
                                })
                              }}
                              className="p-1 rounded border border-[var(--lc-border)] disabled:opacity-35"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Remove showcase presentation"
                              onClick={() => setShowcasePresIds((prev) => prev.filter((id) => id !== pid))}
                              className="p-1 rounded text-red-300 hover:bg-red-500/15"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-[var(--lc-text-muted)]">
                    No custom selection saved yet (defaults cleanly to your top 9 recent public decks).
                  </p>
                )}

                {ownPublicContent.presentations.length > 0 ? (
                  <select
                    aria-label="Add public presentation to Top 9 showcase"
                    value=""
                    disabled={showcasePresIds.length >= 9}
                    onChange={(e) => {
                      const val = e.target.value
                      if (!val) return
                      setShowcasePresIds((prev) =>
                        prev.includes(val) || prev.length >= 9 ? prev : [...prev, val]
                      )
                    }}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2 text-xs disabled:opacity-50"
                  >
                    <option value="">
                      {showcasePresIds.length >= 9
                        ? 'Maximum 9 showcase presentations reached'
                        : '+ Add public deck to Top 9...'}
                    </option>
                    {ownPublicContent.presentations
                      .filter((p) => !showcasePresIds.includes(p.id))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} ({p.aspect_ratio})
                        </option>
                      ))}
                  </select>
                ) : (
                  <p className="text-[11px] text-[var(--lc-text-muted)]">
                    Publish presentations in Presentation Library to feature them here.
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={savingShowcase || isSuspended}
              onClick={async () => {
                if (!user || isSuspended || savingShowcase) return
                setSavingShowcase(true)
                try {
                  const validSongSet = new Set(ownPublicContent.songs.map((s) => s.id))
                  const validPresSet = new Set(ownPublicContent.presentations.map((p) => p.id))
                  const cleanSongs = Array.from(new Set(showcaseSongIds))
                    .filter((id) => validSongSet.has(id))
                    .slice(0, 9)
                  const cleanPres = Array.from(new Set(showcasePresIds))
                    .filter((id) => validPresSet.has(id))
                    .slice(0, 9)
                  setShowcaseSongIds(cleanSongs)
                  setShowcasePresIds(cleanPres)
                  await setBibleLocalKV(`showcase:${user.id}`, {
                    showcase_song_ids: cleanSongs,
                    showcase_presentation_ids: cleanPres,
                  })
                  const res = await updateProfile({
                    showcase_song_ids: cleanSongs,
                    showcase_presentation_ids: cleanPres,
                  })
                  if (res.error) showToast(res.error, 'error')
                  else if (res.warning) showToast(res.warning, 'info')
                  else showToast('Top 9 Creator Showcase saved cleanly.', 'success')
                } finally {
                  setSavingShowcase(false)
                }
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-5 py-2.5 text-xs font-semibold transition disabled:opacity-50"
            >
              {savingShowcase ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Top 9 Showcase
            </button>
          </div>

          {/* Opt-In Creator Contact Details (separate from auth email) */}
          <form id="contacts" onSubmit={handleSaveContacts} className="lc-card p-6 space-y-4 scroll-mt-24">
            <div className="space-y-1">
              <h2 className="font-bold text-base">Creator Contact Information (Opt-In)</h2>
              <p className="text-xs text-[var(--lc-text-muted)]">
                Choose which contact methods appear when visitors click “Contact Creator” on your public profile. Your login email is never shared automatically.
              </p>
            </div>

            {!contactsLoaded ? (
              <div className="py-4 flex items-center gap-2 text-xs text-[var(--lc-text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading contact settings...
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                {/* International Phone */}
                <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-semibold">International Phone</label>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={contacts.show_phone}
                          onChange={(e) => setContacts((prev) => ({ ...prev, show_phone: e.target.checked }))}
                          className="accent-[#7041A5]"
                        />
                        {contacts.show_phone ? <Eye className="h-3.5 w-3.5 text-emerald-400" /> : <EyeOff className="h-3.5 w-3.5" />}
                        <span>Public</span>
                      </label>
                      {contacts.phone_number ? (
                        <button
                          type="button"
                          onClick={() =>
                            setContacts((prev) => ({ ...prev, phone_number: '', show_phone: false }))
                          }
                          className="text-red-300 hover:underline"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={contacts.phone_country_code}
                      onChange={(e) => setContacts((prev) => ({ ...prev, phone_country_code: e.target.value }))}
                      className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2.5 py-2 sm:w-52"
                    >
                      {INTERNATIONAL_PHONE_CODES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      value={contacts.phone_number}
                      onChange={(e) => setContacts((prev) => ({ ...prev, phone_number: e.target.value }))}
                      placeholder="Phone digits (e.g. 98230 12345)"
                      className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2"
                    />
                  </div>
                </div>

                {/* Public Email + Social Links */}
                {(
                  [
                    {
                      label: 'Public Contact Email (separate from login email)',
                      valueKey: 'contact_email',
                      showKey: 'show_email',
                      placeholder: 'ministry-team@example.org',
                      type: 'email',
                    },
                    {
                      label: 'Personal or Ministry Website',
                      valueKey: 'website_url',
                      showKey: 'show_website',
                      placeholder: 'https://yourchurch.org',
                      type: 'url',
                    },
                    {
                      label: 'YouTube Channel / Playlist',
                      valueKey: 'youtube_url',
                      showKey: 'show_youtube',
                      placeholder: 'https://youtube.com/@...',
                      type: 'url',
                    },
                    {
                      label: 'Instagram Profile',
                      valueKey: 'instagram_url',
                      showKey: 'show_instagram',
                      placeholder: 'https://instagram.com/...',
                      type: 'url',
                    },
                    {
                      label: 'LinkedIn Profile',
                      valueKey: 'linkedin_url',
                      showKey: 'show_linkedin',
                      placeholder: 'https://linkedin.com/in/...',
                      type: 'url',
                    },
                  ] as const
                ).map((field) => (
                  <div
                    key={field.valueKey}
                    className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-semibold">{field.label}</label>
                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={contacts[field.showKey]}
                            onChange={(e) =>
                              setContacts((prev) => ({ ...prev, [field.showKey]: e.target.checked }))
                            }
                            className="accent-[#7041A5]"
                          />
                          {contacts[field.showKey] ? (
                            <Eye className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                          <span>Public</span>
                        </label>
                        {contacts[field.valueKey] ? (
                          <button
                            type="button"
                            onClick={() =>
                              setContacts((prev) => ({ ...prev, [field.valueKey]: '', [field.showKey]: false }))
                            }
                            className="text-red-300 hover:underline"
                          >
                            Clear
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <input
                      type={field.type}
                      value={contacts[field.valueKey]}
                      onChange={(e) =>
                        setContacts((prev) => ({ ...prev, [field.valueKey]: e.target.value }))
                      }
                      placeholder={field.placeholder}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2"
                    />
                  </div>
                ))}

                {/* Other Custom Links */}
                <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">Other Contact Links</span>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={contacts.show_other_links}
                          onChange={(e) =>
                            setContacts((prev) => ({ ...prev, show_other_links: e.target.checked }))
                          }
                          className="accent-[#7041A5]"
                        />
                        <span>Public</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setContacts((prev) => ({
                            ...prev,
                            other_links: [...prev.other_links, { label: '', url: '', isPublic: true }],
                          }))
                        }
                        className="inline-flex items-center gap-1 text-[#C4A5FF] hover:underline"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Link
                      </button>
                    </div>
                  </div>
                  {contacts.other_links.map((item, idx) => (
                    <div key={idx} className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                      <input
                        type="text"
                        value={item.label}
                        onChange={(e) =>
                          setContacts((prev) => ({
                            ...prev,
                            other_links: prev.other_links.map((l, i) =>
                              i === idx ? { ...l, label: e.target.value } : l
                            ),
                          }))
                        }
                        placeholder="Label (e.g. Spotify / Ministry Page)"
                        className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5 sm:w-44"
                      />
                      <input
                        type="url"
                        value={item.url}
                        onChange={(e) =>
                          setContacts((prev) => ({
                            ...prev,
                            other_links: prev.other_links.map((l, i) =>
                              i === idx ? { ...l, url: e.target.value } : l
                            ),
                          }))
                        }
                        placeholder="https://..."
                        className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5"
                      />
                      <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer px-1">
                        <input
                          type="checkbox"
                          checked={item.isPublic}
                          onChange={(e) =>
                            setContacts((prev) => ({
                              ...prev,
                              other_links: prev.other_links.map((l, i) =>
                                i === idx ? { ...l, isPublic: e.target.checked } : l
                              ),
                            }))
                          }
                          className="accent-[#7041A5]"
                        />
                        Show
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setContacts((prev) => ({
                            ...prev,
                            other_links: prev.other_links.filter((_, i) => i !== idx),
                          }))
                        }
                        className="p-1.5 text-red-300 hover:bg-red-500/15 rounded-lg self-end sm:self-auto"
                        title="Remove link"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={savingContacts || !contactsLoaded || isSuspended}
              className="inline-flex items-center gap-2 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-5 py-2.5 text-xs font-semibold transition disabled:opacity-50"
            >
              {savingContacts ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Contact Preferences
            </button>
          </form>

          {/* Account Security: Separate Email Change & Password Change */}
          <div id="security" className="lc-card p-6 space-y-6 scroll-mt-24">
            <div className="space-y-1">
              <h2 className="font-bold text-base flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#8B5CF6]" />
                Account Security
              </h2>
              <p className="text-xs text-[var(--lc-text-muted)]">
                Current login email: <span className="font-semibold text-[var(--lc-text)]">{user.email}</span>
              </p>
            </div>

            <form onSubmit={handleEmailChange} className="space-y-3 border-t border-[var(--lc-border)] pt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--lc-text-muted)] flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-[#C4A5FF]" />
                  Change Login Email
                </h3>
              </div>
              {pendingEmailChangeTo ? (
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                  Confirmation pending for <span className="font-semibold">{pendingEmailChangeTo}</span>. Open the confirmation link sent to your email to finalize the update. Your current login email remains active until confirmed.
                </div>
              ) : null}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="account-new-email" className="text-xs font-medium">
                    New Email Address
                  </label>
                  <input
                    id="account-new-email"
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="new-email@church.org"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="account-confirm-email" className="text-xs font-medium">
                    Confirm New Email
                  </label>
                  <input
                    id="account-confirm-email"
                    type="email"
                    required
                    value={confirmNewEmail}
                    onChange={(e) => setConfirmNewEmail(e.target.value)}
                    placeholder="Re-enter new email"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 text-sm"
                  />
                </div>
                {(!user.app_metadata?.provider || user.app_metadata.provider === 'email') ? (
                  <div className="space-y-1 sm:col-span-2">
                    <label htmlFor="account-email-current-password" className="text-xs font-medium">
                      Confirm Current Password (Reauthentication Required)
                    </label>
                    <input
                      id="account-email-current-password"
                      type="password"
                      required
                      value={emailCurrentPassword}
                      onChange={(e) => setEmailCurrentPassword(e.target.value)}
                      placeholder="Enter your current account password"
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 text-sm"
                    />
                  </div>
                ) : null}
              </div>
              <button
                type="submit"
                disabled={emailSaving}
                className="inline-flex items-center gap-2 rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-4 py-2 text-xs font-semibold text-[#C4A5FF] transition disabled:opacity-50"
              >
                {emailSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                Send Email Change Confirmation
              </button>
            </form>

            <form onSubmit={handlePasswordChange} className="space-y-3 border-t border-[var(--lc-border)] pt-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--lc-text-muted)] flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-[#C4A5FF]" />
                Change Password
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="account-new-password" className="text-xs font-medium">
                    New Password
                  </label>
                  <input
                    id="account-new-password"
                    type="password"
                    minLength={6}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min 6 characters"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="account-confirm-password" className="text-xs font-medium">
                    Confirm New Password
                  </label>
                  <input
                    id="account-confirm-password"
                    type="password"
                    minLength={6}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="submit"
                  disabled={passwordSaving}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-4 py-2 text-xs font-semibold text-[#C4A5FF] transition disabled:opacity-50"
                >
                  {passwordSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                  Update Password
                </button>
                <button
                  type="button"
                  onClick={signOut}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 px-3.5 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/10 transition"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out of This Session
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {avatarCropFile ? (
        <ImageCropperModal
          initialFile={avatarCropFile}
          initialAspect="square"
          lockAspect
          title="Crop Profile Picture (1:1 Fixed Ratio)"
          maxDimension={768}
          onCancel={() => setAvatarCropFile(null)}
          onApply={(res) => {
            void handleUploadCroppedAvatar(res.file)
          }}
        />
      ) : null}
    </div>
  )
}
