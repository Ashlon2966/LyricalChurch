import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import {
  AlertTriangle,
  Bell,
  BookHeart,
  BookOpen,
  CalendarClock,
  Download,
  FolderKanban,
  Home,
  Laptop,
  LayoutTemplate,
  LogIn,
  Menu,
  MessageSquare,
  Moon,
  Music2,
  Presentation,
  Quote,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  UserCircle2,
  Users,
  Sparkles,
  X,
} from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { GuardedLink, GuardedNavLink, useNavigationGuard } from '../../contexts/NavigationGuardContext'
import { useTheme } from '../../contexts/ThemeContext'
import { useToast } from '../../contexts/ToastContext'
import { usePwaInstall } from '../../hooks/usePwaInstall'
import {
  fetchPlatformUiConfig,
  fetchContactPageConfig,
  DEFAULT_CONTACT_PAGE_CONFIG,
} from '../../lib/platformUiSettings'
import {
  WINDOWS_INSTALLER_DOWNLOAD_URL,
  checkDesktopUpdate,
  type DesktopUpdateMetadata,
} from '../../lib/desktopUpdater'
import {
  backupAccountToDesktopVault,
  isDesktopVaultAvailable,
  restoreAccountFromDesktopVaultIfNeeded,
} from '../../lib/desktopVault'
import { isTauriRuntime } from '../../lib/runtime'
import { supabase } from '../../lib/supabase'
import { cn } from '../../lib/utils'
import { loadStudioDraft, saveStudioDraft, type SyncOperationRecord } from '../../services/localCache'
import { appSyncCoordinator, type SyncSnapshot } from '../../services/syncEngine'
import type { NotificationItem } from '../../types/database'
import { SupabaseSetupBanner } from '../ui/StateViews'
import { SyncStatusIndicator } from '../ui/SyncStatusIndicator'
import { ProfileDropdown } from './ProfileDropdown'

const PRIMARY_NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home, exact: true },
  { to: '/songs', label: 'Song Library', icon: Music2 },
  { to: '/bible', label: 'The Bible', icon: BookOpen },
  { to: '/prayers', label: 'Prayers', icon: Sparkles },
  { to: '/presentations', label: 'Presentations', icon: FolderKanban },
  { to: '/studio', label: 'Presentation Studio', icon: Presentation },
  { to: '/templates', label: 'Templates', icon: LayoutTemplate },
  { to: '/service-planner', label: 'Service Planner', icon: CalendarClock },
]

const SECONDARY_NAV_ITEMS = [
  { to: '/workspaces', label: 'Workspaces', icon: FolderKanban },
  { to: '/collaboration', label: 'Collaboration', icon: Users },
  { to: '/journal', label: 'My Journal', icon: BookHeart },
  { to: '/testimonies', label: 'Testimonies', icon: MessageSquare },
  { to: '/quotes', label: 'Christian Quotes', icon: Quote },
  { to: '/account', label: 'My Account', icon: UserCircle2 },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/contact', label: 'Contact & Leadership', icon: Users },
]

export function AppShell({ children }: { children: ReactNode }) {
  const { user, profile, isConfigured, isPlatformModerator, signOut } = useAuth()
  const { resolvedTheme, toggleTheme } = useTheme()
  const { showToast } = useToast()
  const { canInstall, isInstalled, promptInstall } = usePwaInstall()
  const { requestNavigation } = useNavigationGuard()
  const location = useLocation()

  const [searchQuery, setSearchQuery] = useState('')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [iosHelpOpen, setIosHelpOpen] = useState(false)
  const [updateReady, setUpdateReady] = useState(false)
  const [desktopUpdateAvailable, setDesktopUpdateAvailable] = useState<DesktopUpdateMetadata | null>(null)
  const [syncSnap, setSyncSnap] = useState<SyncSnapshot>(() => appSyncCoordinator.getSnapshot())
  const [resolvingConflictId, setResolvingConflictId] = useState<string | null>(null)
  const [rightsStatement, setRightsStatement] = useState<string>(DEFAULT_CONTACT_PAGE_CONFIG.rightsStatement)
  const notifContainerRef = useRef<HTMLDivElement | null>(null)
  const notifiedConflictIdsRef = useRef<Set<string>>(new Set())
  const checkedDesktopUpdateRef = useRef(false)
  const hydratedVaultUsersRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    void fetchPlatformUiConfig()
    void fetchContactPageConfig().then((cfg) => setRightsStatement(cfg.rightsStatement))
    const onUiUpdated = () => {
      void fetchPlatformUiConfig()
      void fetchContactPageConfig().then((cfg) => setRightsStatement(cfg.rightsStatement))
    }
    window.addEventListener('lc:ui-config-updated', onUiUpdated)
    return () => {
      window.removeEventListener('lc:ui-config-updated', onUiUpdated)
    }
  }, [])

  useEffect(() => {
    return appSyncCoordinator.subscribe(setSyncSnap)
  }, [])

  const syncConflicts = useMemo(
    () => (user ? syncSnap.items.filter((op) => op.status === 'conflict') : []),
    [user, syncSnap.items]
  )

  useEffect(() => {
    for (const conflict of syncConflicts) {
      if (!notifiedConflictIdsRef.current.has(conflict.operationId)) {
        notifiedConflictIdsRef.current.add(conflict.operationId)
        showToast(
          'A newer and older version need your decision. Open Notifications to choose which version to keep.',
          'warning'
        )
      }
    }
  }, [syncConflicts, showToast])

  const resolveConflictFromNotif = useCallback(
    async (op: SyncOperationRecord, choice: 'keep_local' | 'use_remote') => {
      if (!user) return
      setResolvingConflictId(op.operationId)
      try {
        const res = await appSyncCoordinator.resolveConflict(op.operationId, user.id, choice)
        if (choice === 'use_remote' && res.resolved && op.entityType === 'presentation' && res.remoteSnapshot) {
          const cached = await loadStudioDraft<Record<string, unknown>>(op.recordId, user.id)
          if (cached) {
            const themeCfg = res.remoteSnapshot.theme_config as { slidesSnapshot?: unknown[] } | undefined
            await saveStudioDraft(
              op.recordId,
              {
                ...cached,
                title: (res.remoteSnapshot.title as string) || cached.title,
                slides: themeCfg?.slidesSnapshot ?? cached.slides,
                updatedAt: (res.remoteSnapshot.updated_at as string) || cached.updatedAt,
                remoteUpdatedAt: (res.remoteSnapshot.updated_at as string) || null,
              },
              user.id
            )
          }
        }
        showToast(
          choice === 'keep_local'
            ? 'Kept your local version and scheduled background upload.'
            : 'Restored the cloud version on this device.',
          'success'
        )
      } finally {
        setResolvingConflictId(null)
      }
    },
    [user, showToast]
  )

  useEffect(() => {
    const onSwUpdate = () => setUpdateReady(true)
    window.addEventListener('lc:sw-update-available', onSwUpdate)
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (reg?.waiting && navigator.serviceWorker.controller) {
            setUpdateReady(true)
          }
        })
        .catch(() => {})
    }
    return () => window.removeEventListener('lc:sw-update-available', onSwUpdate)
  }, [])

  useEffect(() => {
    if (!isTauriRuntime() || checkedDesktopUpdateRef.current) return
    checkedDesktopUpdateRef.current = true
    const timer = window.setTimeout(() => {
      void checkDesktopUpdate().then((res) => {
        if (res.status === 'available' && res.update) {
          setDesktopUpdateAvailable(res.update)
        }
      })
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!isDesktopVaultAvailable() || !user?.id) return
    const uid = user.id
    let active = true
    let backupTimer: number | null = null

    const runBackup = () => {
      if (!active) return
      void backupAccountToDesktopVault({
        userId: uid,
        profile: profile as unknown as Record<string, unknown> | null,
      })
    }

    if (!hydratedVaultUsersRef.current.has(uid)) {
      hydratedVaultUsersRef.current.add(uid)
      void restoreAccountFromDesktopVaultIfNeeded(uid).then((res) => {
        if (active && res.restored) {
          showToast('Restored your local workspace from your Windows AppData vault.', 'success')
        }
        backupTimer = window.setTimeout(runBackup, 3500)
      })
    } else {
      backupTimer = window.setTimeout(runBackup, 3500)
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        runBackup()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      active = false
      if (backupTimer !== null) window.clearTimeout(backupTimer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [user?.id, profile, syncSnap.lastSyncedAt, showToast])

  const applyAppUpdate = async () => {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration()
        if (reg?.waiting) {
          let reloaded = false
          navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (reloaded) return
            reloaded = true
            window.location.reload()
          })
          reg.waiting.postMessage({ type: 'SKIP_WAITING' })
          return
        }
      } catch {
        // fallback reload
      }
    }
    window.location.reload()
  }

  useEffect(() => {
    setMobileMenuOpen(false)
    setNotifOpen(false)
  }, [location.pathname, location.search])

  useEffect(() => {
    if (!notifOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [notifOpen])

  useEffect(() => {
    if (!supabase || !user) {
      setNotifications([])
      return
    }
    let active = true
    supabase
      .from('notifications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(12)
      .then(({ data }) => {
        if (active && data) setNotifications(data as NotificationItem[])
      })
    return () => {
      active = false
    }
  }, [user?.id])

  const unreadCount = notifications.filter((n) => !n.is_read).length + syncConflicts.length

  const handleSearch = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = searchQuery.trim()
    requestNavigation(trimmed ? `/songs?q=${encodeURIComponent(trimmed)}` : '/songs')
  }

  const handleInstallClick = async () => {
    const res = await promptInstall()
    if (res === 'ios') setIosHelpOpen(true)
  }

  const markNotificationRead = async (notifId: string, nextRead = true) => {
    if (!supabase || !user) return
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: nextRead })
      .eq('id', notifId)
      .eq('user_id', user.id)
    if (error) {
      showToast('Could not update notification status.', 'error')
      return
    }
    setNotifications((prev) => prev.map((n) => (n.id === notifId ? { ...n, is_read: nextRead } : n)))
  }

  const deleteNotification = async (notifId: string) => {
    if (!supabase || !user) return
    const { error } = await supabase
      .from('notifications')
      .delete()
      .eq('id', notifId)
      .eq('user_id', user.id)
    if (error) {
      showToast('Could not clear notification.', 'error')
      return
    }
    setNotifications((prev) => prev.filter((n) => n.id !== notifId))
    showToast('Notification cleared.', 'info')
  }

  const markAllRead = async () => {
    if (!supabase || !user) return
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', user.id)
      .eq('is_read', false)
    if (error) {
      showToast('Could not mark notifications as read.', 'error')
      return
    }
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })))
    showToast('All notifications marked as read.', 'success')
  }

  const clearAllNotifications = async () => {
    if (!supabase || !user || notifications.length === 0) return
    const { error } = await supabase
      .from('notifications')
      .delete()
      .eq('user_id', user.id)
    if (error) {
      showToast('Could not clear notifications.', 'error')
      return
    }
    setNotifications([])
    showToast('All notifications cleared.', 'info')
  }

  return (
    <div className="min-h-screen flex bg-[var(--lc-bg)] text-[var(--lc-text)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[var(--lc-border)] bg-[var(--lc-surface)]/95 backdrop-blur-xl z-30">
        <div className="flex items-center gap-3 px-5 h-16 border-b border-[var(--lc-border)]">
          <GuardedLink to="/" className="flex items-center gap-2.5 group">
            <img src="/icons/icon.svg" alt="LyricalChurch" className="h-9 w-9 rounded-xl shadow-md" />
            <div>
              <span className="block font-bold tracking-tight text-base leading-none">LyricalChurch</span>
              <span className="text-[11px] text-[#C4A5FF] font-medium">Worship Media Studio</span>
            </div>
          </GuardedLink>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Primary Navigation">
          {PRIMARY_NAV_ITEMS.map((item) => {
            const Icon = item.icon
            return (
              <GuardedNavLink
                key={item.to}
                to={item.to}
                end={item.exact}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium transition-all',
                    isActive
                      ? 'bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white shadow-md shadow-[#7041A5]/25'
                      : 'text-[var(--lc-text-muted)] hover:bg-[#7041A5]/10 hover:text-[var(--lc-text)]'
                  )
                }
              >
                <Icon className="h-4.5 w-4.5 shrink-0" />
                <span>{item.label}</span>
              </GuardedNavLink>
            )
          })}
          <div className="pt-3 mt-2 border-t border-[var(--lc-border)] space-y-0.5">
            <p className="px-3.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--lc-text-muted)]/70">
              Team &amp; Account
            </p>
            {SECONDARY_NAV_ITEMS.map((item) => {
              const Icon = item.icon
              return (
                <GuardedNavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-xl px-3.5 py-1.5 text-xs font-medium transition-all',
                      isActive
                        ? 'bg-[#7041A5]/25 text-[#C4A5FF]'
                        : 'text-[var(--lc-text-muted)] hover:bg-[#7041A5]/10 hover:text-[var(--lc-text)]'
                    )
                  }
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </GuardedNavLink>
              )
            })}
          </div>
          {isPlatformModerator ? (
            <GuardedNavLink
              to="/admin"
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all border border-[#8B5CF6]/30 mt-2',
                  isActive
                    ? 'bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white shadow-md shadow-[#7041A5]/25'
                    : 'text-[#C4A5FF] bg-[#7041A5]/10 hover:bg-[#7041A5]/20'
                )
              }
            >
              <ShieldCheck className="h-4.5 w-4.5 shrink-0" />
              <span>Admin Console</span>
            </GuardedNavLink>
          ) : null}
        </nav>

        <div className="p-3 border-t border-[var(--lc-border)] space-y-2">
          {canInstall && !isInstalled ? (
            <button
              type="button"
              onClick={handleInstallClick}
              title="Install web application on this device (PWA)"
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/15 px-3 py-2 text-xs font-semibold text-[#C4A5FF] hover:bg-[#7041A5]/25 transition"
            >
              <Download className="h-4 w-4" />
              Install Web App (PWA)
            </button>
          ) : null}

          {!isTauriRuntime() ? (
            <a
              href={WINDOWS_INSTALLER_DOWNLOAD_URL}
              download="LyricalChurch_2.0.0_x64-setup.exe"
              target="_blank"
              rel="noopener noreferrer"
              title="Download standalone Windows Desktop Installer (.exe via GitHub Releases)"
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs font-semibold hover:border-[#8B5CF6] transition"
            >
              <Laptop className="h-4 w-4 text-[#C4A5FF]" />
              Download Windows App (.exe)
            </a>
          ) : null}

          <GuardedLink
            to={user ? '/studio?blank=1' : '/auth'}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-2.5 text-xs font-semibold transition shadow-sm"
          >
            <Sparkles className="h-4 w-4" />
            {user ? 'New Slide Deck' : 'Sign In / Create Account'}
          </GuardedLink>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col lg:pl-64 min-w-0 overflow-x-clip pb-20 lg:pb-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 h-16 border-b border-[var(--lc-border)] bg-[var(--lc-surface)]/85 backdrop-blur-xl px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 lg:hidden min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="p-2 rounded-xl hover:bg-[#7041A5]/15 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <GuardedLink to="/" className="flex items-center gap-2 min-w-0">
              <img src="/icons/icon.svg" alt="LyricalChurch" className="h-7 w-7 rounded-lg shrink-0" />
              <span className="font-bold text-sm truncate">LyricalChurch</span>
            </GuardedLink>
          </div>

          <form onSubmit={handleSearch} className="hidden sm:flex flex-1 max-w-md relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--lc-text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search worship songs, artists, templates, ministries..."
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-10 pr-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
            />
          </form>

          <div className="flex items-center gap-2">
            <SyncStatusIndicator />
            {canInstall && !isInstalled ? (
              <button
                type="button"
                onClick={handleInstallClick}
                title="Install PWA"
                className="sm:hidden flex items-center gap-1 rounded-xl border border-[#8B5CF6]/40 bg-[#7041A5]/15 px-2.5 py-1.5 text-xs font-medium text-[#C4A5FF]"
              >
                <Download className="h-3.5 w-3.5" />
                Install
              </button>
            ) : null}

            <button
              type="button"
              onClick={toggleTheme}
              title={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
              aria-label="Toggle theme"
              className="p-2 rounded-xl border border-[var(--lc-border)] hover:bg-[#7041A5]/15 transition"
            >
              {resolvedTheme === 'dark' ? <Sun className="h-4 w-4 text-[#C4A5FF]" /> : <Moon className="h-4 w-4 text-[#7041A5]" />}
            </button>

            <div ref={notifContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="Notifications"
                title="Notifications"
                className="relative p-2 rounded-xl border border-[var(--lc-border)] hover:bg-[#7041A5]/15 transition"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 ? (
                  <span className="absolute -top-1 -right-1 h-4 min-w-4 px-1 rounded-full bg-[#8B5CF6] text-[10px] font-bold text-white flex items-center justify-center">
                    {unreadCount}
                  </span>
                ) : null}
              </button>

              {notifOpen ? (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] lc-card p-3 shadow-2xl z-40">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--lc-border)]">
                    <span className="text-xs font-semibold">Notifications</span>
                    <div className="flex items-center gap-2.5 text-[11px]">
                      {notifications.some((n) => !n.is_read) ? (
                        <button
                          type="button"
                          onClick={() => void markAllRead()}
                          className="text-[#C4A5FF] hover:underline font-medium"
                        >
                          Mark all read
                        </button>
                      ) : null}
                      {notifications.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => void clearAllNotifications()}
                          className="text-red-300 hover:underline font-medium"
                        >
                          Clear all
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[var(--lc-border)]">
                    {syncConflicts.map((conflict) => {
                      const localMs = Date.parse(conflict.localUpdatedAt)
                      const remoteMs = conflict.conflictInfo?.remoteUpdatedAt
                        ? Date.parse(conflict.conflictInfo.remoteUpdatedAt)
                        : 0
                      const remoteNewer = !Number.isNaN(remoteMs) && !Number.isNaN(localMs) && remoteMs > localMs
                      return (
                        <div key={conflict.operationId} className="py-2.5 text-xs space-y-2 bg-amber-500/5 -mx-2 px-2 rounded-lg">
                          <div className="flex items-start gap-1.5 font-semibold text-amber-300">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <span>Version Decision Needed ({conflict.entityType.replace('_', ' ')})</span>
                          </div>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            Your device: {new Date(conflict.localUpdatedAt).toLocaleString()} {!remoteNewer ? '(Newer)' : '(Older)'}
                            {' • '}
                            Cloud: {conflict.conflictInfo?.remoteUpdatedAt ? `${new Date(conflict.conflictInfo.remoteUpdatedAt).toLocaleString()} ${remoteNewer ? '(Newer)' : '(Older)'}` : 'Deleted'}
                          </p>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              disabled={resolvingConflictId === conflict.operationId}
                              onClick={() => void resolveConflictFromNotif(conflict, 'keep_local')}
                              className="flex-1 rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white py-1 text-[11px] font-semibold"
                            >
                              Keep Local
                            </button>
                            <button
                              type="button"
                              disabled={resolvingConflictId === conflict.operationId}
                              onClick={() => void resolveConflictFromNotif(conflict, 'use_remote')}
                              className="flex-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] py-1 text-[11px] font-semibold"
                            >
                              Use Cloud
                            </button>
                          </div>
                        </div>
                      )
                    })}
                    {notifications.length === 0 && syncConflicts.length === 0 ? (
                      <p className="py-6 text-center text-xs text-[var(--lc-text-muted)]">
                        {user ? 'No notifications yet.' : 'Sign in to receive collaboration and team notifications.'}
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={cn(
                            'py-2.5 text-xs space-y-1 transition rounded-lg px-2 -mx-1',
                            !n.is_read ? 'bg-[#7041A5]/12 border-l-2 border-[#8B5CF6]' : 'opacity-75'
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                {!n.is_read ? (
                                  <span className="h-2 w-2 rounded-full bg-[#8B5CF6] shrink-0" title="Unread" />
                                ) : null}
                                {n.link_url ? (
                                  <GuardedLink
                                    to={n.link_url}
                                    onClick={() => {
                                      setNotifOpen(false)
                                    }}
                                    className="font-semibold text-[#C4A5FF] hover:underline truncate block"
                                  >
                                    {n.title}
                                  </GuardedLink>
                                ) : (
                                  <p className="font-semibold truncate">{n.title}</p>
                                )}
                              </div>
                              {n.body ? <p className="text-[var(--lc-text-muted)] text-[11px] mt-0.5">{n.body}</p> : null}
                            </div>
                            <div className="flex items-center gap-1 shrink-0 text-[10px]">
                              <button
                                type="button"
                                onClick={() => void markNotificationRead(n.id, !n.is_read)}
                                title={n.is_read ? 'Mark unread' : 'Mark as read'}
                                className="rounded border border-[var(--lc-border)] hover:border-[#8B5CF6] px-1.5 py-0.5 font-medium"
                              >
                                {n.is_read ? 'Unread' : 'Read'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteNotification(n.id)}
                                title="Clear notification"
                                aria-label="Clear notification"
                                className="p-0.5 rounded text-[var(--lc-text-muted)] hover:text-red-300"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </div>

            {user ? (
              <ProfileDropdown user={user} profile={profile} onSignOut={signOut} />
            ) : (
              <GuardedLink
                to="/auth"
                className="flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3.5 py-2 text-xs font-semibold transition"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign In</span>
              </GuardedLink>
            )}
          </div>
        </header>

        {/* Unconfigured Supabase notice */}
        {!isConfigured ? (
          <div className="px-4 sm:px-6 pt-4">
            <SupabaseSetupBanner />
          </div>
        ) : null}

        {desktopUpdateAvailable ? (
          <div className="px-4 sm:px-6 pt-3">
            <div className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/20 px-4 py-2.5 text-xs text-purple-100 flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                LyricalChurch Desktop <strong>v{desktopUpdateAvailable.version}</strong> is available (Ed25519 signature-verified).
              </span>
              <div className="flex items-center gap-2">
                <GuardedLink
                  to="/settings#desktop-updater"
                  onClick={() => setDesktopUpdateAvailable(null)}
                  className="rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1 font-semibold"
                >
                  Install Update
                </GuardedLink>
                <button
                  type="button"
                  onClick={() => setDesktopUpdateAvailable(null)}
                  className="text-[11px] underline text-purple-200/80"
                >
                  Later
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {updateReady ? (
          <div className="px-4 sm:px-6 pt-3">
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-xs text-emerald-100 flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                A new version of LyricalChurch is ready to activate. Refresh now to apply the latest update.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void applyAppUpdate()}
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1 font-semibold"
                >
                  Refresh &amp; Update
                </button>
                <button
                  type="button"
                  onClick={() => setUpdateReady(false)}
                  className="text-[11px] underline text-emerald-200/80"
                >
                  Later
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Page Body */}
        <main className="flex-1 px-4 sm:px-6 py-6 max-w-[1440px] w-full mx-auto">{children}</main>

        {/* Compact Global Footer & Ownership Attribution */}
        <footer className="border-t border-[var(--lc-border)] bg-[var(--lc-surface)]/75 px-4 sm:px-6 pt-3 pb-20 lg:pb-3 text-[11px] text-[var(--lc-text-muted)]">
          <div className="max-w-[1440px] mx-auto flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-snug min-w-0">
              <span className="truncate">{rightsStatement}</span>
              <span className="hidden sm:inline text-[var(--lc-border)]">•</span>
              <GuardedLink
                to="/creator/ashlon-braganca"
                className="text-[#C4A5FF] hover:underline font-semibold shrink-0"
              >
                Founded by @ashlon-braganca
              </GuardedLink>
            </div>
            <nav aria-label="Footer links" className="flex flex-wrap items-center gap-x-3.5 gap-y-1 shrink-0 font-semibold">
              <GuardedLink to="/contact" className="text-[#C4A5FF] hover:underline">
                Contact &amp; Leadership Tree
              </GuardedLink>
              <GuardedLink to="/prayers" className="hover:text-[var(--lc-text)]">
                Prayers
              </GuardedLink>
              <GuardedLink to="/testimonies" className="hover:text-[var(--lc-text)]">
                Testimonies
              </GuardedLink>
              <GuardedLink to="/discover" className="hover:text-[var(--lc-text)]">
                Discover
              </GuardedLink>
              <GuardedLink to="/songs" className="hover:text-[var(--lc-text)]">
                Song Library
              </GuardedLink>
            </nav>
          </div>
        </footer>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-16 border-t border-[var(--lc-border)] bg-[var(--lc-surface)]/95 backdrop-blur-xl grid grid-cols-5"
      >
        {[
          { to: '/', label: 'Home', icon: Home, exact: true },
          { to: '/songs', label: 'Songs', icon: Music2 },
          { to: '/bible', label: 'Bible', icon: BookOpen },
          { to: '/presentations', label: 'Decks', icon: FolderKanban },
          { to: '/studio', label: 'Editor', icon: Presentation },
        ].map((item) => {
          const Icon = item.icon
          return (
            <GuardedNavLink
              key={item.to}
              to={item.to}
              end={item.exact}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center gap-1 text-[11px] font-medium',
                  isActive ? 'text-[#C4A5FF]' : 'text-[var(--lc-text-muted)]'
                )
              }
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
            </GuardedNavLink>
          )
        })}
      </nav>

      {/* Mobile Slide-Out Drawer */}
      {mobileMenuOpen ? (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[82vw] bg-[var(--lc-surface)] h-full p-4 flex flex-col border-r border-[var(--lc-border)] z-10">
            <div className="flex items-center justify-between pb-4 border-b border-[var(--lc-border)]">
              <div className="flex items-center gap-2">
                <img src="/icons/icon.svg" alt="LyricalChurch" className="h-8 w-8 rounded-lg" />
                <span className="font-bold">LyricalChurch</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
                className="p-1.5 rounded-lg hover:bg-[#7041A5]/15"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSearch} className="mt-3 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--lc-text-muted)]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search songs, templates..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-9 pr-3 py-2 text-xs"
              />
            </form>

            <div className="mt-4 flex-1 overflow-y-auto space-y-1">
              {PRIMARY_NAV_ITEMS.map((item) => {
                const Icon = item.icon
                return (
                  <GuardedNavLink
                    key={item.to}
                    to={item.to}
                    end={item.exact}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium',
                        isActive
                          ? 'bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white'
                          : 'text-[var(--lc-text-muted)]'
                      )
                    }
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </GuardedNavLink>
                )
              })}
              <div className="pt-2 mt-2 border-t border-[var(--lc-border)] space-y-0.5">
                <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--lc-text-muted)]/70">
                  Team &amp; Account
                </p>
                {SECONDARY_NAV_ITEMS.map((item) => {
                  const Icon = item.icon
                  return (
                    <GuardedNavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-3 rounded-xl px-3 py-1.5 text-xs font-medium',
                          isActive ? 'bg-[#7041A5]/25 text-[#C4A5FF]' : 'text-[var(--lc-text-muted)]'
                        )
                      }
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{item.label}</span>
                    </GuardedNavLink>
                  )
                })}
              </div>
              {isPlatformModerator ? (
                <GuardedNavLink
                  to="/admin"
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium border border-[#8B5CF6]/30',
                      isActive ? 'bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white' : 'text-[#C4A5FF]'
                    )
                  }
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Admin Console</span>
                </GuardedNavLink>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* iOS PWA Install Modal */}
      {iosHelpOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="lc-card max-w-sm w-full p-5 space-y-3">
            <h3 className="font-bold text-base">Install LyricalChurch on iPhone / iPad</h3>
            <p className="text-sm text-[var(--lc-text-muted)]">
              Tap the <strong>Share</strong> icon in Safari, then choose <strong>Add to Home Screen</strong> to install
              LyricalChurch as a standalone app.
            </p>
            <button
              type="button"
              onClick={() => setIosHelpOpen(false)}
              className="w-full rounded-xl bg-[#7041A5] text-white py-2 text-sm font-semibold"
            >
              Got it
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
