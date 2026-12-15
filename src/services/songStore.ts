import { SEED_CHORDS_BY_SLUG, SEED_LYRICS_BY_SLUG, SEED_SONGS, SEED_TEMPLATES } from '../data/seedSongs.ts'
import { parseLyricsToBlocks } from '../lib/lyricSplitter.ts'
import { supabase } from '../lib/supabase.ts'
import { slugify } from '../lib/utils.ts'
import type { Collection, LyricSection, Song, Template } from '../types/database.ts'
import { getBibleLocalKV, setBibleLocalKV } from './localCache.ts'

const LOCAL_SONGS_KEY = 'lyricalchurch:local_songs'
const LOCAL_LYRICS_KEY = 'lyricalchurch:local_lyrics'
const LOCAL_CHORDS_KEY = 'lyricalchurch:local_chords'
const LOCAL_FAVS_KEY = 'lyricalchurch:local_favs'
const LOCAL_COLLECTIONS_KEY = 'lyricalchurch:local_collections'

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
  lyricsText?: string
  chordProText?: string
  credits?: string
  copyright_info?: string
}

export async function listSongsUnified(): Promise<Song[]> {
  const localAdded = (await getBibleLocalKV<Song[]>(LOCAL_SONGS_KEY)) ?? []
  let cloudSongs: Song[] = []

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('songs')
        .select('*')
        .order('popularity_score', { ascending: false })
        .limit(120)
      if (!error && data) cloudSongs = data as Song[]
    } catch {
      // Fallback cleanly to local + seed songs when tables are not migrated yet
    }
  }

  const bySlug = new Map<string, Song>()
  for (const s of SEED_SONGS) bySlug.set(s.slug, s)
  for (const s of cloudSongs) bySlug.set(s.slug || s.id, s)
  for (const s of localAdded) bySlug.set(s.slug || s.id, s)

  return Array.from(bySlug.values()).sort((a, b) => b.popularity_score - a.popularity_score)
}

export async function getSongDetailUnified(idOrSlug: string): Promise<{
  song: Song | null
  sections: LyricSection[]
  chordPro: string
  chordKey: string
}> {
  const all = await listSongsUnified()
  const song = all.find((s) => s.id === idOrSlug || s.slug === idOrSlug) ?? null

  if (!song && supabase) {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(idOrSlug)
      const { data } = await supabase.from('songs').select('*').eq(isUuid ? 'id' : 'slug', idOrSlug).maybeSingle()
      if (data) {
        return getSongDetailUnified((data as Song).slug)
      }
    } catch {
      // ignore
    }
  }

  if (!song) return { song: null, sections: [], chordPro: '', chordKey: 'C' }

  // 1. Try local overrides first, then Supabase, then verified public-domain seed
  const localLyricsMap = (await getBibleLocalKV<Record<string, LyricSection[]>>(LOCAL_LYRICS_KEY)) ?? {}
  const localChordsMap = (await getBibleLocalKV<Record<string, { key: string; chordPro: string }>>(LOCAL_CHORDS_KEY)) ?? {}

  let sections = localLyricsMap[song.id] ?? localLyricsMap[song.slug] ?? []
  let chordPro = localChordsMap[song.id]?.chordPro ?? localChordsMap[song.slug]?.chordPro ?? ''
  let chordKey = localChordsMap[song.id]?.key ?? localChordsMap[song.slug]?.key ?? song.original_key ?? 'C'

  if (supabase) {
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
    cover_url: '',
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
    created_by: userId ?? null,
    created_at: now,
    updated_at: now,
  }

  // Save locally first so it works offline & even before Supabase migrations run
  const existingLocal = (await getBibleLocalKV<Song[]>(LOCAL_SONGS_KEY)) ?? []
  await setBibleLocalKV(LOCAL_SONGS_KEY, [newSong, ...existingLocal])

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
    const localLyricsMap = (await getBibleLocalKV<Record<string, LyricSection[]>>(LOCAL_LYRICS_KEY)) ?? {}
    localLyricsMap[id] = sections
    await setBibleLocalKV(LOCAL_LYRICS_KEY, localLyricsMap)
  }

  if (hasChords && payload.chordProText) {
    const localChordsMap = (await getBibleLocalKV<Record<string, { key: string; chordPro: string }>>(LOCAL_CHORDS_KEY)) ?? {}
    localChordsMap[id] = { key: newSong.original_key, chordPro: payload.chordProText }
    await setBibleLocalKV(LOCAL_CHORDS_KEY, localChordsMap)
  }

  // Sync to Supabase if signed in & tables are available
  if (supabase && userId) {
    try {
      const { data: inserted } = await supabase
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
          youtube_url: newSong.youtube_url,
          youtube_videos: newSong.youtube_videos,
          has_lyrics: hasLyrics,
          has_chords: hasChords,
          is_public: true,
          created_by: userId,
        })
        .select()
        .single()

      if (inserted && hasLyrics && payload.lyricsText) {
        const blocks = parseLyricsToBlocks(payload.lyricsText)
        const { data: lyr } = await supabase
          .from('lyrics')
          .insert({ song_id: newSong.id, language: newSong.language, created_by: userId, updated_by: userId })
          .select('id')
          .single()
        if (lyr?.id && blocks.length > 0) {
          await supabase.from('lyric_sections').insert(
            blocks.map((b, idx) => ({
              lyrics_id: lyr.id,
              song_id: newSong.id,
              section_type: b.label.toLowerCase().includes('chorus') ? 'chorus' : 'verse',
              section_label: b.label,
              sort_order: idx + 1,
              content: b.lines.join('\n'),
            }))
          )
        }
      }

      if (inserted && hasChords && payload.chordProText) {
        await supabase.from('chords').insert({
          song_id: newSong.id,
          musical_key: newSong.original_key,
          chord_pro_text: payload.chordProText,
          created_by: userId,
        })
      }
    } catch {
      // Local copy safely preserved
    }
  }

  return newSong
}

export async function saveLocalSongSections(songId: string, sections: LyricSection[]) {
  const localLyricsMap = (await getBibleLocalKV<Record<string, LyricSection[]>>(LOCAL_LYRICS_KEY)) ?? {}
  localLyricsMap[songId] = sections
  await setBibleLocalKV(LOCAL_LYRICS_KEY, localLyricsMap)

  const existingLocal = (await getBibleLocalKV<Song[]>(LOCAL_SONGS_KEY)) ?? []
  const idx = existingLocal.findIndex((s) => s.id === songId)
  if (idx >= 0) {
    existingLocal[idx] = { ...existingLocal[idx], has_lyrics: sections.length > 0, updated_at: new Date().toISOString() }
    await setBibleLocalKV(LOCAL_SONGS_KEY, existingLocal)
  }
}

export async function saveLocalSongChords(songId: string, key: string, chordPro: string) {
  const localChordsMap = (await getBibleLocalKV<Record<string, { key: string; chordPro: string }>>(LOCAL_CHORDS_KEY)) ?? {}
  localChordsMap[songId] = { key, chordPro }
  await setBibleLocalKV(LOCAL_CHORDS_KEY, localChordsMap)

  const existingLocal = (await getBibleLocalKV<Song[]>(LOCAL_SONGS_KEY)) ?? []
  const idx = existingLocal.findIndex((s) => s.id === songId)
  if (idx >= 0) {
    existingLocal[idx] = { ...existingLocal[idx], original_key: key, has_chords: Boolean(chordPro.trim()), updated_at: new Date().toISOString() }
    await setBibleLocalKV(LOCAL_SONGS_KEY, existingLocal)
  }
}

export async function updateSongDetailsUnified(song: Song, patch: Partial<Song>): Promise<Song> {
  const updated: Song = { ...song, ...patch, updated_at: new Date().toISOString() }
  const existingLocal = (await getBibleLocalKV<Song[]>(LOCAL_SONGS_KEY)) ?? []
  const idx = existingLocal.findIndex((s) => s.id === song.id || s.slug === song.slug)
  if (idx >= 0) existingLocal[idx] = updated
  else existingLocal.unshift(updated)
  await setBibleLocalKV(LOCAL_SONGS_KEY, existingLocal)

  if (supabase) {
    try {
      await supabase.from('songs').update(patch).eq('id', song.id)
    } catch {
      // Local preserved
    }
  }
  return updated
}

export async function getFavouriteSongIds(userId?: string | null): Promise<Set<string>> {
  const local = new Set((await getBibleLocalKV<string[]>(LOCAL_FAVS_KEY)) ?? [])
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
  const favs = await getFavouriteSongIds(userId)
  const willAdd = !favs.has(songId)
  if (willAdd) favs.add(songId)
  else favs.delete(songId)
  await setBibleLocalKV(LOCAL_FAVS_KEY, Array.from(favs))

  if (supabase && userId) {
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
  return cloud.length > 0 ? cloud : SEED_TEMPLATES
}

export async function listCollectionsUnified(userId?: string | null): Promise<Collection[]> {
  const local = (await getBibleLocalKV<Collection[]>(LOCAL_COLLECTIONS_KEY)) ?? []
  if (supabase && userId) {
    try {
      const { data } = await supabase.from('collections').select('*').order('created_at', { ascending: false })
      if (data && data.length > 0) return data as Collection[]
    } catch {
      // ignore
    }
  }
  return local
}

export async function createLocalOrCloudCollection(title: string, occasion: string, userId?: string | null): Promise<Collection> {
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
    created_by: userId || 'local',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  const existing = (await getBibleLocalKV<Collection[]>(LOCAL_COLLECTIONS_KEY)) ?? []
  await setBibleLocalKV(LOCAL_COLLECTIONS_KEY, [col, ...existing])
  if (supabase && userId) {
    try {
      await supabase.from('collections').insert({ id: col.id, title: col.title, occasion, created_by: userId })
    } catch {
      // ignore
    }
  }
  return col
}
