import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, ExternalLink, Flag, HeartHandshake, PenSquare, Video } from 'lucide-react'
import { ReportContentModal } from '../components/community/ReportContentModal'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { isValidSafeDriveOrVideoUrl, parseGoogleDriveShareUrl } from '../lib/googleDrive'
import { fetchPublicTestimonies, type TestimonyRecord } from '../services/testimonyStore'

export function TestimoniesPage() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const [loading, setLoading] = useState(false)
  const [items, setItems] = useState<TestimonyRecord[]>([])
  const [reporting, setReporting] = useState<TestimonyRecord | null>(null)

  useEffect(() => {
    let active = true
    void fetchPublicTestimonies()
      .then((list) => {
        if (active) setItems(list)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  if (loading) return <LoadingState label="Loading moderated testimonies..." />

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="rounded-3xl border border-[#8B5CF6]/30 bg-gradient-to-br from-[#1B1230] via-[#171522] to-[#121118] p-6 sm:p-8 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C4A5FF]/35 bg-[#7041A5]/30 px-3 py-1 text-[11px] font-semibold text-[#E2D4FF]">
            <HeartHandshake className="h-3.5 w-3.5" /> Faith Stories &amp; Testimonies
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">Community Testimonies</h1>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            Private journal reflections always stay private. Only testimonies shared with explicit author consent and approved by moderators appear here.
          </p>
        </div>

        <Link
          to={user ? '/journal?tab=testimony' : '/auth?redirect=%2Fjournal%3Ftab%3Dtestimony'}
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2.5 text-xs font-semibold shrink-0"
        >
          <PenSquare className="h-4 w-4" /> Share Your Testimony
        </Link>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="No public testimonies published yet"
          description="You can draft private reflections inside My Journal and optionally submit a written or Google Drive video testimony when ready."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {items.map((t) => {
            const safeExternalUrl = isValidSafeDriveOrVideoUrl(t.video_url) ? t.video_url : ''
            return (
              <article key={t.id} className="lc-card p-6 space-y-4 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-bold text-lg">{t.title}</h2>
                    {user ? (
                      <button
                        type="button"
                        onClick={() => setReporting(t)}
                        aria-label={`Report testimony ${t.title}`}
                        className="p-1.5 rounded-lg border border-amber-500/35 text-amber-300 hover:bg-amber-500/10"
                      >
                        <Flag className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>

                  {t.scripture_ref ? (
                    <Link
                      to={`/bible?search=${encodeURIComponent(t.scripture_ref)}`}
                      className="inline-flex items-center gap-1 text-xs text-[#C4A5FF] hover:underline"
                    >
                      <BookOpen className="h-3.5 w-3.5" /> {t.scripture_ref}
                    </Link>
                  ) : null}

                  <p className="text-sm text-zinc-200 whitespace-pre-line leading-relaxed">{t.body}</p>

                  {t.video_provider === 'google_drive' && (t.drive_file_id || safeExternalUrl) ? (
                    (() => {
                      const driveParsed = t.video_url ? parseGoogleDriveShareUrl(t.video_url) : null
                      const targetHref =
                        driveParsed?.valid && driveParsed.canonicalUrl
                          ? driveParsed.canonicalUrl
                          : safeExternalUrl || `https://drive.google.com/file/d/${encodeURIComponent(t.drive_file_id)}/view`
                      const isFolder = driveParsed?.valid && driveParsed.kind === 'folder'
                      return (
                        <div className="rounded-xl border border-[#8B5CF6]/35 bg-[#7041A5]/10 p-3 text-xs flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 truncate">
                            <Video className="h-4 w-4 text-[#C4A5FF] shrink-0" />
                            <span className="truncate">
                              {t.drive_file_name || (isFolder ? 'Google Drive Folder' : 'Google Drive Video Testimony')}
                            </span>
                          </span>
                          <a
                            href={targetHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#C4A5FF] font-semibold hover:underline shrink-0"
                          >
                            {isFolder ? 'Open Folder' : 'Open Video'} <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      )
                    })()
                  ) : safeExternalUrl ? (
                    <a
                      href={safeExternalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/35 bg-[#7041A5]/10 px-3 py-2 text-xs text-[#C4A5FF] hover:underline"
                    >
                      <Video className="h-4 w-4" /> Watch Attached Video <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--lc-border)] text-[11px] text-[var(--lc-text-muted)]">
                  <span>Published {new Date(t.created_at).toLocaleDateString()}</span>
                  <div className="flex flex-wrap gap-1">
                    {(t.tags || []).slice(0, 4).map((tag) => (
                      <span key={tag} className="rounded-md bg-[var(--lc-surface-hover)] border border-[var(--lc-border)] px-2 py-0.5 text-[var(--lc-text-muted)]">
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {reporting ? (
        <ReportContentModal
          contentType="testimony"
          contentId={reporting.id}
          contentLabel={reporting.title}
          reportedUserId={reporting.author_id}
          onClose={() => setReporting(null)}
          onSubmitted={(msg) => showToast(msg, 'success')}
        />
      ) : null}
    </div>
  )
}
