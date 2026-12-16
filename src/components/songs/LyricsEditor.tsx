import { useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Loader2, Plus, Save, Trash2 } from 'lucide-react'
import { getSupabaseErrorMessage, supabase } from '../../lib/supabase'
import { saveLocalSongSections } from '../../services/songStore'
import type { LyricSection, LyricSectionType } from '../../types/database'

const SECTION_TYPES: { value: LyricSectionType; defaultLabel: string }[] = [
  { value: 'intro', defaultLabel: 'Intro' },
  { value: 'verse', defaultLabel: 'Verse' },
  { value: 'pre_chorus', defaultLabel: 'Pre-Chorus' },
  { value: 'chorus', defaultLabel: 'Chorus' },
  { value: 'bridge', defaultLabel: 'Bridge' },
  { value: 'tag', defaultLabel: 'Tag' },
  { value: 'interlude', defaultLabel: 'Interlude' },
  { value: 'outro', defaultLabel: 'Outro' },
  { value: 'ending', defaultLabel: 'Ending' },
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
  userId,
  onSaved,
}: {
  songId: string
  language: string
  initialSections: LyricSection[]
  userId: string
  onSaved: (sections: LyricSection[]) => void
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
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState<string | null>(null)

  const addSection = (type: LyricSectionType) => {
    const typeMeta = SECTION_TYPES.find((t) => t.value === type)
    const count = sections.filter((s) => s.section_type === type).length + 1
    const label =
      type === 'verse' || type === 'chorus' || type === 'bridge'
        ? count > 1 || type === 'verse'
          ? `${typeMeta?.defaultLabel || 'Section'} ${count}`
          : typeMeta?.defaultLabel || 'Section'
        : typeMeta?.defaultLabel || 'Section'

    setSections((prev) => [
      ...prev,
      { id: crypto.randomUUID(), section_type: type, section_label: label, content: '' },
    ])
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
    setSections((prev) => prev.filter((s) => s.id !== id))
  }

  const updateSection = (id: string, patch: Partial<DraftSection>) => {
    setSections((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    setSavedNotice(null)
    try {
      const nonEmpty = sections.filter((s) => s.content.trim().length > 0 || s.section_label.trim().length > 0)
      const now = new Date().toISOString()
      let savedRows: LyricSection[] = nonEmpty.map((s, idx) => ({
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
      if (supabase && navigator.onLine && isUuid && userId && userId !== 'local') {
        const { data: existingLyrics, error: fetchErr } = await supabase
          .from('lyrics')
          .select('id')
          .eq('song_id', songId)
          .limit(1)
          .maybeSingle()
        if (fetchErr) throw fetchErr

        let lyricsId = existingLyrics?.id as string | undefined
        if (!lyricsId) {
          const { data: createdLyrics, error: createErr } = await supabase
            .from('lyrics')
            .insert({
              song_id: songId,
              language,
              version_name: 'Standard',
              created_by: userId,
              updated_by: userId,
            })
            .select('id')
            .single()
          if (createErr) throw createErr
          lyricsId = createdLyrics?.id as string | undefined
        } else {
          const { error: updErr } = await supabase.from('lyrics').update({ updated_by: userId }).eq('id', lyricsId)
          if (updErr) throw updErr
        }

        if (lyricsId) {
          const { error: delErr } = await supabase.from('lyric_sections').delete().eq('lyrics_id', lyricsId)
          if (delErr) throw delErr
          if (nonEmpty.length > 0) {
            const rows = nonEmpty.map((s, idx) => ({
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

      setSavedNotice('Lyrics sections saved.')
      onSaved(savedRows)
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
          {SECTION_TYPES.map((st) => (
            <button
              key={st.value}
              type="button"
              onClick={() => addSection(st.value)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] px-2.5 py-1.5 text-[11px] font-medium transition"
            >
              <Plus className="h-3 w-3 text-[#C4A5FF]" />
              {st.defaultLabel}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold shadow"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save Lyrics
        </button>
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
            draggable
            onDragStart={() => setDragIdx(idx)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop(idx)}
            className="rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GripVertical className="h-4 w-4 text-[var(--lc-text-muted)] cursor-grab" />
                <select
                  aria-label="Section type"
                  value={sec.section_type}
                  onChange={(e) => updateSection(sec.id, { section_type: e.target.value as LyricSectionType })}
                  className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-1 text-xs"
                >
                  {SECTION_TYPES.map((st) => (
                    <option key={st.value} value={st.value}>
                      {st.defaultLabel}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={sec.section_label}
                  onChange={(e) => updateSection(sec.id, { section_label: e.target.value })}
                  placeholder="Section label (e.g. Verse 1)"
                  className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2.5 py-1 text-xs font-semibold"
                />
              </div>

              <div className="flex items-center gap-1">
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
              rows={4}
              value={sec.content}
              onChange={(e) => updateSection(sec.id, { content: e.target.value })}
              placeholder="Enter worship lyrics for this section..."
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] p-3 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/50"
            />
          </div>
        ))}
      </div>
    </div>
  )
}
