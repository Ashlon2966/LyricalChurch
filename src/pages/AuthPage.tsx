import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, KeyRound, Loader2, LogIn, Mail, Sparkles, UserPlus } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset'

export function AuthPage() {
  const { user, signIn, signUp, signInWithGoogle, sendPasswordReset, updatePassword, isConfigured } = useAuth()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()

  const initialMode = (searchParams.get('mode') as AuthMode) || 'signin'
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [churchName, setChurchName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  useEffect(() => {
    const paramMode = searchParams.get('mode') as AuthMode | null
    if (paramMode && ['signin', 'signup', 'forgot', 'reset'].includes(paramMode)) {
      setMode(paramMode)
    }
  }, [searchParams])

  useEffect(() => {
    if (user && mode !== 'reset') {
      navigate('/workspaces', { replace: true })
    }
  }, [user, mode, navigate])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccessMsg(null)
    setBusy(true)

    try {
      if (mode === 'signin') {
        const res = await signIn(email.trim(), password)
        if (res.error) setError(res.error)
      } else if (mode === 'signup') {
        const res = await signUp(email.trim(), password, fullName.trim(), churchName.trim())
        if (res.error) {
          setError(res.error)
        } else if (res.needsEmailConfirmation) {
          setSuccessMsg(
            'Account created! Please check your email inbox and click the verification link before signing in.'
          )
        } else {
          navigate('/workspaces')
        }
      } else if (mode === 'forgot') {
        const res = await sendPasswordReset(email.trim())
        if (res.error) setError(res.error)
        else setSuccessMsg('Password reset link sent! Check your email inbox.')
      } else if (mode === 'reset') {
        const res = await updatePassword(password)
        if (res.error) setError(res.error)
        else {
          setSuccessMsg('Password updated successfully! Redirecting to your account...')
          setTimeout(() => navigate('/account'), 1200)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const handleGoogle = async () => {
    setError(null)
    setBusy(true)
    const res = await signInWithGoogle()
    if (res.error) {
      setError(res.error)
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
            {mode === 'signin' && 'Welcome back to LyricalChurch'}
            {mode === 'signup' && 'Create your LyricalChurch account'}
            {mode === 'forgot' && 'Reset your password'}
            {mode === 'reset' && 'Set a new password'}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            {mode === 'signin' && 'Sign in to access your church workspaces, presentations, and collaborations.'}
            {mode === 'signup' && 'Free forever for worship teams, churches, and Christian ministries.'}
            {mode === 'forgot' && 'Enter your account email and we will send a password reset link.'}
            {mode === 'reset' && 'Choose a strong new password for your account.'}
          </p>
        </div>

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

        {error ? (
          <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-300">
            {error}
          </div>
        ) : null}

        {successMsg ? (
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-start gap-2">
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
            disabled={busy || !isConfigured}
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
          <>
            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[var(--lc-border)]" />
              <span className="mx-3 text-[11px] uppercase text-[var(--lc-text-muted)]">or</span>
              <div className="flex-grow border-t border-[var(--lc-border)]" />
            </div>

            <button
              type="button"
              onClick={handleGoogle}
              disabled={busy || !isConfigured}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] py-2.5 text-xs font-semibold transition disabled:opacity-50"
            >
              <span>Continue with Google (if enabled in Supabase)</span>
            </button>
          </>
        )}

        {(mode === 'forgot' || mode === 'reset') && (
          <button
            type="button"
            onClick={() => setMode('signin')}
            className="w-full text-center text-xs text-[#C4A5FF] hover:underline"
          >
            Back to Sign In
          </button>
        )}
      </div>
    </div>
  )
}
