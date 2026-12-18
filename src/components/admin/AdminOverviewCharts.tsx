import { useState } from 'react'
import { BarChart3, RotateCcw, TrendingUp } from 'lucide-react'
import {
  buildOverviewDistribution,
  type DailyChangePoint,
  type StatBarSegment,
} from '../../lib/adminAnalytics'
import type {
  ActivityLogItem,
  ContentReport,
  Song,
  SongEditSuggestion,
  Template,
} from '../../types/database'
import type { AdminPresentationReviewRow, AdminUserRecord } from '../../services/adminStore'
import { HoverPopup } from '../ui/HoverPopup'

function SparkAreaChart({
  series,
}: {
  series: DailyChangePoint[]
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const width = 460
  const height = 148
  const padX = 22
  const padY = 18
  const maxVal = Math.max(1, ...series.map((d) => d.count))

  const points = series.map((d, i) => {
    const x =
      series.length <= 1
        ? width / 2
        : padX + (i / (series.length - 1)) * (width - padX * 2)
    const y = height - padY - (d.count / maxVal) * (height - padY * 2)
    return { x, y, ...d }
  })

  const polyline = points.map((p) => `${p.x},${p.y}`).join(' ')
  const area =
    points.length > 0
      ? `M ${points[0].x},${height - padY} L ${points.map((p) => `${p.x},${p.y}`).join(' L ')} L ${points[points.length - 1].x},${height - padY} Z`
      : ''

  const hovered = hoverIdx !== null ? points[hoverIdx] : null

  return (
    <div className="space-y-2">
      <div className="relative rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3">
        {hovered ? (
          <div className="absolute top-2 right-3 rounded-lg border border-[#8B5CF6]/45 bg-[#16141F]/95 px-2.5 py-1 text-[10px] text-white shadow">
            <span className="font-bold text-[#C4A5FF]">{hovered.dayLabel}:</span> {hovered.count} change
            {hovered.count === 1 ? '' : 's'}
            {hovered.topAction !== 'none' ? ` • top: ${hovered.topAction}` : ''}
          </div>
        ) : null}
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-36 overflow-visible" role="img" aria-label="Changes timeline chart">
          <defs>
            <linearGradient id="lcChangesArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75, 1].map((step) => {
            const y = height - padY - step * (height - padY * 2)
            return (
              <line
                key={step}
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke="rgba(196,165,255,0.12)"
                strokeDasharray="3 4"
              />
            )
          })}
          {area ? <path d={area} fill="url(#lcChangesArea)" /> : null}
          {polyline ? (
            <polyline
              fill="none"
              stroke="#A78BFA"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={polyline}
            />
          ) : null}
          {points.map((pt, idx) => (
            <g
              key={pt.isoDate}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <circle cx={pt.x} cy={pt.y} r={12} fill="transparent" />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={hoverIdx === idx ? 5.5 : 3.5}
                fill={hoverIdx === idx ? '#FFFFFF' : '#8B5CF6'}
                stroke="#C4A5FF"
                strokeWidth="1.5"
              />
              <text
                x={pt.x}
                y={height - 2}
                textAnchor="middle"
                fontSize="9"
                fill="currentColor"
                opacity="0.65"
              >
                {pt.dayLabel}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}

function SegmentedBarCard({
  title,
  segments,
}: {
  title: string
  segments: StatBarSegment[]
}) {
  const total = segments.reduce((sum, s) => sum + s.count, 0)
  return (
    <div className="lc-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold">{title}</h3>
        <span className="text-[11px] font-semibold text-[var(--lc-text-muted)]">Total {total}</span>
      </div>
      <div className="h-3 w-full rounded-full overflow-hidden bg-[var(--lc-bg)] border border-[var(--lc-border)] flex">
        {total === 0 ? (
          <div className="h-full w-full bg-white/5" />
        ) : (
          segments.map((seg) =>
            seg.count > 0 ? (
              <div
                key={seg.label}
                style={{
                  width: `${Math.max(4, (seg.count / total) * 100)}%`,
                  backgroundColor: seg.color,
                }}
                title={`${seg.label}: ${seg.count} (${Math.round((seg.count / total) * 100)}%) — ${seg.detail}`}
                className="h-full transition-all duration-300"
              />
            ) : null
          )
        )}
      </div>
      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
        {segments.map((seg) => (
          <HoverPopup
            key={seg.label}
            title={seg.label}
            subtitle={seg.detail}
            details={[
              `${seg.count} item${seg.count === 1 ? '' : 's'}`,
              total > 0 ? `${Math.round((seg.count / total) * 100)}% of total` : '0%',
            ]}
          >
            <div className="flex items-center gap-1.5 truncate cursor-help">
              <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: seg.color }} />
              <span className="truncate text-[var(--lc-text-muted)]">{seg.label}:</span>
              <span className="font-bold">{seg.count}</span>
            </div>
          </HoverPopup>
        ))}
      </div>
    </div>
  )
}

export function AdminOverviewCharts({
  users,
  songs,
  templates,
  reviewPresentations,
  suggestions,
  reports,
  auditLogs,
  baselineIso,
  canManageBaseline,
  onSetBaselineNow,
  onClearBaseline,
}: {
  users: AdminUserRecord[]
  songs: Song[]
  templates: Template[]
  reviewPresentations: AdminPresentationReviewRow[]
  suggestions: SongEditSuggestion[]
  reports: ContentReport[]
  auditLogs: ActivityLogItem[]
  baselineIso: string | null
  canManageBaseline: boolean
  onSetBaselineNow: () => void
  onClearBaseline: () => void
}) {
  const analytics = buildOverviewDistribution({
    users,
    songs,
    templates,
    reviewPresentations,
    suggestions,
    reports,
    logs: auditLogs,
    baselineIso,
  })

  const maxActionCount = Math.max(1, ...analytics.actionBreakdown.map((a) => a.count))

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 lc-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-sm flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-[#C4A5FF]" />
                Changes &amp; Governance Activity Timeline ({analytics.scopedLogs.length} events)
              </h2>
              <p className="text-[11px] text-[var(--lc-text-muted)]">
                {baselineIso
                  ? `Tracking changes starting fresh from ${new Date(baselineIso).toLocaleString()} onwards (existing history preserved).`
                  : 'Showing all recorded change events across the platform.'}
              </p>
            </div>
            {canManageBaseline ? (
              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={onSetBaselineNow}
                  title="Starts the changes statistic chart fresh from this exact timestamp onwards without deleting stored logs"
                  className="inline-flex items-center gap-1 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 px-2.5 py-1.5 font-semibold text-[#C4A5FF]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Start Fresh From Now
                </button>
                {baselineIso ? (
                  <button
                    type="button"
                    onClick={onClearBaseline}
                    className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 font-semibold"
                  >
                    Show All
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <SparkAreaChart series={analytics.dailySeries} />
        </div>

        <div className="lg:col-span-5 lc-card p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-sm flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-[#C4A5FF]" />
              Changes by Type
            </h2>
            <span className="text-[11px] text-[var(--lc-text-muted)]">Hover bars for counts</span>
          </div>
          {analytics.actionBreakdown.length === 0 ? (
            <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-6 text-center text-xs text-[var(--lc-text-muted)]">
              No new change events recorded since the active baseline. Existing catalog metrics remain intact below.
            </div>
          ) : (
            <div className="space-y-2.5 text-xs">
              {analytics.actionBreakdown.map((item) => (
                <HoverPopup key={item.label} title={item.label} subtitle={item.detail}>
                  <div className="w-full space-y-1 cursor-help">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="capitalize font-medium truncate">{item.label}</span>
                      <span className="font-bold">{item.count}</span>
                    </div>
                    <div className="h-2 rounded-full bg-[var(--lc-bg)] border border-[var(--lc-border)] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(6, (item.count / maxActionCount) * 100)}%`,
                          backgroundColor: item.color,
                        }}
                      />
                    </div>
                  </div>
                </HoverPopup>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <SegmentedBarCard title="Song Catalog Distribution" segments={analytics.songStats} />
        <SegmentedBarCard title="Presentation Deck Review Status" segments={analytics.deckStats} />
        <SegmentedBarCard title="Users, Templates & Open Queues" segments={analytics.healthStats} />
      </div>
    </div>
  )
}
