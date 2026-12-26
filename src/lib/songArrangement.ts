import type { LyricSection } from '../types/database.ts'

const ARRANGEMENT_MARKER_REGEX = /\n?<!--\s*LC_ARRANGEMENT:(\[[^\]]*\])\s*-->$/

export interface ExpandedSongSection {
  key: string
  section: LyricSection
  occurrenceNumber: number
  totalOccurrences: number
  isRepeat: boolean
}

export interface ChordProSectionBlock {
  id: string
  label: string
  body: string
}

export function normalizeArrangementLabel(label: string): string {
  return label.trim().replace(/^\[|\]$/g, '').replace(/:$/, '').trim().toLowerCase()
}

export function decodeArrangementNotes(rawNotes: string | null | undefined): {
  plainNotes: string
  arrangement: string[]
} {
  const raw = rawNotes || ''
  const match = raw.match(ARRANGEMENT_MARKER_REGEX)
  if (!match) {
    return { plainNotes: raw, arrangement: [] }
  }
  const plainNotes = raw.slice(0, match.index ?? raw.length).trimEnd()
  try {
    const parsed = JSON.parse(match[1])
    if (Array.isArray(parsed)) {
      return {
        plainNotes,
        arrangement: parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0),
      }
    }
  } catch {
    // Ignore malformed marker gracefully
  }
  return { plainNotes, arrangement: [] }
}

export function encodeArrangementNotes(plainNotes: string | null | undefined, arrangement: string[]): string {
  const cleanNotes = decodeArrangementNotes(plainNotes).plainNotes.trimEnd()
  const cleanArr = arrangement.filter((item) => typeof item === 'string' && item.trim().length > 0)
  if (cleanArr.length === 0) return cleanNotes
  const marker = `<!-- LC_ARRANGEMENT:${JSON.stringify(cleanArr)} -->`
  return cleanNotes ? `${cleanNotes}\n${marker}` : marker
}

export function duplicateLabelCandidate(baseLabel: string, existingLabels: string[]): string {
  const trimmed = baseLabel.trim() || 'Section'
  const used = new Set(existingLabels.map((l) => normalizeArrangementLabel(l)))

  const numbered = trimmed.match(/^(.*?)(\d+)$/)
  const stem = numbered ? numbered[1].trim() : trimmed
  let nextNum = numbered ? Number(numbered[2]) + 1 : 2

  while (nextNum < 100) {
    const candidate = `${stem} ${nextNum}`
    if (!used.has(normalizeArrangementLabel(candidate))) return candidate
    nextNum += 1
  }
  return `${trimmed} (Copy)`
}

/**
 * Expands unique song sections according to an arrangement list of section IDs or labels.
 * Falls back cleanly to single-pass sort order when arrangement is empty or matches nothing.
 */
export function expandSongSectionsByArrangement(
  sections: LyricSection[],
  arrangement: string[] = []
): ExpandedSongSection[] {
  if (sections.length === 0) return []

  const byId = new Map(sections.map((s) => [s.id, s]))
  const byLabel = new Map<string, LyricSection>()
  for (const s of sections) {
    const norm = normalizeArrangementLabel(s.section_label)
    if (norm && !byLabel.has(norm)) byLabel.set(norm, s)
  }

  const orderedSections: LyricSection[] = []
  if (arrangement.length > 0) {
    for (const token of arrangement) {
      const matched = byId.get(token) ?? byLabel.get(normalizeArrangementLabel(token))
      if (matched) orderedSections.push(matched)
    }
  }

  const effective = orderedSections.length > 0 ? orderedSections : sections
  const totals = new Map<string, number>()
  for (const s of effective) {
    totals.set(s.id, (totals.get(s.id) ?? 0) + 1)
  }

  const seen = new Map<string, number>()
  return effective.map((sec, idx) => {
    const count = (seen.get(sec.id) ?? 0) + 1
    seen.set(sec.id, count)
    return {
      key: `${sec.id}__${idx}`,
      section: sec,
      occurrenceNumber: count,
      totalOccurrences: totals.get(sec.id) ?? 1,
      isRepeat: count > 1,
    }
  })
}

const SECTION_HEADER_LINE_REGEX = /^\s*\[([^\]]+)\]\s*:?\s*$/

/**
 * Parses a ChordPro sheet into structured section blocks (based on `[Section Header]` lines).
 * Non-empty lines before the first section header become a `Prelude` block with empty label if needed.
 */
export function parseChordProSections(chordProText: string): ChordProSectionBlock[] {
  const lines = chordProText.replace(/\r\n/g, '\n').split('\n')
  const blocks: ChordProSectionBlock[] = []
  let currentLabel = ''
  let currentLines: string[] = []

  const flush = () => {
    const body = currentLines.join('\n').replace(/^\n+|\n+$/g, '')
    if (!currentLabel && !body) return
    blocks.push({
      id: `chblk-${blocks.length}-${normalizeArrangementLabel(currentLabel || 'intro').replace(/[^a-z0-9]/g, '')}`,
      label: currentLabel,
      body,
    })
  }

  for (const line of lines) {
    const match = line.match(SECTION_HEADER_LINE_REGEX)
    if (match) {
      const inner = match[1].trim()
      // Distinguish `[Verse 1]` / `[Chorus]` section headers from single inline chords like `[C]`, `[G]`, `[F#m7]`, `[C/E]`
      const looksLikeChord =
        /^[A-G][#b]?(?:maj|min|m|M|dim|aug|sus|add|dom|no|alt|°|ø|\+|\d|\/[A-G][#b]?)*$/.test(inner) &&
        !/\s/.test(inner)
      if (!looksLikeChord) {
        flush()
        currentLabel = inner
        currentLines = []
        continue
      }
    }
    currentLines.push(line)
  }
  flush()

  return blocks
}

export function serializeChordProSections(blocks: ChordProSectionBlock[]): string {
  return blocks
    .map((b) => {
      const cleanBody = b.body.replace(/^\n+|\n+$/g, '')
      if (!b.label) return cleanBody
      return cleanBody ? `[${b.label}]\n${cleanBody}` : `[${b.label}]`
    })
    .filter((chunk) => chunk.trim().length > 0)
    .join('\n\n')
}

export function duplicateChordProSectionAt(chordProText: string, blockIndex: number): string {
  const blocks = parseChordProSections(chordProText)
  const target = blocks[blockIndex]
  if (!target) return chordProText
  const nextLabel = duplicateLabelCandidate(
    target.label || 'Section',
    blocks.map((b) => b.label).filter(Boolean)
  )
  const copy: ChordProSectionBlock = {
    id: `chblk-${Date.now()}-${blockIndex}`,
    label: nextLabel,
    body: target.body,
  }
  const next = [...blocks]
  next.splice(blockIndex + 1, 0, copy)
  return serializeChordProSections(next)
}

export function expandChordProByArrangement(
  chordProText: string,
  sections: LyricSection[],
  arrangement: string[] = []
): string {
  if (!chordProText.trim() || arrangement.length === 0) return chordProText
  const blocks = parseChordProSections(chordProText)
  const labeledBlocks = blocks.filter((b) => b.label.trim().length > 0)
  if (labeledBlocks.length === 0) return chordProText

  const prelude = blocks.find((b) => !b.label)
  const byNormLabel = new Map<string, ChordProSectionBlock>()
  for (const b of labeledBlocks) {
    const norm = normalizeArrangementLabel(b.label)
    if (norm && !byNormLabel.has(norm)) byNormLabel.set(norm, b)
  }

  const expanded = expandSongSectionsByArrangement(sections, arrangement)
  if (expanded.length === 0) return chordProText

  const resultBlocks: ChordProSectionBlock[] = []
  if (prelude) resultBlocks.push(prelude)

  for (const item of expanded) {
    const norm = normalizeArrangementLabel(item.section.section_label)
    const matched = byNormLabel.get(norm)
    if (matched) {
      resultBlocks.push({
        ...matched,
        label: item.isRepeat ? `${matched.label} (Repeat)` : matched.label,
      })
    }
  }

  if (resultBlocks.length === 0 || (resultBlocks.length === 1 && prelude)) {
    return chordProText
  }
  return serializeChordProSections(resultBlocks)
}
