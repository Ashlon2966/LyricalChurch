import { Link } from 'react-router-dom'
import { BookOpen, CheckCircle2, Compass, History } from 'lucide-react'
import type { BibleBookProgressSummary, BibleProfileSummary } from '../../lib/bibleProgress'

function CircularBookRing({ book }: { book: BibleBookProgressSummary }) {
  const radius = 22
  const stroke = 4.5
  const normalizedRadius = radius - stroke / 2
  const circumference = normalizedRadius * 2 * Math.PI
  const strokeDashoffset = circumference - (book.percent / 100) * circumference
  const isDone = book.status === 'completed'

  return (
    <div
      className={`rounded-2xl border p-3 flex items-center gap-3 transition ${
        isDone
          ? 'border-emerald-500/35 bg-emerald-500/10'
          : 'border-[#8B5CF6]/35 bg-[#7041A5]/10'
      }`}
    >
      <div className="relative h-12 w-12 shrink-0 flex items-center justify-center">
        <svg height={radius * 2} width={radius * 2} className="-rotate-90">
          <circle
            stroke="currentColor"
            className="text-white/10"
            fill="transparent"
            strokeWidth={stroke}
            r={normalizedRadius}
            cx={radius}
            cy={radius}
          />
          <circle
            stroke="currentColor"
            className={isDone ? 'text-emerald-400' : 'text-[#8B5CF6]'}
            fill="transparent"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${circumference} ${circumference}`}
            style={{ strokeDashoffset }}
            r={normalizedRadius}
            cx={radius}
            cy={radius}
          />
        </svg>
        <span className="absolute text-[10px] font-bold">
          {isDone ? '100%' : `${book.percent}%`}
        </span>
      </div>

      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center gap-1.5">
          <p className="font-bold text-xs truncate">{book.bookName}</p>
          {isDone ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" /> : null}
        </div>
        <p className="text-[11px] text-[var(--lc-text-muted)]">
          {book.chaptersRead} / {book.totalChapters} ch • {book.testament}
        </p>
        <span
          className={`inline-block rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
            isDone ? 'bg-emerald-500/20 text-emerald-300' : 'bg-[#7041A5]/25 text-[#C4A5FF]'
          }`}
        >
          {isDone ? 'Completed' : 'In Progress'}
        </span>
      </div>
    </div>
  )
}

export function BibleProgressSection({
  summary,
  isOwnProfile = false,
  compact = false,
}: {
  summary: BibleProfileSummary
  isOwnProfile?: boolean
  compact?: boolean
}) {
  return (
    <div className="lc-card p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-bold text-base flex items-center gap-2">
            <BookOpen className="h-4.5 w-4.5 text-[#8B5CF6]" />
            Bible Reading Progress
          </h2>
          <p className="text-xs text-[var(--lc-text-muted)]">
            {summary.totalChaptersRead} of {summary.totalBibleChapters} chapters read ({summary.overallPercent}%) •{' '}
            {summary.startedBooksCount} in progress • {summary.completedBooksCount} completed
          </p>
        </div>

        {isOwnProfile ? (
          <Link
            to="/bible"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3.5 py-1.5 text-xs font-semibold transition"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Resume Reading
          </Link>
        ) : null}
      </div>

      {/* Current Reading Point */}
      <div className="rounded-2xl border border-[#8B5CF6]/35 bg-gradient-to-r from-[#7041A5]/20 via-[var(--lc-bg)] to-[#8B5CF6]/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-[#7041A5]/30 flex items-center justify-center text-[#C4A5FF] shrink-0">
            <Compass className="h-4.5 w-4.5" />
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#C4A5FF]">
              Current Reading Point
            </p>
            <p className="text-sm font-bold">
              {summary.currentPoint.bookName} Chapter {summary.currentPoint.chapter}{' '}
              <span className="text-xs font-medium text-[var(--lc-text-muted)]">
                ({summary.currentPoint.translation})
              </span>
            </p>
          </div>
        </div>
        {summary.currentPoint.updatedAt ? (
          <span className="text-[11px] text-[var(--lc-text-muted)]">
            Updated {new Date(summary.currentPoint.updatedAt).toLocaleDateString()}
          </span>
        ) : null}
      </div>

      {/* Started & Completed Books ONLY (Circular Progress Rings) */}
      {summary.books.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--lc-border)] p-4 text-center text-xs text-[var(--lc-text-muted)]">
          No chapters marked as read yet. Open any chapter in the Bible reader and click <strong>Mark Chapter Read</strong> to start tracking progress.
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[var(--lc-text-muted)]">
            Active &amp; Completed Books ({summary.books.length})
          </p>
          <div
            className={
              compact
                ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1'
                : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3'
            }
          >
            {summary.books.map((book) => (
              <CircularBookRing key={book.bookId} book={book} />
            ))}
          </div>
        </div>
      )}

      {/* Recent Reading History */}
      {summary.recentHistory.length > 0 && !compact ? (
        <div className="pt-2 border-t border-[var(--lc-border)] space-y-2">
          <p className="text-xs font-semibold flex items-center gap-1.5 text-[var(--lc-text-muted)]">
            <History className="h-3.5 w-3.5 text-[#C4A5FF]" />
            Recent Chapters Visited
          </p>
          <div className="flex flex-wrap gap-1.5">
            {summary.recentHistory.slice(0, 6).map((h, i) => (
              <span
                key={`${h.bookId}-${h.chapter}-${i}`}
                className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1 text-[11px]"
              >
                {h.bookName} {h.chapter} ({h.translation})
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
