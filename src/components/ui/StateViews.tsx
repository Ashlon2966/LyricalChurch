import type { ReactNode } from 'react'
import { AlertCircle, Database, Loader2, Sparkles } from 'lucide-react'

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
      <Loader2 className="h-7 w-7 animate-spin text-[#8B5CF6]" />
      <p className="text-sm text-[var(--lc-text-muted)]">{label}</p>
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="lc-card flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#7041A5]/15 text-[#C4A5FF]">
        {icon ?? <Sparkles className="h-6 w-6" />}
      </div>
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="max-w-md text-sm text-[var(--lc-text-muted)]">{description}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  )
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string
  message: string
  onRetry?: () => void
}) {
  return (
    <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-sm">
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
        <div className="flex-1 space-y-2">
          <p className="font-semibold text-red-200 dark:text-red-200 text-red-700">{title}</p>
          <p className="text-xs opacity-90">{message}</p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg bg-red-500/20 px-3 py-1.5 text-xs font-medium hover:bg-red-500/30 transition"
            >
              Try again
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export function SupabaseSetupBanner() {
  return (
    <div className="rounded-2xl border border-[#8B5CF6]/35 bg-[#7041A5]/10 px-4 py-3 text-xs sm:text-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <Database className="mt-0.5 h-4 w-4 shrink-0 text-[#C4A5FF]" />
          <div>
            <span className="font-semibold">Connect Supabase Backend: </span>
            <span className="text-[var(--lc-text-muted)]">
              Add <code className="rounded bg-black/20 px-1 py-0.5 font-mono text-xs">VITE_SUPABASE_URL</code> and{' '}
              <code className="rounded bg-black/20 px-1 py-0.5 font-mono text-xs">VITE_SUPABASE_ANON_KEY</code> in{' '}
              <code className="rounded bg-black/20 px-1 py-0.5 font-mono text-xs">.env.local</code> and run the SQL
              migrations in <code className="rounded bg-black/20 px-1 py-0.5 font-mono text-xs">supabase/migrations/</code>{' '}
              to enable live auth, songs, workspaces, and real-time collaboration.
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
