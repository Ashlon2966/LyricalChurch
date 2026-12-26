import { useMemo, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Copy, LayoutTemplate, Loader2, Plus, Save, Trash2, X } from 'lucide-react'
import {
  templateToPreviewDeck,
  type TemplatePayloadShape,
  type TemplateSlidePayload,
} from '../../lib/templateLibrary'
import type { AspectRatioPreset, Template } from '../../types/database'
import { DIMENSION_PRESETS } from '../../types/studio'
import { AutoResizeTextarea } from '../ui/AutoResizeTextarea'
import { SlideStageCanvas } from './SlideStageCanvas'

const BACKGROUND_PRESETS = [
  { label: 'Sanctuary Violet', type: 'gradient' as const, value: 'linear-gradient(135deg, #2A164B 0%, #0E0C15 100%)' },
  { label: 'Sacred Crimson', type: 'gradient' as const, value: 'linear-gradient(135deg, #3C112B 0%, #120B17 100%)' },
  { label: 'Sunrise Gold', type: 'gradient' as const, value: 'linear-gradient(135deg, #3B2810 0%, #12100E 100%)' },
  { label: 'Ocean Worship', type: 'gradient' as const, value: 'linear-gradient(135deg, #102B3F 0%, #0B111A 100%)' },
  { label: 'Warm Parchment', type: 'solid' as const, value: '#FAF4E8' },
  { label: 'Deep Sanctuary Charcoal', type: 'solid' as const, value: '#121218' },
]

function normalizeSlidesFromTemplate(tpl?: Template | null): TemplateSlidePayload[] {
  const payload = (tpl?.payload || {}) as TemplatePayloadShape
  if (Array.isArray(payload.slides) && payload.slides.length > 0) {
    return payload.slides.map((s, idx) => ({
      label: s.label || `Slide ${idx + 1}`,
      speakerNotes: s.speakerNotes || '',
      background: {
        type: s.background?.type || 'gradient',
        value: s.background?.value || 'linear-gradient(135deg, #2A164B 0%, #0E0C15 100%)',
      },
      elements: [
        {
          type: 'text',
          content: s.elements?.[0]?.content || tpl?.title || 'Worship Lyric Title',
          fontFamily: s.elements?.[0]?.fontFamily || 'Inter',
          fontSize: s.elements?.[0]?.fontSize || 64,
          color: s.elements?.[0]?.color || '#FFFFFF',
          bold: Boolean(s.elements?.[0]?.bold ?? true),
          italic: Boolean(s.elements?.[0]?.italic ?? false),
          textAlign: s.elements?.[0]?.textAlign || 'center',
        },
        {
          type: 'text',
          content: s.elements?.[1]?.content || '',
          fontFamily: s.elements?.[1]?.fontFamily || 'Inter',
          fontSize: s.elements?.[1]?.fontSize || 34,
          color: s.elements?.[1]?.color || '#C4A5FF',
          bold: Boolean(s.elements?.[1]?.bold ?? false),
          italic: Boolean(s.elements?.[1]?.italic ?? false),
          textAlign: s.elements?.[1]?.textAlign || 'center',
        },
      ],
    }))
  }

  return [
    {
      label: 'Title Slide',
      speakerNotes: '',
      background: { type: 'gradient', value: 'linear-gradient(135deg, #2A164B 0%, #0E0C15 100%)' },
      elements: [
        { type: 'text', content: tpl?.title || 'Worship Song Title', fontFamily: 'Cormorant Garamond', fontSize: 72, color: '#FFFFFF', bold: true, textAlign: 'center' },
        { type: 'text', content: 'Key & Scripture Reference', fontFamily: 'Inter', fontSize: 32, color: '#C4A5FF', bold: false, textAlign: 'center' },
      ],
    },
    {
      label: 'Verse / Lyric Slide',
      speakerNotes: '',
      background: { type: 'gradient', value: 'linear-gradient(135deg, #1E1334 0%, #0D0B14 100%)' },
      elements: [
        { type: 'text', content: 'Enter worship chorus or scripture text here', fontFamily: 'Inter', fontSize: 56, color: '#FFFFFF', bold: true, textAlign: 'center' },
        { type: 'text', content: '', fontFamily: 'Inter', fontSize: 30, color: '#C4A5FF', bold: false, textAlign: 'center' },
      ],
    },
  ]
}

export interface TemplateSaveInput {
  id?: string
  title: string
  description: string
  category: string
  template_type: Template['template_type']
  aspectRatio: AspectRatioPreset
  slides: TemplateSlidePayload[]
  is_public: boolean
  tags?: string[]
}

export function TemplateEditorModal({
  initialTemplate,
  canEditOriginal,
  isAdminMode = false,
  onClose,
  onSave,
}: {
  initialTemplate: Template | null
  canEditOriginal: boolean
  isAdminMode?: boolean
  onClose: () => void
  onSave: (input: TemplateSaveInput, asNewCopy: boolean) => Promise<void>
}) {
  const payload = (initialTemplate?.payload || {}) as TemplatePayloadShape
  const [title, setTitle] = useState(
    initialTemplate
      ? canEditOriginal
        ? initialTemplate.title
        : `${initialTemplate.title} (Custom)`
      : 'My Worship Template'
  )
  const [category, setCategory] = useState(initialTemplate?.category || 'Sunday Worship')
  const [description, setDescription] = useState(initialTemplate?.description || '')
  const [templateType, setTemplateType] = useState<Template['template_type']>(
    initialTemplate?.template_type || 'presentation'
  )
  const [aspectRatio, setAspectRatio] = useState<AspectRatioPreset>(payload.aspectRatio || '16:9')
  const [isPublic, setIsPublic] = useState(Boolean(initialTemplate?.is_public))
  const [slides, setSlides] = useState<TemplateSlidePayload[]>(() => normalizeSlidesFromTemplate(initialTemplate))
  const [activeSlideIdx, setActiveSlideIdx] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const currentSlide = slides[activeSlideIdx] ?? slides[0]
  const dim = DIMENSION_PRESETS.find((d) => d.id === aspectRatio) ?? DIMENSION_PRESETS[0]

  const previewTemplate: Template = useMemo(
    () => ({
      id: initialTemplate?.id || 'draft-preview',
      title: title || 'Template Preview',
      description,
      category,
      template_type: templateType,
      preview_url: initialTemplate?.preview_url || '',
      slide_count: slides.length,
      tags: initialTemplate?.tags ?? [],
      included_song_ids: initialTemplate?.included_song_ids ?? [],
      source_presentation_id: initialTemplate?.source_presentation_id ?? null,
      payload: {
        aspectRatio,
        width: dim.width,
        height: dim.height,
        unit: 'px',
        slides,
      },
      is_featured: Boolean(initialTemplate?.is_featured),
      is_public: isPublic,
      use_count: initialTemplate?.use_count ?? 0,
      creator_id: initialTemplate?.creator_id ?? null,
      created_at: initialTemplate?.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }),
    [initialTemplate, title, description, category, templateType, aspectRatio, dim.width, dim.height, slides, isPublic]
  )

  const previewDeck = useMemo(() => templateToPreviewDeck(previewTemplate), [previewTemplate])
  const previewSlide = previewDeck.slides[activeSlideIdx] ?? previewDeck.slides[0]

  const updateSlide = (patch: Partial<TemplateSlidePayload>) => {
    setSlides((prev) => prev.map((s, i) => (i === activeSlideIdx ? { ...s, ...patch } : s)))
  }

  const updateElement = (elIndex: 0 | 1, patch: Partial<NonNullable<TemplateSlidePayload['elements']>[number]>) => {
    setSlides((prev) =>
      prev.map((s, i) => {
        if (i !== activeSlideIdx) return s
        const nextEls = [...(s.elements || [{ type: 'text', content: '' }, { type: 'text', content: '' }])]
        nextEls[elIndex] = { ...nextEls[elIndex], ...patch }
        return { ...s, elements: nextEls }
      })
    )
  }

  const addSlide = () => {
    const base = currentSlide
    setSlides((prev) => [
      ...prev,
      {
        label: `Slide ${prev.length + 1}`,
        speakerNotes: '',
        background: { ...(base?.background || { type: 'gradient', value: BACKGROUND_PRESETS[0].value }) },
        elements: [
          { ...(base?.elements?.[0] || { type: 'text', content: 'New Slide Heading', fontFamily: 'Inter', fontSize: 60, color: '#FFFFFF', bold: true, textAlign: 'center' }), content: 'New Slide Heading' },
          { ...(base?.elements?.[1] || { type: 'text', content: '', fontFamily: 'Inter', fontSize: 32, color: '#C4A5FF', textAlign: 'center' }), content: '' },
        ],
      },
    ])
    setActiveSlideIdx(slides.length)
  }

  const moveSlide = (idx: number, delta: -1 | 1) => {
    const target = idx + delta
    if (target < 0 || target >= slides.length) return
    setSlides((prev) => {
      const next = [...prev]
      const [m] = next.splice(idx, 1)
      next.splice(target, 0, m)
      return next
    })
    setActiveSlideIdx(target)
  }

  const removeSlide = (idx: number) => {
    if (slides.length <= 1) return
    setSlides((prev) => prev.filter((_, i) => i !== idx))
    setActiveSlideIdx((cur) => Math.max(0, Math.min(cur, slides.length - 2)))
  }

  const submitSave = async (e: FormEvent, asNewCopy: boolean) => {
    e.preventDefault()
    if (!title.trim()) {
      setError('Template title is required.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSave(
        {
          id: asNewCopy ? undefined : initialTemplate?.id,
          title: title.trim(),
          description: description.trim(),
          category: category.trim() || 'Sunday Worship',
          template_type: templateType,
          aspectRatio,
          slides,
          is_public: isAdminMode ? isPublic : asNewCopy ? false : Boolean(initialTemplate?.is_public),
          tags: asNewCopy
            ? (initialTemplate?.tags ?? []).filter((t) => !t.startsWith('seed-override:'))
            : initialTemplate?.tags ?? [],
        },
        asNewCopy
      )
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save template.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-5 overflow-y-auto">
      <form
        onSubmit={(e) => void submitSave(e, !canEditOriginal || !initialTemplate)}
        className="lc-card max-w-5xl w-full p-5 sm:p-6 space-y-4 my-auto max-h-[94vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--lc-border)] pb-3">
          <div>
            <h2 className="font-bold text-base sm:text-lg flex items-center gap-2">
              <LayoutTemplate className="h-5 w-5 text-[#8B5CF6]" />
              {!initialTemplate
                ? 'Create Reusable Presentation Template'
                : canEditOriginal
                  ? `Edit Template — ${initialTemplate.title}`
                  : `Customize Available Template — ${initialTemplate.title}`}
            </h2>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              {canEditOriginal
                ? 'Update slide backgrounds, fonts, headings, layout ratio, and starter slides.'
                : 'Customize any slide colors, typography, or layout and save it as your own reusable template.'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Template Metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <div className="lg:col-span-2 space-y-1">
            <label className="font-semibold">Template Title</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold">Category</label>
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold">Type</label>
            <select
              value={templateType}
              onChange={(e) => setTemplateType(e.target.value as Template['template_type'])}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
            >
              <option value="presentation">Presentation</option>
              <option value="slide_layout">Slide Layout</option>
              <option value="setlist">Worship Setlist</option>
              <option value="collection">Song Collection</option>
              <option value="event">Church Event</option>
              <option value="workspace">Workspace Kit</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-semibold">Aspect Ratio</label>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as AspectRatioPreset)}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
            >
              <option value="16:9">16:9 Widescreen</option>
              <option value="16:10">16:10 Stage</option>
              <option value="4:3">4:3 Sanctuary</option>
              <option value="9:16">9:16 Vertical</option>
              <option value="1:1">1:1 Square</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs items-center">
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Template description (worship mood, suggested use...)"
            className="sm:col-span-3 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          {isAdminMode ? (
            <label className="inline-flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="accent-[#7041A5]"
              />
              Publish Globally
            </label>
          ) : null}
        </div>

        {/* Slide List + Live Visual Editor */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
          {/* Left: Slide Selector */}
          <div className="lg:col-span-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase tracking-wider text-[11px] text-[#C4A5FF]">
                Template Slides ({slides.length})
              </span>
              <button
                type="button"
                onClick={addSlide}
                className="inline-flex items-center gap-1 rounded-lg bg-[#7041A5]/25 text-[#C4A5FF] px-2.5 py-1 font-semibold"
              >
                <Plus className="h-3 w-3" /> Add Slide
              </button>
            </div>

            <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
              {slides.map((s, idx) => (
                <div
                  key={`tpl-slide-${idx}`}
                  onClick={() => setActiveSlideIdx(idx)}
                  className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 cursor-pointer ${
                    idx === activeSlideIdx
                      ? 'border-[#8B5CF6] bg-[#7041A5]/20'
                      : 'border-[var(--lc-border)] bg-[var(--lc-bg)]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-semibold truncate">{idx + 1}. {s.label || `Slide ${idx + 1}`}</p>
                    <p className="text-[10px] text-[var(--lc-text-muted)] truncate">
                      {s.elements?.[0]?.content || 'Heading'}
                    </p>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveSlide(idx, -1)}
                      className="p-1 hover:text-[#C4A5FF] disabled:opacity-30"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === slides.length - 1}
                      onClick={() => moveSlide(idx, 1)}
                      className="p-1 hover:text-[#C4A5FF] disabled:opacity-30"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    {slides.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => removeSlide(idx)}
                        className="p-1 text-red-400 hover:bg-red-500/15 rounded"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            {previewSlide ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[#0E0D14] p-2.5 flex justify-center">
                <SlideStageCanvas deck={previewDeck} slide={previewSlide} editable={false} maxWidth={270} />
              </div>
            ) : null}
          </div>

          {/* Right: Active Slide Properties */}
          {currentSlide ? (
            <div className="lg:col-span-8 rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold">Slide Label</label>
                  <input
                    value={currentSlide.label || ''}
                    onChange={(e) => updateSlide({ label: e.target.value })}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Background Preset / CSS Value</label>
                  <input
                    value={currentSlide.background?.value || ''}
                    onChange={(e) =>
                      updateSlide({
                        background: {
                          type: e.target.value.startsWith('#') ? 'solid' : e.target.value.startsWith('http') || e.target.value.startsWith('/') ? 'image' : 'gradient',
                          value: e.target.value,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5 font-mono text-[11px]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {BACKGROUND_PRESETS.map((bp) => (
                  <button
                    key={bp.label}
                    type="button"
                    onClick={() => updateSlide({ background: { type: bp.type, value: bp.value } })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] bg-[var(--lc-surface)] px-2 py-1 text-[10px] font-medium"
                  >
                    <span className="h-3 w-3 rounded border border-white/20" style={{ background: bp.value }} />
                    {bp.label}
                  </button>
                ))}
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Main Slide Heading / Placeholder Lyrics</label>
                <AutoResizeTextarea
                  minRows={2}
                  value={currentSlide.elements?.[0]?.content || ''}
                  onChange={(e) => updateElement(0, { content: e.target.value })}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] p-2.5"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="space-y-1">
                  <label className="font-semibold">Heading Font</label>
                  <select
                    value={currentSlide.elements?.[0]?.fontFamily || 'Inter'}
                    onChange={(e) => updateElement(0, { fontFamily: e.target.value })}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-1.5"
                  >
                    <option value="Inter">Inter</option>
                    <option value="Cormorant Garamond">Cormorant Garamond</option>
                    <option value="Lora">Lora Serif</option>
                    <option value="Montserrat">Montserrat</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Font Size ({currentSlide.elements?.[0]?.fontSize || 64}px)</label>
                  <input
                    type="range"
                    min={28}
                    max={110}
                    value={currentSlide.elements?.[0]?.fontSize || 64}
                    onChange={(e) => updateElement(0, { fontSize: Number(e.target.value) })}
                    className="w-full accent-[#7041A5]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Heading Color</label>
                  <input
                    type="color"
                    value={currentSlide.elements?.[0]?.color || '#FFFFFF'}
                    onChange={(e) => updateElement(0, { color: e.target.value })}
                    className="w-full h-8 rounded-lg border border-[var(--lc-border)] bg-transparent cursor-pointer"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Align / Weight</label>
                  <div className="flex gap-1">
                    {(['left', 'center', 'right'] as const).map((al) => (
                      <button
                        key={al}
                        type="button"
                        onClick={() => updateElement(0, { textAlign: al })}
                        className={`flex-1 rounded-lg py-1.5 capitalize border ${
                          (currentSlide.elements?.[0]?.textAlign || 'center') === al
                            ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                            : 'border-[var(--lc-border)] bg-[var(--lc-surface)]'
                        }`}
                      >
                        {al[0].toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2 space-y-1">
                  <label className="font-semibold">Subtitle / Reference Placeholder</label>
                  <input
                    value={currentSlide.elements?.[1]?.content || ''}
                    onChange={(e) => updateElement(1, { content: e.target.value })}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Subtitle Color</label>
                  <input
                    type="color"
                    value={currentSlide.elements?.[1]?.color || '#C4A5FF'}
                    onChange={(e) => updateElement(1, { color: e.target.value })}
                    className="w-full h-8 rounded-lg border border-[var(--lc-border)] bg-transparent cursor-pointer"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold">Speaker Notes</label>
                <input
                  value={currentSlide.speakerNotes || ''}
                  onChange={(e) => updateSlide({ speakerNotes: e.target.value })}
                  placeholder="Optional worship cues or notes for this template slide..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5"
                />
              </div>
            </div>
          ) : null}
        </div>

        {error ? (
          <p className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[var(--lc-border)] text-xs">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
          >
            Cancel
          </button>

          {initialTemplate && canEditOriginal ? (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={(e) => void submitSave(e, true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-4 py-2 font-semibold text-[#C4A5FF]"
              >
                <Copy className="h-3.5 w-3.5" />
                Save as New Copy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold shadow"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save Template Changes
              </button>
            </>
          ) : (
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold shadow"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {initialTemplate ? 'Save as My Editable Template' : 'Create Template'}
            </button>
          )}
        </div>
      </form>
    </div>
  )
}
