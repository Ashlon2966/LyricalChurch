import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Camera, CheckCircle2, KeyRound, Loader2, LogOut, Save, Shield, UserCircle2 } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import type { ThemeMode } from '../types/database'

export function AccountPage() {
  const { user, profile, loading, signOut, updateProfile, updatePassword } = useAuth()
  const { theme, setTheme } = useTheme()

  const [fullName, setFullName] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [churchName, setChurchName] = useState('')
  const [roleTitle, setRoleTitle] = useState('')
  const [bio, setBio] = useState('')
  const [isPublic, setIsPublic] = useState(true)
  const [preferredLanguage, setPreferredLanguage] = useState('English')

  const [newPassword, setNewPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || '')
      setDisplayName(profile.display_name || '')
      setChurchName(profile.church_name || '')
      setRoleTitle(profile.role_title || '')
      setBio(profile.bio || '')
      setIsPublic(profile.is_public)
      setPreferredLanguage(profile.preferred_language || 'English')
    }
  }, [profile])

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

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setFeedback(null)
    const res = await updateProfile({
      full_name: fullName,
      display_name: displayName,
      church_name: churchName,
      role_title: roleTitle,
      bio,
      is_public: isPublic,
      preferred_theme: theme,
      preferred_language: preferredLanguage,
    })
    setSaving(false)
    if (res.error) setFeedback({ type: 'err', text: res.error })
    else setFeedback({ type: 'ok', text: 'Profile and preferences saved.' })
  }

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !supabase) return
    setUploadingAvatar(true)
    setFeedback(null)
    try {
      const ext = file.name.split('.').pop() || 'png'
      const path = `${user.id}/avatar-${Date.now()}.${ext}`
      const { error: uploadErr } = await supabase.storage
        .from('avatars')
        .upload(path, file, { upsert: true })
      if (uploadErr) throw uploadErr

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
              <label
                className="absolute bottom-0 right-0 h-8 w-8 rounded-full bg-[#7041A5] hover:bg-[#8B5CF6] text-white flex items-center justify-center cursor-pointer shadow-lg"
                title="Upload profile picture"
              >
                {uploadingAvatar ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                <input type="file" accept="image/*" onChange={handleAvatarUpload} className="hidden" />
              </label>
            </div>
            <div>
              <h2 className="font-bold text-base">{displayName || fullName || 'Worship Member'}</h2>
              <p className="text-xs text-[var(--lc-text-muted)]">{user.email}</p>
              {churchName ? <p className="text-xs text-[#C4A5FF] mt-1">{churchName}</p> : null}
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
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-5 py-2.5 text-xs font-semibold transition"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Changes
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
