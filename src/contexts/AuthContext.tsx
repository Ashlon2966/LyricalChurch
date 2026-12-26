import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import {
  buildEmailChangeCallbackUrl,
  buildOAuthCallbackUrl,
  buildPasswordRecoveryUrl,
  buildSignupCallbackUrl,
} from '../lib/appOrigin'
import { AuthFetchCoordinator, stabilizeUserReference } from '../lib/authSessionStabilizer'
import {
  ensureVerifiedCallerProfile,
  updateOwnProfileSafely,
  type ProfileRecoveryClient,
} from '../lib/profileRecovery'
import { isTauriRuntime } from '../lib/runtime'
import { normalizeUsername } from '../lib/username'
import { syncOwnerIdentityToContactConfig } from '../lib/platformUiSettings'
import { getSupabaseErrorMessage, isSupabaseConfigured, supabase } from '../lib/supabase'
import { clearAllGoogleDriveTokens } from '../lib/googleDrive'
import { backupAccountToDesktopVault, isDesktopVaultAvailable } from '../lib/desktopVault'
import { lockSessionLocalPointers } from '../services/localCache'
import { appSyncCoordinator } from '../services/syncEngine'
import type { PlatformRole, Profile } from '../types/database'

interface AuthResult {
  error: string | null
  warning?: string | null
  needsEmailConfirmation?: boolean
}

export interface AuthProviderFlags {
  email: boolean
  google: boolean
  azure: boolean
  apple: boolean
}

interface AuthContextValue {
  user: User | null
  session: Session | null
  profile: Profile | null
  roles: PlatformRole[]
  rolesLoaded: boolean
  isPlatformOwner: boolean
  superadminSlot: number | null
  isSuperAdmin: boolean
  isPlatformAdmin: boolean
  isPlatformModerator: boolean
  isSuspended: boolean
  loading: boolean
  isConfigured: boolean
  isOnline: boolean
  isPasswordRecovery: boolean
  providersEnabled: AuthProviderFlags
  signIn: (email: string, password: string) => Promise<AuthResult>
  signUp: (email: string, password: string, fullName: string, churchName?: string, username?: string) => Promise<AuthResult>
  signInWithGoogle: () => Promise<AuthResult>
  signInWithProvider: (provider: 'google' | 'azure' | 'apple') => Promise<AuthResult>
  sendPasswordReset: (email: string) => Promise<AuthResult>
  updatePassword: (newPassword: string) => Promise<AuthResult>
  requestEmailChange: (newEmail: string, currentPassword?: string) => Promise<AuthResult & { confirmationPending?: boolean }>
  clearPasswordRecovery: () => void
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
  updateProfile: (patch: Partial<Profile>) => Promise<AuthResult>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [roles, setRoles] = useState<PlatformRole[]>([])
  const [isPlatformOwner, setIsPlatformOwner] = useState(false)
  const [superadminSlot, setSuperadminSlot] = useState<number | null>(null)
  const [rolesLoaded, setRolesLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false)
  const [providersEnabled, setProvidersEnabled] = useState<AuthProviderFlags>({
    email: true,
    google: false,
    azure: false,
    apple: false,
  })
  const authCoordRef = useRef(new AuthFetchCoordinator())
  const activeProfileOwnerRef = useRef<string | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true)
      void appSyncCoordinator.handleConnectivityChange(true)
    }
    const handleOffline = () => {
      setIsOnline(false)
      void appSyncCoordinator.handleConnectivityChange(false)
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  // Query Supabase live auth settings to detect which OAuth providers are actually enabled
  useEffect(() => {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
    if (!isSupabaseConfigured || !url || !key || !isOnline) return
    fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.external) {
          setProvidersEnabled({
            email: Boolean(data.external.email ?? true),
            google: Boolean(data.external.google),
            azure: Boolean(data.external.azure),
            apple: Boolean(data.external.apple),
          })
        }
      })
      .catch(() => {
        // Offline or unreachable; keep conservative defaults
      })
  }, [isOnline])

  const fetchProfile = useCallback(async (userId: string, options: { force?: boolean } = {}) => {
    const sb = supabase
    if (!sb) {
      setRolesLoaded(true)
      return
    }
    const coord = authCoordRef.current
    await coord.runProfileLoad(
      userId,
      async () => {
        const startEpoch = coord.getEpoch()
        try {
          const [profileRes, { data: roleRows }, ownerRes, slotRes] = await Promise.all([
            ensureVerifiedCallerProfile(sb as unknown as ProfileRecoveryClient, userId),
            sb.from('user_roles').select('role').eq('user_id', userId),
            sb.rpc('is_platform_owner', { uid: userId }).then((r) => r, () => ({ data: false, error: null })),
            sb.rpc('get_caller_superadmin_slot').then((r) => r, () => ({ data: null, error: null })),
          ])

          // Discard stale response if user signed out or switched accounts mid-flight
          if (!mountedRef.current || coord.getEpoch() !== startEpoch) return

          if (profileRes.ok && profileRes.user.id === userId) {
            activeProfileOwnerRef.current = profileRes.user.id
            setProfile(profileRes.profile as unknown as Profile)
          } else if (
            profileRes.ok ||
            (profileRes.reason !== 'network' && profileRes.reason !== 'offline') ||
            activeProfileOwnerRef.current !== userId
          ) {
            activeProfileOwnerRef.current = null
            setProfile(null)
          }

          if (Array.isArray(roleRows) && profileRes.ok) {
            setRoles(roleRows.map((r) => r.role as PlatformRole))
          } else if (!profileRes.ok && profileRes.reason === 'session_invalid') {
            setRoles([])
          } else if (Array.isArray(roleRows)) {
            setRoles(roleRows.map((r) => r.role as PlatformRole))
          } else {
            setRoles([])
          }
          setIsPlatformOwner(Boolean(!ownerRes.error && ownerRes.data))
          setSuperadminSlot(
            !slotRes.error && typeof slotRes.data === 'number' ? slotRes.data : null
          )
        } catch {
          if (!mountedRef.current || coord.getEpoch() !== startEpoch) return
          activeProfileOwnerRef.current = null
          setProfile(null)
          setRoles([])
          setIsPlatformOwner(false)
          setSuperadminSlot(null)
        } finally {
          if (mountedRef.current && coord.getEpoch() === startEpoch) {
            setRolesLoaded(true)
          }
        }
      },
      options
    )
  }, [])

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }

    let active = true
    const coord = authCoordRef.current

    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return
      let validSession = data.session

      // When online, verify session JWT against Supabase Auth server (only revoke on genuine auth rejection, not transient network hiccups)
      if (validSession && navigator.onLine && supabase) {
        try {
          const { error: userErr } = await supabase.auth.getUser()
          if (userErr) {
            const status = (userErr as { status?: number }).status
            const msg = String(userErr.message || '')
            const isExplicitInvalidAuth =
              status === 401 ||
              status === 403 ||
              /invalid.*jwt|jwt.*expired|user.*not.*found|session.*not.*found|refresh.*token/i.test(msg)
            if (isExplicitInvalidAuth) {
              await lockSessionLocalPointers(validSession.user.id)
              await supabase.auth.signOut()
              validSession = null
            }
          }
        } catch {
          // Keep session on transient network error
        }
      }

      if (!active) return
      const nextUid = validSession?.user?.id ?? null
      setSession(validSession)
      setUser((prev) => stabilizeUserReference(prev, validSession?.user ?? null))
      if (nextUid) {
        if (activeProfileOwnerRef.current && activeProfileOwnerRef.current !== nextUid) {
          activeProfileOwnerRef.current = null
          setProfile(null)
          setRoles([])
          setIsPlatformOwner(false)
          setSuperadminSlot(null)
          setRolesLoaded(false)
        }
        if (coord.shouldFetchProfile('BOOTSTRAP', nextUid)) {
          await fetchProfile(nextUid)
        }
        if (coord.shouldSyncActiveUser(nextUid)) {
          void appSyncCoordinator.setActiveUser(nextUid)
        }
      } else {
        activeProfileOwnerRef.current = null
        setProfile(null)
        coord.resetForSignOut()
        if (coord.shouldSyncActiveUser(null)) {
          void appSyncCoordinator.setActiveUser(null)
        }
      }
      if (active) setLoading(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true)
      }
      setSession(nextSession)
      setUser((prev) => stabilizeUserReference(prev, nextSession?.user ?? null))
      const nextUid = nextSession?.user?.id ?? null

      if (nextUid) {
        if (activeProfileOwnerRef.current && activeProfileOwnerRef.current !== nextUid) {
          activeProfileOwnerRef.current = null
          setProfile(null)
          setRoles([])
          setIsPlatformOwner(false)
          setSuperadminSlot(null)
          setRolesLoaded(false)
        }
        const mappedEvent =
          event === 'INITIAL_SESSION' ||
          event === 'SIGNED_IN' ||
          event === 'TOKEN_REFRESHED' ||
          event === 'USER_UPDATED' ||
          event === 'PASSWORD_RECOVERY'
            ? event
            : 'SIGNED_IN'

        if (coord.shouldFetchProfile(mappedEvent, nextUid)) {
          void fetchProfile(nextUid, { force: mappedEvent === 'USER_UPDATED' })
        }
        if (coord.shouldSyncActiveUser(nextUid)) {
          void appSyncCoordinator.setActiveUser(nextUid)
        }
        window.dispatchEvent(new CustomEvent('lc-theme-sync', { detail: { userId: nextUid } }))
      } else {
        activeProfileOwnerRef.current = null
        coord.resetForSignOut()
        if (coord.shouldSyncActiveUser(null)) {
          void appSyncCoordinator.setActiveUser(null)
        }
        window.dispatchEvent(new CustomEvent('lc-theme-sync', { detail: { userId: null } }))
        setProfile(null)
        setRoles([])
        setIsPlatformOwner(false)
        setSuperadminSlot(null)
        setRolesLoaded(true)
      }
    })

    return () => {
      active = false
      listener.subscription.unsubscribe()
    }
  }, [fetchProfile])

  const notConfiguredError =
    'Supabase is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.local.'

  const signIn = async (email: string, password: string): Promise<AuthResult> => {
    if (!supabase) return { error: notConfiguredError }
    if (!navigator.onLine) {
      return { error: 'An internet connection is required to sign in to a new session.' }
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return { error: error ? getSupabaseErrorMessage(error) : null }
  }

  const signUp = async (
    email: string,
    password: string,
    fullName: string,
    churchName = '',
    username = ''
  ): Promise<AuthResult> => {
    if (!supabase) return { error: notConfiguredError }
    if (!navigator.onLine) {
      return { error: 'Cannot create a new account while offline. Please connect to the internet.' }
    }
    const cleanUsername = normalizeUsername(username)
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: buildSignupCallbackUrl(),
        data: {
          full_name: fullName,
          display_name: fullName || email.split('@')[0],
          church_name: churchName,
          ...(cleanUsername ? { username: cleanUsername } : {}),
        },
      },
    })
    if (error) return { error: getSupabaseErrorMessage(error) }
    return {
      error: null,
      needsEmailConfirmation: Boolean(data.user && !data.session),
    }
  }

  const signInWithProvider = async (provider: 'google' | 'azure' | 'apple'): Promise<AuthResult> => {
    if (!supabase) return { error: notConfiguredError }
    if (isTauriRuntime()) {
      return {
        error:
          'OAuth sign-in is pending deep-link configuration on the Windows desktop app. Please sign in with your email and password.',
      }
    }
    if (!navigator.onLine) {
      return { error: 'Internet connection required to sign in with OAuth.' }
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: buildOAuthCallbackUrl(),
      },
    })
    return { error: error ? getSupabaseErrorMessage(error) : null }
  }

  const signInWithGoogle = async () => signInWithProvider('google')

  const sendPasswordReset = async (email: string): Promise<AuthResult> => {
    if (!supabase) return { error: notConfiguredError }
    if (!navigator.onLine) {
      return { error: 'Internet connection required to send a password reset email.' }
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: buildPasswordRecoveryUrl(),
    })
    return { error: error ? getSupabaseErrorMessage(error) : null }
  }

  const updatePassword = async (newPassword: string): Promise<AuthResult> => {
    if (!supabase) return { error: notConfiguredError }
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (!error) setIsPasswordRecovery(false)
    return { error: error ? getSupabaseErrorMessage(error) : null }
  }

  const requestEmailChange = async (
    newEmail: string,
    currentPassword?: string
  ): Promise<AuthResult & { confirmationPending?: boolean }> => {
    if (!supabase || !user) return { error: notConfiguredError }
    if (!navigator.onLine) {
      return { error: 'Internet connection required to request an email address change.' }
    }
    const clean = newEmail.trim().toLowerCase()
    if (!clean) {
      return { error: 'New email address is required.' }
    }
    if (user.email && user.email.trim().toLowerCase() === clean) {
      return { error: 'New email address matches your current email.' }
    }
    const provider = user.app_metadata?.provider
    if ((!provider || provider === 'email') && user.email) {
      if (!currentPassword) {
        return { error: 'Please confirm your current password before changing your login email.' }
      }
      const { error: reauthErr } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      })
      if (reauthErr) {
        return { error: 'Current password verification failed. Email address was not changed.' }
      }
    }
    const { error } = await supabase.auth.updateUser(
      { email: clean },
      { emailRedirectTo: buildEmailChangeCallbackUrl() }
    )
    if (error) {
      return { error: getSupabaseErrorMessage(error) }
    }
    return { error: null, confirmationPending: true }
  }

  const clearPasswordRecovery = () => setIsPasswordRecovery(false)

  const signOut = async () => {
    const prevUserId = user?.id
    if (prevUserId && isDesktopVaultAvailable()) {
      await backupAccountToDesktopVault({
        userId: prevUserId,
        profile: profile as unknown as Record<string, unknown> | null,
      })
    }
    authCoordRef.current.resetForSignOut()
    authCoordRef.current.shouldSyncActiveUser(null)
    clearAllGoogleDriveTokens()
    await appSyncCoordinator.setActiveUser(null)
    await lockSessionLocalPointers(prevUserId)
    window.dispatchEvent(new CustomEvent('lc-theme-sync', { detail: { userId: null } }))
    activeProfileOwnerRef.current = null
    setProfile(null)
    setRoles([])
    setIsPlatformOwner(false)
    setSuperadminSlot(null)
    setRolesLoaded(false)
    setSession(null)
    setUser(null)
    setIsPasswordRecovery(false)
    if (supabase) {
      await supabase.auth.signOut()
    }
  }

  const refreshProfile = async () => {
    if (user) await fetchProfile(user.id, { force: true })
  }

  const updateProfile = async (patch: Partial<Profile>): Promise<AuthResult> => {
    if (!supabase || !user) return { error: notConfiguredError }
    const res = await updateOwnProfileSafely(
      supabase as unknown as ProfileRecoveryClient,
      user.id,
      patch as Record<string, unknown>
    )
    if (res.error) {
      if (/duplicate key|unique constraint|username/i.test(res.error)) {
        return { error: 'That username is already taken. Try one of the suggested alternatives.' }
      }
      return { error: res.error }
    }
    if (res.data) {
      activeProfileOwnerRef.current =
        typeof res.data.id === 'string' && res.data.id ? res.data.id : user.id
      const savedProf = res.data as unknown as Profile
      setProfile(savedProf)
      if (isPlatformOwner) {
        void syncOwnerIdentityToContactConfig(savedProf)
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('lc-profile-updated', {
            detail: {
              userId: user.id,
              username: savedProf.username ?? null,
            },
          })
        )
      }
    }
    return { error: null, warning: res.warning ?? null }
  }

  const isSuspended = !isPlatformOwner && profile?.account_status === 'suspended'
  const isSuperAdmin =
    !isSuspended &&
    (isPlatformOwner || roles.includes('owner') || roles.includes('super_admin'))
  const isPlatformAdmin = !isSuspended && (isSuperAdmin || roles.includes('admin'))
  const isPlatformModerator = !isSuspended && (isPlatformAdmin || roles.includes('moderator'))

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        roles,
        rolesLoaded,
        isPlatformOwner,
        superadminSlot,
        isSuperAdmin,
        isPlatformAdmin,
        isPlatformModerator,
        isSuspended,
        loading,
        isConfigured: isSupabaseConfigured,
        isOnline,
        isPasswordRecovery,
        providersEnabled,
        signIn,
        signUp,
        signInWithGoogle,
        signInWithProvider,
        sendPasswordReset,
        updatePassword,
        requestEmailChange,
        clearPasswordRecovery,
        signOut,
        refreshProfile,
        updateProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
