import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { getAppOrigin } from '../lib/appOrigin'
import { isTauriRuntime } from '../lib/runtime'
import { getSupabaseErrorMessage, isSupabaseConfigured, supabase } from '../lib/supabase'
import { lockSessionLocalPointers } from '../services/localCache'
import { appSyncCoordinator } from '../services/syncEngine'
import type { PlatformRole, Profile } from '../types/database'

interface AuthResult {
  error: string | null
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
  signUp: (email: string, password: string, fullName: string, churchName?: string) => Promise<AuthResult>
  signInWithGoogle: () => Promise<AuthResult>
  signInWithProvider: (provider: 'google' | 'azure' | 'apple') => Promise<AuthResult>
  sendPasswordReset: (email: string) => Promise<AuthResult>
  updatePassword: (newPassword: string) => Promise<AuthResult>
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

  const fetchProfile = useCallback(async (userId: string) => {
    if (!supabase) {
      setRolesLoaded(true)
      return
    }
    try {
      const [{ data, error }, { data: roleRows }, ownerRes, slotRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
        supabase.from('user_roles').select('role').eq('user_id', userId),
        supabase.rpc('is_platform_owner', { uid: userId }).then((r) => r, () => ({ data: false, error: null })),
        supabase.rpc('get_caller_superadmin_slot').then((r) => r, () => ({ data: null, error: null })),
      ])

      if (!error && data) {
        setProfile(data as Profile)
      }
      if (Array.isArray(roleRows)) {
        setRoles(roleRows.map((r) => r.role as PlatformRole))
      } else {
        setRoles([])
      }
      setIsPlatformOwner(Boolean(!ownerRes.error && ownerRes.data))
      setSuperadminSlot(
        !slotRes.error && typeof slotRes.data === 'number' ? slotRes.data : null
      )
    } catch {
      setRoles([])
      setIsPlatformOwner(false)
      setSuperadminSlot(null)
    } finally {
      setRolesLoaded(true)
    }
  }, [])

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }

    let active = true
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return
      let validSession = data.session

      // When online, verify session JWT against Supabase Auth server (never trust stale local token blindly)
      if (validSession && navigator.onLine && supabase) {
        const { error: userErr } = await supabase.auth.getUser()
        if (userErr) {
          await lockSessionLocalPointers(validSession.user.id)
          await supabase.auth.signOut()
          validSession = null
        }
      }

      if (!active) return
      setSession(validSession)
      setUser(validSession?.user ?? null)
      if (validSession?.user) {
        await fetchProfile(validSession.user.id)
        void appSyncCoordinator.setActiveUser(validSession.user.id)
      } else {
        void appSyncCoordinator.setActiveUser(null)
      }
      if (active) setLoading(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true)
      }
      setSession(nextSession)
      setUser(nextSession?.user ?? null)
      if (nextSession?.user) {
        void fetchProfile(nextSession.user.id)
        void appSyncCoordinator.setActiveUser(nextSession.user.id)
      } else {
        void appSyncCoordinator.setActiveUser(null)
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
    churchName = ''
  ): Promise<AuthResult> => {
    if (!supabase) return { error: notConfiguredError }
    if (!navigator.onLine) {
      return { error: 'Cannot create a new account while offline. Please connect to the internet.' }
    }
    const origin = getAppOrigin()
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${origin}/auth`,
        data: {
          full_name: fullName,
          display_name: fullName || email.split('@')[0],
          church_name: churchName,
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
    const origin = getAppOrigin()
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${origin}/auth/callback`,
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
    const origin = getAppOrigin()
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${origin}/auth?mode=reset`,
    })
    return { error: error ? getSupabaseErrorMessage(error) : null }
  }

  const updatePassword = async (newPassword: string): Promise<AuthResult> => {
    if (!supabase) return { error: notConfiguredError }
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (!error) setIsPasswordRecovery(false)
    return { error: error ? getSupabaseErrorMessage(error) : null }
  }

  const clearPasswordRecovery = () => setIsPasswordRecovery(false)

  const signOut = async () => {
    const prevUserId = user?.id
    await appSyncCoordinator.setActiveUser(null)
    await lockSessionLocalPointers(prevUserId)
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
    if (user) await fetchProfile(user.id)
  }

  const updateProfile = async (patch: Partial<Profile>): Promise<AuthResult> => {
    if (!supabase || !user) return { error: notConfiguredError }
    // Restrict update payload to explicitly editable user profile columns (never send protected columns)
    const allowedPatch: Record<string, unknown> = {}
    const editableKeys = [
      'full_name',
      'display_name',
      'avatar_url',
      'church_name',
      'role_title',
      'bio',
      'is_public',
      'preferred_theme',
      'preferred_language',
      'username',
      'country_region',
      'ministry_interests',
      'notification_prefs',
    ] as const
    for (const k of editableKeys) {
      if (k in patch && patch[k] !== undefined) {
        allowedPatch[k] = patch[k]
      }
    }

    const { data, error } = await supabase
      .from('profiles')
      .update(allowedPatch)
      .eq('id', user.id)
      .select()
      .single()

    if (error) return { error: getSupabaseErrorMessage(error) }
    setProfile(data as Profile)
    return { error: null }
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
