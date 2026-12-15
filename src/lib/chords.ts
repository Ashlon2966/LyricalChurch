// ChordPro parser, musical key transposer, and aligned chord+lyric line builder

const SHARP_SCALE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLAT_SCALE = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm'])

const NOTE_TO_INDEX: Record<string, number> = {
  C: 0,
  'B#': 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  Cb: 11,
}

export const ALL_MUSICAL_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

export function normalizeRoot(key: string): string {
  const match = key.trim().match(/^([A-G][#b]?)/)
  return match ? match[1] : 'C'
}

export function getSemitoneDiff(fromKey: string, toKey: string): number {
  const fromIdx = NOTE_TO_INDEX[normalizeRoot(fromKey)] ?? 0
  const toIdx = NOTE_TO_INDEX[normalizeRoot(toKey)] ?? 0
  return (toIdx - fromIdx + 12) % 12
}

function transposeSingleNote(note: string, semitones: number, preferFlats: boolean): string {
  const idx = NOTE_TO_INDEX[note]
  if (idx === undefined) return note
  const nextIdx = ((idx + semitones) % 12 + 12) % 12
  return preferFlats ? FLAT_SCALE[nextIdx] : SHARP_SCALE[nextIdx]
}

export function transposeChordToken(chord: string, semitones: number, preferFlats = false): string {
  if (semitones % 12 === 0) return chord
  const parts = chord.split('/')
  const transposed = parts.map((part) => {
    const match = part.trim().match(/^([A-G][#b]?)(.*)$/)
    if (!match) return part
    const [, root, suffix] = match
    return `${transposeSingleNote(root, semitones, preferFlats)}${suffix}`
  })
  return transposed.join('/')
}

export function transposeChordPro(text: string, semitones: number, targetKey?: string): string {
  if (!text) return ''
  const preferFlats = targetKey ? FLAT_KEYS.has(targetKey) : false
  return text.replace(/\[([^\]]+)\]/g, (_full, chord: string) => {
    return `[${transposeChordToken(chord, semitones, preferFlats)}]`
  })
}

export interface AlignedLine {
  chordsLine: string
  lyricsLine: string
  hasChords: boolean
}

/**
 * Converts ChordPro lines like:
 *   "[G]Amazing [C]grace how [G]sweet the sound"
 * into aligned character-column chord & lyric strings so chords sit directly above syllables.
 */
export function parseChordProToAlignedLines(chordProText: string): AlignedLine[] {
  const rawLines = chordProText.split(/\r?\n/)
  return rawLines.map((line) => {
    let chordsLine = ''
    let lyricsLine = ''
    let hasChords = false
    let i = 0

    while (i < line.length) {
      if (line[i] === '[') {
        const closeIdx = line.indexOf(']', i)
        if (closeIdx !== -1) {
          const chord = line.slice(i + 1, closeIdx).trim()
          hasChords = true
          // Ensure chord line catches up to lyrics column, with at least 1 space between adjacent chords
          while (chordsLine.length < lyricsLine.length) {
            chordsLine += ' '
          }
          if (chordsLine.length > 0 && chordsLine[chordsLine.length - 1] !== ' ') {
            chordsLine += ' '
            while (lyricsLine.length < chordsLine.length) {
              lyricsLine += ' '
            }
          }
          chordsLine += chord
          i = closeIdx + 1
          continue
        }
      }
      lyricsLine += line[i]
      i += 1
    }

    return {
      chordsLine: chordsLine.trimEnd(),
      lyricsLine,
      hasChords,
    }
  })
}

export function getDiatonicChordsForKey(key: string): string[] {
  const root = normalizeRoot(key)
  const idx = NOTE_TO_INDEX[root] ?? 0
  const preferFlats = FLAT_KEYS.has(root)
  const scale = preferFlats ? FLAT_SCALE : SHARP_SCALE
  const noteAt = (offset: number) => scale[(idx + offset) % 12]
  return [
    noteAt(0),
    `${noteAt(2)}m`,
    `${noteAt(4)}m`,
    noteAt(5),
    noteAt(7),
    `${noteAt(9)}m`,
    `${noteAt(0)}/${noteAt(4)}`,
    `${noteAt(7)}/${noteAt(11)}`,
  ]
}
