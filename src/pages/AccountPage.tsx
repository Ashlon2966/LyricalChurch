import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  Bell,
  Camera,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Plus,
  Save,
  Shield,
  ShieldAlert,
  Trash2,
  UserCircle2,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import { DEFAULT_MINISTRIES } from '../lib/utils'
import {
  fetchOwnCreatorContacts,
  INTERNATIONAL_PHONE_CODES,
  saveOwnCreatorContacts,
} from '../services/communityStore'
import type { CreatorContacts, NotificationPreferences, ThemeMode } from '../types/database'

const DEFAULT_NOTIF_PREFS: NotificationPreferences = {
  song_suggestions: true,
  suggestion_decisions: true,
  content_likes: true,
  moderation_alerts: true,
}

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
  } = useAuth()
  const { theme, setTheme } = useTheme()

  const [fullName, setFullName] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [countryRegion, setCountryRegion] = useState('')
  const [churchName, setChurchName] = useState('')
  const [roleTitle, setRoleTitle] = useState('')
  const [bio, setBio] = useState('')
  const [ministryInterests, setMinistryInterests] = useState<string[]>([])
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIF_PREFS)
  const [isPublic, setIsPublic] = useState(true)
  const [preferredLanguage, setPreferredLanguage] = useState('English')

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
  const [saving, setSaving] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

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
      setNotifPrefs({
        ...DEFAULT_NOTIF_PREFS,
        ...(profile.notification_prefs || {}),
      })
      setIsPublic(profile.is_public)
      setPreferredLanguage(profile.preferred_language || 'English')
    }
  }, [profile])

  useEffect(() => {
    if (!user?.id) return
    let active = true
    void (async () => {
      const loaded = await fetchOwnCreatorContacts(user.id)
      if (active) {
        setContacts(loaded)
        setContactsLoaded(true)
      }
    })()
    return () => {
      active = false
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
    if (isSuspended) {
      setFeedback({ type: 'err', text: 'Suspended accounts cannot modify profile settings.' })
      return
    }
    const cleanUsername = username
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
    if (cleanUsername && (cleanUsername.length < 3 || cleanUsername.length > 36)) {
      setFeedback({ type: 'err', text: 'Username must be 3–36 characters using letters, numbers, hyphens, or underscores.' })
      return
    }

    setSaving(true)
    setFeedback(null)
    const res = await updateProfile({
      full_name: fullName,
      display_name: displayName,
      username: cleanUsername || null,
      country_region: countryRegion.trim(),
      church_name: churchName,
      role_title: roleTitle,
      bio,
      ministry_interests: ministryInterests,
      notification_prefs: notifPrefs,
      is_public: isPublic,
      preferred_theme: theme,
      preferred_language: preferredLanguage,
    })
    setSaving(false)
    if (res.error) setFeedback({ type: 'err', text: res.error })
    else setFeedback({ type: 'ok', text: 'Profile, ministry interests, and preferences saved.' })
  }

  const handleSaveContacts = async (e: FormEvent) => {
    e.preventDefault()
    if (isSuspended) {
      setFeedback({ type: 'err', text: 'Suspended accounts cannot modify contact details.' })
      return
    }
    setSavingContacts(true)
    setFeedback(null)
    const res = await saveOwnCreatorContacts(user.id, contacts)
    setSavingContacts(false)
    if (res.error) setFeedback({ type: 'err', text: res.error })
    else setFeedback({ type: 'ok', text: 'Creator contact preferences updated.' })
  }

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !supabase) return
    if (isSuspended) {
      setFeedback({ type: 'err', text: 'Suspended accounts cannot upload or modify profile images.' })
      return
    }
    if (!file.type.startsWith('image/')) {
      setFeedback({ type: 'err', text: 'Please select a valid image file (PNG, JPG, WEBP, GIF).' })
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setFeedback({ type: 'err', text: 'Profile image must be 5 MB or smaller.' })
      return
    }
    setUploadingAvatar(true)
    setFeedback(null)
    try {
      const ext = file.name.split('.').pop() || 'png'
      const path = `${user.id}/avatar-${Date.now()}.${ext}`
      const { error: uploadErr } = await supabase.storage
        .from('avatars')
        .upload(path, file, { upsert: true })
      if (uploadErr) throw uploadErr
      void supabase.rpc('record_storage_audit_event', {
        p_bucket_id: 'avatars',
        p_object_path: path,
        p_operation: 'upload',
      }).then(() => {}, () => {})

      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path)
      const res = await updateProfile({ avatar_url: pub.publicUrl })
      if (res.error) throw new Error(res.error)
      setFeedback({ type: 'ok', text: 'Profile picture updated.' })
    } catch (err) {
      setFeedback({ type: 'err', text: getSupabaseErrorMessage(err, 'Avatar upload failed.') })
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setFeedback(null)
    const res = await updatePassword(newPassword)
    setSaving(false)
    if (res.error) setFeedback({ type: 'err', text: res.error })
    else {
      setNewPassword('')
      setFeedback({ type: 'ok', text: 'Password updated successfully.' })
    }
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">My Account</h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Manage your ministry profile, profile picture, theme preference, and account security.
          </p>
        </div>
        <button
          type="button"
          onClick={signOut}
          className="inline-flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 px-4 py-2 text-xs font-semibold text-red-300 transition self-start"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>
      </div>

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

          <div className="pt-3 border-t border-[var(--lc-border)] space-y-2 text-xs">
            <p className="font-semibold">Theme Mode</p>
            <div className="grid grid-cols-3 gap-1.5">
              {(['dark', 'light', 'system'] as ThemeMode[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTheme(t)}
                  className={`rounded-lg py-1.5 capitalize font-medium border transition ${
                    theme === t
                      ? 'bg-[#7041A5] border-[#7041A5] text-white'
                      : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Profile Form & Password */}
        <div className="lg:col-span-2 space-y-6">
          <form onSubmit={handleSaveProfile} className="lc-card p-6 space-y-4">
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
                <label className="text-xs font-medium">Public Creator Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                  placeholder="e.g. john-worship"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
                {username ? (
                  <p className="text-[11px] text-[var(--lc-text-muted)]">/creator/{username}</p>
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
                {DEFAULT_MINISTRIES.map((m) => {
                  const selected = ministryInterests.includes(m.name)
                  return (
                    <button
                      key={m.type}
                      type="button"
                      onClick={() => toggleMinistryInterest(m.name)}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium border transition ${
                        selected
                          ? 'border-[#8B5CF6] bg-[#7041A5]/30 text-white'
                          : 'border-[var(--lc-border)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6]/60'
                      }`}
                    >
                      {m.name}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-[var(--lc-border)]">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <Bell className="h-3.5 w-3.5 text-[#C4A5FF]" />
                Notification Preferences
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs.song_suggestions}
                    onChange={(e) =>
                      setNotifPrefs((prev) => ({ ...prev, song_suggestions: e.target.checked }))
                    }
                    className="rounded accent-[#7041A5]"
                  />
                  <span>Suggested edits on my songs</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs.suggestion_decisions}
                    onChange={(e) =>
                      setNotifPrefs((prev) => ({ ...prev, suggestion_decisions: e.target.checked }))
                    }
                    className="rounded accent-[#7041A5]"
                  />
                  <span>Accepted / rejected suggestions</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs.content_likes}
                    onChange={(e) =>
                      setNotifPrefs((prev) => ({ ...prev, content_likes: e.target.checked }))
                    }
                    className="rounded accent-[#7041A5]"
                  />
                  <span>Likes on my public contributions</span>
                </label>
                <span className="text-[11px] text-[var(--lc-text-muted)] self-center">
                  Admin moderation & security alerts stay enabled.
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">Preferred Language</label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value)}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
              >
                {['English', 'Hindi', 'Konkani', 'Marathi', 'Spanish', 'Portuguese', 'French', 'German'].map(
                  (lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  )
                )}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">Bio</label>
              <textarea
                rows={3}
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

            <button
              type="submit"
              disabled={saving || isSuspended}
              className="inline-flex items-center gap-2 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-5 py-2.5 text-xs font-semibold transition disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Changes
            </button>
          </form>

          {/* Opt-In Creator Contact Details (separate from auth email) */}
          <form onSubmit={handleSaveContacts} className="lc-card p-6 space-y-4">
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

          <form onSubmit={handlePasswordChange} className="lc-card p-6 space-y-4">
            <h2 className="font-bold text-base flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#8B5CF6]" />
              Change Password
            </h2>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="password"
                minLength={6}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter new password (min 6 characters)"
                className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-4 py-2 text-xs font-semibold text-[#C4A5FF] transition"
              >
                Update Password
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
