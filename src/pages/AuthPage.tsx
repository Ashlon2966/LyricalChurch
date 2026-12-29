import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, ExternalLink, KeyRound, Loader2, LogIn, Mail, Sparkles, UserPlus, WifiOff } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { validateEmailAddress, validateRequiredText } from '../lib/formValidation'
import { isTauriRuntime } from '../lib/runtime'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import { suggestUsernameCandidates, validateUsernameFormat } from '../lib/username'

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset'

export function AuthPage() {
  const {
    user,
    isOnline,
    isPasswordRecovery,
    clearPasswordRecovery,
    providersEnabled,
    desktopAuthState,
    cancelDesktopOAuth,
    clearDesktopAuthFeedback,
    signIn,
    signUp,
    signInWithProvider,
    sendPasswordReset,
    updatePassword,
    isConfigured,
  } = useAuth()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { showToast } = useToast()

  const redirectTo = searchParams.get('redirect') || '/workspaces'
  const initialMode = isPasswordRecovery
    ? 'reset'
    : ((searchParams.get('mode') as AuthMode) || 'signin')
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [churchName, setChurchName] = useState('')
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  useEffect(() => {
    if (isPasswordRecovery) {
      setMode('reset')
      return
    }
    const paramMode = searchParams.get('mode') as AuthMode | null
    if (paramMode && ['signin', 'signup', 'forgot', 'reset'].includes(paramMode)) {
      setMode(paramMode)
    }
  }, [searchParams, isPasswordRecovery])

  useEffect(() => {
    if (user && mode !== 'reset' && !isPasswordRecovery) {
      navigate(redirectTo.startsWith('/') ? redirectTo : '/workspaces', { replace: true })
    }
  }, [user, mode, isPasswordRecovery, navigate, redirectTo])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setError(null)
    setSuccessMsg(null)

    if (mode === 'signin' || mode === 'signup' || mode === 'forgot') {
      const emailCheck = validateEmailAddress(email)
      if (!emailCheck.ok) {
        const msg = emailCheck.error || 'Please enter a valid email address.'
        setError(msg)
        showToast(msg, 'error')
        return
      }
    }

    if (mode === 'signup') {
      const nameCheck = validateRequiredText(fullName, 'Full name', { minLength: 2, maxLength: 100 })
      if (!nameCheck.ok) {
        const msg = nameCheck.error || 'Full name is required.'
        setError(msg)
        showToast(msg, 'error')
        return
      }
      const userCheck = validateUsernameFormat(username)
      if (!userCheck.ok) {
        const msg = userCheck.error || 'Please choose a valid username or leave it blank to auto-generate.'
        setError(msg)
        showToast(msg, 'error')
        return
      }
    }

    if ((mode === 'signup' || mode === 'reset') && password.length < 6) {
      const msg = 'Password must be at least 6 characters long.'
      setError(msg)
      showToast(msg, 'error')
      return
    }

    if (mode === 'signin' && !password) {
      const msg = 'Please enter your password.'
      setError(msg)
      showToast(msg, 'error')
      return
    }

    setBusy(true)

    try {
      if (mode === 'signin') {
        const res = await signIn(email.trim(), password)
        if (res.error) {
          setError(res.error)
          showToast(res.error, 'error')
        }
      } else if (mode === 'signup') {
        const res = await signUp(email.trim(), password, fullName.trim(), churchName.trim(), username.trim())
        if (res.error) {
          setError(res.error)
          showToast(res.error, 'error')
        } else if (res.needsEmailConfirmation) {
          const msg =
            'Account created! Please check your email inbox and click the verification link before signing in.'
          setSuccessMsg(msg)
          showToast(msg, 'info')
        } else {
          showToast('Account created! Welcome to LyricalChurch.', 'success')
          navigate(redirectTo.startsWith('/') ? redirectTo : '/workspaces')
        }
      } else if (mode === 'forgot') {
        const res = await sendPasswordReset(email.trim())
        if (res.error) {
          setError(res.error)
          showToast(res.error, 'error')
        } else {
          const msg = 'Password reset link sent! Check your email inbox.'
          setSuccessMsg(msg)
          showToast(msg, 'success')
        }
      } else if (mode === 'reset') {
        const res = await updatePassword(password)
        if (res.error) {
          setError(res.error)
          showToast(res.error, 'error')
        } else {
          const msg = 'Password updated successfully! Redirecting to your account...'
          setSuccessMsg(msg)
          showToast('Password updated successfully.', 'success')
          setTimeout(() => navigate('/account'), 1200)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const handleOAuth = async (provider: 'google' | 'azure' | 'apple') => {
    if (busy || desktopAuthState.pending) return
    setError(null)
    clearDesktopAuthFeedback()
    setBusy(true)
    const res = await signInWithProvider(provider)
    if (res.error) {
      setError(res.error)
      showToast(res.error, 'error')
      setBusy(false)
      return
    }
    if (isTauriRuntime()) {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-md mx-auto py-8 sm:py-12">
      <div className="lc-card p-6 sm:p-8 space-y-6">
        <div className="space-y-2 text-center">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-gradient-to-br from-[#7041A5] to-[#8B5CF6] flex items-center justify-center text-white shadow-lg shadow-[#7041A5]/30">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">
            {mode === 'signin' && 'Sign in to LyricalChurch'}
            {mode === 'signup' && 'Create your LyricalChurch account'}
            {mode === 'forgot' && 'Reset your password'}
            {mode === 'reset' && 'Set a new password'}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            {mode === 'signin' && 'An authenticated account is required to access workspaces, songs, Bible tools, and presentations.'}
            {mode === 'signup' && 'Free forever for worship teams, churches, and Christian ministries.'}
            {mode === 'forgot' && 'Enter your account email and we will send a password reset link.'}
            {mode === 'reset' && 'Choose a strong new password for your account.'}
          </p>
        </div>

        {!isOnline ? (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              You are offline. New signup, password reset, and OAuth sign-in require an internet connection.
            </span>
          </div>
        ) : null}

        {/* Mode Tabs */}
        {mode === 'signin' || mode === 'signup' ? (
          <div className="grid grid-cols-2 rounded-xl bg-[var(--lc-bg)] p-1 border border-[var(--lc-border)]">
            <button
              type="button"
              onClick={() => {
                setMode('signin')
                setError(null)
                setSuccessMsg(null)
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                mode === 'signin' ? 'bg-[#7041A5] text-white shadow' : 'text-[var(--lc-text-muted)]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup')
                setError(null)
                setSuccessMsg(null)
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                mode === 'signup' ? 'bg-[#7041A5] text-white shadow' : 'text-[var(--lc-text-muted)]'
              }`}
            >
              Create Account
            </button>
          </div>
        ) : null}

        {error || desktopAuthState.error ? (
          <div role="alert" className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-300">
            {error || desktopAuthState.error}
          </div>
        ) : null}

        {desktopAuthState.pending ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-4 py-4 text-xs space-y-3"
          >
            <div className="flex items-start gap-3">
              <Loader2 className="h-4 w-4 animate-spin text-[#C4A5FF] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-white">
                  {desktopAuthState.statusMessage || 'Continue signing in using your browser'}
                </p>
                <p className="text-[var(--lc-text-muted)] leading-relaxed">
                  Complete sign-in in your default browser (Chrome, Brave, Edge, or Firefox). When finished,
                  allow it to reopen LyricalChurch automatically.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="inline-flex items-center gap-1 text-[11px] text-[#C4A5FF]">
                <ExternalLink className="h-3.5 w-3.5" />
                Waiting for browser callback...
              </span>
              <button
                type="button"
                onClick={() => {
                  cancelDesktopOAuth()
                  setError(null)
                  setBusy(false)
                }}
                className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 text-[11px] font-semibold hover:border-red-400/60 hover:text-red-300 transition"
              >
                Cancel Sign-In
              </button>
            </div>
          </div>
        ) : null}

        {successMsg ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-start gap-2"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'signup' ? (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="auth-fullname">
                  Full Name
                </label>
                <input
                  id="auth-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Ashlon Fernandes"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="auth-church">
                  Church / Ministry Name (optional)
                </label>
                <input
                  id="auth-church"
                  type="text"
                  value={churchName}
                  onChange={(e) => setChurchName(e.target.value)}
                  placeholder="e.g. Grace Community Worship"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium" htmlFor="auth-username">
                    Creator Username (optional — auto-generated if blank)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const seed = fullName.trim() || email.split('@')[0] || 'worshipper'
                      const options = suggestUsernameCandidates(seed)
                      if (options[0]) setUsername(options[0])
                    }}
                    className="text-[11px] font-semibold text-[#C4A5FF] hover:underline"
                  >
                    Suggest
                  </button>
                </div>
                <input
                  id="auth-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))}
                  placeholder="Leave blank to auto-generate cleanly"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
                />
                {username ? (
                  <p className="text-[11px] text-[var(--lc-text-muted)]">
                    Profile link: <span className="text-[#C4A5FF]">/creator/{validateUsernameFormat(username).normalized || username}</span>
                  </p>
                ) : null}
              </div>
            </>
          ) : null}

          {mode !== 'reset' ? (
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="auth-email">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@church.org"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
              />
            </div>
          ) : null}

          {mode !== 'forgot' ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium" htmlFor="auth-password">
                  {mode === 'reset' ? 'New Password' : 'Password'}
                </label>
                {mode === 'signin' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot')
                      setError(null)
                      setSuccessMsg(null)
                    }}
                    className="text-[11px] text-[#C4A5FF] hover:underline"
                  >
                    Forgot password?
                  </button>
                ) : null}
              </div>
              <input
                id="auth-password"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
              />
            </div>
          ) : null}

          <button
            type="submit"
            disabled={busy || !isConfigured || (!isOnline && mode !== 'reset')}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-3 text-sm font-semibold shadow-lg shadow-[#7041A5]/25 hover:brightness-110 disabled:opacity-50 transition"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {mode === 'signin' && (
              <>
                <LogIn className="h-4 w-4" />
                <span>Sign In</span>
              </>
            )}
            {mode === 'signup' && (
              <>
                <UserPlus className="h-4 w-4" />
                <span>Create Account</span>
              </>
            )}
            {mode === 'forgot' && (
              <>
                <Mail className="h-4 w-4" />
                <span>Send Reset Link</span>
              </>
            )}
            {mode === 'reset' && (
              <>
                <KeyRound className="h-4 w-4" />
                <span>Update Password</span>
              </>
            )}
          </button>
        </form>

        {(mode === 'signin' || mode === 'signup') && (
          <div className="space-y-2.5">
            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[var(--lc-border)]" />
              <span className="mx-3 text-[11px] uppercase text-[var(--lc-text-muted)]">or continue with</span>
              <div className="flex-grow border-t border-[var(--lc-border)]" />
            </div>

            <button
              type="button"
              onClick={() => handleOAuth('google')}
              disabled={busy || desktopAuthState.pending || !isConfigured || !isOnline || !providersEnabled.google}
              title={
                providersEnabled.google
                  ? isTauriRuntime()
                    ? 'Sign in with Google using your external browser'
                    : 'Sign in with Google'
                  : 'Enable Google OAuth in Supabase Auth Providers to activate'
              }
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] py-2.5 text-xs font-semibold transition disabled:opacity-45"
            >
              <span>
                {desktopAuthState.pending
                  ? 'Waiting for Google Sign-In in browser...'
                  : providersEnabled.google
                    ? isTauriRuntime()
                      ? 'Continue with Google (External Browser)'
                      : 'Continue with Google'
                    : 'Google Sign-In (Enable in Supabase Dashboard)'}
              </span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleOAuth('azure')}
                disabled={busy || !isConfigured || !isOnline || !providersEnabled.azure}
                title={providersEnabled.azure ? 'Continue with Microsoft' : 'Microsoft OAuth prepared (not enabled in Supabase)'}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] py-2 text-[11px] font-medium disabled:opacity-40"
              >
                Microsoft {providersEnabled.azure ? '' : '(Soon)'}
              </button>
              <button
                type="button"
                onClick={() => handleOAuth('apple')}
                disabled={busy || !isConfigured || !isOnline || !providersEnabled.apple}
                title={providersEnabled.apple ? 'Continue with Apple' : 'Apple OAuth prepared (not enabled in Supabase)'}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] py-2 text-[11px] font-medium disabled:opacity-40"
              >
                Apple {providersEnabled.apple ? '' : '(Soon)'}
              </button>
            </div>
          </div>
        )}

        {(mode === 'forgot' || mode === 'reset') && (
          <button
            type="button"
            onClick={() => {
              clearPasswordRecovery()
              setMode('signin')
            }}
            className="w-full text-center text-xs text-[#C4A5FF] hover:underline"
          >
            Back to Sign In
          </button>
        )}
      </div>
    </div>
  )
}

const exchangedAuthCodes = new Set<string>()
const verifiedTokenHashes = new Set<string>()

export function AuthCallbackPage() {
  const { user, loading, isPasswordRecovery } = useAuth()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [callbackError, setCallbackError] = useState<string | null>(null)
  const [resolving, setResolving] = useState(true)

  const urlError = searchParams.get('error_description') || searchParams.get('error')
  const flow = searchParams.get('flow')
  const otpType = searchParams.get('type')
  const code = searchParams.get('code')
  const tokenHash = searchParams.get('token_hash')

  const isRecoveryFlow = flow === 'recovery' || otpType === 'recovery' || isPasswordRecovery

  useEffect(() => {
    let active = true

    const completeCallback = async () => {
      if (urlError) {
        setResolving(false)
        return
      }
      if (!supabase) {
        setResolving(false)
        return
      }

      try {
        // Deduplicate single-use PKCE/OTP verification against React StrictMode double-effects
        if (code && !exchangedAuthCodes.has(code)) {
          exchangedAuthCodes.add(code)
          const { data: sessionRes } = await supabase.auth.getSession()
          if (!sessionRes.session) {
            const { error: exErr } = await supabase.auth.exchangeCodeForSession(code)
            if (exErr && active) {
              setCallbackError(getSupabaseErrorMessage(exErr, 'Authentication link expired or already used.'))
            }
          }
          window.history.replaceState({}, document.title, window.location.pathname + (flow ? `?flow=${flow}` : ''))
        } else if (tokenHash && otpType && !verifiedTokenHashes.has(tokenHash)) {
          verifiedTokenHashes.add(tokenHash)
          const validType = otpType as 'signup' | 'recovery' | 'email_change' | 'invite' | 'magiclink'
          const { error: otpErr } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: validType })
          if (otpErr && active) {
            setCallbackError(getSupabaseErrorMessage(otpErr, 'Email verification link is invalid or expired.'))
          }
          window.history.replaceState({}, document.title, window.location.pathname + (flow ? `?flow=${flow}` : ''))
        }
      } catch (err) {
        if (active) {
          setCallbackError(getSupabaseErrorMessage(err, 'Could not complete authentication callback.'))
        }
      } finally {
        if (active) setResolving(false)
      }
    }

    void completeCallback()
    return () => {
      active = false
    }
  }, [code, tokenHash, otpType, flow, urlError])

  useEffect(() => {
    if (resolving || loading || urlError || callbackError) return
    if (isRecoveryFlow) {
      navigate('/auth?mode=reset', { replace: true })
      return
    }
    if (user) {
      navigate('/workspaces', { replace: true })
    }
  }, [resolving, loading, user, urlError, callbackError, isRecoveryFlow, navigate])

  const displayError = urlError || callbackError
  if (displayError) {
    return (
      <div className="max-w-md mx-auto my-10 lc-card p-6 text-center space-y-4">
        <h1 className="text-lg font-bold">
          {flow === 'signup' || otpType === 'signup'
            ? 'Email Confirmation Could Not Complete'
            : 'Sign-In Could Not Complete'}
        </h1>
        <p className="text-xs text-red-400">{displayError}</p>
        <button
          type="button"
          onClick={() => navigate('/auth', { replace: true })}
          className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
        >
          Back to Sign In
        </button>
      </div>
    )
  }

  return (
    <div className="max-w-md mx-auto my-12 lc-card p-8 text-center space-y-3">
      <Loader2 className="h-7 w-7 animate-spin text-[#C4A5FF] mx-auto" />
      <h1 className="text-base font-bold">
        {isRecoveryFlow
          ? 'Preparing password reset...'
          : flow === 'signup' || otpType === 'signup'
            ? 'Confirming your email address...'
            : 'Completing authentication...'}
      </h1>
      <p className="text-xs text-[var(--lc-text-muted)]">
        {resolving || loading
          ? 'Verifying your Supabase session securely.'
          : 'If not redirected automatically, return to the sign-in page.'}
      </p>
      {!resolving && !loading && !user ? (
        <button
          type="button"
          onClick={() => navigate('/auth', { replace: true })}
          className="rounded-xl border border-[var(--lc-border)] px-4 py-2 text-xs font-semibold"
        >
          Return to Sign In
        </button>
      ) : null}
    </div>
  )
}
