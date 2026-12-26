import { useEffect, useState } from 'react'
import { Check, Copy, Link2, Loader2, Share2, Trash2, X } from 'lucide-react'
import { getShareOrigin } from '../../lib/appOrigin'
import { getSupabaseErrorMessage, supabase } from '../../lib/supabase'

export type SharePermission = 'view' | 'download' | 'duplicate' | 'edit'

interface SharedLinkRow {
  id: string
  token: string
  permission: SharePermission
  is_revoked: boolean
  expires_at?: string | null
  access_count: number
  created_at: string
}

export function ShareResourceModal({
  resourceType,
  resourceId,
  resourceTitle,
  fallbackPath,
  userId,
  onClose,
  onNotify,
}: {
  resourceType: 'song' | 'presentation'
  resourceId: string
  resourceTitle: string
  fallbackPath: string
  userId?: string | null
  onClose: () => void
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void
}) {
  const [permission, setPermission] = useState<SharePermission>('view')
  const [expiryOption, setExpiryOption] = useState<'never' | '24h' | '7d' | '30d'>('never')
  const [links, setLinks] = useState<SharedLinkRow[]>([])
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const isUuidResource = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resourceId)
  const directUrl = `${getShareOrigin()}${fallbackPath}`

  useEffect(() => {
    if (!supabase || !userId || !isUuidResource) return
    let active = true
    setLoading(true)
    supabase
      .from('shared_links')
      .select('id, token, permission, is_revoked, expires_at, access_count, created_at')
      .eq('resource_type', resourceType)
      .eq('resource_id', resourceId)
      .eq('created_by', userId)
      .eq('is_revoked', false)
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data, error: fetchErr }) => {
        if (!active) return
        if (fetchErr) {
          setError(getSupabaseErrorMessage(fetchErr, 'Could not load existing share links.'))
        } else if (data) {
          setLinks(data as SharedLinkRow[])
        }
        setLoading(false)
      }, () => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [resourceType, resourceId, userId, isUuidResource])

  const copyText = async (url: string, key: string, msg: string) => {
    try {
      await navigator.clipboard?.writeText(url)
      setCopiedId(key)
      setTimeout(() => setCopiedId((cur) => (cur === key ? null : cur)), 2000)
      onNotify?.(msg, 'success')
    } catch {
      onNotify?.('Copy failed — please copy the link manually.', 'error')
    }
  }

  const handleNativeShare = async (url: string) => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${resourceTitle} — LyricalChurch`,
          text: `Open this ${resourceType} on LyricalChurch`,
          url,
        })
        onNotify?.('Shared via device share sheet.', 'success')
        return
      } catch (err) {
        const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : ''
        if (name === 'AbortError') return
      }
    }
    await copyText(url, 'native', 'Share link copied to clipboard.')
  }

  const handleCreateLink = async () => {
    if (!supabase || !userId || !isUuidResource) {
      await copyText(directUrl, 'direct', 'Direct link copied to clipboard.')
      return
    }
    setCreating(true)
    setError(null)
    try {
      const expiresAt =
        expiryOption === '24h'
          ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
          : expiryOption === '7d'
            ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
            : expiryOption === '30d'
              ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
              : null

      const { data, error: insErr } = await supabase
        .from('shared_links')
        .insert({
          resource_type: resourceType,
          resource_id: resourceId,
          permission,
          expires_at: expiresAt,
          created_by: userId,
        })
        .select('id, token, permission, is_revoked, expires_at, access_count, created_at')
        .single()
      if (insErr) throw insErr
      const created = data as SharedLinkRow
      setLinks((prev) => [created, ...prev])
      const url = `${getShareOrigin()}/share/${created.token}`
      await copyText(
        url,
        created.id,
        expiresAt
          ? `${permission} share link created (expires ${new Date(expiresAt).toLocaleDateString()}) & copied!`
          : `Permanent ${permission} share link created and copied!`
      )
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not create shared link.')
      setError(msg)
      onNotify?.(msg, 'error')
    } finally {
      setCreating(false)
    }
  }

  const handleRevoke = async (linkId: string) => {
    if (!supabase || !userId) return
    const { error: revErr } = await supabase
      .from('shared_links')
      .update({ is_revoked: true })
      .eq('id', linkId)
      .eq('created_by', userId)
    if (revErr) {
      const msg = getSupabaseErrorMessage(revErr, 'Could not revoke shared link.')
      setError(msg)
      onNotify?.(msg, 'error')
      return
    }
    setLinks((prev) => prev.filter((l) => l.id !== linkId))
    onNotify?.('Shared link revoked.', 'info')
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Share ${resourceTitle}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="lc-card max-w-md w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto text-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-bold text-base flex items-center gap-2">
              <Share2 className="h-4 w-4 text-[#C4A5FF] shrink-0" />
              Share {resourceType === 'song' ? 'Worship Song' : 'Presentation'}
            </h2>
            <p className="text-[11px] text-[var(--lc-text-muted)] truncate">{resourceTitle}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close share modal" className="p-1 rounded-lg hover:bg-white/5">
            <X className="h-4 w-4" />
          </button>
        </div>

        {error ? (
          <p className="rounded-xl border border-red-500/35 bg-red-500/10 p-2.5 text-red-300">{error}</p>
        ) : null}

        {supabase && userId && isUuidResource ? (
          <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-3">
            <div className="space-y-1">
              <label className="font-semibold">Recipient Permission Level</label>
              <select
                value={permission}
                onChange={(e) => setPermission(e.target.value as SharePermission)}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2"
              >
                <option value="view">View Only (Read / Present Live)</option>
                <option value="download">View &amp; Download (Export PDF / Slides / Lyrics)</option>
                <option value="duplicate">View &amp; Duplicate to Recipient Library</option>
                <option value="edit">Edit (Requires Collaborator / Workspace Access)</option>
              </select>
              <p className="text-[10px] text-[var(--lc-text-muted)] pt-1">
                Under active RLS rules, private resources also require workspace membership or an accepted invitation until token-authorized RPC access is enabled.
              </p>
            </div>
            <div className="space-y-1">
              <label className="font-semibold">Optional Expiration</label>
              <select
                value={expiryOption}
                onChange={(e) => setExpiryOption(e.target.value as 'never' | '24h' | '7d' | '30d')}
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-2"
              >
                <option value="never">No Expiration (Revocable anytime)</option>
                <option value="24h">Expires in 24 hours</option>
                <option value="7d">Expires in 7 days</option>
                <option value="30d">Expires in 30 days</option>
              </select>
            </div>
            <button
              type="button"
              disabled={creating}
              onClick={() => void handleCreateLink()}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
              Create &amp; Copy Share Link
            </button>
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-2">
            <p className="text-[var(--lc-text-muted)]">
              {!isUuidResource
                ? 'This starter or local item uses a direct route URL.'
                : 'Sign in while online to create revocable /share/ links with custom permissions.'}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void copyText(directUrl, 'direct', 'Direct link copied!')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#7041A5] text-white py-2 font-semibold"
              >
                {copiedId === 'direct' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                Copy Direct Link
              </button>
              <button
                type="button"
                onClick={() => void handleNativeShare(directUrl)}
                className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 font-semibold"
              >
                Share...
              </button>
            </div>
          </div>
        )}

        {isUuidResource && userId && supabase ? (
          <div className="space-y-2">
            <p className="font-semibold">Active Share Links ({links.length})</p>
            {loading ? (
              <p className="text-[var(--lc-text-muted)]">Loading share links...</p>
            ) : links.length === 0 ? (
              <p className="text-[var(--lc-text-muted)]">No active share links created yet.</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {links.map((lk) => {
                  const linkUrl = `${getShareOrigin()}/share/${lk.token}`
                  return (
                    <div
                      key={lk.id}
                      className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold uppercase text-[10px] text-[#C4A5FF]">
                          {lk.permission} • {lk.access_count || 0} opens
                          {lk.expires_at ? ` • exp ${new Date(lk.expires_at).toLocaleDateString()}` : ''}
                        </p>
                        <p className="font-mono text-[10px] text-[var(--lc-text-muted)] truncate">{linkUrl}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void copyText(linkUrl, lk.id, 'Share link copied!')}
                          title="Copy share link"
                          aria-label="Copy share link"
                          className="p-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6]"
                        >
                          {copiedId === lk.id ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleNativeShare(linkUrl)}
                          title="Share via device"
                          aria-label="Share via device"
                          className="p-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6]"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRevoke(lk.id)}
                          title="Revoke shared link"
                          aria-label="Revoke shared link"
                          className="p-1.5 rounded-lg border border-red-500/35 text-red-300 hover:bg-red-500/15"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  )
}
