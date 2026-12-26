import { useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  ListOrdered,
  Loader2,
  Plus,
  Save,
  Trash2,
} from 'lucide-react'
import {
  MAJOR_KEY_OPTIONS,
  MINOR_KEY_OPTIONS,
  WORSHIP_INSTRUMENTS,
  getDiatonicChordsForKey,
  getSemitoneDiff,
  parseChordProToAlignedLines,
  transposeChordPro,
} from '../../lib/chords'
import {
  duplicateChordProSectionAt,
  expandChordProByArrangement,
  normalizeArrangementLabel,
  parseChordProSections,
  serializeChordProSections,
} from '../../lib/songArrangement'
import { getSupabaseErrorMessage, supabase } from '../../lib/supabase'
import { saveLocalSongChords } from '../../services/songStore'
import { AutoResizeTextarea } from '../ui/AutoResizeTextarea'
import type { LyricSection } from '../../types/database'

const QUICK_CHORD_SECTIONS = [
  'Intro',
  'Verse 1',
  'Pre-Chorus',
  'Chorus',
  'Instrumental',
  'Bridge',
  'Tag',
  'Outro',
]

export function ChordSheetDisplay({
  chordProText,
  baseKey,
  displayKey,
  sections = [],
  arrangement = [],
  applyArrangement = true,
}: {
  chordProText: string
  baseKey: string
  displayKey: string
  sections?: LyricSection[]
  arrangement?: string[]
  applyArrangement?: boolean
}) {
  const effectiveChordPro = useMemo(
    () =>
      applyArrangement && arrangement.length > 0 && sections.length > 0
        ? expandChordProByArrangement(chordProText, sections, arrangement)
        : chordProText,
    [applyArrangement, arrangement, chordProText, sections]
  )
  const semitones = getSemitoneDiff(baseKey || 'C', displayKey || baseKey || 'C')
  const transposed = useMemo(
    () => transposeChordPro(effectiveChordPro, semitones, displayKey),
    [effectiveChordPro, semitones, displayKey]
  )
  const lines = useMemo(() => parseChordProToAlignedLines(transposed), [transposed])

  return (
    <div className="rounded-2xl bg-[var(--lc-bg)] border border-[var(--lc-border)] p-4 sm:p-5 overflow-x-auto space-y-1.5 font-mono text-xs sm:text-sm">
      {lines.map((line, idx) => (
        <div key={idx} className="leading-snug min-h-[1.25rem]">
          {line.hasChords ? (
            <div className="text-[#C4A5FF] font-bold whitespace-pre">{line.chordsLine || ' '}</div>
          ) : null}
          <div
            className={`whitespace-pre ${
              line.isSectionHeader
                ? 'text-xs uppercase tracking-wider font-sans font-bold text-[#C4A5FF] pt-2'
                : 'text-[var(--lc-text)]'
            }`}
          >
            {line.lyricsLine || ' '}
          </div>
        </div>
      ))}
    </div>
  )
}

export function ChordEditor({
  songId,
  initialKey,
  initialChordPro,
  sections = [],
  arrangement = [],
  userId,
  onSaved,
}: {
  songId: string
  initialKey: string
  initialChordPro: string
  sections?: LyricSection[]
  arrangement?: string[]
  userId: string
  onSaved: (chordPro: string, musicalKey: string) => void
}) {
  const [musicalKey, setMusicalKey] = useState(initialKey || 'C')
  const [chordProText, setChordProText] = useState(
    initialChordPro || '[C]Enter lyrics with [G]chords in [Am]square [F]brackets'
  )
  const [instrument, setInstrument] = useState<string>('Guitar')
  const [previewWithArrangement, setPreviewWithArrangement] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const quickChords = useMemo(() => getDiatonicChordsForKey(musicalKey), [musicalKey])
  const parsedBlocks = useMemo(() => parseChordProSections(chordProText), [chordProText])

  const insertTokenAtCursor = (token: string) => {
    const el = textareaRef.current
    if (!el) {
      setChordProText((prev) => `${prev}${prev.endsWith('\n') || prev.length === 0 ? '' : '\n'}${token}`)
      return
    }
    const start = el.selectionStart
    const end = el.selectionEnd
    const next = chordProText.slice(0, start) + token + chordProText.slice(end)
    setChordProText(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + token.length, start + token.length)
    })
  }

  const insertSectionBlock = (label: string) => {
    const prefix = chordProText.trim().length > 0 ? '\n\n' : ''
    const snippet =
      label.toLowerCase().includes('instrumental') || label.toLowerCase() === 'intro'
        ? `${prefix}[${label}]\n[${quickChords[0] || musicalKey}]   [${quickChords[4] || 'G'}]   [${quickChords[5] || 'Am'}]   [${quickChords[3] || 'F'}]`
        : `${prefix}[${label}]\n`
    setChordProText((prev) => prev.trimEnd() + snippet)
    setNotice(`Added [${label}] block.`)
  }

  const importLyricsSectionsToChords = () => {
    if (sections.length === 0) {
      setError('Add lyrics sections first before importing them here.')
      return
    }
    const existingLabels = new Set(
      parsedBlocks.map((b) => normalizeArrangementLabel(b.label)).filter(Boolean)
    )
    const missing = sections.filter(
      (s) => !existingLabels.has(normalizeArrangementLabel(s.section_label))
    )
    if (missing.length === 0) {
      setNotice('All lyrics sections are already present in this chord sheet.')
      return
    }
    const appended = missing
      .map((s) => `[${s.section_label}]\n${s.content}`)
      .join('\n\n')
    setChordProText((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${appended}` : appended))
    setNotice(`Imported ${missing.length} section(s) from lyrics.`)
  }

  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= parsedBlocks.length) return
    const next = [...parsedBlocks]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    setChordProText(serializeChordProSections(next))
  }

  const removeBlock = (index: number) => {
    const next = parsedBlocks.filter((_, i) => i !== index)
    setChordProText(serializeChordProSections(next))
  }

  const duplicateBlock = (index: number) => {
    setChordProText(duplicateChordProSectionAt(chordProText, index))
    setNotice('Duplicated chord section cleanly so you can customize its chords independently.')
  }

  const handleTransposeSource = (targetKey: string) => {
    const diff = getSemitoneDiff(musicalKey, targetKey)
    setChordProText((prev) => transposeChordPro(prev, diff, targetKey))
    setMusicalKey(targetKey)
  }

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const isUuid = /^[0-9a-f-]{36}$/i.test(songId)
      if (supabase && navigator.onLine && isUuid && userId && userId !== 'local') {
        const { data: existing, error: fetchErr } = await supabase
          .from('chords')
          .select('id')
          .eq('song_id', songId)
          .limit(1)
          .maybeSingle()
        if (fetchErr) throw fetchErr

        if (existing?.id) {
          const { error: updErr } = await supabase
            .from('chords')
            .update({
              musical_key: musicalKey,
              chord_pro_text: chordProText,
              instrument,
            })
            .eq('id', existing.id)
          if (updErr) throw updErr
        } else {
          const { error: insErr } = await supabase.from('chords').insert({
            song_id: songId,
            musical_key: musicalKey,
            chord_pro_text: chordProText,
            instrument,
            created_by: userId,
          })
          if (insErr) throw insErr
        }

        const { error: songErr } = await supabase
          .from('songs')
          .update({ has_chords: chordProText.trim().length > 0, original_key: musicalKey })
          .eq('id', songId)
        if (songErr) throw songErr
      }

      await saveLocalSongChords(songId, musicalKey, chordProText, userId)

      setNotice('Chord sheet saved and aligned.')
      onSaved(chordProText, musicalKey)
    } catch (err) {
      setError(getSupabaseErrorMessage(err, 'Could not save chords.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium">Key:</label>
          <select
            aria-label="Song musical key"
            value={musicalKey}
            onChange={(e) => handleTransposeSource(e.target.value)}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 text-xs font-semibold"
          >
            <optgroup label="Major Keys">
              {MAJOR_KEY_OPTIONS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Minor Keys">
              {MINOR_KEY_OPTIONS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </optgroup>
          </select>

          <label className="text-xs font-medium ml-1">Instrument:</label>
          <select
            aria-label="Instrument reference"
            value={WORSHIP_INSTRUMENTS.includes(instrument as (typeof WORSHIP_INSTRUMENTS)[number]) ? instrument : 'Guitar'}
            onChange={(e) => setInstrument(e.target.value)}
            className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-1.5 text-xs font-medium"
          >
            {WORSHIP_INSTRUMENTS.map((inst) => (
              <option key={inst} value={inst}>
                {inst}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save Chords
        </button>
      </div>

      {/* Insert Chords & Section Headers */}
      <div className="space-y-2 rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--lc-text-muted)] mr-1">Insert chord:</span>
          {quickChords.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => insertTokenAtCursor(`[${c}]`)}
              className="rounded-lg border border-[#8B5CF6]/35 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 px-2.5 py-1 text-xs font-mono font-semibold text-[#C4A5FF]"
            >
              {c}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--lc-border)]/70">
          <span className="text-[11px] text-[var(--lc-text-muted)] mr-1">Add section:</span>
          {QUICK_CHORD_SECTIONS.map((lbl) => (
            <button
              key={lbl}
              type="button"
              onClick={() => insertSectionBlock(lbl)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2 py-1 text-[11px] font-medium"
            >
              <Plus className="h-2.5 w-2.5 text-[#C4A5FF]" />
              {lbl}
            </button>
          ))}
          {sections.length > 0 ? (
            <button
              type="button"
              onClick={importLyricsSectionsToChords}
              className="ml-auto rounded-lg border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-2.5 py-1 text-[11px] font-semibold text-[#C4A5FF]"
            >
              Import Missing Sections from Lyrics
            </button>
          ) : null}
        </div>

        {parsedBlocks.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--lc-border)]/70">
            <span className="text-[11px] text-[var(--lc-text-muted)] mr-1">Detected sections:</span>
            {parsedBlocks.map((blk, idx) => (
              <div
                key={blk.id}
                className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] pl-2.5 pr-1 py-1 text-[11px]"
              >
                <span className="font-semibold text-[#C4A5FF]">{blk.label || 'Prelude'}</span>
                <button
                  type="button"
                  onClick={() => duplicateBlock(idx)}
                  title="Duplicate this section to write alternate chords"
                  className="p-1 rounded hover:bg-[#7041A5]/20 text-[#C4A5FF]"
                >
                  <Copy className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveBlock(idx, -1)}
                  title="Move up"
                  className="p-1 rounded hover:bg-[#7041A5]/20 disabled:opacity-30"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={idx === parsedBlocks.length - 1}
                  onClick={() => moveBlock(idx, 1)}
                  title="Move down"
                  className="p-1 rounded hover:bg-[#7041A5]/20 disabled:opacity-30"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => removeBlock(idx)}
                  title="Remove section"
                  className="p-1 rounded hover:bg-red-500/20 text-red-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {error ? (
        <p className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          {notice}
        </p>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[var(--lc-text-muted)]">ChordPro Input ([Chord]Word)</p>
          <AutoResizeTextarea
            ref={textareaRef}
            minRows={12}
            value={chordProText}
            onChange={(e) => setChordProText(e.target.value)}
            className="w-full rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 font-mono text-xs sm:text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/50"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[var(--lc-text-muted)]">
              Live Aligned Preview (Key of {musicalKey})
            </p>
            {arrangement.length > 0 ? (
              <button
                type="button"
                onClick={() => setPreviewWithArrangement((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] px-2 py-0.5 text-[11px] font-medium text-[#C4A5FF]"
              >
                <ListOrdered className="h-3 w-3" />
                {previewWithArrangement ? 'Showing Arranged Order' : 'Showing Raw Sections'}
              </button>
            ) : null}
          </div>
          <ChordSheetDisplay
            chordProText={chordProText}
            baseKey={musicalKey}
            displayKey={musicalKey}
            sections={sections}
            arrangement={arrangement}
            applyArrangement={previewWithArrangement}
          />
        </div>
      </div>
    </div>
  )
}
