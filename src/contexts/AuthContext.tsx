import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import {
  buildEmailChangeCallbackUrl,
  buildOAuthCallbackUrl,
  buildPasswordRecoveryUrl,
  buildSignupCallbackUrl,
  DESKTOP_OAUTH_CALLBACK_URL,
} from '../lib/appOrigin'
import { AuthFetchCoordinator, stabilizeUserReference } from '../lib/authSessionStabilizer'
import {
  beginDesktopOAuthAttempt,
  cancelDesktopOAuthAttempt,
  clearDesktopOAuthAttempt,
  clearPendingDesktopAuthCallbackInvoke,
  focusDesktopMainWindowInvoke,
  getDesktopDeepLinkCurrentUrls,
  getPendingDesktopOAuthAttempt,
  isValidDesktopAuthCallbackUrl,
  processDesktopAuthCallback,
  subscribeDesktopAuthCallbacks,
  takePendingDesktopAuthCallbackInvoke,
  type DesktopAuthUiState,
  type DesktopOAuthProvider,
} from '../lib/desktopAuth'
import {
  ensureVerifiedCallerProfile,
  updateOwnProfileSafely,
  type ProfileRecoveryClient,
} from '../lib/profileRecovery'
import { isSafeExternalUrl, isTauriRuntime, openExternalUrl } from '../lib/runtime'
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
  desktopAuthState: DesktopAuthUiState
  cancelDesktopOAuth: () => void
  clearDesktopAuthFeedback: () => void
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
  const [desktopAuthState, setDesktopAuthState] = useState<DesktopAuthUiState>(() => {
    if (isTauriRuntime()) {
      const pending = getPendingDesktopOAuthAttempt()
      if (pending.status === 'active' && pending.attempt) {
        return {
          pending: true,
          provider: pending.attempt.provider,
          statusMessage: 'Continue signing in using your browser',
          error: null,
        }
      }
    }
    return { pending: false, provider: null, statusMessage: null, error: null }
  })
  const sessionRef = useRef<Session | null>(null)
  const launchingDesktopOAuthRef = useRef(false)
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
      sessionRef.current = validSession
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
      sessionRef.current = nextSession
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

  const handleIncomingDesktopCallback = useCallback(async (rawUrl: string) => {
    if (!supabase || !isTauriRuntime() || !isValidDesktopAuthCallbackUrl(rawUrl)) return

    setDesktopAuthState((prev) => ({
      pending: false,
      provider: prev.provider,
      statusMessage: 'Completing secure PKCE sign-in...',
      error: null,
    }))

    const result = await processDesktopAuthCallback({
      rawUrl,
      hasActiveSession: Boolean(sessionRef.current),
      clearRustPending: clearPendingDesktopAuthCallbackInvoke,
      exchangeCode: async (code) => {
        if (!supabase) return { error: 'Supabase is not configured.' }
        const { error: exErr } = await supabase.auth.exchangeCodeForSession(code)
        return {
          error: exErr
            ? getSupabaseErrorMessage(exErr, 'Authentication link expired or already used. Please sign in again.')
            : null,
        }
      },
    })

    if (!mountedRef.current) return
    await focusDesktopMainWindowInvoke()

    if (!result.ok) {
      setDesktopAuthState({
        pending: false,
        provider: null,
        statusMessage: null,
        error: result.error || 'Desktop sign-in did not complete.',
      })
      return
    }

    setDesktopAuthState({
      pending: false,
      provider: null,
      statusMessage: null,
      error: null,
    })
  }, [])

  useEffect(() => {
    if (!isTauriRuntime() || !supabase) return
    let active = true
    let unlistenFn: (() => void) | null = null

    const bootCallbacks = async () => {
      const buffered = await takePendingDesktopAuthCallbackInvoke()
      if (active && buffered) {
        await handleIncomingDesktopCallback(buffered)
      } else {
        const currentUrls = await getDesktopDeepLinkCurrentUrls()
        const validCurrent = currentUrls.find((u) => isValidDesktopAuthCallbackUrl(u))
        if (active && validCurrent) {
          await handleIncomingDesktopCallback(validCurrent)
        }
      }

      unlistenFn = await subscribeDesktopAuthCallbacks((url) => {
        if (active) {
          void handleIncomingDesktopCallback(url)
        }
      })
    }

    void bootCallbacks()
    return () => {
      active = false
      if (unlistenFn) unlistenFn()
    }
  }, [handleIncomingDesktopCallback])

  useEffect(() => {
    if (!desktopAuthState.pending || !isTauriRuntime()) return
    const timer = window.setInterval(() => {
      const status = getPendingDesktopOAuthAttempt()
      if (status.status === 'expired') {
        setDesktopAuthState({
          pending: false,
          provider: null,
          statusMessage: null,
          error: 'Browser sign-in timed out. Please click Continue with Google to try again.',
        })
      }
    }, 3000)
    return () => window.clearInterval(timer)
  }, [desktopAuthState.pending])

  const cancelDesktopOAuth = useCallback(() => {
    cancelDesktopOAuthAttempt()
    void clearPendingDesktopAuthCallbackInvoke()
    launchingDesktopOAuthRef.current = false
    setDesktopAuthState({
      pending: false,
      provider: null,
      statusMessage: null,
      error: null,
    })
  }, [])

  const clearDesktopAuthFeedback = useCallback(() => {
    setDesktopAuthState((prev) => ({
      ...prev,
      statusMessage: null,
      error: null,
    }))
  }, [])

  const signInWithProvider = async (provider: DesktopOAuthProvider): Promise<AuthResult> => {
    if (!supabase) return { error: notConfiguredError }
    if (!navigator.onLine) {
      return { error: 'Internet connection required to sign in with OAuth.' }
    }

    if (isTauriRuntime()) {
      const existingAttempt = getPendingDesktopOAuthAttempt()
      if (launchingDesktopOAuthRef.current || existingAttempt.status === 'active') {
        const msg = 'Continue signing in using your browser (a sign-in request is already open).'
        setDesktopAuthState({
          pending: true,
          provider: existingAttempt.attempt?.provider || provider,
          statusMessage: msg,
          error: null,
        })
        return { error: null }
      }

      launchingDesktopOAuthRef.current = true
      try {
        await clearPendingDesktopAuthCallbackInvoke()
        beginDesktopOAuthAttempt(provider)

        const { data, error } = await supabase.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: DESKTOP_OAUTH_CALLBACK_URL,
            skipBrowserRedirect: true,
          },
        })

        if (error || !data?.url || !isSafeExternalUrl(data.url)) {
          cancelDesktopOAuthAttempt()
          const msg = error
            ? getSupabaseErrorMessage(error)
            : 'Could not prepare Google OAuth sign-in URL.'
          setDesktopAuthState({
            pending: false,
            provider: null,
            statusMessage: null,
            error: msg,
          })
          return { error: msg }
        }

        const opened = await openExternalUrl(data.url)
        if (!opened) {
          cancelDesktopOAuthAttempt()
          const msg =
            'Could not open your system web browser. Check your Windows default browser settings and try again.'
          setDesktopAuthState({
            pending: false,
            provider: null,
            statusMessage: null,
            error: msg,
          })
          return { error: msg }
        }

        setDesktopAuthState({
          pending: true,
          provider,
          statusMessage: 'Continue signing in using your browser',
          error: null,
        })
        return { error: null }
      } finally {
        launchingDesktopOAuthRef.current = false
      }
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
    clearDesktopOAuthAttempt()
    void clearPendingDesktopAuthCallbackInvoke()
    launchingDesktopOAuthRef.current = false
    setDesktopAuthState({ pending: false, provider: null, statusMessage: null, error: null })
    await appSyncCoordinator.setActiveUser(null)
    await lockSessionLocalPointers(prevUserId)
    window.dispatchEvent(new CustomEvent('lc-theme-sync', { detail: { userId: null } }))
    activeProfileOwnerRef.current = null
    setProfile(null)
    setRoles([])
    setIsPlatformOwner(false)
    setSuperadminSlot(null)
    setRolesLoaded(false)
    sessionRef.current = null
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
        desktopAuthState,
        cancelDesktopOAuth,
        clearDesktopAuthFeedback,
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
