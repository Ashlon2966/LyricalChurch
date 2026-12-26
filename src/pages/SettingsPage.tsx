import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Bell,
  BookOpen,
  Download,
  HardDrive,
  Laptop,
  Loader2,
  Presentation,
  RefreshCw,
  Save,
  Settings,
  Sliders,
  Upload,
  UserCircle2,
} from 'lucide-react'
import { DesktopUpdaterCard } from '../components/desktop/DesktopUpdaterCard'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import { useToast } from '../contexts/ToastContext'
import { exportFullUserBackupPayload, importUserBackupPayload } from '../lib/backupRestore'
import { loadBibleSharePreference, saveBibleSharePreference } from '../lib/bibleProgress'
import { getAppRuntime } from '../lib/runtime'
import { getSupabaseErrorMessage } from '../lib/supabase'
import {
  buildUserScopedKey,
  estimateCacheUsageMB,
  getBibleLocalKV,
  setBibleLocalKV,
} from '../services/localCache'
import {
  clearAllGoogleDriveTokens,
  connectGoogleDrive,
  disconnectGoogleDrive,
  downloadDriveBackupContent,
  getDriveConnectionState,
  isGoogleDriveConfigured,
  listDriveBackups,
  uploadBackupToDrive,
  type DriveConnectionState,
  type DriveVideoItem,
} from '../lib/googleDrive'
import { appSyncCoordinator, type SyncSnapshot } from '../services/syncEngine'
import type { AspectRatioPreset, NotificationPreferences, ThemeMode } from '../types/database'

const DEFAULT_NOTIF_PREFS: NotificationPreferences = {
  song_suggestions: true,
  suggestion_decisions: true,
  content_likes: true,
  moderation_alerts: true,
}

interface WorkspaceUiPrefs {
  defaultAspectRatio: AspectRatioPreset
  defaultBibleMode: 'digital' | 'book'
  autoSyncOnReconnect: boolean
}

const DEFAULT_UI_PREFS: WorkspaceUiPrefs = {
  defaultAspectRatio: '16:9',
  defaultBibleMode: 'digital',
  autoSyncOnReconnect: true,
}

export function SettingsPage() {
  const { user, profile, isSuspended, loading, updateProfile } = useAuth()
  const { theme, setTheme } = useTheme()
  const { showToast } = useToast()
  const location = useLocation()

  useEffect(() => {
    const hashId = location.hash?.replace(/^#/, '')
    if (!hashId) return
    const el = document.getElementById(hashId)
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [location.hash])

  const [preferredLanguage, setPreferredLanguage] = useState('English')
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIF_PREFS)
  const [uiPrefs, setUiPrefs] = useState<WorkspaceUiPrefs>(DEFAULT_UI_PREFS)
  const [shareBibleOnProfile, setShareBibleOnProfile] = useState(false)

  const [savingPrefs, setSavingPrefs] = useState(false)
  const [exportingData, setExportingData] = useState(false)
  const [importingData, setImportingData] = useState(false)
  const [driveState, setDriveState] = useState<DriveConnectionState>(() => getDriveConnectionState(user?.id))
  const [driveBackups, setDriveBackups] = useState<DriveVideoItem[]>([])
  const [driveBusy, setDriveBusy] = useState(false)
  const [storageStats, setStorageStats] = useState<{ usedMB: number; quotaMB: number } | null>(null)
  const [syncState, setSyncState] = useState<SyncSnapshot>(() => appSyncCoordinator.getSnapshot())
  const runtimeKind = getAppRuntime()

  useEffect(() => {
    const unsubscribe = appSyncCoordinator.subscribe(setSyncState)
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!profile) return
    setPreferredLanguage(profile.preferred_language || 'English')
    setNotifPrefs({
      ...DEFAULT_NOTIF_PREFS,
      ...(profile.notification_prefs || {}),
    })
    if (typeof profile.share_bible_progress === 'boolean') {
      setShareBibleOnProfile(profile.share_bible_progress)
    }
  }, [profile])

  useEffect(() => {
    if (!user?.id) return
    let active = true
    void loadBibleSharePreference(user.id).then((pref) => {
      if (active && profile?.share_bible_progress === undefined) {
        setShareBibleOnProfile(pref)
      }
    })
    const key = buildUserScopedKey(user.id, 'app_settings')
    if (key) {
      void getBibleLocalKV<Partial<WorkspaceUiPrefs>>(key).then((saved) => {
        if (!active || !saved) return
        setUiPrefs({ ...DEFAULT_UI_PREFS, ...saved })
      })
    }
    void estimateCacheUsageMB().then((stats) => {
      if (active) setStorageStats(stats)
    })
    return () => {
      active = false
    }
  }, [user?.id, syncState.lastSyncedAt])

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-[#8B5CF6]" />
      </div>
    )
  }

  if (!user) return null

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault()
    if (savingPrefs) return
    setSavingPrefs(true)
    try {
      const key = buildUserScopedKey(user.id, 'app_settings')
      if (key) {
        await setBibleLocalKV(key, uiPrefs)
      }
      await saveBibleSharePreference(user.id, shareBibleOnProfile)

      if (!isSuspended) {
        const res = await updateProfile({
          notification_prefs: notifPrefs,
          preferred_theme: theme,
          preferred_language: preferredLanguage,
          share_bible_progress: shareBibleOnProfile,
        })
        if (res.error) {
          showToast(res.error, 'error')
          return
        }
        if (res.warning) {
          showToast(res.warning, 'info')
          return
        }
      }
      showToast('Application settings and preferences saved.', 'success')
    } finally {
      setSavingPrefs(false)
    }
  }

  const handleExportAccountData = async () => {
    if (exportingData) return
    setExportingData(true)
    try {
      const payload = await exportFullUserBackupPayload({
        userId: user.id,
        profile: (profile as unknown as Record<string, unknown> | null) ?? null,
        appSettings: uiPrefs as unknown as Record<string, unknown>,
      })
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `lyricalchurch-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      showToast('Complete worship, Bible, journal, and presentation backup exported.', 'success')
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not export local data.'), 'error')
    } finally {
      setExportingData(false)
    }
  }

  const handleImportAccountData = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || importingData) return
    setImportingData(true)
    try {
      const text = await file.text()
      const res = await importUserBackupPayload(text, user.id)
      if (!res.ok || !res.summary) {
        showToast(res.error || 'Could not import backup JSON.', 'error')
        return
      }
      const s = res.summary
      showToast(
        `Restored ${s.decksImported} decks, ${s.notesImported} notes, ${s.journalsImported} journals, ${s.plansImported} service plans, ${s.songsImported} songs & ${s.templatesImported} templates locally.`,
        'success'
      )
      void estimateCacheUsageMB().then(setStorageStats)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Backup restore failed.'), 'error')
    } finally {
      setImportingData(false)
    }
  }

  const handleDriveBackup = async () => {
    if (!user?.id || driveBusy) return
    setDriveBusy(true)
    try {
      let curState = getDriveConnectionState(user.id)
      if (curState.status !== 'connected') {
        curState = await connectGoogleDrive(user.id)
        setDriveState(curState)
        if (curState.status !== 'connected') {
          showToast(curState.errorMessage || 'Google Drive connection not available.', 'info')
          return
        }
      }
      const payload = await exportFullUserBackupPayload({
        userId: user.id,
        profile: (profile as unknown as Record<string, unknown> | null) ?? null,
        appSettings: uiPrefs as unknown as Record<string, unknown>,
      })
      const filename = `lyricalchurch-backup-${new Date().toISOString().slice(0, 10)}.json`
      const up = await uploadBackupToDrive(user.id, filename, JSON.stringify(payload, null, 2))
      setDriveState((prev) => ({ ...prev, status: up.status, errorMessage: up.error }))
      if (up.file) {
        showToast(`Saved "${up.file.name}" securely to your Google Drive.`, 'success')
        const listed = await listDriveBackups(user.id)
        setDriveBackups(listed.files)
      } else {
        showToast(up.error || 'Could not upload Google Drive backup.', 'error')
      }
    } finally {
      setDriveBusy(false)
    }
  }

  const handleListDriveBackups = async () => {
    if (!user?.id || driveBusy) return
    setDriveBusy(true)
    try {
      let curState = getDriveConnectionState(user.id)
      if (curState.status !== 'connected') {
        curState = await connectGoogleDrive(user.id)
        setDriveState(curState)
        if (curState.status !== 'connected') {
          showToast(curState.errorMessage || 'Google Drive connection required.', 'info')
          return
        }
      }
      const listed = await listDriveBackups(user.id)
      setDriveState((prev) => ({ ...prev, status: listed.status, errorMessage: listed.error }))
      setDriveBackups(listed.files)
      if (listed.error) showToast(listed.error, 'error')
      else if (listed.files.length === 0) showToast('No LyricalChurch backups found in Google Drive yet.', 'info')
    } finally {
      setDriveBusy(false)
    }
  }

  const handleRestoreDriveBackup = async (file: DriveVideoItem) => {
    if (!user?.id || driveBusy) return
    setDriveBusy(true)
    try {
      const dl = await downloadDriveBackupContent(user.id, file.id)
      setDriveState((prev) => ({ ...prev, status: dl.status, errorMessage: dl.error }))
      if (!dl.json) {
        showToast(dl.error || 'Could not download backup from Google Drive.', 'error')
        return
      }
      const res = await importUserBackupPayload(dl.json, user.id)
      if (!res.ok || !res.summary) {
        showToast(res.error || 'Backup file validation failed.', 'error')
        return
      }
      const s = res.summary
      showToast(
        `Restored from "${file.name}": ${s.decksImported} decks, ${s.notesImported} notes, ${s.journalsImported} journals, ${s.songsImported} songs.`,
        'success'
      )
      void estimateCacheUsageMB().then(setStorageStats)
    } finally {
      setDriveBusy(false)
    }
  }

  const handleRefreshAppCache = async () => {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations()
      await Promise.all(regs.map((r) => r.update()))
      showToast('Checked for latest app shell updates.', 'success')
    } else {
      window.location.reload()
    }
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Settings className="h-6 w-6 text-[#8B5CF6]" />
            Application Settings
          </h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Customize appearance, language, presentation & Bible defaults, notifications, and offline synchronization.
          </p>
        </div>

        <Link
          to="/account"
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-4 py-2 text-xs font-semibold transition"
        >
          <UserCircle2 className="h-4 w-4 text-[#C4A5FF]" />
          Manage Profile & Security
        </Link>
      </div>

      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* Appearance & Language */}
        <section id="appearance" className="lc-card p-6 space-y-5 scroll-mt-24">
          <h2 className="font-bold text-base flex items-center gap-2">
            <Sliders className="h-4 w-4 text-[#8B5CF6]" />
            Appearance & Language
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2 text-xs">
              <p className="font-semibold">Theme Mode</p>
              <div className="grid grid-cols-3 gap-1.5">
                {(['dark', 'light', 'system'] as ThemeMode[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTheme(t)}
                    className={`rounded-lg py-2 capitalize font-medium border transition ${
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

            <div className="space-y-1.5">
              <label htmlFor="settings-preferred-language" className="text-xs font-semibold">
                Preferred Interface & Song Language
              </label>
              <select
                id="settings-preferred-language"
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
          </div>
        </section>

        {/* Presentation & Bible Workflow Defaults */}
        <section className="lc-card p-6 space-y-5">
          <h2 className="font-bold text-base flex items-center gap-2">
            <Presentation className="h-4 w-4 text-[#8B5CF6]" />
            Presentation & Bible Defaults
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <label htmlFor="settings-aspect-ratio" className="font-semibold flex items-center gap-1.5">
                <Presentation className="h-3.5 w-3.5 text-[#C4A5FF]" />
                Default New Presentation Dimensions
              </label>
              <select
                id="settings-aspect-ratio"
                value={uiPrefs.defaultAspectRatio}
                onChange={(e) =>
                  setUiPrefs((prev) => ({
                    ...prev,
                    defaultAspectRatio: e.target.value as AspectRatioPreset,
                  }))
                }
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
              >
                <option value="16:9">16:9 Widescreen Projector (1920×1080)</option>
                <option value="4:3">4:3 Sanctuary Screen (1440×1080)</option>
                <option value="9:16">9:16 Vertical Stream / Mobile (1080×1920)</option>
                <option value="1:1">1:1 Square Bulletin / Social (1080×1080)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="settings-bible-mode" className="font-semibold flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5 text-[#C4A5FF]" />
                Default Bible Reader Interface
              </label>
              <select
                id="settings-bible-mode"
                value={uiPrefs.defaultBibleMode}
                onChange={(e) =>
                  setUiPrefs((prev) => ({
                    ...prev,
                    defaultBibleMode: e.target.value as 'digital' | 'book',
                  }))
                }
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
              >
                <option value="digital">Digital Reading Mode</option>
                <option value="book">Realistic Book Mode (3D Flip)</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={shareBibleOnProfile}
              onChange={(e) => setShareBibleOnProfile(e.target.checked)}
              className="rounded accent-[#7041A5]"
            />
            <span>Share my Bible reading progress, active/completed book rings, and current chapter on my public profile</span>
          </label>
        </section>

        {/* Notifications */}
        <section id="notifications" className="lc-card p-6 space-y-4 scroll-mt-24">
          <h2 className="font-bold text-base flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#8B5CF6]" />
            Notification Preferences
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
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
              <span>Likes on my public contributions & comments</span>
            </label>
            <span className="text-[11px] text-[var(--lc-text-muted)] self-center">
              Moderation, review & security alerts always stay active.
            </span>
          </div>
        </section>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingPrefs}
            className="inline-flex items-center gap-2 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-5 py-2.5 text-xs font-semibold transition disabled:opacity-50"
          >
            {savingPrefs ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Application Settings
          </button>
        </div>
      </form>

      {/* Offline Storage, Cloud Sync & Backup */}
      <section id="sync" className="lc-card p-6 space-y-4 scroll-mt-24">
        <h2 className="font-bold text-base flex items-center gap-2">
          <HardDrive className="h-4 w-4 text-[#8B5CF6]" />
          Offline Storage & Cloud Synchronization
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-1">
            <p className="font-semibold text-[var(--lc-text)] flex items-center gap-1.5">
              <Laptop className="h-3.5 w-3.5 text-[#C4A5FF]" />
              Platform Runtime
            </p>
            <p className="text-[var(--lc-text-muted)]">
              {runtimeKind === 'tauri'
                ? 'Windows Desktop Software (Tauri v2)'
                : runtimeKind === 'pwa'
                  ? 'Installed Progressive Web App (PWA)'
                  : 'Web Browser Session'}
            </p>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Shared central Supabase account & offline IndexedDB storage.
            </p>
          </div>
          <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-1">
            <p className="font-semibold text-[var(--lc-text)]">Local Device Cache (IndexedDB)</p>
            <p className="text-[var(--lc-text-muted)]">
              {storageStats
                ? `${storageStats.usedMB} MB used of ${storageStats.quotaMB} MB available quota.`
                : 'Storage estimate unavailable in this browser.'}
            </p>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Strictly partitioned by your verified user account.
            </p>
          </div>
          <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-1">
            <p className="font-semibold text-[var(--lc-text)]">Cloud Sync Queue</p>
            <p className="text-[var(--lc-text-muted)] capitalize">
              Status: <span className="font-semibold text-[var(--lc-text)]">{syncState.overallState}</span>
              {syncState.pendingCount > 0 ? ` • ${syncState.pendingCount} pending` : ''}
              {syncState.failedCount > 0 ? ` • ${syncState.failedCount} failed` : ''}
              {syncState.conflictCount > 0 ? ` • ${syncState.conflictCount} conflict` : ''}
            </p>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              {syncState.lastSyncedAt
                ? `Last synced ${new Date(syncState.lastSyncedAt).toLocaleString()}`
                : 'Saved drafts synchronize automatically when online.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={async () => {
              await appSyncCoordinator.syncPending(user.id, true)
              const snap = appSyncCoordinator.getSnapshot()
              if (!snap.isOnline) {
                showToast('You are offline. Queued changes remain safely stored locally.', 'warning')
              } else if (snap.conflictCount > 0) {
                showToast(`${snap.conflictCount} sync conflict(s) require your review.`, 'warning')
              } else if (snap.failedCount > 0) {
                showToast(`${snap.failedCount} queued operation(s) failed to sync.`, 'error')
              } else {
                showToast('Cloud synchronization completed.', 'success')
              }
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-4 py-2 text-xs font-semibold transition"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#C4A5FF]" />
            Sync Now
          </button>
          <button
            type="button"
            disabled={exportingData}
            onClick={handleExportAccountData}
            className="inline-flex items-center gap-2 rounded-xl bg-[#7041A5]/20 hover:bg-[#7041A5]/35 border border-[#8B5CF6]/40 text-[#C4A5FF] px-4 py-2 text-xs font-semibold transition disabled:opacity-50"
          >
            {exportingData ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Export My Data (JSON)
          </button>
          <label className="inline-flex items-center gap-2 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-4 py-2 text-xs font-semibold transition cursor-pointer">
            {importingData ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5 text-[#C4A5FF]" />}
            <span>{importingData ? 'Restoring...' : 'Import Backup (JSON)'}</span>
            <input
              type="file"
              accept="application/json,.json"
              disabled={importingData}
              onChange={handleImportAccountData}
              className="hidden"
            />
          </label>
          {runtimeKind !== 'tauri' ? (
            <button
              type="button"
              onClick={() => void handleRefreshAppCache()}
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-4 py-2 text-xs font-semibold transition"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Check PWA Update
            </button>
          ) : null}
        </div>

        {/* Google Drive Personal Cloud Backup & Restore (minimal drive.file scope) */}
        <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-[var(--lc-text)]">Google Drive Backup &amp; Restore</p>
              <p className="text-[11px] text-[var(--lc-text-muted)]">
                Stores your sanitized JSON backup privately in your own Google Drive (<code>drive.file</code> scope, tokens excluded).
              </p>
            </div>
            <span className="rounded-full bg-[var(--lc-surface-hover)] border border-[var(--lc-border)] px-2.5 py-0.5 text-[10px] font-semibold uppercase">
              {driveState.status.replace('_', ' ')}
            </span>
          </div>

          {!isGoogleDriveConfigured() ? (
            <p className="text-[11px] text-amber-300">
              Google Drive OAuth Client ID (<code>VITE_GOOGLE_CLIENT_ID</code>) is not configured in this build. Use local JSON Export/Import above, or add your Web Client ID per <code>docs/GOOGLE_DRIVE_SETUP.md</code>.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={driveBusy}
                onClick={() => void handleDriveBackup()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3.5 py-2 font-semibold disabled:opacity-50"
              >
                {driveBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                Backup to Google Drive
              </button>
              <button
                type="button"
                disabled={driveBusy}
                onClick={() => void handleListDriveBackups()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3.5 py-2 font-semibold disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5 text-[#C4A5FF]" />
                Restore from Google Drive
              </button>
              {driveState.status === 'connected' ? (
                <button
                  type="button"
                  onClick={() => {
                    setDriveState(disconnectGoogleDrive(user.id))
                    clearAllGoogleDriveTokens()
                    setDriveBackups([])
                    showToast('Disconnected Google Drive session.', 'info')
                  }}
                  className="rounded-xl border border-red-500/35 text-red-300 px-3 py-2 font-semibold"
                >
                  Disconnect Drive
                </button>
              ) : null}
            </div>
          )}

          {driveBackups.length > 0 ? (
            <div className="space-y-1.5 pt-2 border-t border-[var(--lc-border)] max-h-40 overflow-y-auto">
              {driveBackups.map((bk) => (
                <div
                  key={bk.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="font-semibold truncate">{bk.name}</p>
                    {bk.modifiedTime ? (
                      <p className="text-[10px] text-[var(--lc-text-muted)]">
                        {new Date(bk.modifiedTime).toLocaleString()}
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleRestoreDriveBackup(bk)}
                    className="rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-2.5 py-1 text-[11px] font-semibold shrink-0"
                  >
                    Restore
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      <DesktopUpdaterCard />
    </div>
  )
}
