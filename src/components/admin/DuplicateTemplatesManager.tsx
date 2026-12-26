import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  FileDiff,
  GitMerge,
  History,
  Loader2,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react'
import type { PublicCreatorProfile, Template } from '../../types/database'
import {
  buildTemplateMergeImpactPreview,
  classifyTemplateOrigin,
  findDuplicateTemplateClusters,
  type TemplateMergeImpactPreview,
} from '../../lib/templateDuplicates'
import { isStarterTemplateId } from '../../services/songStore'
import {
  adminMergeDuplicateTemplates,
  adminRestoreMergedTemplate,
  fetchTemplateMergeHistory,
  fetchTemplateMergeReferenceCounts,
  type AdminUserRecord,
  type TemplateMergeHistoryRecord,
} from '../../services/adminStore'

export function DuplicateTemplatesManager({
  templates,
  users,
  ownerProfile,
  userId,
  onClose,
  onMergedOrRestored,
  onToast,
}: {
  templates: Template[]
  users: AdminUserRecord[]
  ownerProfile: Pick<PublicCreatorProfile, 'id' | 'display_name'> & { username?: string | null } | null
  userId?: string | null
  onClose: () => void
  onMergedOrRestored: () => Promise<void>
  onToast: (msg: string) => void
}) {
  const clusters = useMemo(() => findDuplicateTemplateClusters(templates), [templates])
  const userById = useMemo(() => new Map(users.map((u) => [u.profile.id, u.profile])), [users])

  const [preview, setPreview] = useState<TemplateMergeImpactPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [confirmChecked, setConfirmChecked] = useState(false)
  const [confirmPhrase, setConfirmPhrase] = useState('')
  const [mergeReason, setMergeReason] = useState('')
  const [executing, setExecuting] = useState(false)
  const [history, setHistory] = useState<TemplateMergeHistoryRecord[]>([])
  const [historyReady, setHistoryReady] = useState(true)
  const [restoringId, setRestoringId] = useState<string | null>(null)

  const loadHistory = useCallback(async () => {
    const res = await fetchTemplateMergeHistory()
    setHistory(res.history)
    setHistoryReady(res.backendReady)
  }, [])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  const formatCreator = (tpl: Template): string => {
    const origin = classifyTemplateOrigin(tpl, {
      userId,
      ownerUserId: ownerProfile?.id,
    })
    if (origin === 'starter') return 'Built-in Starter / Seed'
    if (!tpl.creator_id) {
      return ownerProfile?.username ? `@${ownerProfile.username} (Owner)` : '@ashlon-braganca (Owner)'
    }
    const p = userById.get(tpl.creator_id)
    if (p) {
      const handle = p.username ? `@${p.username}` : p.display_name || p.email
      return p.id === ownerProfile?.id ? `${handle} (Owner)` : handle
    }
    return tpl.creator_id
  }

  const openComparison = async (primary: Template, secondary: Template) => {
    setPreviewLoading(true)
    setConfirmChecked(false)
    setConfirmPhrase('')
    setMergeReason('')
    try {
      const counts = await fetchTemplateMergeReferenceCounts(secondary.id)
      setPreview(buildTemplateMergeImpactPreview({ primary, secondary, counts }))
    } finally {
      setPreviewLoading(false)
    }
  }

  const handleExecuteMerge = async () => {
    if (!preview) return
    if (isStarterTemplateId(preview.primary.id) || isStarterTemplateId(preview.secondary.id)) {
      onToast('Built-in starter entries without DB UUIDs can be archived directly instead of SQL merging.')
      return
    }
    if (!confirmChecked || confirmPhrase.trim().toUpperCase() !== 'MERGE') {
      onToast('Check the confirmation box and type MERGE to proceed.')
      return
    }
    setExecuting(true)
    try {
      const res = await adminMergeDuplicateTemplates({
        primaryTemplateId: preview.primary.id,
        secondaryTemplateId: preview.secondary.id,
        reason: mergeReason,
      })
      if (res.error) {
        onToast(res.error)
      } else {
        onToast(`Merged "${preview.secondary.title}" safely into canonical "${preview.primary.title}".`)
        setPreview(null)
        await Promise.all([onMergedOrRestored(), loadHistory()])
      }
    } finally {
      setExecuting(false)
    }
  }

  const handleRestore = async (mergeId: string) => {
    setRestoringId(mergeId)
    try {
      const res = await adminRestoreMergedTemplate(mergeId)
      if (res.error) onToast(res.error)
      else {
        onToast('Restored previously merged template cleanly.')
        await Promise.all([onMergedOrRestored(), loadHistory()])
      }
    } finally {
      setRestoringId(null)
    }
  }

  return (
    <div className="lc-card p-5 space-y-5 border-amber-500/40 bg-amber-500/5 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-base flex items-center gap-2 text-amber-200">
            <FileDiff className="h-4 w-4" />
            Duplicate Template Inspection &amp; Safe Merge ({clusters.length} cluster{clusters.length === 1 ? '' : 's'})
          </h3>
          <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5 leading-relaxed">
            Distinguishes Built-in Starter, Platform Catalog, and User-Created templates separately. User-created customizations or distinct layout purposes are never auto-merged or deleted automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-semibold"
        >
          <X className="h-3.5 w-3.5" /> Close
        </button>
      </div>

      {clusters.length === 0 ? (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>No duplicate template title clusters detected across active templates.</span>
        </div>
      ) : (
        <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
          {clusters.map((cluster) => {
            const suggestedCanonical = cluster.templates[0]
            return (
              <div key={cluster.clusterKey} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-amber-200">{cluster.matchReason}</p>
                  {cluster.hasCategoryOrTypeMismatch ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-200 px-2.5 py-0.5 text-[10px] font-bold">
                      <AlertTriangle className="h-3 w-3" /> Category / Type Differs
                    </span>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  {cluster.templates.map((cand, idx) => {
                    const ratio = String((cand.payload as { aspectRatio?: string } | undefined)?.aspectRatio || '16:9')
                    return (
                      <div
                        key={cand.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-semibold truncate">
                            {cand.title}{' '}
                            <span className="font-normal text-[var(--lc-text-muted)]">
                              • {cand.category} • {cand.template_type} • {ratio} • {cand.slide_count} slides
                            </span>
                          </p>
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            Provenance: <strong className="text-[#C4A5FF]">{formatCreator(cand)}</strong> • Uses:{' '}
                            {cand.use_count} • {cand.is_platform_approved ? 'Platform Approved' : 'Community / Custom'}
                          </p>
                        </div>

                        {idx > 0 ? (
                          <button
                            type="button"
                            disabled={previewLoading}
                            onClick={() => void openComparison(suggestedCanonical, cand)}
                            className="rounded-lg border border-[#8B5CF6]/45 bg-[#7041A5]/25 px-3 py-1.5 font-semibold text-white hover:bg-[#7041A5]/45 shrink-0"
                          >
                            {previewLoading ? 'Loading...' : 'Compare & Review Merge'}
                          </button>
                        ) : (
                          <span className="rounded-md bg-emerald-500/20 text-emerald-300 px-2.5 py-1 text-[10px] font-bold">
                            Suggested Canonical
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {preview ? (
        <div className="rounded-2xl border-2 border-[#8B5CF6]/55 bg-[#161322] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="font-bold text-sm text-white flex items-center gap-2">
                <GitMerge className="h-4 w-4 text-[#C4A5FF]" />
                Side-by-Side Template Merge Comparison
              </h4>
              <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5">{preview.nonDestructiveNote}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void openComparison(preview.secondary, preview.primary)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-[#C4A5FF]" /> Swap Canonical
              </button>
              <button type="button" onClick={() => setPreview(null)} className="p-1 rounded-lg hover:bg-white/10">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {preview.distinctPurposeWarning ? (
            <div className="rounded-xl border border-rose-500/45 bg-rose-500/15 p-3 text-rose-200 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <strong>Caution — Category, Type, or Aspect Ratio Differs:</strong> These templates may serve different slide dimensions or purposes. Keep both unless they are genuine accidental duplicates.
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              { role: 'Keep as Canonical Template', cls: 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10', tpl: preview.primary },
              { role: 'Duplicate Source (Archive & Migrate Refs)', cls: 'text-amber-200 border-amber-500/35 bg-amber-500/10', tpl: preview.secondary },
            ].map((side) => (
              <div key={side.role} className={`rounded-xl border p-3.5 space-y-1.5 ${side.cls}`}>
                <p className="text-[10px] font-bold uppercase tracking-wider">{side.role}</p>
                <p className="font-bold text-sm text-white">{side.tpl.title}</p>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-zinc-300 pt-1">
                  <span>Category: <strong>{side.tpl.category}</strong></span>
                  <span>Type: <strong>{side.tpl.template_type}</strong></span>
                  <span>Slides: <strong>{side.tpl.slide_count}</strong></span>
                  <span>Uses: <strong>{side.tpl.use_count}</strong></span>
                  <span className="col-span-2">Creator: <strong className="text-[#C4A5FF]">{formatCreator(side.tpl)}</strong></span>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
            <div className="rounded-lg bg-black/35 border border-white/10 p-2">Favourites: <strong>{preview.counts.favourites}</strong></div>
            <div className="rounded-lg bg-black/35 border border-white/10 p-2">Copies: <strong>{preview.counts.copies}</strong></div>
            <div className="rounded-lg bg-black/35 border border-white/10 p-2">Likes: <strong>{preview.counts.likes}</strong></div>
            <div className="rounded-lg bg-black/35 border border-white/10 p-2">Votes: <strong>{preview.counts.votes}</strong></div>
            <div className="rounded-lg bg-black/35 border border-white/10 p-2">Comments: <strong>{preview.counts.comments}</strong></div>
          </div>

          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-2.5">
            <input
              value={mergeReason}
              onChange={(e) => setMergeReason(e.target.value)}
              placeholder="Audit reason (e.g. Accidental duplicate platform import)"
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs text-white"
            />
            <label className="flex items-start gap-2 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="accent-[#8B5CF6] mt-0.5"
              />
              <span>
                Confirm merging <strong>{preview.secondary.title}</strong> into canonical <strong>{preview.primary.title}</strong>.
              </span>
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                value={confirmPhrase}
                onChange={(e) => setConfirmPhrase(e.target.value)}
                placeholder='Type "MERGE" to confirm'
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs font-mono uppercase w-48 text-white"
              />
              <button
                type="button"
                disabled={executing || !confirmChecked || confirmPhrase.trim().toUpperCase() !== 'MERGE'}
                onClick={() => void handleExecuteMerge()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-45"
              >
                {executing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                {executing ? 'Merging...' : 'Execute Recoverable Merge'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-bold text-xs flex items-center gap-1.5">
            <History className="h-3.5 w-3.5 text-[#C4A5FF]" />
            Template Merge History &amp; Recovery ({history.length})
          </h4>
          {!historyReady ? (
            <span className="text-[10px] text-amber-300">Requires Migration 028 in Supabase SQL Editor</span>
          ) : null}
        </div>
        {history.length === 0 ? (
          <p className="text-[11px] text-[var(--lc-text-muted)]">No template merges recorded yet.</p>
        ) : (
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {history.map((h) => (
              <div
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[var(--lc-surface)] px-3 py-2 text-[11px]"
              >
                <div className="min-w-0">
                  <p className="font-semibold truncate">
                    Merged &ldquo;{h.merged_template_title}&rdquo; → &ldquo;{h.canonical_template_title}&rdquo;
                  </p>
                  <p className="text-[var(--lc-text-muted)]">
                    {new Date(h.created_at).toLocaleString()} {h.merge_reason ? `• ${h.merge_reason}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      h.merge_status === 'reverted' ? 'bg-sky-500/15 text-sky-300' : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    {h.merge_status}
                  </span>
                  {h.merge_status === 'merged' ? (
                    <button
                      type="button"
                      disabled={restoringId === h.id}
                      onClick={() => void handleRestore(h.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200 px-2.5 py-1 font-semibold"
                    >
                      <RotateCcw className="h-3 w-3" />
                      {restoringId === h.id ? 'Restoring...' : 'Restore Merge'}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
