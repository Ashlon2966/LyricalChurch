import { createDefaultSlide, createDefaultTextStyle, type StudioSlide } from '../types/studio.ts'

export interface ParsedLyricBlock {
  label: string
  lines: string[]
}

const SECTION_HEADER_REGEX = /^(verse\s*\d*|chorus\s*\d*|pre-?chorus\s*\d*|bridge\s*\d*|intro|outro|tag|ending|interlude|refrain)\s*:?$/i

export function parseLyricsToBlocks(rawText: string): ParsedLyricBlock[] {
  const lines = rawText.split(/\r?\n/)
  const blocks: ParsedLyricBlock[] = []
  let currentLabel = 'Verse 1'
  let currentLines: string[] = []
  let autoVerse = 1

  const flush = () => {
    const cleaned = currentLines.map((l) => l.trim()).filter(Boolean)
    if (cleaned.length > 0) {
      blocks.push({ label: currentLabel, lines: cleaned })
    }
    currentLines = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      if (currentLines.length > 0) {
        flush()
        autoVerse += 1
        currentLabel = `Verse ${autoVerse}`
      }
      continue
    }

    const bracketMatch = trimmed.match(/^\[([^\]]+)\]$/)
    if (bracketMatch) {
      flush()
      currentLabel = bracketMatch[1].trim()
      continue
    }

    if (SECTION_HEADER_REGEX.test(trimmed)) {
      flush()
      currentLabel = trimmed.replace(/:$/, '')
      continue
    }

    currentLines.push(trimmed)
  }

  flush()
  return blocks
}

/**
 * Splits parsed lyric blocks into slides according to maxLinesPerSlide.
 * Never cuts words in the middle; splits strictly on line boundaries.
 */
export function blocksToStudioSlides(
  blocks: ParsedLyricBlock[],
  maxLinesPerSlide = 4,
  secondaryBlocks?: ParsedLyricBlock[]
): StudioSlide[] {
  const slides: StudioSlide[] = []
  const perSlide = Math.max(1, Math.min(8, maxLinesPerSlide))

  blocks.forEach((block, bIdx) => {
    const secBlock = secondaryBlocks?.[bIdx]
    for (let i = 0; i < block.lines.length; i += perSlide) {
      const chunk = block.lines.slice(i, i + perSlide).join('\n')
      const partSuffix = block.lines.length > perSlide ? ` (${Math.floor(i / perSlide) + 1})` : ''
      const slide = createDefaultSlide(`${block.label}${partSuffix}`, chunk)
      slide.groupName = block.label

      if (secBlock) {
        const secChunk = secBlock.lines.slice(i, i + perSlide).join('\n')
        if (secChunk) {
          slide.layers[0].y = 220
          slide.layers[0].height = 320
          slide.layers.push({
            id: crypto.randomUUID(),
            type: 'text',
            name: 'Second Language',
            zIndex: 3,
            x: 160,
            y: 590,
            width: 1600,
            height: 280,
            rotation: 0,
            locked: false,
            visible: true,
            content: secChunk,
            textStyle: createDefaultTextStyle({
              fontFamily: 'Noto Sans Devanagari',
              fontSize: 48,
              color: '#C4A5FF',
            }),
            animation: {
              type: 'fade-in',
              phase: 'entry',
              startMs: 120,
              durationMs: 450,
              delayMs: 120,
              easing: 'ease-out',
              order: 2,
            },
          })
        }
      }

      slides.push(slide)
    }
  })

  return slides
}
