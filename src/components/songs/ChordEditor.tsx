import { useMemo, useRef, useState } from 'react'
import { Loader2, Save } from 'lucide-react'
import {
  MAJOR_KEY_OPTIONS,
  MINOR_KEY_OPTIONS,
  WORSHIP_INSTRUMENTS,
  getDiatonicChordsForKey,
  getSemitoneDiff,
  parseChordProToAlignedLines,
  transposeChordPro,
} from '../../lib/chords'
import { getSupabaseErrorMessage, supabase } from '../../lib/supabase'
import { saveLocalSongChords } from '../../services/songStore'

export function ChordSheetDisplay({
  chordProText,
  baseKey,
  displayKey,
}: {
  chordProText: string
  baseKey: string
  displayKey: string
}) {
  const semitones = getSemitoneDiff(baseKey || 'C', displayKey || baseKey || 'C')
  const transposed = useMemo(
    () => transposeChordPro(chordProText, semitones, displayKey),
    [chordProText, semitones, displayKey]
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
  userId,
  onSaved,
}: {
  songId: string
  initialKey: string
  initialChordPro: string
  userId: string
  onSaved: (chordPro: string, musicalKey: string) => void
}) {
  const [musicalKey, setMusicalKey] = useState(initialKey || 'C')
  const [chordProText, setChordProText] = useState(
    initialChordPro || '[C]Enter lyrics with [G]chords in [Am]square [F]brackets'
  )
  const [instrument, setInstrument] = useState<string>('Guitar')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const quickChords = useMemo(() => getDiatonicChordsForKey(musicalKey), [musicalKey])

  const insertChordAtCursor = (chord: string) => {
    const el = textareaRef.current
    const token = `[${chord}]`
    if (!el) {
      setChordProText((prev) => prev + token)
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

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-[var(--lc-text-muted)] mr-1">Insert chord:</span>
        {quickChords.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => insertChordAtCursor(c)}
            className="rounded-lg border border-[#8B5CF6]/35 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 px-2.5 py-1 text-xs font-mono font-semibold text-[#C4A5FF]"
          >
            {c}
          </button>
        ))}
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
          <textarea
            ref={textareaRef}
            rows={12}
            value={chordProText}
            onChange={(e) => setChordProText(e.target.value)}
            className="w-full rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 font-mono text-xs sm:text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/50"
          />
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[var(--lc-text-muted)]">Live Aligned Preview (Key of {musicalKey})</p>
          <ChordSheetDisplay chordProText={chordProText} baseKey={musicalKey} displayKey={musicalKey} />
        </div>
      </div>
    </div>
  )
}
