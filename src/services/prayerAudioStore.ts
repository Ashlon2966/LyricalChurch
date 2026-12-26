import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import { getBibleLocalKV, setBibleLocalKV } from './localCache.ts'

export interface PublicPrayerAudioTrack {
  id: string
  prayer_key: string
  language: string
  title: string
  speaker_label: string
  mime_type: string
  duration_seconds: number
  audio_url: string
  updated_at: string
}

export interface AdminPrayerAudioRecord extends PublicPrayerAudioTrack {
  prayer_id?: string | null
  file_name: string
  file_size_bytes: number
  storage_bucket: string
  storage_path: string
  is_active: boolean
  uploaded_by?: string | null
  created_at?: string
}

export const PERMITTED_PRAYER_AUDIO_MIME_TYPES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/webm',
]

export const MAX_PRAYER_AUDIO_BYTES = 25 * 1024 * 1024 // 25 MB

const LOCAL_AUDIO_CACHE_KEY = 'prayers:audio_library_v1'
let audioRpcUnavailable = false

function isMissingAudioBackend(err: { code?: string; message?: string; status?: number } | null): boolean {
  if (!err) return false
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    err.code === 'PGRST202' ||
    err.status === 404 ||
    /does not exist|could not find the (table|function)/i.test(err.message || '')
  )
}

export function validatePrayerAudioFile(file: File): { ok: boolean; ext: string; error?: string } {
  if (!file) return { ok: false, ext: '', error: 'Please select an audio file.' }
  if (file.size <= 0) return { ok: false, ext: '', error: 'Audio file is empty.' }
  if (file.size > MAX_PRAYER_AUDIO_BYTES) {
    return { ok: false, ext: '', error: 'Audio recording exceeds the 25 MB maximum size limit.' }
  }
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(file.name || '')
  const ext = (extMatch?.[1] || '').toLowerCase()
  const extAllowed = ['mp3', 'wav', 'm4a', 'mp4', 'ogg', 'aac', 'webm'].includes(ext)
  const mimeAllowed = !file.type || PERMITTED_PRAYER_AUDIO_MIME_TYPES.includes(file.type.toLowerCase()) || file.type.startsWith('audio/')

  if (!extAllowed || !mimeAllowed) {
    return {
      ok: false,
      ext,
      error: 'Unsupported format. Please upload MP3, WAV, M4A, OGG, AAC, or WebM audio.',
    }
  }
  return { ok: true, ext: ext || 'mp3' }
}

export async function probeAudioDurationSeconds(srcUrl: string): Promise<number> {
  if (typeof document === 'undefined') return 0
  return new Promise((resolve) => {
    const audio = document.createElement('audio')
    audio.preload = 'metadata'
    const finish = (secs: number) => {
      audio.src = ''
      resolve(Number.isFinite(secs) && secs > 0 ? Math.round(secs) : 0)
    }
    const timer = window.setTimeout(() => finish(0), 4000)
    audio.onloadedmetadata = () => {
      window.clearTimeout(timer)
      finish(audio.duration)
    }
    audio.onerror = () => {
      window.clearTimeout(timer)
      finish(0)
    }
    audio.src = srcUrl
  })
}

export async function fetchPublicPrayerAudio(prayerKey?: string): Promise<PublicPrayerAudioTrack[]> {
  if (!audioRpcUnavailable && supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      const { data, error } = await supabase.rpc('get_public_prayer_audio', {
        p_prayer_key: prayerKey ?? null,
      })
      if (!error && Array.isArray(data)) {
        const list = data as PublicPrayerAudioTrack[]
        if (!prayerKey) {
          await setBibleLocalKV(LOCAL_AUDIO_CACHE_KEY, list)
        }
        return list
      }
      if (isMissingAudioBackend(error)) {
        audioRpcUnavailable = true
      }
    } catch {
      // Fallback below
    }
  }

  const local = (await getBibleLocalKV<AdminPrayerAudioRecord[]>(LOCAL_AUDIO_CACHE_KEY)) ?? []
  return local.filter(
    (item) => item.is_active !== false && (!prayerKey || item.prayer_key === prayerKey)
  )
}

export async function fetchAdminPrayerAudioLibrary(): Promise<{
  records: AdminPrayerAudioRecord[]
  backendReady: boolean
}> {
  const local = (await getBibleLocalKV<AdminPrayerAudioRecord[]>(LOCAL_AUDIO_CACHE_KEY)) ?? []
  if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { records: local, backendReady: false }
  }

  try {
    const { data, error } = await supabase
      .from('prayer_audio_recordings')
      .select('*')
      .order('updated_at', { ascending: false })
    if (!error && data) {
      audioRpcUnavailable = false
      const list = data as AdminPrayerAudioRecord[]
      await setBibleLocalKV(LOCAL_AUDIO_CACHE_KEY, list)
      return { records: list, backendReady: true }
    }
    if (isMissingAudioBackend(error)) {
      audioRpcUnavailable = true
      return { records: local, backendReady: false }
    }
  } catch {
    // Fallback
  }
  return { records: local, backendReady: false }
}

export async function uploadAndAssignPrayerAudio(params: {
  file: File
  prayerKey: string
  prayerId?: string | null
  title: string
  language: string
  speakerLabel: string
  durationSeconds: number
  actorId: string
  existingRecord?: AdminPrayerAudioRecord | null
}): Promise<{ record: AdminPrayerAudioRecord | null; error: string | null }> {
  const check = validatePrayerAudioFile(params.file)
  if (!check.ok) return { record: null, error: check.error || 'Invalid audio file.' }
  if (!params.prayerKey.trim()) return { record: null, error: 'Target prayer is required.' }
  if (!supabase) return { record: null, error: 'Supabase is not configured.' }

  const cleanLang = params.language.trim() || 'English'
  const langSlug = cleanLang.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'en'
  const objectPath = `recordings/${langSlug}-${crypto.randomUUID()}.${check.ext}`

  const { error: uploadErr } = await supabase.storage
    .from('prayer-audio')
    .upload(objectPath, params.file, {
      contentType: params.file.type || 'audio/mpeg',
      upsert: false,
      cacheControl: '3600',
    })

  if (uploadErr) {
    return {
      record: null,
      error: isMissingAudioBackend(uploadErr as { code?: string; message?: string; status?: number })
        ? 'The `prayer-audio` Storage bucket is not active yet. Execute Migration 025 in Supabase SQL Editor first.'
        : getSupabaseErrorMessage(uploadErr),
    }
  }

  const { data: pubUrl } = supabase.storage.from('prayer-audio').getPublicUrl(objectPath)
  const audioUrl = pubUrl.publicUrl

  // Remove old object if replacing existing recording for this prayer + language
  if (params.existingRecord?.storage_path && params.existingRecord.storage_path !== objectPath) {
    await supabase.storage
      .from(params.existingRecord.storage_bucket || 'prayer-audio')
      .remove([params.existingRecord.storage_path])
      .catch(() => null)
  }

  const isUuidPrayer = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    params.prayerId || params.prayerKey
  )

  const upsertPayload = {
    prayer_key: params.prayerKey.trim(),
    prayer_id: isUuidPrayer ? (params.prayerId || params.prayerKey) : null,
    language: cleanLang,
    title: params.title.trim(),
    speaker_label: params.speakerLabel.trim(),
    file_name: params.file.name,
    mime_type: params.file.type || 'audio/mpeg',
    file_size_bytes: params.file.size,
    duration_seconds: Math.max(0, Math.round(params.durationSeconds || 0)),
    storage_bucket: 'prayer-audio',
    storage_path: objectPath,
    audio_url: audioUrl,
    is_active: true,
    uploaded_by: params.actorId || null,
  }

  const { data, error } = await supabase
    .from('prayer_audio_recordings')
    .upsert(upsertPayload, { onConflict: 'prayer_key,language' })
    .select()
    .single()

  if (error) {
    return { record: null, error: getSupabaseErrorMessage(error) }
  }

  const saved = data as AdminPrayerAudioRecord
  const prev = (await getBibleLocalKV<AdminPrayerAudioRecord[]>(LOCAL_AUDIO_CACHE_KEY)) ?? []
  await setBibleLocalKV(LOCAL_AUDIO_CACHE_KEY, [
    saved,
    ...prev.filter((r) => !(r.prayer_key === saved.prayer_key && r.language === saved.language)),
  ])
  return { record: saved, error: null }
}

export async function removePrayerAudioRecording(
  record: AdminPrayerAudioRecord
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase not configured.' }
  if (record.storage_path) {
    await supabase.storage
      .from(record.storage_bucket || 'prayer-audio')
      .remove([record.storage_path])
      .catch(() => null)
  }

  const { error } = await supabase
    .from('prayer_audio_recordings')
    .delete()
    .eq('id', record.id)

  if (error) return { error: getSupabaseErrorMessage(error) }

  const prev = (await getBibleLocalKV<AdminPrayerAudioRecord[]>(LOCAL_AUDIO_CACHE_KEY)) ?? []
  await setBibleLocalKV(
    LOCAL_AUDIO_CACHE_KEY,
    prev.filter((r) => r.id !== record.id)
  )
  return { error: null }
}
