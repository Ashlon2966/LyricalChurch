import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { LoadingState } from '../ui/StateViews'

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, isPasswordRecovery } = useAuth()
  const location = useLocation()

  if (loading) {
    return <LoadingState label="Verifying authenticated session..." />
  }

  if (isPasswordRecovery) {
    return <Navigate to="/auth?mode=reset" replace />
  }

  if (!user) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`)
    return <Navigate to={`/auth?redirect=${redirect}`} replace />
  }

  return <>{children}</>
}
