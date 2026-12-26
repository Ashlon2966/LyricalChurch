import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { appendToastList, type ToastEntry, type ToastTone } from '../lib/toastMessages'

interface ShowToastInput {
  type?: ToastTone
  message: string
  dedupeKey?: string
  durationMs?: number
}

interface ToastContextValue {
  toasts: ToastEntry[]
  showToast: (input: string | ShowToastInput, typeOverride?: ToastTone) => void
  dismissToast: (id: string) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([])
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id)
    if (timer) {
      clearTimeout(timer)
      timersRef.current.delete(id)
    }
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const showToast = useCallback(
    (input: string | ShowToastInput, typeOverride?: ToastTone) => {
      const normalized: ShowToastInput =
        typeof input === 'string'
          ? { message: input, type: typeOverride ?? 'info' }
          : { ...input, type: input.type ?? typeOverride ?? 'info' }

      const id = crypto.randomUUID()
      setToasts((prev) =>
        appendToastList(prev, {
          id,
          type: normalized.type ?? 'info',
          message: normalized.message,
          dedupeKey: normalized.dedupeKey,
          durationMs: normalized.durationMs,
        })
      )
    },
    []
  )

  useEffect(() => {
    for (const entry of toasts) {
      if (timersRef.current.has(entry.id)) continue
      const timer = setTimeout(() => {
        dismissToast(entry.id)
      }, entry.durationMs)
      timersRef.current.set(entry.id, timer)
    }
    const activeIds = new Set(toasts.map((t) => t.id))
    for (const [id, timer] of timersRef.current.entries()) {
      if (!activeIds.has(id)) {
        clearTimeout(timer)
        timersRef.current.delete(id)
      }
    }
  }, [toasts, dismissToast])

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const value = useMemo<ToastContextValue>(
    () => ({ toasts, showToast, dismissToast }),
    [toasts, showToast, dismissToast]
  )

  return (
    <ToastContext.Provider value={value}>
      {children}

      {/* Unified bottom-right toast stack (above mobile bottom nav on small screens) */}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="fixed bottom-20 inset-x-3 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-full sm:max-w-sm z-[75] flex flex-col gap-2 pointer-events-none"
      >
        {toasts.map((toast) => {
          const isAlert = toast.type === 'error' || toast.type === 'warning'
          const toneClasses =
            toast.type === 'success'
              ? 'border-emerald-500/45 bg-[#12211b]/95 text-emerald-100'
              : toast.type === 'error'
                ? 'border-red-500/50 bg-[#251316]/95 text-red-100'
                : toast.type === 'warning'
                  ? 'border-amber-500/50 bg-[#241c10]/95 text-amber-100'
                  : 'border-[#8B5CF6]/45 bg-[#191922]/95 text-zinc-100'

          return (
            <div
              key={toast.id}
              role={isAlert ? 'alert' : 'status'}
              className={`pointer-events-auto rounded-2xl border backdrop-blur-xl px-4 py-3 text-xs shadow-2xl flex items-start gap-2.5 ${toneClasses}`}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : toast.type === 'error' ? (
                <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
              ) : toast.type === 'warning' ? (
                <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <Info className="h-4 w-4 text-[#C4A5FF] shrink-0 mt-0.5" />
              )}
              <span className="flex-1 leading-relaxed">{toast.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="p-0.5 rounded hover:bg-white/10 opacity-75 hover:opacity-100 shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (ctx) return ctx
  return {
    toasts: [] as ToastEntry[],
    showToast: () => {},
    dismissToast: () => {},
  }
}
