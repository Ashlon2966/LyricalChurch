// ChordPro parser, musical key transposer, and aligned chord+lyric line builder

const SHARP_SCALE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLAT_SCALE = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

const FLAT_KEYS = new Set([
  'F',
  'Bb',
  'Eb',
  'Ab',
  'Db',
  'Gb',
  'Dm',
  'Gm',
  'Cm',
  'Fm',
  'Bbm',
  'Ebm',
  'F♯ / G♭'.replace(/♯/g, '#').replace(/♭/g, 'b'),
])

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

export interface MusicalKeyOption {
  value: string
  label: string
  mode: 'major' | 'minor'
}

export const MAJOR_KEY_OPTIONS: MusicalKeyOption[] = [
  { value: 'C', label: 'C Major', mode: 'major' },
  { value: 'Db', label: 'C♯ / D♭ Major', mode: 'major' },
  { value: 'D', label: 'D Major', mode: 'major' },
  { value: 'Eb', label: 'D♯ / E♭ Major', mode: 'major' },
  { value: 'E', label: 'E Major', mode: 'major' },
  { value: 'F', label: 'F Major', mode: 'major' },
  { value: 'Gb', label: 'F♯ / G♭ Major', mode: 'major' },
  { value: 'G', label: 'G Major', mode: 'major' },
  { value: 'Ab', label: 'G♯ / A♭ Major', mode: 'major' },
  { value: 'A', label: 'A Major', mode: 'major' },
  { value: 'Bb', label: 'A♯ / B♭ Major', mode: 'major' },
  { value: 'B', label: 'B Major', mode: 'major' },
]

export const MINOR_KEY_OPTIONS: MusicalKeyOption[] = [
  { value: 'Am', label: 'A Minor', mode: 'minor' },
  { value: 'Bbm', label: 'A♯m / B♭m Minor', mode: 'minor' },
  { value: 'Bm', label: 'B Minor', mode: 'minor' },
  { value: 'Cm', label: 'C Minor', mode: 'minor' },
  { value: 'C#m', label: 'C♯m / D♭m Minor', mode: 'minor' },
  { value: 'Dm', label: 'D Minor', mode: 'minor' },
  { value: 'Ebm', label: 'D♯m / E♭m Minor', mode: 'minor' },
  { value: 'Em', label: 'E Minor', mode: 'minor' },
  { value: 'Fm', label: 'F Minor', mode: 'minor' },
  { value: 'F#m', label: 'F♯m / G♭m Minor', mode: 'minor' },
  { value: 'Gm', label: 'G Minor', mode: 'minor' },
  { value: 'G#m', label: 'G♯m / A♭m Minor', mode: 'minor' },
]

export const ALL_KEY_OPTIONS: MusicalKeyOption[] = [...MAJOR_KEY_OPTIONS, ...MINOR_KEY_OPTIONS]

// Backward-compatible 12 chromatic pitch classes
export const ALL_MUSICAL_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

export const WORSHIP_INSTRUMENTS = [
  'Guitar',
  'Acoustic Guitar',
  'Electric Guitar',
  'Piano / Keyboard',
  'Ukulele',
  'Bass Guitar',
  'Violin / Strings',
  'Worship Vocal / Choir',
  'Cajon / Percussion',
] as const

const SECTION_LABEL_REGEX =
  /^(?:intro|verse|pre-?chorus|chorus|bridge|tag|outro|ending|interlude|instrumental|refrain|coda|vamp|turnaround|solo|break|hook|note|comment)(?:\s*#?\d*[a-z]?)?(?:\s*\([^)]+\))?(?:\s*[:\-].*)?$/i

const CHORD_QUALITY_REGEX =
  /^(?:maj|min|m|M|dim|aug|sus|add|dom|no|alt|°|ø|\+|\d|[#b♯♭()\-\s])*$/

export function normalizeUnicodeAccidentals(input: string): string {
  return input.replace(/♯/g, '#').replace(/♭/g, 'b')
}

export function normalizeKeySignature(key: string): string {
  const cleaned = normalizeUnicodeAccidentals(key).trim()
  const match = cleaned.match(/^([A-G][#b]?)(m?)/)
  if (!match) return 'C'
  return `${match[1]}${match[2]}`
}

export function normalizeRoot(key: string): string {
  const cleaned = normalizeUnicodeAccidentals(key).trim()
  const match = cleaned.match(/^([A-G][#b]?)/)
  return match ? match[1] : 'C'
}

export function getSemitoneDiff(fromKey: string, toKey: string): number {
  const fromIdx = NOTE_TO_INDEX[normalizeRoot(fromKey)] ?? 0
  const toIdx = NOTE_TO_INDEX[normalizeRoot(toKey)] ?? 0
  return (toIdx - fromIdx + 12) % 12
}

export function isSectionLabelToken(token: string): boolean {
  const trimmed = token.trim()
  if (!trimmed) return false
  return SECTION_LABEL_REGEX.test(trimmed)
}

export function isChordToken(token: string): boolean {
  const trimmed = normalizeUnicodeAccidentals(token).trim()
  if (!trimmed || isSectionLabelToken(trimmed)) return false

  const parts = trimmed.split('/')
  if (parts.length > 2) return false

  const mainPart = parts[0].trim()
  const mainMatch = mainPart.match(/^([A-G][#b]?)(.*)$/)
  if (!mainMatch) return false

  const [, root, quality] = mainMatch
  if (!(root in NOTE_TO_INDEX)) return false
  if (quality && !CHORD_QUALITY_REGEX.test(quality)) return false

  if (parts.length === 2) {
    const bassPart = parts[1].trim()
    const bassMatch = bassPart.match(/^([A-G][#b]?)$/)
    if (!bassMatch || !(bassMatch[1] in NOTE_TO_INDEX)) return false
  }

  return true
}

function transposeSingleNote(note: string, semitones: number, preferFlats: boolean): string {
  const normalized = normalizeUnicodeAccidentals(note)
  const idx = NOTE_TO_INDEX[normalized]
  if (idx === undefined) return note
  const nextIdx = ((idx + semitones) % 12 + 12) % 12
  return preferFlats ? FLAT_SCALE[nextIdx] : SHARP_SCALE[nextIdx]
}

export function transposeChordToken(chord: string, semitones: number, preferFlats = false): string {
  if (!isChordToken(chord)) return chord
  if (semitones % 12 === 0) return chord

  const normalized = normalizeUnicodeAccidentals(chord).trim()
  const parts = normalized.split('/')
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
  const normKey = targetKey ? normalizeKeySignature(targetKey) : ''
  const preferFlats = normKey ? FLAT_KEYS.has(normKey) : false
  return text.replace(/\[([^\]]+)\]/g, (_full, inner: string) => {
    if (!isChordToken(inner)) {
      return `[${inner}]`
    }
    return `[${transposeChordToken(inner, semitones, preferFlats)}]`
  })
}

export interface AlignedLine {
  chordsLine: string
  lyricsLine: string
  hasChords: boolean
  isSectionHeader?: boolean
}

/**
 * Converts ChordPro lines like:
 *   "[Chorus]"
 *   "[G]Amazing [C]grace how [G]sweet the sound"
 * into aligned character-column chord & lyric strings so chords sit directly above syllables,
 * while section annotations like [Chorus] or [Verse 1] stay formatted as readable section headers.
 */
export function parseChordProToAlignedLines(chordProText: string): AlignedLine[] {
  const rawLines = chordProText.split(/\r?\n/)
  return rawLines.map((line) => {
    let chordsLine = ''
    let lyricsLine = ''
    let hasChords = false
    let isSectionHeader = false
    let i = 0

    while (i < line.length) {
      if (line[i] === '[') {
        const closeIdx = line.indexOf(']', i)
        if (closeIdx !== -1) {
          const inner = line.slice(i + 1, closeIdx).trim()
          if (isChordToken(inner)) {
            hasChords = true
            while (chordsLine.length < lyricsLine.length) {
              chordsLine += ' '
            }
            if (chordsLine.length > 0 && chordsLine[chordsLine.length - 1] !== ' ') {
              chordsLine += ' '
              while (lyricsLine.length < chordsLine.length) {
                lyricsLine += ' '
              }
            }
            chordsLine += inner
          } else {
            if (isSectionLabelToken(inner)) {
              isSectionHeader = true
            }
            lyricsLine += `[${inner}]`
          }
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
      isSectionHeader,
    }
  })
}

export function getDiatonicChordsForKey(key: string): string[] {
  const normalized = normalizeKeySignature(key)
  const isMinor = normalized.endsWith('m')
  const root = normalizeRoot(normalized)
  const idx = NOTE_TO_INDEX[root] ?? 0
  const preferFlats = FLAT_KEYS.has(normalized) || FLAT_KEYS.has(root)
  const scale = preferFlats ? FLAT_SCALE : SHARP_SCALE
  const noteAt = (offset: number) => scale[(idx + offset) % 12]

  if (isMinor) {
    return [
      `${noteAt(0)}m`,
      `${noteAt(2)}dim`,
      noteAt(3),
      `${noteAt(5)}m`,
      `${noteAt(7)}m`,
      noteAt(7),
      noteAt(8),
      noteAt(10),
    ]
  }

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
