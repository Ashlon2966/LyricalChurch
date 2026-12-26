import { useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  GripVertical,
  ListOrdered,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react'
import {
  duplicateLabelCandidate,
  encodeArrangementNotes,
  normalizeArrangementLabel,
} from '../../lib/songArrangement'
import {
  DEFAULT_SONG_SECTION_PRESETS,
  mapSectionLabelToDbType,
  type SongSectionPreset,
} from '../../lib/songSectionsConfig'
import { getSupabaseErrorMessage, supabase } from '../../lib/supabase'
import { fetchConfiguredSongSectionPresets } from '../../services/platformConfigService'
import { saveLocalSongArrangement, saveLocalSongSections } from '../../services/songStore'
import type { LyricSection, LyricSectionType } from '../../types/database'



const SELECT_SECTION_TYPES: Array<{ value: LyricSectionType; label: string }> = [
  { value: 'intro', label: 'Intro' },
  { value: 'verse', label: 'Verse' },
  { value: 'pre_chorus', label: 'Pre-Chorus' },
  { value: 'chorus', label: 'Chorus' },
  { value: 'interlude', label: 'Instrumental / Interlude' },
  { value: 'bridge', label: 'Bridge' },
  { value: 'tag', label: 'Tag' },
  { value: 'outro', label: 'Outro' },
  { value: 'ending', label: 'Ending' },
]

interface DraftSection {
  id: string
  section_type: LyricSectionType
  section_label: string
  content: string
}

export function LyricsEditor({
  songId,
  language,
  initialSections,
  initialArrangement = [],
  userId,
  onSaved,
}: {
  songId: string
  language: string
  initialSections: LyricSection[]
  initialArrangement?: string[]
  userId: string
  onSaved: (sections: LyricSection[], arrangement: string[]) => void
}) {
  const [sections, setSections] = useState<DraftSection[]>(() =>
    initialSections.length > 0
      ? initialSections.map((s) => ({
          id: s.id,
          section_type: s.section_type,
          section_label: s.section_label,
          content: s.content,
        }))
      : [
          { id: crypto.randomUUID(), section_type: 'verse', section_label: 'Verse 1', content: '' },
          { id: crypto.randomUUID(), section_type: 'chorus', section_label: 'Chorus', content: '' },
        ]
  )
  const [arrangement, setArrangement] = useState<string[]>(() => initialArrangement)
  const [sectionPresets, setSectionPresets] = useState<SongSectionPreset[]>(DEFAULT_SONG_SECTION_PRESETS)
  const [customSectionInput, setCustomSectionInput] = useState('')
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void fetchConfiguredSongSectionPresets().then((presets) => {
      if (active) setSectionPresets(presets)
    })
    const onUpdated = () => {
      void fetchConfiguredSongSectionPresets().then((presets) => {
        if (active) setSectionPresets(presets)
      })
    }
    window.addEventListener('lc-song-sections-updated', onUpdated)
    return () => {
      active = false
      window.removeEventListener('lc-song-sections-updated', onUpdated)
    }
  }, [])

  const addSection = (type: LyricSectionType, defaultLabel: string, presetContent?: string) => {
    const matching = sections.filter(
      (s) =>
        s.section_label.toLowerCase().startsWith(defaultLabel.toLowerCase()) ||
        (s.section_type === type && type !== 'interlude' && defaultLabel.toLowerCase() === type.toLowerCase())
    ).length
    const count = matching + 1
    const label =
      type === 'verse' || count > 1
        ? `${defaultLabel} ${count}`
        : defaultLabel

    const newSec: DraftSection = {
      id: crypto.randomUUID(),
      section_type: type,
      section_label: label,
      content: presetContent ?? (defaultLabel === 'Instrumental' ? '(Instrumental — chords / solo cues)' : ''),
    }
    setSections((prev) => [...prev, newSec])
  }

  const duplicateSection = (index: number) => {
    const source = sections[index]
    if (!source) return
    const nextLabel = duplicateLabelCandidate(
      source.section_label,
      sections.map((s) => s.section_label)
    )
    const duplicated: DraftSection = {
      id: crypto.randomUUID(),
      section_type: source.section_type,
      section_label: nextLabel,
      content: source.content,
    }
    setSections((prev) => {
      const next = [...prev]
      next.splice(index + 1, 0, duplicated)
      return next
    })
    setSavedNotice(`Duplicated "${source.section_label}" as "${nextLabel}". Click Save Lyrics to persist.`)
  }

  const moveSection = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= sections.length) return
    setSections((prev) => {
      const next = [...prev]
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return next
    })
  }

  const handleDrop = (targetIndex: number) => {
    if (dragIdx === null || dragIdx === targetIndex) return
    setSections((prev) => {
      const next = [...prev]
      const [moved] = next.splice(dragIdx, 1)
      next.splice(targetIndex, 0, moved)
      return next
    })
    setDragIdx(null)
  }

  const removeSection = (id: string) => {
    const target = sections.find((s) => s.id === id)
    setSections((prev) => prev.filter((s) => s.id !== id))
    setArrangement((prev) =>
      prev.filter(
        (token) =>
          token !== id &&
          (!target || normalizeArrangementLabel(token) !== normalizeArrangementLabel(target.section_label))
      )
    )
  }

  const updateSection = (id: string, patch: Partial<DraftSection>) => {
    setSections((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }

  const resolveOrderSection = (token: string): DraftSection | undefined => {
    return (
      sections.find((s) => s.id === token) ??
      sections.find((s) => normalizeArrangementLabel(s.section_label) === normalizeArrangementLabel(token))
    )
  }

  const appendToArrangement = (sectionId: string) => {
    setArrangement((prev) => [...prev, sectionId])
  }

  const moveArrangementSlot = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= arrangement.length) return
    setArrangement((prev) => {
      const next = [...prev]
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return next
    })
  }

  const removeArrangementSlot = (index: number) => {
    setArrangement((prev) => prev.filter((_, idx) => idx !== index))
  }

  const populateSequentialArrangement = () => {
    setArrangement(sections.map((s) => s.id))
  }

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    setSavedNotice(null)
    try {
      const nonEmpty = sections.filter((s) => s.content.trim().length > 0 || s.section_label.trim().length > 0)
      const normalizedSections = nonEmpty.map((s) => ({
        ...s,
        id: /^[0-9a-f-]{36}$/i.test(s.id) ? s.id : crypto.randomUUID(),
      }))

      // Normalize arrangement to current IDs so labels/IDs stay valid after save
      const validIds = new Set(normalizedSections.map((s) => s.id))
      const cleanArrangement = arrangement
        .map((token) => {
          if (validIds.has(token)) return token
          const matched = normalizedSections.find(
            (s) => normalizeArrangementLabel(s.section_label) === normalizeArrangementLabel(token)
          )
          return matched?.id ?? null
        })
        .filter((id): id is string => Boolean(id))

      const now = new Date().toISOString()
      let savedRows: LyricSection[] = normalizedSections.map((s, idx) => ({
        id: s.id,
        lyrics_id: songId,
        song_id: songId,
        section_type: s.section_type,
        section_label: s.section_label.trim() || `Section ${idx + 1}`,
        sort_order: idx + 1,
        content: s.content,
        created_at: now,
        updated_at: now,
      }))

      const isUuid = /^[0-9a-f-]{36}$/i.test(songId)
      const isSyntheticSeedUuid = /^00000000-0000-4000-8000-/i.test(songId)
      if (supabase && (typeof navigator === 'undefined' || navigator.onLine !== false) && isUuid && !isSyntheticSeedUuid && userId && userId !== 'local') {
        const { data: existingLyrics, error: fetchErr } = await supabase
          .from('lyrics')
          .select('id, notes')
          .eq('song_id', songId)
          .limit(1)
          .maybeSingle()
        if (fetchErr) throw fetchErr

        const encodedNotes = encodeArrangementNotes(existingLyrics?.notes as string | undefined, cleanArrangement)
        let lyricsId = existingLyrics?.id as string | undefined
        if (!lyricsId) {
          const { data: createdLyrics, error: createErr } = await supabase
            .from('lyrics')
            .insert({
              song_id: songId,
              language,
              version_name: 'Standard',
              notes: encodedNotes,
              created_by: userId,
              updated_by: userId,
            })
            .select('id')
            .single()
          if (createErr) throw createErr
          lyricsId = createdLyrics?.id as string | undefined
        } else {
          const { error: updErr } = await supabase
            .from('lyrics')
            .update({ updated_by: userId, notes: encodedNotes })
            .eq('id', lyricsId)
          if (updErr) throw updErr
        }

        if (lyricsId) {
          const { error: delErr } = await supabase.from('lyric_sections').delete().eq('lyrics_id', lyricsId)
          if (delErr) throw delErr
          if (normalizedSections.length > 0) {
            const rows = normalizedSections.map((s, idx) => ({
              id: s.id,
              lyrics_id: lyricsId!,
              song_id: songId,
              section_type: s.section_type,
              section_label: s.section_label.trim() || `Section ${idx + 1}`,
              sort_order: idx + 1,
              content: s.content,
            }))
            const { data: insRows, error: insErr } = await supabase.from('lyric_sections').insert(rows).select()
            if (insErr) throw insErr
            if (insRows && insRows.length > 0) savedRows = insRows as LyricSection[]
          }
          const { error: songUpdErr } = await supabase
            .from('songs')
            .update({ has_lyrics: savedRows.some((r) => r.content.trim().length > 0) })
            .eq('id', songId)
          if (songUpdErr) throw songUpdErr
        }
      }

      await saveLocalSongSections(songId, savedRows, userId)
      await saveLocalSongArrangement(songId, cleanArrangement, userId)
      setArrangement(cleanArrangement)

      setSavedNotice(
        cleanArrangement.length > 0
          ? `Lyrics sections & worship arrangement (${cleanArrangement.length} parts) saved.`
          : 'Lyrics sections saved.'
      )
      onSaved(savedRows, cleanArrangement)
    } catch (err) {
      setError(getSupabaseErrorMessage(err, 'Failed to save lyrics.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {sectionPresets.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => addSection(st.sectionType, st.label, st.defaultContent)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-[11px] font-medium transition"
            >
              <Plus className="h-3 w-3 text-[#C4A5FF]" />
              {st.label}
            </button>
          ))}
          <div className="inline-flex items-center gap-1">
            <input
              type="text"
              value={customSectionInput}
              onChange={(e) => setCustomSectionInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  const label = customSectionInput.trim().slice(0, 48)
                  if (!label) return
                  addSection(mapSectionLabelToDbType(label), label)
                  setCustomSectionInput('')
                }
              }}
              placeholder="Custom section..."
              aria-label="Custom section label"
              className="w-32 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-1 text-[11px]"
            />
            <button
              type="button"
              onClick={() => {
                const label = customSectionInput.trim().slice(0, 48)
                if (!label) return
                addSection(mapSectionLabelToDbType(label), label)
                setCustomSectionInput('')
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 px-2.5 py-1 text-[11px] font-semibold text-[#C4A5FF]"
            >
              + Custom
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold shadow"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save Lyrics & Order
        </button>
      </div>

      {/* Worship Arrangement / Repeat Order Builder */}
      <div className="rounded-2xl border border-[#8B5CF6]/35 bg-[#7041A5]/10 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#C4A5FF] flex items-center gap-1.5">
              <ListOrdered className="h-3.5 w-3.5" />
              Worship Order / Repeat Arrangement ({arrangement.length} steps)
            </h3>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Type Chorus once, then click section badges below to set exact repeat order (applied to Lyrics, Chords & Slides). Or click Duplicate on any section for alternate chords.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={populateSequentialArrangement}
              className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6] px-2.5 py-1 text-[11px] font-semibold"
            >
              Fill 1x Sequence
            </button>
            {arrangement.length > 0 ? (
              <button
                type="button"
                onClick={() => setArrangement([])}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-red-400/50 px-2.5 py-1 text-[11px] text-[var(--lc-text-muted)]"
              >
                <RotateCcw className="h-3 w-3" /> Clear Custom Order
              </button>
            ) : null}
          </div>
        </div>

        {/* Clickable Add-to-Order Palette */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-[var(--lc-text-muted)] mr-1">Append to order:</span>
          {sections.map((sec) => (
            <button
              key={`add-order-${sec.id}`}
              type="button"
              onClick={() => appendToArrangement(sec.id)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/40 bg-[var(--lc-surface)] hover:bg-[#7041A5]/25 px-2.5 py-1 text-[11px] font-semibold text-[#C4A5FF] transition"
            >
              <Plus className="h-3 w-3" />
              {sec.section_label || 'Section'}
            </button>
          ))}
        </div>

        {arrangement.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {arrangement.map((token, idx) => {
              const sec = resolveOrderSection(token)
              return (
                <div
                  key={`arr-slot-${idx}-${token}`}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#8B5CF6]/50 bg-[var(--lc-surface)] pl-2.5 pr-1 py-1 text-xs"
                >
                  <span className="text-[10px] font-mono text-[var(--lc-text-muted)]">{idx + 1}.</span>
                  <span className="font-semibold text-[#C4A5FF]">{sec?.section_label || token}</span>
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveArrangementSlot(idx, -1)}
                    title="Move earlier in song"
                    aria-label="Move earlier in song"
                    className="p-0.5 rounded hover:bg-[#7041A5]/20 disabled:opacity-30"
                  >
                    <ChevronLeft className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === arrangement.length - 1}
                    onClick={() => moveArrangementSlot(idx, 1)}
                    title="Move later in song"
                    aria-label="Move later in song"
                    className="p-0.5 rounded hover:bg-[#7041A5]/20 disabled:opacity-30"
                  >
                    <ChevronRight className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeArrangementSlot(idx)}
                    title="Remove step"
                    aria-label="Remove step"
                    className="p-0.5 rounded hover:bg-red-500/20 text-red-300"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )
            })}
          </div>
        ) : (
          <p className="text-[11px] text-[var(--lc-text-muted)] italic">
            Using standard section definition order (top to bottom). Click section pills above to build a custom repeat sequence.
          </p>
        )}
      </div>

      {error ? (
        <p className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>
      ) : null}
      {savedNotice ? (
        <p className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          {savedNotice}
        </p>
      ) : null}

      <div className="space-y-3">
        {sections.map((sec, idx) => (
          <div
            key={sec.id}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop(idx)}
            className="rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  draggable
                  onDragStart={() => setDragIdx(idx)}
                  onDragEnd={() => setDragIdx(null)}
                  aria-label="Drag section handle"
                  title="Drag six-dot handle to reorder section"
                  className="p-1 rounded-md text-[var(--lc-text-muted)] hover:text-[#C4A5FF] cursor-grab active:cursor-grabbing"
                >
                  <GripVertical className="h-4 w-4" />
                </button>
                <select
                  aria-label="Section type"
                  value={sec.section_type}
                  onChange={(e) => updateSection(sec.id, { section_type: e.target.value as LyricSectionType })}
                  className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-1 text-xs"
                >
                  {SELECT_SECTION_TYPES.map((st) => (
                    <option key={st.value} value={st.value}>
                      {st.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={sec.section_label}
                  onChange={(e) => updateSection(sec.id, { section_label: e.target.value })}
                  placeholder="Section label (e.g. Verse 1, Chorus, Instrumental)"
                  className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2.5 py-1 text-xs font-semibold"
                />
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => duplicateSection(idx)}
                  title="Duplicate section (for alternate chords or lyrics)"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] text-[11px] font-medium"
                >
                  <Copy className="h-3 w-3 text-[#C4A5FF]" />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => moveSection(idx, -1)}
                  disabled={idx === 0}
                  title="Move section up"
                  className="p-1.5 rounded-lg hover:bg-[#7041A5]/15 disabled:opacity-35"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveSection(idx, 1)}
                  disabled={idx === sections.length - 1}
                  title="Move section down"
                  className="p-1.5 rounded-lg hover:bg-[#7041A5]/15 disabled:opacity-35"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeSection(sec.id)}
                  title="Remove section"
                  className="p-1.5 rounded-lg hover:bg-red-500/20 text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <textarea
              rows={Math.max(3, (sec.content || '').split('\n').length)}
              value={sec.content}
              ref={(el) => {
                if (el) {
                  el.style.height = 'auto'
                  el.style.height = `${el.scrollHeight}px`
                }
              }}
              onChange={(e) => {
                e.currentTarget.style.height = 'auto'
                e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`
                updateSection(sec.id, { content: e.target.value })
              }}
              placeholder="Enter worship lyrics or instrumental cues for this section..."
              className="w-full resize-none overflow-hidden rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] p-3 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/50"
            />
          </div>
        ))}
      </div>
    </div>
  )
}
