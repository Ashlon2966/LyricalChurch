import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  LayoutTemplate,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { templateToPreviewDeck } from '../../lib/templateLibrary'
import type { Template } from '../../types/database'
import { SlideStageCanvas } from './SlideStageCanvas'

export function TemplateThumbnail({ template }: { template: Template }) {
  const previewDeck = useMemo(() => templateToPreviewDeck(template), [template])
  const firstSlide = previewDeck.slides[0]
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [boxWidth, setBoxWidth] = useState(260)

  useEffect(() => {
    const el = boxRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const w = el.getBoundingClientRect().width
      if (w > 40) setBoxWidth(Math.floor(w))
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  if (!firstSlide) return null

  const aspectScale = Math.min(
    boxWidth / Math.max(1, previewDeck.width),
    150 / Math.max(1, previewDeck.height)
  )

  return (
    <div
      ref={boxRef}
      className="relative h-36 w-full rounded-xl overflow-hidden border border-white/10 bg-[#0d0d12] flex items-center justify-center"
    >
      <div className="pointer-events-none">
        <SlideStageCanvas
          deck={previewDeck}
          slide={firstSlide}
          editable={false}
          scale={Math.max(0.08, aspectScale)}
        />
      </div>
    </div>
  )
}

export function TemplatePreviewModal({
  template,
  applyLabel = 'Apply Template',
  willReplaceContent = false,
  targetDeckTitle,
  canEdit = false,
  onEdit,
  onApply,
  onCancel,
}: {
  template: Template
  applyLabel?: string
  willReplaceContent?: boolean
  targetDeckTitle?: string
  canEdit?: boolean
  onEdit?: (tpl: Template) => void
  onApply: (tpl: Template) => void
  onCancel: () => void
}) {
  const previewDeck = useMemo(() => templateToPreviewDeck(template), [template])
  const [slideIdx, setSlideIdx] = useState(0)
  const [confirmedReplace, setConfirmedReplace] = useState(!willReplaceContent)
  const stageBoxRef = useRef<HTMLDivElement | null>(null)
  const [stageWidth, setStageWidth] = useState(560)

  useEffect(() => {
    const el = stageBoxRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 60) setStageWidth(Math.floor(rect.width - 16))
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  const safeIdx = Math.max(0, Math.min(slideIdx, Math.max(0, previewDeck.slides.length - 1)))
  const currentSlide = previewDeck.slides[safeIdx]
  const scale = Math.min(
    stageWidth / Math.max(1, previewDeck.width),
    360 / Math.max(1, previewDeck.height)
  )

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview template ${template.title}`}
      className="fixed inset-0 z-[65] flex items-center justify-center bg-black/80 p-3 sm:p-4"
    >
      <div className="lc-card max-w-3xl w-full p-4 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto border-[#8B5CF6]/40">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-[#7041A5]/25 px-2 py-0.5 text-[10px] font-semibold text-[#C4A5FF]">
                {template.category}
              </span>
              <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-medium">
                {previewDeck.aspectRatio} ({previewDeck.width}×{previewDeck.height})
              </span>
              <span className="text-[11px] text-[var(--lc-text-muted)]">
                {previewDeck.slides.length} {previewDeck.slides.length === 1 ? 'slide' : 'slides'}
              </span>
            </div>
            <h2 className="font-bold text-base sm:text-lg mt-1 truncate">{template.title}</h2>
            {template.description ? (
              <p className="text-xs text-[var(--lc-text-muted)] mt-0.5">{template.description}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close preview"
            className="p-1.5 rounded-lg hover:bg-white/10 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live Slide Preview Stage */}
        <div
          ref={stageBoxRef}
          className="rounded-2xl border border-[var(--lc-border)] bg-black/50 p-3 flex flex-col items-center justify-center min-h-[220px] overflow-hidden"
        >
          {currentSlide ? (
            <SlideStageCanvas
              deck={previewDeck}
              slide={currentSlide}
              editable={false}
              scale={Math.max(0.12, scale)}
            />
          ) : null}
        </div>

        {/* Slide Switcher */}
        {previewDeck.slides.length > 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              disabled={safeIdx === 0}
              onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-medium disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev Slide
            </button>
            <div className="flex flex-wrap items-center gap-1.5">
              {previewDeck.slides.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSlideIdx(idx)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold border transition ${
                    idx === safeIdx
                      ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                      : 'border-[var(--lc-border)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6]/50'
                  }`}
                >
                  {idx + 1}. {s.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={safeIdx >= previewDeck.slides.length - 1}
              onClick={() => setSlideIdx((i) => Math.min(previewDeck.slides.length - 1, i + 1))}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] px-3 py-1.5 font-medium disabled:opacity-40"
            >
              Next Slide <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {willReplaceContent ? (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
              <p>
                Applying this template will replace the existing slides in{' '}
                <strong>{targetDeckTitle || 'the current presentation'}</strong>. You can undo with{' '}
                <strong>Ctrl+Z</strong> or click <strong>Discard</strong> to revert to your last saved version.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={confirmedReplace}
                onChange={(e) => setConfirmedReplace(e.target.checked)}
                className="accent-[#7041A5]"
              />
              <span>Confirm replacing existing slides in this presentation</span>
            </label>
          </div>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2 text-xs pt-2 border-t border-[var(--lc-border)]">
          {canEdit && onEdit ? (
            <button
              type="button"
              onClick={() => onEdit(template)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 text-[#C4A5FF] px-4 py-2 font-semibold hover:bg-[#7041A5]/25"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit Template</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold hover:border-[#8B5CF6]/50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!confirmedReplace}
            onClick={() => onApply(template)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold shadow disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{applyLabel}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

export function StudioTemplateGalleryModal({
  templates,
  targetDeckTitle,
  willReplaceContent,
  canEditTemplate,
  canDeleteTemplate,
  onEditTemplate,
  onDeleteTemplate,
  onApplyTemplate,
  onClose,
}: {
  templates: Template[]
  targetDeckTitle: string
  willReplaceContent: boolean
  canEditTemplate?: (tpl: Template) => boolean
  canDeleteTemplate?: (tpl: Template) => boolean
  onEditTemplate?: (tpl: Template) => void
  onDeleteTemplate?: (tpl: Template) => void
  onApplyTemplate: (tpl: Template) => void
  onClose: () => void
}) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('All')
  const [previewTarget, setPreviewTarget] = useState<Template | null>(null)

  const categories = useMemo(() => {
    const set = new Set<string>(['All'])
    for (const t of templates) {
      if (t.category) set.add(t.category)
    }
    return Array.from(set)
  }, [templates])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return templates.filter((t) => {
      if (category !== 'All' && t.category !== category) return false
      if (!q) return true
      return (
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q))
      )
    })
  }, [templates, search, category])

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Studio Template Gallery"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4"
      >
        <div className="lc-card max-w-4xl w-full p-4 sm:p-6 space-y-4 max-h-[90vh] flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-base sm:text-lg flex items-center gap-2">
                <LayoutTemplate className="h-5 w-5 text-[#C4A5FF]" />
                Worship Template Library
              </h2>
              <p className="text-xs text-[var(--lc-text-muted)]">
                Preview any design full-slide before applying it to “{targetDeckTitle}”. Applying can always be undone with Ctrl+Z.
              </p>
            </div>
            <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 text-xs">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search worship templates, scripture, minimal, hymns..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-9 pr-3 py-2"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`rounded-xl px-3 py-1.5 font-semibold border transition ${
                    category === cat
                      ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                      : 'border-[var(--lc-border)] text-[var(--lc-text-muted)] hover:border-[#8B5CF6]/50'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pr-1">
            {filtered.map((tpl) => (
              <div
                key={tpl.id}
                className="rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 flex flex-col justify-between gap-2.5 hover:border-[#8B5CF6]/60 transition"
              >
                <div className="space-y-2">
                  <TemplateThumbnail template={tpl} />
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#C4A5FF]">
                    <span className="truncate font-semibold">{tpl.category}</span>
                    <span className="shrink-0">{tpl.slide_count} slides</span>
                  </div>
                  <p className="font-bold text-xs sm:text-sm truncate">{tpl.title}</p>
                  <p className="text-[11px] text-[var(--lc-text-muted)] line-clamp-2">{tpl.description}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewTarget(tpl)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#7041A5]/25 hover:bg-[#7041A5] text-[#C4A5FF] hover:text-white py-2 text-xs font-semibold transition"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Preview &amp; Apply</span>
                  </button>
                  {canEditTemplate && onEditTemplate && canEditTemplate(tpl) ? (
                    <button
                      type="button"
                      onClick={() => onEditTemplate(tpl)}
                      title="Edit template slides"
                      aria-label={`Edit ${tpl.title}`}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 text-[#C4A5FF] px-3 py-2 text-xs font-semibold transition"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </button>
                  ) : null}
                  {canDeleteTemplate && onDeleteTemplate && canDeleteTemplate(tpl) ? (
                    <button
                      type="button"
                      onClick={() => onDeleteTemplate(tpl)}
                      title="Delete template"
                      aria-label={`Delete ${tpl.title}`}
                      className="inline-flex items-center justify-center rounded-xl border border-red-500/35 text-red-300 hover:bg-red-500/15 p-2 text-xs transition"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {previewTarget ? (
        <TemplatePreviewModal
          template={previewTarget}
          willReplaceContent={willReplaceContent}
          targetDeckTitle={targetDeckTitle}
          canEdit={Boolean(canEditTemplate && canEditTemplate(previewTarget))}
          onEdit={
            onEditTemplate
              ? (tpl) => {
                  setPreviewTarget(null)
                  onEditTemplate(tpl)
                }
              : undefined
          }
          onCancel={() => setPreviewTarget(null)}
          onApply={(tpl) => {
            setPreviewTarget(null)
            onApplyTemplate(tpl)
            onClose()
          }}
        />
      ) : null}
    </>
  )
}
