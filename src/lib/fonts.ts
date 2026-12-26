export interface WorldFontMeta {
  family: string
  category:
    | 'Sans Serif'
    | 'Serif'
    | 'Modern'
    | 'Minimal'
    | 'Elegant'
    | 'Handwritten'
    | 'Script'
    | 'Calligraphy'
    | 'Display'
    | 'Condensed'
    | 'Traditional'
    | 'Decorative'
    | 'Bold'
    | 'Thin'
    | 'Monospace'
  languages: string[]
  sampleLyric: string
  license: string
  isCustom?: boolean
}

export const WORLD_FONTS: WorldFontMeta[] = [
  { family: 'Inter', category: 'Sans Serif', languages: ['English', 'Spanish', 'Portuguese', 'French', 'German', 'Latin'], sampleLyric: 'Holy, holy, holy! Lord God Almighty!', license: 'SIL OFL 1.1' },
  { family: 'Plus Jakarta Sans', category: 'Modern', languages: ['English', 'Spanish', 'Portuguese', 'French', 'German'], sampleLyric: 'Worthy is the Lamb who was slain', license: 'SIL OFL 1.1' },
  { family: 'Montserrat', category: 'Bold', languages: ['English', 'Spanish', 'Portuguese', 'French', 'German'], sampleLyric: 'Let everything that has breath praise the Lord', license: 'SIL OFL 1.1' },
  { family: 'Poppins', category: 'Minimal', languages: ['English', 'Hindi', 'Marathi', 'Konkani', 'Spanish'], sampleLyric: 'Amazing grace, how sweet the sound', license: 'SIL OFL 1.1' },
  { family: 'Raleway', category: 'Thin', languages: ['English', 'French', 'German', 'Spanish'], sampleLyric: 'Be still and know that I am God', license: 'SIL OFL 1.1' },
  { family: 'Oswald', category: 'Condensed', languages: ['English', 'Spanish', 'German'], sampleLyric: 'CROWN HIM WITH MANY CROWNS', license: 'SIL OFL 1.1' },
  { family: 'Bebas Neue', category: 'Display', languages: ['English', 'Spanish', 'Portuguese'], sampleLyric: 'GREAT IS THY FAITHFULNESS', license: 'SIL OFL 1.1' },
  { family: 'Cinzel', category: 'Traditional', languages: ['English', 'Latin', 'French'], sampleLyric: 'Gloria in excelsis Deo', license: 'SIL OFL 1.1' },
  { family: 'Cinzel Decorative', category: 'Decorative', languages: ['English', 'Latin'], sampleLyric: 'King of Kings and Lord of Lords', license: 'SIL OFL 1.1' },
  { family: 'Playfair Display', category: 'Serif', languages: ['English', 'French', 'Spanish', 'German'], sampleLyric: 'It is well, it is well with my soul', license: 'SIL OFL 1.1' },
  { family: 'Cormorant Garamond', category: 'Elegant', languages: ['English', 'French', 'Latin', 'Spanish'], sampleLyric: 'The Lord is my shepherd; I shall not want', license: 'SIL OFL 1.1' },
  { family: 'Lora', category: 'Serif', languages: ['English', 'Spanish', 'Portuguese', 'French'], sampleLyric: 'Come, Thou Fount of every blessing', license: 'SIL OFL 1.1' },
  { family: 'Caveat', category: 'Handwritten', languages: ['English', 'Spanish', 'French'], sampleLyric: 'Blessed assurance, Jesus is mine!', license: 'SIL OFL 1.1' },
  { family: 'Dancing Script', category: 'Script', languages: ['English', 'Spanish', 'French'], sampleLyric: 'Take my life and let it be consecrated, Lord', license: 'SIL OFL 1.1' },
  { family: 'Great Vibes', category: 'Calligraphy', languages: ['English', 'French', 'Spanish'], sampleLyric: 'O Holy Night, the stars are brightly shining', license: 'SIL OFL 1.1' },
  { family: 'JetBrains Mono', category: 'Monospace', languages: ['English', 'Latin'], sampleLyric: '[G]Amazing [C]grace [D]how sweet', license: 'SIL OFL 1.1' },
  { family: 'Noto Sans Devanagari', category: 'Sans Serif', languages: ['Hindi', 'Marathi', 'Konkani'], sampleLyric: 'यीशु तेरा नाम सबसे ऊँचा है (Yeshu Tera Naam)', license: 'SIL OFL 1.1' },
  { family: 'Tiro Devanagari Hindi', category: 'Traditional', languages: ['Hindi', 'Marathi', 'Konkani'], sampleLyric: 'आराधना तेरी हो, महिमा तेरी हो', license: 'SIL OFL 1.1' },
  { family: 'Rozha One', category: 'Display', languages: ['Hindi', 'Marathi'], sampleLyric: 'प्रभु की स्तुति गाओ', license: 'SIL OFL 1.1' },
  { family: 'Noto Serif', category: 'Serif', languages: ['Greek', 'English', 'Latin'], sampleLyric: 'Κύριε ἐλέησον • Kyrie Eleison', license: 'SIL OFL 1.1' },
  { family: 'Frank Ruhl Libre', category: 'Traditional', languages: ['Hebrew'], sampleLyric: 'הַלְלוּ־יָהּ • Hallelujah', license: 'SIL OFL 1.1' },
  { family: 'Amiri', category: 'Calligraphy', languages: ['Arabic'], sampleLyric: 'المجد لله في الأعالي', license: 'SIL OFL 1.1' },
  { family: 'Cairo', category: 'Modern', languages: ['Arabic', 'English'], sampleLyric: 'سبحوا الرب جميع الأمم', license: 'SIL OFL 1.1' },
  { family: 'Noto Sans SC', category: 'Sans Serif', languages: ['Chinese'], sampleLyric: '奇异恩典，何等甘甜', license: 'SIL OFL 1.1' },
  { family: 'Noto Sans JP', category: 'Sans Serif', languages: ['Japanese'], sampleLyric: '主よ、御名をあがめます', license: 'SIL OFL 1.1' },
  { family: 'Noto Sans KR', category: 'Sans Serif', languages: ['Korean'], sampleLyric: '주님의 은혜가 내게 족하도다', license: 'SIL OFL 1.1' },
]

import { getBibleLocalKV, setBibleLocalKV } from '../services/localCache.ts'

export interface PersistedCustomFont {
  family: string
  dataUrl: string
  addedAt: string
}

const loadedFamilies = new Set<string>(['Inter', 'Playfair Display', 'Cormorant Garamond', 'JetBrains Mono', 'Plus Jakarta Sans'])
const registeredCustomFamilies = new Set<string>()

function customFontsStorageKey(userId?: string | null): string {
  return userId ? `lyricalchurch:${userId}:custom_fonts` : 'lyricalchurch:guest:custom_fonts'
}

export function listRegisteredCustomFonts(): string[] {
  return Array.from(registeredCustomFamilies)
}

export function ensureGoogleFontLoaded(family: string) {
  if (!family || loadedFamilies.has(family) || typeof document === 'undefined') return
  loadedFamilies.add(family)
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}:wght@300;400;500;600;700;800&display=swap`
  document.head.appendChild(link)
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export async function registerCustomFontFromDataUrl(familyName: string, dataUrl: string): Promise<string> {
  if (typeof FontFace !== 'undefined' && typeof document !== 'undefined' && !loadedFamilies.has(familyName)) {
    try {
      const res = await fetch(dataUrl)
      const buffer = await res.arrayBuffer()
      const face = new FontFace(familyName, buffer)
      const loaded = await face.load()
      document.fonts.add(loaded)
    } catch {
      // FontFace fails cleanly in headless/non-DOM tests
    }
  }
  loadedFamilies.add(familyName)
  registeredCustomFamilies.add(familyName)
  return familyName
}

export async function hydrateSavedCustomFonts(userId?: string | null): Promise<PersistedCustomFont[]> {
  const list = (await getBibleLocalKV<PersistedCustomFont[]>(customFontsStorageKey(userId))) ?? []
  for (const item of list) {
    if (item?.family && item?.dataUrl) {
      await registerCustomFontFromDataUrl(item.family, item.dataUrl)
    }
  }
  return list
}

export async function registerCustomFontFromFile(file: File, userId?: string | null): Promise<string> {
  const familyName = file.name.replace(/\.(ttf|otf|woff2)$/i, '').replace(/[^a-zA-Z0-9\s_-]/g, '').trim() || 'CustomWorshipFont'
  const buffer = await file.arrayBuffer()
  if (typeof FontFace !== 'undefined' && typeof document !== 'undefined') {
    const face = new FontFace(familyName, buffer)
    const loaded = await face.load()
    document.fonts.add(loaded)
  }
  loadedFamilies.add(familyName)
  registeredCustomFamilies.add(familyName)

  // Persist user's uploaded font across reloads up to 4 MB per font file
  if (buffer.byteLength <= 4 * 1024 * 1024) {
    const ext = file.name.toLowerCase().endsWith('.woff2')
      ? 'font/woff2'
      : file.name.toLowerCase().endsWith('.otf')
        ? 'font/otf'
        : 'font/ttf'
    const dataUrl = `data:${ext};base64,${arrayBufferToBase64(buffer)}`
    const key = customFontsStorageKey(userId)
    const prev = (await getBibleLocalKV<PersistedCustomFont[]>(key)) ?? []
    const next = [{ family: familyName, dataUrl, addedAt: new Date().toISOString() }, ...prev.filter((f) => f.family !== familyName)].slice(0, 12)
    await setBibleLocalKV(key, next)
  }

  return familyName
}
