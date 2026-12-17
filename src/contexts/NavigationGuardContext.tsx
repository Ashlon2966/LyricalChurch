import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import {
  Link,
  NavLink,
  useLocation,
  useNavigate,
  type LinkProps,
  type NavLinkProps,
  type To,
} from 'react-router-dom'
import { AlertCircle, Loader2, Save } from 'lucide-react'
import {
  computeHistoryPopDelta,
  executeGuardedTransition,
  resolveNavigationAttempt,
  type NavigationGuardEntry,
  type UnsavedNavigationAction,
} from '../lib/navigationGuard'

interface PendingNavigationState {
  title: string
  description: string
  proceed: () => void | Promise<void>
}

interface NavigationGuardContextValue {
  requestNavigation: (to: To | (() => void)) => void
  isBlockedForTarget: (targetPath: string) => boolean
  registerGuard: (entry: NavigationGuardEntry) => void
  unregisterGuard: (id: string) => void
}

const NavigationGuardContext = createContext<NavigationGuardContextValue | null>(null)

function resolveToString(to: To): string {
  if (typeof to === 'string') return to
  const pathname = to.pathname ?? ''
  const search = to.search ?? ''
  const hash = to.hash ?? ''
  return `${pathname}${search}${hash}` || '/'
}

export function NavigationGuardProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const currentLocationStr = `${location.pathname}${location.search}`

  const guardRef = useRef<NavigationGuardEntry | null>(null)
  const currentLocRef = useRef(currentLocationStr)
  currentLocRef.current = currentLocationStr

  const lastIdxRef = useRef<number | null>(
    typeof window !== 'undefined' && typeof window.history.state?.idx === 'number'
      ? window.history.state.idx
      : null
  )
  const restoreCountRef = useRef(0)
  const bypassPopOnceRef = useRef(false)

  const [pendingNav, setPendingNav] = useState<PendingNavigationState | null>(null)
  const pendingNavRef = useRef<PendingNavigationState | null>(null)
  pendingNavRef.current = pendingNav

  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.history.state?.idx === 'number') {
      lastIdxRef.current = window.history.state.idx
    }
  }, [location.key, location.pathname, location.search])

  const registerGuard = useCallback((entry: NavigationGuardEntry) => {
    guardRef.current = entry
  }, [])

  const unregisterGuard = useCallback((id: string) => {
    if (guardRef.current?.id === id) {
      guardRef.current = null
      setPendingNav(null)
      setErrorMsg(null)
      setBusy(false)
    }
  }, [])

  const isBlockedForTarget = useCallback((targetPath: string) => {
    const check = resolveNavigationAttempt(guardRef.current, currentLocRef.current, targetPath)
    return !check.allowed
  }, [])

  const requestNavigation = useCallback(
    (toOrAction: To | (() => void)) => {
      const targetStr =
        typeof toOrAction === 'function' ? '__callback__' : resolveToString(toOrAction)
      const check = resolveNavigationAttempt(guardRef.current, currentLocRef.current, targetStr)

      if (check.allowed || !guardRef.current) {
        if (typeof toOrAction === 'function') toOrAction()
        else navigate(toOrAction)
        return
      }

      if (pendingNavRef.current) return

      setErrorMsg(null)
      setPendingNav({
        title: guardRef.current.title || 'Unsaved presentation changes',
        description:
          guardRef.current.description ||
          'You have unsaved edits in Presentation Studio. Save your changes before leaving, or discard them.',
        proceed: () => {
          if (typeof toOrAction === 'function') toOrAction()
          else navigate(toOrAction)
        },
      })
    },
    [navigate]
  )

  // Capture-phase popstate guard intercepts Browser Back/Forward before BrowserRouter swaps routes
  useEffect(() => {
    if (typeof window === 'undefined') return

    const onPopStateCapture = (e: PopStateEvent) => {
      if (restoreCountRef.current > 0) {
        restoreCountRef.current -= 1
        e.stopImmediatePropagation()
        return
      }

      if (bypassPopOnceRef.current) {
        bypassPopOnceRef.current = false
        return
      }

      const activeGuard = guardRef.current
      if (!activeGuard || !activeGuard.isDirty()) return

      e.stopImmediatePropagation()
      const nextIdx = typeof e.state?.idx === 'number' ? e.state.idx : null
      const delta = computeHistoryPopDelta(lastIdxRef.current, nextIdx)

      if (delta !== 0) {
        restoreCountRef.current += 1
        window.history.go(-delta)
      }

      if (pendingNavRef.current) return

      setErrorMsg(null)
      setPendingNav({
        title: activeGuard.title || 'Unsaved presentation changes',
        description:
          activeGuard.description ||
          'You have unsaved edits in Presentation Studio. Save your changes before navigating, or discard them.',
        proceed: () => {
          if (delta !== 0) {
            bypassPopOnceRef.current = true
            window.history.go(delta)
          }
        },
      })
    }

    window.addEventListener('popstate', onPopStateCapture, { capture: true })
    return () => {
      window.removeEventListener('popstate', onPopStateCapture, { capture: true })
    }
  }, [])

  const handleAction = useCallback(
    async (action: UnsavedNavigationAction) => {
      const currentPending = pendingNavRef.current
      const activeGuard = guardRef.current
      if (!currentPending) return

      if (action === 'cancel' || !activeGuard) {
        setPendingNav(null)
        setErrorMsg(null)
        return
      }

      setBusy(true)
      setErrorMsg(null)
      try {
        const result = await executeGuardedTransition(activeGuard, action, currentPending.proceed)
        if (result.completed) {
          setPendingNav(null)
          setErrorMsg(null)
        } else if (result.error) {
          setErrorMsg(result.error)
        }
      } finally {
        setBusy(false)
      }
    },
    []
  )

  const value = useMemo<NavigationGuardContextValue>(
    () => ({
      requestNavigation,
      isBlockedForTarget,
      registerGuard,
      unregisterGuard,
    }),
    [requestNavigation, isBlockedForTarget, registerGuard, unregisterGuard]
  )

  return (
    <NavigationGuardContext.Provider value={value}>
      {children}

      {pendingNav ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={pendingNav.title}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4"
        >
          <div className="lc-card max-w-md w-full p-6 space-y-4 shadow-2xl border-[#8B5CF6]/45">
            <h2 className="font-bold text-base">{pendingNav.title}</h2>
            <p className="text-xs text-[var(--lc-text-muted)] leading-relaxed">{pendingNav.description}</p>

            {errorMsg ? (
              <div className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
                <span>{errorMsg}</span>
              </div>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2 text-xs pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction('cancel')}
                className="rounded-xl border border-[var(--lc-border)] px-3.5 py-2 font-semibold hover:border-[#8B5CF6]/60 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction('discard_and_leave')}
                className="rounded-xl border border-red-500/45 bg-red-500/15 hover:bg-red-500/25 text-red-200 px-3.5 py-2 font-semibold disabled:opacity-50"
              >
                Discard &amp; Leave
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction('save_and_leave')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                <span>{busy ? 'Saving...' : 'Save & Leave'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </NavigationGuardContext.Provider>
  )
}

export function useNavigationGuard() {
  const ctx = useContext(NavigationGuardContext)
  const fallbackNavigate = useNavigate()

  return useMemo(() => {
    if (ctx) return ctx
    return {
      requestNavigation: (to: To | (() => void)) => {
        if (typeof to === 'function') to()
        else fallbackNavigate(to)
      },
      isBlockedForTarget: () => false,
      registerGuard: () => {},
      unregisterGuard: () => {},
    }
  }, [ctx, fallbackNavigate])
}

export function useRegisterNavigationGuard(guard: NavigationGuardEntry | null) {
  const { registerGuard, unregisterGuard } = useNavigationGuard()

  useEffect(() => {
    if (!guard) return
    registerGuard(guard)
    return () => unregisterGuard(guard.id)
  }, [guard, registerGuard, unregisterGuard])
}

function shouldInterceptClick(e: MouseEvent<HTMLAnchorElement>, target?: string): boolean {
  if (e.defaultPrevented || e.button !== 0) return false
  if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return false
  if (target && target !== '_self') return false
  return true
}

export function GuardedLink({ onClick, to, target, ...rest }: LinkProps) {
  const { isBlockedForTarget, requestNavigation } = useNavigationGuard()

  return (
    <Link
      {...rest}
      to={to}
      target={target}
      onClick={(e) => {
        onClick?.(e)
        if (!shouldInterceptClick(e, target)) return
        const targetPath = resolveToString(to)
        if (isBlockedForTarget(targetPath)) {
          e.preventDefault()
          requestNavigation(to)
        }
      }}
    />
  )
}

export function GuardedNavLink({ onClick, to, target, ...rest }: NavLinkProps) {
  const { isBlockedForTarget, requestNavigation } = useNavigationGuard()

  return (
    <NavLink
      {...rest}
      to={to}
      target={target}
      onClick={(e) => {
        onClick?.(e)
        if (!shouldInterceptClick(e, target)) return
        const targetPath = resolveToString(to)
        if (isBlockedForTarget(targetPath)) {
          e.preventDefault()
          requestNavigation(to)
        }
      }}
    />
  )
}
