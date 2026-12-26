import { useState, type FormEvent } from 'react'
import { Flag, Loader2, X } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { AutoResizeTextarea } from '../ui/AutoResizeTextarea'
import { submitContentReport } from '../../services/communityStore'
import type { ReportContentType } from '../../types/database'

const REPORT_REASONS = [
  'Inaccurate lyrics or copyright concern',
  'Non-Christian or off-topic content',
  'Spam or abusive content',
  'Incorrect attribution or metadata',
  'Other moderation concern',
]

export function ReportContentModal({
  contentType,
  contentId,
  contentLabel,
  reportedUserId,
  onClose,
  onSubmitted,
}: {
  contentType: ReportContentType
  contentId: string
  contentLabel: string
  reportedUserId?: string | null
  onClose: () => void
  onSubmitted?: (msg: string) => void
}) {
  const { user } = useAuth()
  const [reason, setReason] = useState(REPORT_REASONS[0])
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!user) return
    setBusy(true)
    setError(null)
    try {
      const res = await submitContentReport({
        reporterId: user.id,
        contentType,
        contentId,
        reportedUserId,
        reason,
        details,
      })
      if (res.error) {
        setError(res.error)
      } else {
        onSubmitted?.('Report submitted to platform moderators.')
        onClose()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Report ${contentType}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="lc-card max-w-md w-full p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-base inline-flex items-center gap-2">
            <Flag className="h-4 w-4 text-amber-400" />
            Report {contentType}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close report dialog" className="p-1">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-xs text-[var(--lc-text-muted)]">
          Reporting: <strong className="text-[var(--lc-text)]">{contentLabel}</strong>
        </p>

        {error ? (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
            {error}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="space-y-1">
            <label className="font-semibold">Reason</label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              {REPORT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-semibold">Additional details (optional)</label>
            <AutoResizeTextarea
              minRows={3}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Explain what needs review..."
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white py-2.5 font-semibold"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Submit Report
          </button>
        </form>
      </div>
    </div>
  )
}
