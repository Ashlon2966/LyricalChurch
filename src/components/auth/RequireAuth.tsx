import type { ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { LoadingState } from '../ui/StateViews'

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, profile, rolesLoaded, isSuspended, loading, isPasswordRecovery, signOut } = useAuth()
  const location = useLocation()

  if (loading || (user && !rolesLoaded)) {
    return <LoadingState label="Verifying authenticated session..." />
  }

  if (isPasswordRecovery) {
    return <Navigate to="/auth?mode=reset" replace />
  }

  if (!user) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`)
    return <Navigate to={`/auth?redirect=${redirect}`} replace />
  }

  if (isSuspended && location.pathname !== '/account') {
    return (
      <div className="max-w-lg mx-auto my-12 lc-card p-6 space-y-4 text-center">
        <div className="h-12 w-12 rounded-2xl bg-red-500/15 border border-red-500/35 text-red-400 flex items-center justify-center mx-auto">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold">Account Suspended</h1>
        <p className="text-xs sm:text-sm text-[var(--lc-text-muted)] leading-relaxed">
          {profile?.suspended_reason
            ? `Reason: ${profile.suspended_reason}`
            : 'Your account has been suspended by a platform administrator. Your previously saved songs, workspaces, and data are preserved, but interactive write access is currently disabled.'}
        </p>
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <Link
            to="/account"
            className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
          >
            View Account Status
          </Link>
          <button
            type="button"
            onClick={() => void signOut()}
            className="rounded-xl border border-[var(--lc-border)] px-4 py-2 text-xs font-semibold"
          >
            Sign Out
          </button>
        </div>
      </div>
    )
  }

  return <>{children}</>
}
