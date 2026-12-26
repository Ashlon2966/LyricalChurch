export type PrayerVoiceGender = 'female' | 'male'

export interface PrayerSpeechSegment {
  index: number
  text: string
  pauseAfterMs: number
  estimatedMs: number
}

export interface PrayerVoicePreferences {
  gender: PrayerVoiceGender
  voiceUri: string
  rate: number
  naturalPauses: boolean
}

export const DEFAULT_PRAYER_VOICE_PREFS: PrayerVoicePreferences = {
  gender: 'female',
  voiceUri: '',
  rate: 0.9,
  naturalPauses: true,
}

const PREFS_STORAGE_KEY = 'lc:prayer_voice_prefs'

export function loadPrayerVoicePreferences(): PrayerVoicePreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PRAYER_VOICE_PREFS }
    const p = JSON.parse(raw) as Partial<PrayerVoicePreferences>
    return {
      gender: p.gender === 'male' ? 'male' : 'female',
      voiceUri: typeof p.voiceUri === 'string' ? p.voiceUri : '',
      rate:
        typeof p.rate === 'number' && Number.isFinite(p.rate)
          ? Math.max(0.7, Math.min(1.35, p.rate))
          : DEFAULT_PRAYER_VOICE_PREFS.rate,
      naturalPauses: typeof p.naturalPauses === 'boolean' ? p.naturalPauses : true,
    }
  } catch {
    return { ...DEFAULT_PRAYER_VOICE_PREFS }
  }
}

export function savePrayerVoicePreferences(prefs: PrayerVoicePreferences): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
}

/**
 * Splits prayer prose into natural devotional clauses and assigns breathing pauses
 * so Web Speech synthesis does not rush across commas, semicolons, or stanza breaks.
 */
export function segmentPrayerForNarration(rawBody: string, rate = 0.9): PrayerSpeechSegment[] {
  const clean = rawBody.replace(/\r\n/g, '\n').trim()
  if (!clean) return []

  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)

  const segments: PrayerSpeechSegment[] = []
  let idx = 0

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const paraLines = paragraphs[pIdx]
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean)

    for (let lIdx = 0; lIdx < paraLines.length; lIdx++) {
      const line = paraLines[lIdx]
      // Split sentences cleanly while preserving punctuation
      const sentenceParts = line
        .split(/(?<=[.!?;:])\s+/)
        .map((s) => s.trim())
        .filter(Boolean)

      for (let sIdx = 0; sIdx < sentenceParts.length; sIdx++) {
        const text = sentenceParts[sIdx]
        const isLastInPara = lIdx === paraLines.length - 1 && sIdx === sentenceParts.length - 1
        const endsWithStrongStop = /[.!?]$/.test(text)
        const endsWithClauseStop = /[;:—]$/.test(text)

        const pauseAfterMs = isLastInPara
          ? 850
          : endsWithStrongStop
            ? 560
            : endsWithClauseStop
              ? 360
              : 280

        const words = Math.max(1, text.split(/\s+/).length)
        // Average devotional recitation ~135 WPM at 1.0x speed
        const baseWordMs = 445 / Math.max(0.65, rate)
        const estimatedMs = Math.round(words * baseWordMs + pauseAfterMs)

        segments.push({
          index: idx++,
          text,
          pauseAfterMs,
          estimatedMs,
        })
      }
    }
  }

  return segments
}

export function estimateTotalNarrationMs(
  segments: PrayerSpeechSegment[],
  naturalPauses = true
): number {
  return segments.reduce(
    (sum, s) => sum + (naturalPauses ? s.estimatedMs : Math.max(400, s.estimatedMs - s.pauseAfterMs + 120)),
    0
  )
}

const FEMALE_HINT_REGEX =
  /\b(aria|jenny|sonia|libby|zira|hazel|samantha|victoria|karen|moira|tessa|serena|susan|heera|kalpana|swara|female|woman|girl)\b/i
const MALE_HINT_REGEX =
  /\b(christopher|guy|ryan|eric|steffan|andrew|brian|george|daniel|david|mark|alex|arthur|oliver|madhur|prabhat|male|man|boy)\b/i
const NATURAL_HINT_REGEX = /\b(natural|neural|online|wavenet|studio|enhanced|premium)\b/i

export interface ScoredVoice {
  voice: SpeechSynthesisVoice
  score: number
  isNaturalTier: boolean
  detectedGender: PrayerVoiceGender | 'neutral'
}

export function classifyVoiceGender(voice: Pick<SpeechSynthesisVoice, 'name' | 'voiceURI'>): PrayerVoiceGender | 'neutral' {
  const haystack = `${voice.name || ''} ${voice.voiceURI || ''}`
  if (FEMALE_HINT_REGEX.test(haystack)) return 'female'
  if (MALE_HINT_REGEX.test(haystack)) return 'male'
  return 'neutral'
}

export function rankNaturalVoices(
  voices: SpeechSynthesisVoice[],
  preferredGender: PrayerVoiceGender,
  languageName = 'English'
): ScoredVoice[] {
  const langLower = languageName.toLowerCase()
  const langPrefix =
    langLower.includes('hindi') ? 'hi' : langLower.includes('konkani') ? 'kok' : 'en'

  return [...voices]
    .map((voice) => {
      const voiceLang = (voice.lang || '').toLowerCase()
      const detectedGender = classifyVoiceGender(voice)
      const isNaturalTier = NATURAL_HINT_REGEX.test(`${voice.name} ${voice.voiceURI}`)

      let score = 0
      if (voiceLang.startsWith(langPrefix)) score += 45
      else if (langPrefix === 'kok' && (voiceLang.startsWith('hi') || voiceLang.startsWith('en-in'))) score += 32
      else if (voiceLang.startsWith('en')) score += 20

      if (isNaturalTier) score += 60
      if (/microsoft|google|apple/i.test(voice.name)) score += 12
      if (detectedGender === preferredGender) score += 50
      else if (detectedGender !== 'neutral') score -= 40
      if (voice.localService) score += 4

      return { voice, score, isNaturalTier, detectedGender }
    })
    .sort((a, b) => b.score - a.score || a.voice.name.localeCompare(b.voice.name))
}

export function resolveVoicePitch(
  gender: PrayerVoiceGender,
  selectedVoice?: SpeechSynthesisVoice | null
): number {
  const detected = selectedVoice ? classifyVoiceGender(selectedVoice) : 'neutral'
  if (detected === gender) {
    return gender === 'female' ? 1.02 : 0.94
  }
  // Gentle pitch offset only when OS provides a neutral/single voice for the target gender
  return gender === 'female' ? 1.08 : 0.86
}
