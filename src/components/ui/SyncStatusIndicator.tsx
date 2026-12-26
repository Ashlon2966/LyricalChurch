import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Cloud, CloudOff, Loader2, RefreshCw, Trash2, UploadCloud } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { loadStudioDraft, saveStudioDraft, type SyncOperationRecord } from '../../services/localCache'
import { appSyncCoordinator, type SyncSnapshot } from '../../services/syncEngine'

function formatEntityLabel(entity: SyncOperationRecord['entityType']): string {
  switch (entity) {
    case 'presentation':
      return 'Presentation'
    case 'bible_note':
      return 'Bible Note'
    case 'bible_highlight':
      return 'Highlight'
    case 'bible_bookmark':
      return 'Bookmark'
    case 'journal_entry':
      return 'Journal Entry'
    case 'service_plan':
      return 'Service Plan'
    case 'song':
      return 'Song'
    case 'song_version':
      return 'Song Version'
    case 'template':
      return 'Template'
    case 'song_arrangement':
      return 'Arrangement'
    case 'testimony':
      return 'Testimony'
  }
}

export function SyncStatusIndicator() {
  const { user } = useAuth()
  const [snap, setSnap] = useState<SyncSnapshot>(() => appSyncCoordinator.getSnapshot())
  const [open, setOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    return appSyncCoordinator.subscribe(setSnap)
  }, [])

  // Background sync stays completely invisible unless a manual version-conflict resolution is required
  if (!user || snap.conflictCount === 0) return null

  const badgeConfig = (() => {
    switch (snap.overallState) {
      case 'conflict':
        return {
          label: `Conflict (${snap.conflictCount})`,
          classes: 'border-amber-500/45 bg-amber-500/15 text-amber-200',
          icon: <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />,
        }
      case 'error':
        return {
          label: snap.sessionExpired ? 'Sign in to Sync' : `Sync Issue (${snap.failedCount})`,
          classes: 'border-red-500/45 bg-red-500/15 text-red-200',
          icon: <AlertTriangle className="h-3.5 w-3.5 text-red-400" />,
        }
      case 'syncing':
        return {
          label: 'Syncing…',
          classes: 'border-[#8B5CF6]/50 bg-[#7041A5]/25 text-[#C4A5FF]',
          icon: <Loader2 className="h-3.5 w-3.5 animate-spin text-[#C4A5FF]" />,
        }
      case 'offline':
        return {
          label: snap.pendingCount > 0 ? `Offline (${snap.pendingCount})` : 'Offline',
          classes: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
          icon: <CloudOff className="h-3.5 w-3.5 text-amber-400" />,
        }
      case 'pending':
        return {
          label: `Pending (${snap.pendingCount})`,
          classes: 'border-[#8B5CF6]/45 bg-[#7041A5]/15 text-[#C4A5FF]',
          icon: <UploadCloud className="h-3.5 w-3.5 text-[#C4A5FF]" />,
        }
      default:
        return {
          label: 'Synced',
          classes: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
          icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />,
        }
    }
  })()

  const handleUseRemote = async (op: SyncOperationRecord) => {
    setBusyId(op.operationId)
    try {
      const res = await appSyncCoordinator.resolveConflict(op.operationId, user.id, 'use_remote')
      if (res.resolved && op.entityType === 'presentation' && res.remoteSnapshot) {
        const cached = await loadStudioDraft<Record<string, unknown>>(op.recordId, user.id)
        if (cached) {
          const themeCfg = res.remoteSnapshot.theme_config as { slidesSnapshot?: unknown[] } | undefined
          await saveStudioDraft(
            op.recordId,
            {
              ...cached,
              title: (res.remoteSnapshot.title as string) || cached.title,
              slides: themeCfg?.slidesSnapshot ?? cached.slides,
              updatedAt: (res.remoteSnapshot.updated_at as string) || cached.updatedAt,
              remoteUpdatedAt: (res.remoteSnapshot.updated_at as string) || null,
            },
            user.id
          )
        }
      }
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Cloud synchronization status"
        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${badgeConfig.classes}`}
      >
        {badgeConfig.icon}
        <span className="hidden sm:inline">{badgeConfig.label}</span>
      </button>

      {open ? (
        <div className="absolute right-0 mt-2 w-80 max-w-[92vw] lc-card p-3.5 shadow-2xl z-40 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--lc-border)] pb-2">
            <div className="flex items-center gap-1.5 font-semibold">
              <Cloud className="h-4 w-4 text-[#C4A5FF]" />
              <span>Offline & Cloud Sync</span>
            </div>
            {snap.isOnline && (snap.pendingCount > 0 || snap.failedCount > 0) ? (
              <button
                type="button"
                onClick={() => void appSyncCoordinator.syncPending(user.id, true)}
                className="inline-flex items-center gap-1 rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-2.5 py-1 text-[11px] font-semibold"
              >
                <RefreshCw className="h-3 w-3" /> Sync Now
              </button>
            ) : null}
          </div>

          <div className="text-[11px] text-[var(--lc-text-muted)] space-y-0.5">
            <p>
              Network: <strong>{snap.isOnline ? 'Online' : 'Offline (changes saved locally)'}</strong>
            </p>
            {snap.lastSyncedAt ? (
              <p>Last synced: {new Date(snap.lastSyncedAt).toLocaleTimeString()}</p>
            ) : null}
            {snap.lastError ? <p className="text-red-300">{snap.lastError}</p> : null}
          </div>

          {snap.items.length === 0 ? (
            <p className="text-[11px] text-emerald-300/90 py-1">
              All queued edits are safely synchronized with Supabase Cloud.
            </p>
          ) : (
            <div className="max-h-64 overflow-y-auto space-y-2">
              {snap.items.slice(0, 8).map((op) => (
                <div key={op.operationId} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[11px]">
                      {formatEntityLabel(op.entityType)} • {op.operationType}
                    </span>
                    <span className="rounded px-1.5 py-0.5 text-[10px] uppercase bg-white/10">
                      {op.status}
                    </span>
                  </div>
                  {op.errorMessage ? (
                    <p className="text-[11px] text-amber-300">{op.errorMessage}</p>
                  ) : null}

                  {op.status === 'conflict' ? (
                    <div className="space-y-1.5 pt-1">
                      <p className="text-[10px] text-[var(--lc-text-muted)]">
                        Local edit: {new Date(op.localUpdatedAt).toLocaleString()}
                        {op.conflictInfo?.remoteUpdatedAt
                          ? ` • Cloud edit: ${new Date(op.conflictInfo.remoteUpdatedAt).toLocaleString()}`
                          : ' • Deleted on Cloud'}
                      </p>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={busyId === op.operationId}
                          onClick={async () => {
                            setBusyId(op.operationId)
                            await appSyncCoordinator.resolveConflict(op.operationId, user.id, 'keep_local')
                            setBusyId(null)
                          }}
                          className="flex-1 rounded-lg bg-[#7041A5] text-white py-1 text-[10px] font-semibold"
                        >
                          Keep Local
                        </button>
                        <button
                          type="button"
                          disabled={busyId === op.operationId}
                          onClick={() => void handleUseRemote(op)}
                          className="flex-1 rounded-lg border border-[var(--lc-border)] py-1 text-[10px] font-semibold"
                        >
                          Use Remote
                        </button>
                      </div>
                    </div>
                  ) : op.status === 'failed' ? (
                    <div className="flex gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={busyId === op.operationId}
                        onClick={async () => {
                          setBusyId(op.operationId)
                          await appSyncCoordinator.retryOperation(op.operationId, user.id)
                          setBusyId(null)
                        }}
                        className="flex-1 rounded-lg bg-[#7041A5] text-white py-1 text-[10px] font-semibold"
                      >
                        Retry
                      </button>
                      <button
                        type="button"
                        disabled={busyId === op.operationId}
                        onClick={async () => {
                          setBusyId(op.operationId)
                          await appSyncCoordinator.discardOperation(op.operationId, user.id)
                          setBusyId(null)
                        }}
                        className="inline-flex items-center justify-center rounded-lg border border-red-500/40 text-red-300 px-2 py-1 text-[10px]"
                        title="Discard queued upload (local saved copy stays intact)"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
