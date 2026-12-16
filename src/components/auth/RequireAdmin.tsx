import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { supabase } from '../../lib/supabase'
import { LoadingState } from '../ui/StateViews'

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, loading, rolesLoaded, isPlatformModerator, isSuspended } = useAuth()
  const [serverVerified, setServerVerified] = useState<boolean | null>(null)

  useEffect(() => {
    if (!supabase || !user || !rolesLoaded) {
      return
    }
    let active = true
    supabase
      .rpc('is_platform_moderator', { uid: user.id })
      .then(({ data, error }) => {
        if (!active) return
        setServerVerified(Boolean(!error && data))
      })
    return () => {
      active = false
    }
  }, [user, rolesLoaded])

  if (loading || (user && (!rolesLoaded || serverVerified === null))) {
    return <LoadingState label="Verifying administrator permissions..." />
  }

  if (!user) {
    return <Navigate to="/auth?redirect=%2Fadmin" replace />
  }

  if (isSuspended || !isPlatformModerator || !serverVerified) {
    return (
      <div className="max-w-lg mx-auto my-12 lc-card p-6 space-y-4 text-center">
        <div className="h-12 w-12 rounded-2xl bg-red-500/15 border border-red-500/35 text-red-400 flex items-center justify-center mx-auto">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold">Administrator Access Required</h1>
        <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
          This area is protected by database role verification. Only authorized Super Admins, Admins, and Moderators can access `/admin`.
        </p>
        <Link
          to="/"
          className="inline-block rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-5 py-2.5 text-xs font-semibold transition"
        >
          Return Home
        </Link>
      </div>
    )
  }

  return <>{children}</>
}
