import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  Bell,
  BookHeart,
  ChevronDown,
  Edit3,
  HelpCircle,
  KeyRound,
  Laptop,
  LogOut,
  Music2,
  Palette,
  Shield,
  ShieldAlert,
  User,
  UserCircle2,
} from 'lucide-react'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { useAuth } from '../../contexts/AuthContext'
import { GuardedLink, useNavigationGuard } from '../../contexts/NavigationGuardContext'
import { buildProfileMenuTargets } from '../../lib/navigationGuard'
import type { Profile } from '../../types/database'

export function ProfileDropdown({
  user,
  profile,
  onSignOut,
}: {
  user: SupabaseUser
  profile: Profile | null
  onSignOut: () => Promise<void> | void
}) {
  const [open, setOpen] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const location = useLocation()
  const { requestNavigation } = useNavigationGuard()
  const { isPlatformModerator } = useAuth()

  const targets = buildProfileMenuTargets(profile, {
    isModeratorOrAdmin: isPlatformModerator,
  })
  const displayLabel = profile?.display_name?.trim() || profile?.full_name?.trim() || user.email || 'Account'
  const initial = displayLabel[0]?.toUpperCase() || 'U'
  const showAvatar = Boolean(profile?.avatar_url && !avatarFailed)

  // Reset avatar fallback when avatar URL changes
  useEffect(() => {
    setAvatarFailed(false)
  }, [profile?.avatar_url])

  // Close dropdown automatically on route changes
  useEffect(() => {
    setOpen(false)
  }, [location.pathname, location.search, location.hash])

  // Close on outside click or Escape key
  useEffect(() => {
    if (!open) return

    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const itemCls =
    'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-medium hover:bg-[#7041A5]/15 hover:text-[#C4A5FF] transition'

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Open account menu"
        className="flex items-center gap-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 sm:px-2.5 py-1.5 hover:border-[#8B5CF6]/55 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]"
      >
        {showAvatar ? (
          <img
            src={profile!.avatar_url}
            alt={displayLabel}
            onError={() => setAvatarFailed(true)}
            className="h-6 w-6 rounded-full object-cover shrink-0"
          />
        ) : (
          <div className="h-6 w-6 rounded-full bg-[#7041A5] text-white text-xs font-bold flex items-center justify-center shrink-0">
            {initial}
          </div>
        )}
        <span className="hidden md:inline text-xs font-medium max-w-[120px] truncate">{displayLabel}</span>
        <ChevronDown className={`h-3.5 w-3.5 text-[var(--lc-text-muted)] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Account options"
          className="absolute right-0 mt-2 w-64 max-w-[88vw] max-h-[82vh] overflow-y-auto lc-card p-2 shadow-2xl z-50 space-y-1 border-[#8B5CF6]/35"
        >
          <div className="px-2.5 py-2 border-b border-[var(--lc-border)]">
            <p className="text-xs font-bold truncate">{displayLabel}</p>
            <p className="text-[11px] text-[var(--lc-text-muted)] truncate">
              {profile?.username ? `@${profile.username} • ` : ''}
              {user.email}
            </p>
          </div>

          <div className="space-y-0.5 pt-0.5">
            <GuardedLink to={targets.viewProfileTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <User className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>View Profile</span>
            </GuardedLink>
            <GuardedLink to={targets.editProfileTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <Edit3 className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>Edit Profile</span>
            </GuardedLink>
            <GuardedLink to={targets.myJournalTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <BookHeart className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>My Journal</span>
            </GuardedLink>
            <GuardedLink to={targets.myContributionsTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <Music2 className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>My Contributions</span>
            </GuardedLink>
          </div>

          <div className="pt-1 border-t border-[var(--lc-border)] space-y-0.5">
            <GuardedLink to={targets.accountSettingsTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <UserCircle2 className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>My Account Settings</span>
            </GuardedLink>
            <GuardedLink to={targets.securitySettingsTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <KeyRound className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>Security Settings</span>
            </GuardedLink>
            <GuardedLink to={targets.appearanceSettingsTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <Palette className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>Appearance Settings</span>
            </GuardedLink>
            <GuardedLink to={targets.notificationPrefsTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <Bell className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>Notification Preferences</span>
            </GuardedLink>
            <GuardedLink to={targets.sessionDeviceTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <Laptop className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>Session &amp; Device Sync</span>
            </GuardedLink>
            <GuardedLink to={targets.helpSupportTo} role="menuitem" onClick={() => setOpen(false)} className={itemCls}>
              <HelpCircle className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span>Help &amp; Support</span>
            </GuardedLink>
          </div>

          {targets.adminConsoleTo ? (
            <div className="pt-1 border-t border-[var(--lc-border)]">
              <GuardedLink
                to={targets.adminConsoleTo}
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#C4A5FF] bg-[#7041A5]/15 hover:bg-[#7041A5]/25 transition"
              >
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>Admin &amp; Moderation Console</span>
              </GuardedLink>
            </div>
          ) : null}

          {profile?.account_status === 'suspended' ? (
            <div className="px-2.5 py-1 text-[10px] text-amber-300 flex items-center gap-1.5">
              <Shield className="h-3 w-3 shrink-0" /> Account restricted
            </div>
          ) : null}

          <div className="pt-1 border-t border-[var(--lc-border)]">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                requestNavigation(async () => {
                  await onSignOut()
                })
              }}
              className="w-full flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/15 transition"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span>Sign Out / Logout</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
