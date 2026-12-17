import { SEED_CHORDS_BY_SLUG, SEED_LYRICS_BY_SLUG, SEED_SONGS, SEED_TEMPLATES } from '../data/seedSongs.ts'
import { optimizeImageForUpload } from '../lib/imageOptimizer.ts'
import { parseLyricsToBlocks } from '../lib/lyricSplitter.ts'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import { slugify } from '../lib/utils.ts'
import type { Collection, LyricSection, Song, Template } from '../types/database.ts'
import { getBibleLocalKV, setBibleLocalKV } from './localCache.ts'

function userScopedKey(userId: string | null | undefined, name: string) {
  return userId ? `lyricalchurch:${userId}:${name}` : null
}

export interface NewSongPayload {
  title: string
  artist_name: string
  worship_band?: string
  original_key: string
  tempo_bpm: number | null
  time_signature?: string
  language: string
  category_name: string
  bible_references: string
  description?: string
  youtube_url?: string
  cover_url?: string
  cover_attribution?: string
  lyricsText?: string
  chordProText?: string
  credits?: string
  copyright_info?: string
}

export type SongSortMode = 'popularity' | 'recent' | 'updated' | 'title_asc' | 'title_desc'

export interface SongQueryClient {
  from: (table: string) => {
    select: (columns: string) => {
      order: (
        col: string,
        opts?: { ascending?: boolean }
      ) => {
        range: (from: number, to: number) => Promise<{ data: unknown[] | null; error: unknown }>
      }
      eq: (col: string, val: unknown) => {
        maybeSingle: () => Promise<{ data: unknown | null; error: unknown }>
        order?: (col: string, opts?: { ascending?: boolean }) => Promise<{ data: unknown[] | null; error: unknown }>
        limit?: (n: number) => { maybeSingle: () => Promise<{ data: unknown | null; error: unknown }> }
      }
    }
  }
}

export function sortSongsList(songs: Song[], sort: SongSortMode): Song[] {
  const list = [...songs]
  if (sort === 'recent') {
    return list.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
  }
  if (sort === 'updated') {
    return list.sort((a, b) => (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || ''))
  }
  if (sort === 'title_asc') {
    return list.sort((a, b) => a.title.localeCompare(b.title))
  }
  if (sort === 'title_desc') {
    return list.sort((a, b) => b.title.localeCompare(a.title))
  }
  return list.sort((a, b) => b.popularity_score - a.popularity_score)
}

export async function listSongsUnified(
  userId?: string | null,
  options: { pageSize?: number; maxRows?: number; client?: SongQueryClient | null } = {}
): Promise<Song[]> {
  const localKey = userScopedKey(userId, 'local_songs')
  const localAdded = localKey ? ((await getBibleLocalKV<Song[]>(localKey)) ?? []) : []
  const cloudSongs: Song[] = []
  const client = options.client !== undefined ? options.client : (supabase as unknown as SongQueryClient | null)

  if (client) {
    const pageSize = Math.max(25, options.pageSize ?? 200)
    const maxRows = Math.max(pageSize, options.maxRows ?? 1000)
    try {
      let from = 0
      while (from < maxRows) {
        const to = Math.min(from + pageSize - 1, maxRows - 1)
        const { data, error } = await client
          .from('songs')
          .select('*')
          .order('popularity_score', { ascending: false })
          .range(from, to)
        if (error || !data || data.length === 0) break
        cloudSongs.push(...(data as Song[]))
        if (data.length < pageSize) break
        from += pageSize
      }
    } catch {
      // Fallback cleanly to public seed + user-scoped local songs
    }
  }

  const bySlug = new Map<string, Song>()
  for (const s of SEED_SONGS) bySlug.set(s.slug, s)
  for (const s of cloudSongs) bySlug.set(s.slug || s.id, s)
  for (const s of localAdded) bySlug.set(s.slug || s.id, s)

  return sortSongsList(Array.from(bySlug.values()), 'popularity')
}

export async function getSongDetailUnified(
  idOrSlug: string,
  userId?: string | null,
  options: { client?: SongQueryClient | null } = {}
): Promise<{
  song: Song | null
  sections: LyricSection[]
  chordPro: string
  chordKey: string
}> {
  const localKey = userScopedKey(userId, 'local_songs')
  const localAdded = localKey ? ((await getBibleLocalKV<Song[]>(localKey)) ?? []) : []
  const localMatch = localAdded.find((s) => s.id === idOrSlug || s.slug === idOrSlug) ?? null
  const seedMatch = SEED_SONGS.find((s) => s.id === idOrSlug || s.slug === idOrSlug) ?? null
  const client = options.client !== undefined ? options.client : (supabase as unknown as SongQueryClient | null)

  let cloudMatch: Song | null = null
  if (client) {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(idOrSlug)
      const { data, error } = await client
        .from('songs')
        .select('*')
        .eq(isUuid ? 'id' : 'slug', idOrSlug)
        .maybeSingle()
      if (!error && data) {
        cloudMatch = data as Song
      }
    } catch {
      // Fallback to seed/local match without recursing
    }
  }

  const song = localMatch ?? cloudMatch ?? seedMatch ?? null
  if (!song) return { song: null, sections: [], chordPro: '', chordKey: 'C' }

  const lyrKey = userScopedKey(userId, 'local_lyrics')
  const chKey = userScopedKey(userId, 'local_chords')
  const localLyricsMap = lyrKey ? ((await getBibleLocalKV<Record<string, LyricSection[]>>(lyrKey)) ?? {}) : {}
  const localChordsMap = chKey
    ? ((await getBibleLocalKV<Record<string, { key: string; chordPro: string }>>(chKey)) ?? {})
    : {}

  let sections = localLyricsMap[song.id] ?? localLyricsMap[song.slug] ?? []
  let chordPro = localChordsMap[song.id]?.chordPro ?? localChordsMap[song.slug]?.chordPro ?? ''
  let chordKey = localChordsMap[song.id]?.key ?? localChordsMap[song.slug]?.key ?? song.original_key ?? 'C'

  if (client && supabase && options.client === undefined) {
    try {
      if (sections.length === 0) {
        const { data: secData } = await supabase
          .from('lyric_sections')
          .select('*')
          .eq('song_id', song.id)
          .order('sort_order', { ascending: true })
        if (secData && secData.length > 0) sections = secData as LyricSection[]
      }
      if (!chordPro) {
        const { data: chData } = await supabase
          .from('chords')
          .select('*')
          .eq('song_id', song.id)
          .limit(1)
          .maybeSingle()
        if (chData) {
          chordPro = (chData.chord_pro_text as string) || ''
          chordKey = (chData.musical_key as string) || song.original_key || 'C'
        }
      }
    } catch {
      // Fallback to seed lyrics/chords
    }
  }

  if (sections.length === 0 && SEED_LYRICS_BY_SLUG[song.slug]) {
    sections = SEED_LYRICS_BY_SLUG[song.slug]
  }
  if (!chordPro && SEED_CHORDS_BY_SLUG[song.slug]) {
    chordPro = SEED_CHORDS_BY_SLUG[song.slug].chordPro
    chordKey = SEED_CHORDS_BY_SLUG[song.slug].key
  }

  return { song, sections, chordPro, chordKey }
}

export async function createSongUnified(
  payload: NewSongPayload,
  userId?: string | null
): Promise<Song> {
  if (!userId) throw new Error('Authentication required to create songs.')
  const now = new Date().toISOString()
  const id = crypto.randomUUID()
  const slug = `${slugify(payload.title)}-${Date.now().toString(36)}`
  const hasLyrics = Boolean(payload.lyricsText?.trim())
  const hasChords = Boolean(payload.chordProText?.trim())

  const newSong: Song = {
    id,
    title: payload.title.trim(),
    slug,
    artist_id: null,
    artist_name: payload.artist_name.trim() || 'Church Worship Team',
    worship_band: payload.worship_band?.trim() || payload.artist_name.trim() || 'Church Worship Team',
    original_key: payload.original_key || 'C',
    tempo_bpm: payload.tempo_bpm,
    time_signature: payload.time_signature || '4/4',
    language: payload.language || 'English',
    category_id: null,
    category_name: payload.category_name || 'Contemporary Worship',
    mood_tags: [],
    occasion_tags: ['Sunday Worship'],
    bible_references: payload.bible_references.trim(),
    description: payload.description?.trim() || '',
    cover_url: payload.cover_url?.trim() || '',
    cover_attribution: payload.cover_attribution?.trim() || '',
    youtube_url: payload.youtube_url?.trim() || '',
    youtube_videos: payload.youtube_url?.trim() ? [{ label: 'Original', url: payload.youtube_url.trim() }] : [],
    credits: payload.credits?.trim() || '',
    copyright_info: payload.copyright_info?.trim() || 'User-contributed church song',
    license_type: 'User Contributed / CCLI',
    is_public_domain: false,
    has_lyrics: hasLyrics,
    has_chords: hasChords,
    has_presentation: false,
    is_featured: false,
    is_public: true,
    popularity_score: 75,
    workspace_id: null,
    created_by: userId,
    created_at: now,
    updated_at: now,
  }

  const isOnline = typeof navigator === 'undefined' || navigator.onLine
  if (supabase && isOnline) {
    const { data: inserted, error: insertErr } = await supabase
      .from('songs')
      .insert({
        id: newSong.id,
        title: newSong.title,
        slug: newSong.slug,
        artist_name: newSong.artist_name,
        worship_band: newSong.worship_band,
        original_key: newSong.original_key,
        tempo_bpm: newSong.tempo_bpm,
        time_signature: newSong.time_signature,
        language: newSong.language,
        category_name: newSong.category_name,
        bible_references: newSong.bible_references,
        description: newSong.description,
        cover_url: newSong.cover_url,
        cover_attribution: newSong.cover_attribution,
        youtube_url: newSong.youtube_url,
        youtube_videos: newSong.youtube_videos,
        has_lyrics: hasLyrics,
        has_chords: hasChords,
        is_public: true,
        created_by: userId,
      })
      .select()
      .single()

    if (insertErr) {
      throw new Error(getSupabaseErrorMessage(insertErr, 'Could not create song in Supabase.'))
    }

    if (inserted && hasLyrics && payload.lyricsText) {
      const blocks = parseLyricsToBlocks(payload.lyricsText)
      const { data: lyr, error: lyrErr } = await supabase
        .from('lyrics')
        .insert({ song_id: newSong.id, language: newSong.language, created_by: userId, updated_by: userId })
        .select('id')
        .single()
      if (lyrErr) {
        throw new Error(getSupabaseErrorMessage(lyrErr, 'Song saved, but could not save lyrics metadata.'))
      }
      if (lyr?.id && blocks.length > 0) {
        const { error: secErr } = await supabase.from('lyric_sections').insert(
          blocks.map((b, idx) => ({
            lyrics_id: lyr.id,
            song_id: newSong.id,
            section_type: b.label.toLowerCase().includes('chorus') ? 'chorus' : 'verse',
            section_label: b.label,
            sort_order: idx + 1,
            content: b.lines.join('\n'),
          }))
        )
        if (secErr) {
          throw new Error(getSupabaseErrorMessage(secErr, 'Song saved, but could not save lyric sections.'))
        }
      }
    }

    if (inserted && hasChords && payload.chordProText) {
      const { error: chErr } = await supabase.from('chords').insert({
        song_id: newSong.id,
        musical_key: newSong.original_key,
        chord_pro_text: payload.chordProText,
        created_by: userId,
      })
      if (chErr) {
        throw new Error(getSupabaseErrorMessage(chErr, 'Song saved, but could not save chord sheet.'))
      }
    }
  }

  const localKey = userScopedKey(userId, 'local_songs')!
  const existingLocal = (await getBibleLocalKV<Song[]>(localKey)) ?? []
  await setBibleLocalKV(localKey, [newSong, ...existingLocal])

  if (hasLyrics && payload.lyricsText) {
    const blocks = parseLyricsToBlocks(payload.lyricsText)
    const sections: LyricSection[] = blocks.map((b, idx) => ({
      id: crypto.randomUUID(),
      lyrics_id: id,
      song_id: id,
      section_type: b.label.toLowerCase().includes('chorus')
        ? 'chorus'
        : b.label.toLowerCase().includes('bridge')
          ? 'bridge'
          : 'verse',
      section_label: b.label,
      sort_order: idx + 1,
      content: b.lines.join('\n'),
      created_at: now,
      updated_at: now,
    }))
    const lyrKey = userScopedKey(userId, 'local_lyrics')!
    const localLyricsMap = (await getBibleLocalKV<Record<string, LyricSection[]>>(lyrKey)) ?? {}
    localLyricsMap[id] = sections
    await setBibleLocalKV(lyrKey, localLyricsMap)
  }

  if (hasChords && payload.chordProText) {
    const chKey = userScopedKey(userId, 'local_chords')!
    const localChordsMap = (await getBibleLocalKV<Record<string, { key: string; chordPro: string }>>(chKey)) ?? {}
    localChordsMap[id] = { key: newSong.original_key, chordPro: payload.chordProText }
    await setBibleLocalKV(chKey, localChordsMap)
  }

  return newSong
}

export async function saveLocalSongSections(songId: string, sections: LyricSection[], userId?: string | null) {
  if (!userId) return
  const lyrKey = userScopedKey(userId, 'local_lyrics')!
  const localLyricsMap = (await getBibleLocalKV<Record<string, LyricSection[]>>(lyrKey)) ?? {}
  localLyricsMap[songId] = sections
  await setBibleLocalKV(lyrKey, localLyricsMap)

  const localKey = userScopedKey(userId, 'local_songs')!
  const existingLocal = (await getBibleLocalKV<Song[]>(localKey)) ?? []
  const idx = existingLocal.findIndex((s) => s.id === songId)
  if (idx >= 0) {
    existingLocal[idx] = { ...existingLocal[idx], has_lyrics: sections.length > 0, updated_at: new Date().toISOString() }
    await setBibleLocalKV(localKey, existingLocal)
  }
}

export async function saveLocalSongChords(songId: string, key: string, chordPro: string, userId?: string | null) {
  if (!userId) return
  const chKey = userScopedKey(userId, 'local_chords')!
  const localChordsMap = (await getBibleLocalKV<Record<string, { key: string; chordPro: string }>>(chKey)) ?? {}
  localChordsMap[songId] = { key, chordPro }
  await setBibleLocalKV(chKey, localChordsMap)

  const localKey = userScopedKey(userId, 'local_songs')!
  const existingLocal = (await getBibleLocalKV<Song[]>(localKey)) ?? []
  const idx = existingLocal.findIndex((s) => s.id === songId)
  if (idx >= 0) {
    existingLocal[idx] = {
      ...existingLocal[idx],
      original_key: key,
      has_chords: Boolean(chordPro.trim()),
      updated_at: new Date().toISOString(),
    }
    await setBibleLocalKV(localKey, existingLocal)
  }
}

export async function updateSongDetailsUnified(
  song: Song,
  patch: Partial<Song>,
  userId?: string | null
): Promise<Song> {
  if (!userId) throw new Error('Authentication required to edit songs.')
  const isOnline = typeof navigator === 'undefined' || navigator.onLine
  const isUuid = /^[0-9a-f-]{36}$/i.test(song.id)

  if (supabase && isOnline && isUuid) {
    const { error: updErr } = await supabase.from('songs').update(patch).eq('id', song.id)
    if (updErr) {
      throw new Error(getSupabaseErrorMessage(updErr, 'You do not have permission to update this song.'))
    }
  }

  const updated: Song = { ...song, ...patch, updated_at: new Date().toISOString() }
  const localKey = userScopedKey(userId, 'local_songs')!
  const existingLocal = (await getBibleLocalKV<Song[]>(localKey)) ?? []
  const idx = existingLocal.findIndex((s) => s.id === song.id || s.slug === song.slug)
  if (idx >= 0) existingLocal[idx] = updated
  else existingLocal.unshift(updated)
  await setBibleLocalKV(localKey, existingLocal)
  return updated
}

export async function getFavouriteSongIds(userId?: string | null): Promise<Set<string>> {
  const favKey = userScopedKey(userId, 'local_favs')
  const local = favKey ? new Set((await getBibleLocalKV<string[]>(favKey)) ?? []) : new Set<string>()
  if (supabase && userId) {
    try {
      const { data } = await supabase.from('song_favourites').select('song_id').eq('user_id', userId)
      if (data) data.forEach((r) => local.add(r.song_id as string))
    } catch {
      // ignore
    }
  }
  return local
}

export async function toggleFavouriteSongUnified(songId: string, userId?: string | null): Promise<boolean> {
  if (!userId) return false
  const favs = await getFavouriteSongIds(userId)
  const willAdd = !favs.has(songId)
  if (willAdd) favs.add(songId)
  else favs.delete(songId)
  await setBibleLocalKV(userScopedKey(userId, 'local_favs')!, Array.from(favs))

  if (supabase) {
    try {
      if (willAdd) await supabase.from('song_favourites').insert({ user_id: userId, song_id: songId })
      else await supabase.from('song_favourites').delete().eq('user_id', userId).eq('song_id', songId)
    } catch {
      // ignore
    }
  }
  return willAdd
}

export async function listTemplatesUnified(): Promise<Template[]> {
  let cloud: Template[] = []
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('templates')
        .select('*')
        .eq('is_public', true)
        .order('use_count', { ascending: false })
      if (!error && data) cloud = data as Template[]
    } catch {
      // fallback
    }
  }
  if (cloud.length === 0) return SEED_TEMPLATES
  const byId = new Map<string, Template>()
  for (const t of cloud) byId.set(t.id, t)
  for (const seed of SEED_TEMPLATES) {
    if (!byId.has(seed.id)) byId.set(seed.id, seed)
  }
  return Array.from(byId.values())
}

export async function listCollectionsUnified(userId?: string | null): Promise<Collection[]> {
  if (!userId) return []
  const colKey = userScopedKey(userId, 'local_collections')!
  const local = (await getBibleLocalKV<Collection[]>(colKey)) ?? []
  if (supabase) {
    try {
      const { data } = await supabase.from('collections').select('*').order('created_at', { ascending: false })
      if (data && data.length > 0) return data as Collection[]
    } catch {
      // ignore
    }
  }
  return local
}

export async function createLocalOrCloudCollection(
  title: string,
  occasion: string,
  userId?: string | null
): Promise<Collection> {
  if (!userId) throw new Error('Authentication required to create collections.')
  const col: Collection = {
    id: crypto.randomUUID(),
    title: title.trim(),
    description: '',
    occasion,
    workspace_id: null,
    ministry_id: null,
    folder_id: null,
    event_date: null,
    cover_url: '',
    is_public: false,
    created_by: userId,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  const colKey = userScopedKey(userId, 'local_collections')!
  const existing = (await getBibleLocalKV<Collection[]>(colKey)) ?? []
  await setBibleLocalKV(colKey, [col, ...existing])
  if (supabase) {
    try {
      await supabase.from('collections').insert({ id: col.id, title: col.title, occasion, created_by: userId })
    } catch {
      // ignore
    }
  }
  return col
}

export const ALLOWED_COVER_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])
export const MAX_COVER_BYTES = 5 * 1024 * 1024

export function validateSongCoverFile(file: { type: string; size: number }): string | null {
  if (!ALLOWED_COVER_MIME_TYPES.has(file.type)) {
    return 'Cover artwork must be a PNG, JPG, WEBP, or GIF image.'
  }
  if (file.size <= 0 || file.size > MAX_COVER_BYTES) {
    return 'Cover artwork must be smaller than 5 MB.'
  }
  return null
}

export async function uploadSongCoverImage(
  song: Song,
  file: File,
  userId: string,
  attribution = ''
): Promise<Song> {
  const invalidReason = validateSongCoverFile(file)
  if (invalidReason) throw new Error(invalidReason)
  if (!supabase) throw new Error('Supabase Storage is not configured.')

  const optimized = await optimizeImageForUpload(file, 1280, 0.85)
  const isPng = optimized.blob.type === 'image/png'
  const ext = isPng ? 'png' : 'webp'
  const storagePath = `${userId}/${song.id}/cover-${Date.now()}.${ext}`

  const { error: uploadErr } = await supabase.storage
    .from('song-covers')
    .upload(storagePath, optimized.blob, {
      upsert: true,
      contentType: optimized.blob.type || 'image/webp',
    })
  if (uploadErr) {
    throw new Error(getSupabaseErrorMessage(uploadErr, 'Failed to upload cover artwork.'))
  }
  void supabase.rpc('record_storage_audit_event', {
    p_bucket_id: 'song-covers',
    p_object_path: storagePath,
    p_operation: 'upload',
  }).then(() => {}, () => {})

  const { data: pub } = supabase.storage.from('song-covers').getPublicUrl(storagePath)
  const cleanUrl = pub.publicUrl
  return await updateSongDetailsUnified(
    song,
    {
      cover_url: cleanUrl,
      cover_attribution: attribution.trim(),
    },
    userId
  )
}

export async function removeSongCoverImage(song: Song, userId: string): Promise<Song> {
  if (supabase && song.cover_url.includes('/song-covers/')) {
    const marker = '/song-covers/'
    const idx = song.cover_url.indexOf(marker)
    if (idx !== -1) {
      const objectPath = decodeURIComponent(song.cover_url.slice(idx + marker.length).split('?')[0])
      await supabase.storage.from('song-covers').remove([objectPath]).catch(() => {})
      void supabase.rpc('record_storage_audit_event', {
        p_bucket_id: 'song-covers',
        p_object_path: objectPath,
        p_operation: 'delete',
      }).then(() => {}, () => {})
    }
  }
  return await updateSongDetailsUnified(
    song,
    {
      cover_url: '',
      cover_attribution: '',
    },
    userId
  )
}
