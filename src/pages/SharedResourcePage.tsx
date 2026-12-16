import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Copy, ExternalLink, ShieldAlert } from 'lucide-react'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { supabase } from '../lib/supabase'

interface ResolvedLink {
  id: string
  resource_type: string
  resource_id: string
  permission: 'view' | 'download' | 'duplicate' | 'edit'
}

export function SharedResourcePage() {
  const { token } = useParams<{ token: string }>()
  const navigate = useNavigate()
  const [resolved, setResolved] = useState<ResolvedLink | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!supabase || !token) {
      setLoading(false)
      return
    }
    void (async () => {
      try {
        const { data } = await supabase.rpc('resolve_shared_link', { link_token: token })
        const row = Array.isArray(data) ? data[0] : data
        if (row) setResolved(row as ResolvedLink)
      } finally {
        setLoading(false)
      }
    })()
  }, [token])

  if (loading) return <LoadingState label="Resolving permanent shared link..." />

  if (!resolved) {
    return (
      <EmptyState
        icon={<ShieldAlert className="h-6 w-6 text-amber-400" />}
        title="Shared link unavailable or revoked"
        description="This link may have been manually revoked by its owner or the resource was removed."
        action={
          <Link to="/" className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold">
            Return Home
          </Link>
        }
      />
    )
  }

  return (
    <div className="max-w-lg mx-auto lc-card p-6 space-y-4 my-8 text-center">
      <span className="rounded-lg bg-[#7041A5]/20 text-[#C4A5FF] px-3 py-1 text-xs font-semibold uppercase">
        Shared {resolved.resource_type} • Permission: {resolved.permission}
      </span>
      <h1 className="text-xl font-bold">Permanent Share Link Active</h1>
      <p className="text-xs text-[var(--lc-text-muted)]">
        Resource ID: <code className="font-mono">{resolved.resource_id}</code>
      </p>
      <div className="flex justify-center gap-3 pt-2">
        {resolved.resource_type === 'song' ? (
          <button
            type="button"
            onClick={() => navigate(`/songs/${resolved.resource_id}`)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Open Song
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => navigate(`/present/${resolved.resource_id}`)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Present Live
            </button>
            <button
              type="button"
              onClick={() => navigate(`/studio?deck=${resolved.resource_id}`)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] px-4 py-2 text-xs font-semibold"
            >
              <Copy className="h-3.5 w-3.5" /> Open in Studio
            </button>
          </>
        )}
      </div>
    </div>
  )
}
