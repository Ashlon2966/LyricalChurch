import { SEED_CHORDS_BY_SLUG, SEED_LYRICS_BY_SLUG, SEED_SONGS, SEED_TEMPLATES } from '../data/seedSongs.ts'
import { optimizeImageForUpload } from '../lib/imageOptimizer.ts'
import { parseLyricsToBlocks } from '../lib/lyricSplitter.ts'
import { decodeArrangementNotes } from '../lib/songArrangement.ts'
import {
  buildCanonicalSongCatalog,
  isDuplicateMusicalVersion,
  isSameCanonicalComposition,
  type CanonicalSongEntry,
  type SongMusicalVersion,
} from '../lib/songCanonical.ts'
import { encodeSongVariantTags, parseSongVariantMeta } from '../lib/songVariants.ts'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import { slugify } from '../lib/utils.ts'
import type {
  Collection,
  LyricSection,
  ModerationStatus,
  Song,
  SongVersionRecord,
  Template,
} from '../types/database.ts'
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
  is_public?: boolean
  moderation_status?: ModerationStatus
  workspace_id?: string | null
  occasion_tags?: string[]
  mood_tags?: string[]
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

function inferDbSectionType(label: string): LyricSection['section_type'] {
  const lower = label.trim().toLowerCase()
  if (lower.includes('pre-chorus') || lower.includes('pre chorus')) return 'pre_chorus'
  if (lower.includes('chorus')) return 'chorus'
  if (lower.includes('bridge')) return 'bridge'
  if (lower.includes('intro')) return 'intro'
  if (lower.includes('outro')) return 'outro'
  if (lower.includes('ending')) return 'ending'
  if (lower.includes('tag')) return 'tag'
  if (lower.includes('instrumental') || lower.includes('interlude') || lower.includes('solo')) return 'interlude'
  return 'verse'
}

export function isRuntimeOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

const SUPPRESSED_SEED_SONGS_KEY = 'suppressed_seed_songs_v1'
export const DELETED_SONGS_TOMBSTONES_KEY = 'deleted_songs_tombstones_v1'
export const DELETED_VERSIONS_TOMBSTONES_KEY = 'deleted_versions_tombstones_v1'
export const SEED_CATALOG_SYNCED_FLAG = 'lc_seed_catalog_synced_v1'

export async function fetchSuppressedVersionKeys(): Promise<string[]> {
  const arr = (await getBibleLocalKV<string[]>(DELETED_VERSIONS_TOMBSTONES_KEY)) ?? []
  return Array.from(new Set(arr.map((v) => String(v).trim().toLowerCase()).filter(Boolean)))
}

export async function fetchSuppressedSeedSongKeys(): Promise<string[]> {
  const local = (await getBibleLocalKV<string[]>(SUPPRESSED_SEED_SONGS_KEY)) ?? []
  const tombstones = (await getBibleLocalKV<string[]>(DELETED_SONGS_TOMBSTONES_KEY)) ?? []
  const merged = new Set([...local, ...tombstones].map((s) => s.trim().toLowerCase()).filter(Boolean))

  if (supabase && isRuntimeOnline()) {
    try {
      const { data: sessionRes } = await supabase.auth.getSession()
      if (sessionRes.session) {
        const { data, error } = await supabase
          .from('platform_settings')
          .select('value')
          .eq('key', 'suppressed_seed_songs')
          .maybeSingle()
        if (!error && data?.value && typeof data.value === 'object') {
          const ids = (data.value as { ids?: unknown }).ids
          if (Array.isArray(ids)) {
            for (const item of ids) {
              if (typeof item === 'string' && item.trim()) merged.add(item.trim().toLowerCase())
            }
          }
        }
      } else if (import.meta.env?.VITE_ENABLE_SONG_DELETION_RPC === 'true') {
        const { data, error } = await supabase.rpc('get_public_suppressed_seed_songs')
        if (!error && Array.isArray(data)) {
          for (const item of data) {
            if (typeof item === 'string' && item.trim()) merged.add(item.trim().toLowerCase())
          }
        }
      }
    } catch {
      // Keep local suppression keys cleanly if RPC pre-030 is absent
    }
  }
  return Array.from(merged)
}

export async function suppressDeletedSongKeys(
  song: { id: string; slug?: string | null; title?: string | null },
  actorId?: string | null
): Promise<void> {
  const keysToAdd = new Set<string>()
  if (song.id?.trim()) keysToAdd.add(song.id.trim().toLowerCase())
  if (song.slug?.trim()) keysToAdd.add(song.slug.trim().toLowerCase())

  const normId = song.id?.trim().toLowerCase() || ''
  const normSlug = song.slug?.trim().toLowerCase() || ''
  const normTitle = song.title?.trim().toLowerCase() || ''
  const seedMatches = SEED_SONGS.filter(
    (s) =>
      (normId && s.id.toLowerCase() === normId) ||
      (normSlug && s.slug.toLowerCase() === normSlug) ||
      (normTitle &&
        s.title.trim().toLowerCase() === normTitle &&
        normId.startsWith('00000000-0000-4000-8000-'))
  )
  for (const sm of seedMatches) {
    keysToAdd.add(sm.id.toLowerCase())
    keysToAdd.add(sm.slug.toLowerCase())
  }

  const keyList = Array.from(keysToAdd)
  if (keyList.length === 0) return

  const prevTombstones = (await getBibleLocalKV<string[]>(DELETED_SONGS_TOMBSTONES_KEY)) ?? []
  await setBibleLocalKV(
    DELETED_SONGS_TOMBSTONES_KEY,
    Array.from(new Set([...prevTombstones.map((k) => k.toLowerCase()), ...keyList]))
  )

  const seedSuppressionKeys = seedMatches.length > 0 || song.id.startsWith('00000000-0000-4000-8000-')
    ? keyList
    : []
  if (seedSuppressionKeys.length === 0) return

  const prevSeed = (await getBibleLocalKV<string[]>(SUPPRESSED_SEED_SONGS_KEY)) ?? []
  const nextSeed = Array.from(new Set([...prevSeed.map((k) => k.toLowerCase()), ...seedSuppressionKeys]))
  await setBibleLocalKV(SUPPRESSED_SEED_SONGS_KEY, nextSeed)

  if (supabase && actorId && isRuntimeOnline()) {
    try {
      const { error: rpcErr } = await supabase.rpc('superadmin_suppress_seed_song', {
        p_song_keys: seedSuppressionKeys,
        p_suppress: true,
      })
      if (rpcErr) {
        const code = (rpcErr as { code?: string }).code || ''
        if (code === '42883' || code === 'PGRST202' || /superadmin_suppress_seed_song/i.test(rpcErr.message || '')) {
          await supabase.from('platform_settings').upsert(
            {
              key: 'suppressed_seed_songs',
              value: { ids: nextSeed },
              description: 'Public list of deleted/archived built-in seed song IDs and slugs so client seeds never resurrect them.',
              is_public: true,
              updated_by: actorId,
            },
            { onConflict: 'key' }
          )
        }
      }
    } catch {
      // keep local suppression list intact even if offline or pre-030
    }
  }
}

export async function purgeDeletedSongFromCaches(params: {
  id: string
  slug?: string | null
  title?: string | null
  actorId?: string | null
  versionIds?: string[]
}): Promise<void> {
  await suppressDeletedSongKeys(params, params.actorId)

  const targetIds = new Set<string>([params.id.toLowerCase()])
  if (params.slug?.trim()) targetIds.add(params.slug.trim().toLowerCase())

  const actorScope = params.actorId || undefined
  const scopedUsers = Array.from(new Set([actorScope].filter((u): u is string => Boolean(u))))
  const removedVersionIds = new Set<string>(
    (params.versionIds ?? []).map((v) => String(v).trim()).filter(Boolean)
  )

  for (const uid of scopedUsers) {
    const localKey = userScopedKey(uid, 'local_songs')!
    const localList = (await getBibleLocalKV<Song[]>(localKey)) ?? []
    const filteredSongs = localList.filter(
      (s) => !targetIds.has(s.id.toLowerCase()) && !(s.slug && targetIds.has(s.slug.toLowerCase()))
    )
    if (filteredSongs.length !== localList.length) {
      await setBibleLocalKV(localKey, filteredSongs)
    }

    const verKey = userScopedKey(uid, 'local_song_versions')!
    const localVers = (await getBibleLocalKV<SongVersionRecord[]>(verKey)) ?? []
    const nextVers = localVers.filter((v) => {
      const match =
        targetIds.has(v.canonical_song_id.toLowerCase()) ||
        (v.source_legacy_song_id && targetIds.has(v.source_legacy_song_id.toLowerCase()))
      if (match) removedVersionIds.add(v.id)
      return !match
    })
    if (nextVers.length !== localVers.length) {
      await setBibleLocalKV(verKey, nextVers)
    }

    const prefKey = userScopedKey(uid, 'preferred_song_versions')!
    const prefs = (await getBibleLocalKV<Record<string, string>>(prefKey)) ?? {}
    let prefsDirty = false
    for (const [k, v] of Object.entries(prefs)) {
      if (targetIds.has(k.toLowerCase()) || removedVersionIds.has(v)) {
        delete prefs[k]
        prefsDirty = true
      }
    }
    if (prefsDirty) {
      await setBibleLocalKV(prefKey, prefs)
    }

    const favKey = userScopedKey(uid, 'fav_songs')!
    const favs = (await getBibleLocalKV<string[]>(favKey)) ?? []
    if (favs.includes(params.id)) {
      await setBibleLocalKV(favKey, favs.filter((f) => f !== params.id))
    }

    const syncedKey = userScopedKey(uid, 'cloud_synced_song_ids')!
    const syncedIds = (await getBibleLocalKV<string[]>(syncedKey)) ?? []
    if (syncedIds.includes(params.id)) {
      await setBibleLocalKV(syncedKey, syncedIds.filter((x) => x !== params.id))
    }
  }

  const allRemovedVerIds = Array.from(removedVersionIds)
  if (allRemovedVerIds.length > 0) {
    const prevVerTombstones = (await getBibleLocalKV<string[]>(DELETED_VERSIONS_TOMBSTONES_KEY)) ?? []
    await setBibleLocalKV(
      DELETED_VERSIONS_TOMBSTONES_KEY,
      Array.from(new Set([...prevVerTombstones.map((k) => k.toLowerCase()), ...allRemovedVerIds.map((k) => k.toLowerCase())]))
    )
  }

  try {
    const { appSyncCoordinator } = await import('./syncEngine.ts')
    await appSyncCoordinator.purgeDeletedSongReferences(params.id, allRemovedVerIds)
  } catch {
    // ignore sync queue cleanup errors in non-DOM test runtimes
  }
}

export async function unSuppressRestoredSongInCaches(params: {
  id: string
  slug?: string | null
  actorId?: string | null
}): Promise<void> {
  const keysToRemove = new Set<string>([params.id.trim().toLowerCase()])
  if (params.slug?.trim()) keysToRemove.add(params.slug.trim().toLowerCase())
  for (const sm of SEED_SONGS) {
    if (
      sm.id.toLowerCase() === params.id.trim().toLowerCase() ||
      (params.slug && sm.slug.toLowerCase() === params.slug.trim().toLowerCase())
    ) {
      keysToRemove.add(sm.id.toLowerCase())
      keysToRemove.add(sm.slug.toLowerCase())
    }
  }

  const prevTombstones = (await getBibleLocalKV<string[]>(DELETED_SONGS_TOMBSTONES_KEY)) ?? []
  const nextTombstones = prevTombstones.filter((k) => !keysToRemove.has(k.toLowerCase()))
  await setBibleLocalKV(DELETED_SONGS_TOMBSTONES_KEY, nextTombstones)

  const prevSeed = (await getBibleLocalKV<string[]>(SUPPRESSED_SEED_SONGS_KEY)) ?? []
  const nextSeed = prevSeed.filter((k) => !keysToRemove.has(k.toLowerCase()))
  await setBibleLocalKV(SUPPRESSED_SEED_SONGS_KEY, nextSeed)

  if (supabase && params.actorId && isRuntimeOnline()) {
    try {
      await supabase.rpc('superadmin_suppress_seed_song', {
        p_song_keys: Array.from(keysToRemove),
        p_suppress: false,
      })
    } catch {
      // ignore pre-030 absent RPC safely
    }
  }
}

export async function getUserPreferredSongVersions(
  userId?: string | null
): Promise<Record<string, string>> {
  const key = userScopedKey(userId, 'preferred_song_versions')
  if (!key) return {}
  return ((await getBibleLocalKV<Record<string, string>>(key)) ?? {})
}

export async function setUserDefaultSongVersion(
  canonicalSongId: string,
  versionId: string,
  userId?: string | null
): Promise<void> {
  if (!userId || !canonicalSongId || !versionId) return
  const key = userScopedKey(userId, 'preferred_song_versions')!
  const current = ((await getBibleLocalKV<Record<string, string>>(key)) ?? {})
  await setBibleLocalKV(key, {
    ...current,
    [canonicalSongId]: versionId,
  })
}

export async function promoteCanonicalDefaultVersionUnified(params: {
  canonicalSong: Song
  version: SongMusicalVersion
  userId: string
}): Promise<void> {
  if (!params.userId) throw new Error('Authentication required to update the canonical default version.')
  if (params.version.sourceKind !== 'db_version' || !isUuidString(params.version.id)) {
    // For local/seed variants without a DB song_versions row, store personal user default seamlessly
    await setUserDefaultSongVersion(params.canonicalSong.id, params.version.id, params.userId)
    return
  }

  if (supabase && isRuntimeOnline() && import.meta.env?.VITE_ENABLE_SONG_VERSIONS === 'true') {
    const { error: rpcErr } = await supabase.rpc('set_default_song_version', {
      p_canonical_song_id: params.canonicalSong.id,
      p_version_id: params.version.id,
    })
    if (rpcErr) {
      throw new Error(getSupabaseErrorMessage(rpcErr, 'Could not set canonical default version.'))
    }
  }
  await setUserDefaultSongVersion(params.canonicalSong.id, params.version.id, params.userId)
}

export async function listSongsUnified(
  userId?: string | null,
  options: { pageSize?: number; maxRows?: number; client?: SongQueryClient | null } = {}
): Promise<Song[]> {
  const localKey = userScopedKey(userId, 'local_songs')
  const syncedKey = userScopedKey(userId, 'cloud_synced_song_ids')
  const [localAdded, cloudSyncedList, suppressedKeys] = await Promise.all([
    localKey ? getBibleLocalKV<Song[]>(localKey).then((v) => v ?? []) : Promise.resolve([] as Song[]),
    syncedKey ? getBibleLocalKV<string[]>(syncedKey).then((v) => v ?? []) : Promise.resolve([] as string[]),
    fetchSuppressedSeedSongKeys(),
  ])
  const suppressedSet = new Set(suppressedKeys.map((k) => k.toLowerCase()))
  const cloudSyncedSet = new Set(cloudSyncedList)

  const cloudSongs: Song[] = []
  const client = options.client !== undefined ? options.client : (supabase as unknown as SongQueryClient | null)
  let cloudFetchedOk = false
  let cloudFetchComplete = false

  if (client) {
    const pageSize = Math.max(25, options.pageSize ?? 200)
    const maxRows = Math.max(pageSize, options.maxRows ?? 5000)
    try {
      let from = 0
      let hadError = false
      while (from < maxRows) {
        const to = Math.min(from + pageSize - 1, maxRows - 1)
        const { data, error } = await client
          .from('songs')
          .select('*')
          .order('popularity_score', { ascending: false })
          .range(from, to)
        if (error) {
          hadError = true
          break
        }
        if (!data || data.length === 0) {
          cloudFetchedOk = true
          cloudFetchComplete = true
          break
        }
        cloudSongs.push(...(data as Song[]))
        cloudFetchedOk = true
        if (data.length < pageSize) {
          cloudFetchComplete = true
          break
        }
        from += pageSize
      }
      if (hadError && cloudSongs.length === 0) {
        cloudFetchedOk = false
        cloudFetchComplete = false
      }
    } catch {
      cloudFetchedOk = false
      cloudFetchComplete = false
    }
  }

  const isDeletedOrHidden = (s: Song) =>
    s.moderation_status === 'removed' ||
    s.moderation_status === 'hidden' ||
    Boolean(s.merged_into_song_id) ||
    suppressedSet.has(s.id.toLowerCase()) ||
    Boolean(s.slug && suppressedSet.has(s.slug.toLowerCase()))

  const activeCloudSongs = cloudSongs.filter((s) => !isDeletedOrHidden(s))
  const activeCloudIds = new Set(activeCloudSongs.map((s) => s.id))
  const activeCloudSlugs = new Set(activeCloudSongs.map((s) => s.slug).filter(Boolean))

  // Prune any local cached copy of a previously cloud-synced song that was deleted remotely
  let effectiveLocalAdded = localAdded.filter((s) => !isDeletedOrHidden(s))
  if (cloudFetchedOk && cloudFetchComplete) {
    const survivingLocal: Song[] = []
    let pruned = false
    for (const s of effectiveLocalAdded) {
      const missingInCloud = !activeCloudIds.has(s.id) && !(s.slug && activeCloudSlugs.has(s.slug))
      const wasPreviouslyCloudSynced = cloudSyncedSet.has(s.id) || s.is_public === true
      if (missingInCloud && wasPreviouslyCloudSynced) {
        pruned = true
        continue
      }
      survivingLocal.push(s)
    }
    if (pruned && localKey) {
      await setBibleLocalKV(localKey, survivingLocal)
    }
    effectiveLocalAdded = survivingLocal
  }

  const bySlug = new Map<string, Song>()
  // Track whether this browser has ever seen a synced cloud song catalog so even an
  // empty cloud table (all songs deleted) never silently resurrects client SEED_SONGS.
  if (cloudFetchedOk && cloudFetchComplete && cloudSongs.length > 0) {
    await setBibleLocalKV(SEED_CATALOG_SYNCED_FLAG, true)
  }
  const prevCatalogSynced = Boolean(await getBibleLocalKV<boolean>(SEED_CATALOG_SYNCED_FLAG))
  const dbHasTrimmedSeedCatalog = cloudFetchedOk && cloudFetchComplete && (cloudSongs.length > 0 || prevCatalogSynced)
  for (const s of SEED_SONGS) {
    if (suppressedSet.has(s.id.toLowerCase()) || suppressedSet.has(s.slug.toLowerCase())) continue
    if (dbHasTrimmedSeedCatalog) {
      const inCloudExact = activeCloudIds.has(s.id) || activeCloudSlugs.has(s.slug)
      const hasActiveCanonicalSibling = activeCloudSongs.some((c) => isSameCanonicalComposition(c, s))
      if (!inCloudExact && !hasActiveCanonicalSibling) continue
    }
    bySlug.set(s.slug, s)
  }

  for (const s of activeCloudSongs) bySlug.set(s.slug || s.id, s)
  for (const s of effectiveLocalAdded) bySlug.set(s.slug || s.id, s)

  return sortSongsList(Array.from(bySlug.values()), 'recent')
}

export async function listSongVersionsUnified(
  canonicalSongId?: string,
  userId?: string | null
): Promise<SongVersionRecord[]> {
  const localVerKey = userScopedKey(userId, 'local_song_versions')
  const [local, suppressedKeys, suppressedVersions] = await Promise.all([
    localVerKey ? getBibleLocalKV<SongVersionRecord[]>(localVerKey).then((v) => v ?? []) : Promise.resolve([] as SongVersionRecord[]),
    fetchSuppressedSeedSongKeys(),
    fetchSuppressedVersionKeys(),
  ])
  const suppressedSet = new Set(suppressedKeys.map((k) => k.toLowerCase()))
  const suppressedVerSet = new Set(suppressedVersions)
  const cloud: SongVersionRecord[] = []

  if (
    supabase &&
    import.meta.env?.VITE_ENABLE_SONG_VERSIONS === 'true' &&
    isRuntimeOnline()
  ) {
    try {
      let query = supabase.from('song_versions').select('*').order('is_default', { ascending: false })
      if (canonicalSongId && isUuidString(canonicalSongId)) {
        query = query.eq('canonical_song_id', canonicalSongId)
      }
      const { data, error } = await query
      if (!error && Array.isArray(data)) {
        cloud.push(...(data as SongVersionRecord[]))
      }
    } catch {
      // keep local fallback safely
    }
  }

  const isVerBlocked = (v: SongVersionRecord) =>
    v.moderation_status === 'removed' ||
    suppressedVerSet.has(v.id.toLowerCase()) ||
    suppressedSet.has(v.canonical_song_id.toLowerCase()) ||
    Boolean(v.source_legacy_song_id && suppressedSet.has(v.source_legacy_song_id.toLowerCase()))

  const byId = new Map<string, SongVersionRecord>()
  for (const v of cloud) {
    if (isVerBlocked(v)) continue
    byId.set(v.id, v)
  }
  for (const v of local) {
    if (isVerBlocked(v)) continue
    const existing = byId.get(v.id)
    if (!existing || (v.updated_at || '') >= (existing.updated_at || '')) {
      byId.set(v.id, v)
    }
  }
  const all = Array.from(byId.values())
  return canonicalSongId ? all.filter((v) => v.canonical_song_id === canonicalSongId) : all
}

export async function listCanonicalSongsUnified(
  userId?: string | null,
  options: { pageSize?: number; maxRows?: number; client?: SongQueryClient | null } = {}
): Promise<CanonicalSongEntry[]> {
  const [songs, versions, preferredVersionIds] = await Promise.all([
    listSongsUnified(userId, options),
    options.client !== undefined ? Promise.resolve([]) : listSongVersionsUnified(undefined, userId),
    options.client !== undefined ? Promise.resolve({}) : getUserPreferredSongVersions(userId),
  ])
  return buildCanonicalSongCatalog(songs, versions, { userId, preferredVersionIds })
}

export async function addMusicalVersionUnified(params: {
  canonicalSong: Song
  versionLabel?: string
  musicalKey: string
  tempoBpm: number | null
  timeSignature?: string
  language?: string
  arrangementName?: string
  lyricsText?: string
  chordProText?: string
  notes?: string
  existingVersions?: SongMusicalVersion[]
  userId: string
  isPublic?: boolean
}): Promise<SongVersionRecord> {
  if (!params.userId) throw new Error('Authentication required to add a musical version.')
  const existing = params.existingVersions ?? []
  const arrName = (params.arrangementName ?? params.versionLabel ?? '').trim()
  if (
    isDuplicateMusicalVersion(
      {
        musicalKey: params.musicalKey,
        tempoBpm: params.tempoBpm,
        timeSignature: params.timeSignature || '4/4',
        language: params.language || params.canonicalSong.language || 'English',
        arrangementName: arrName,
      },
      existing
    )
  ) {
    throw new Error(
      `A musical version with Key ${params.musicalKey}${params.tempoBpm ? ` · ${params.tempoBpm} BPM` : ''} already exists on "${params.canonicalSong.title}". Add a distinct arrangement label or differ key/BPM.`
    )
  }

  const now = new Date().toISOString()
  const key = params.musicalKey.trim() || params.canonicalSong.original_key || 'C'
  const bpmPart = params.tempoBpm ? ` · ${params.tempoBpm} BPM` : ''
  const label = params.versionLabel?.trim() || `Key ${key}${bpmPart}`
  const isPub = params.isPublic ?? true
  const rec: SongVersionRecord = {
    id: crypto.randomUUID(),
    canonical_song_id: params.canonicalSong.id,
    version_label: label,
    musical_key: key,
    tempo_bpm: params.tempoBpm,
    time_signature: params.timeSignature?.trim() || params.canonicalSong.time_signature || '4/4',
    language: params.language?.trim() || params.canonicalSong.language || 'English',
    arrangement_name: arrName || label,
    lyrics_text: params.lyricsText?.trim() || '',
    chord_pro_text: params.chordProText?.trim() || '',
    arrangement_order: [],
    notes: params.notes?.trim() || '',
    is_default: false,
    is_public: isPub,
    moderation_status: isPub ? 'published' : 'unpublished',
    created_by: params.userId,
    created_at: now,
    updated_at: now,
  }

  const isOnline = typeof navigator === 'undefined' || navigator.onLine
  if (supabase && isOnline && import.meta.env?.VITE_ENABLE_SONG_VERSIONS === 'true' && isUuidString(params.canonicalSong.id)) {
    const { data, error } = await supabase
      .from('song_versions')
      .insert({
        id: rec.id,
        canonical_song_id: rec.canonical_song_id,
        version_label: rec.version_label,
        musical_key: rec.musical_key,
        tempo_bpm: rec.tempo_bpm,
        time_signature: rec.time_signature,
        language: rec.language,
        arrangement_name: rec.arrangement_name,
        lyrics_text: rec.lyrics_text,
        chord_pro_text: rec.chord_pro_text,
        notes: rec.notes,
        is_default: false,
        is_public: rec.is_public,
        moderation_status: rec.moderation_status,
        created_by: params.userId,
      })
      .select()
      .single()
    if (error) {
      throw new Error(getSupabaseErrorMessage(error, 'Could not save musical version.'))
    }
    if (data) Object.assign(rec, data)
  } else if (supabase && isOnline && isUuidString(params.canonicalSong.id)) {
    // Persist safely in Supabase via linked variant row until Migration 029 is enabled, without creating an extra UI card
    const nextTags = encodeSongVariantTags(params.canonicalSong.occasion_tags, {
      kind: 'variant',
      parentSongId: params.canonicalSong.id,
      versionLabel: label,
      versionNumber: existing.length + 1,
      changedAspects: [
        ...(key !== params.canonicalSong.original_key ? [`Key ${key}`] : []),
        ...(params.tempoBpm && params.tempoBpm !== params.canonicalSong.tempo_bpm ? [`${params.tempoBpm} BPM`] : []),
      ],
      reviewPending: !isPub,
    })
    const createdChild = await createSongUnified(
      {
        title: params.canonicalSong.title,
        artist_name: params.canonicalSong.artist_name,
        worship_band: params.canonicalSong.worship_band,
        original_key: key,
        tempo_bpm: params.tempoBpm,
        time_signature: rec.time_signature,
        language: rec.language,
        category_name: params.canonicalSong.category_name,
        bible_references: params.canonicalSong.bible_references,
        description: params.notes?.trim() || params.canonicalSong.description,
        cover_url: params.canonicalSong.cover_url,
        cover_attribution: params.canonicalSong.cover_attribution,
        youtube_url: params.canonicalSong.youtube_url,
        lyricsText: rec.lyrics_text,
        chordProText: rec.chord_pro_text,
        credits: params.canonicalSong.credits,
        copyright_info: params.canonicalSong.copyright_info,
        is_public: isPub,
        moderation_status: isPub ? 'published' : 'unpublished',
        occasion_tags: nextTags,
      },
      params.userId
    )
    rec.id = createdChild.id
    rec.source_legacy_song_id = createdChild.id
    return rec
  }

  const localVerKey = userScopedKey(params.userId, 'local_song_versions')!
  const prevVers = (await getBibleLocalKV<SongVersionRecord[]>(localVerKey)) ?? []
  await setBibleLocalKV(localVerKey, [rec, ...prevVers.filter((v) => v.id !== rec.id)])
  return rec
}

export async function updateMusicalVersionContentUnified(
  version: SongMusicalVersion,
  patch: {
    lyricsText?: string
    chordProText?: string
    musicalKey?: string
    arrangementOrder?: string[]
  },
  userId?: string | null
): Promise<void> {
  if (!userId) return
  const now = new Date().toISOString()
  if (
    version.sourceKind === 'db_version' &&
    supabase &&
    import.meta.env?.VITE_ENABLE_SONG_VERSIONS === 'true' &&
    isUuidString(version.id)
  ) {
    const updatePayload: Record<string, unknown> = { updated_at: now }
    if (patch.lyricsText !== undefined) updatePayload.lyrics_text = patch.lyricsText
    if (patch.chordProText !== undefined) updatePayload.chord_pro_text = patch.chordProText
    if (patch.musicalKey !== undefined) updatePayload.musical_key = patch.musicalKey
    if (patch.arrangementOrder !== undefined) updatePayload.arrangement_order = patch.arrangementOrder
    const { error } = await supabase.from('song_versions').update(updatePayload).eq('id', version.id)
    if (error) {
      throw new Error(getSupabaseErrorMessage(error, 'Could not update song version content.'))
    }
  }

  const localVerKey = userScopedKey(userId, 'local_song_versions')!
  const prevVers = (await getBibleLocalKV<SongVersionRecord[]>(localVerKey)) ?? []
  const idx = prevVers.findIndex((v) => v.id === version.id)
  if (idx >= 0) {
    prevVers[idx] = {
      ...prevVers[idx],
      ...(patch.lyricsText !== undefined ? { lyrics_text: patch.lyricsText } : {}),
      ...(patch.chordProText !== undefined ? { chord_pro_text: patch.chordProText } : {}),
      ...(patch.musicalKey !== undefined ? { musical_key: patch.musicalKey } : {}),
      ...(patch.arrangementOrder !== undefined ? { arrangement_order: patch.arrangementOrder } : {}),
      updated_at: now,
    }
    await setBibleLocalKV(localVerKey, prevVers)
  }
}

export async function removeMusicalVersionUnified(params: {
  version: SongMusicalVersion
  userId: string
  isAdmin?: boolean
}): Promise<void> {
  if (!params.userId) throw new Error('Authentication required.')
  if (params.version.isDefault) {
    throw new Error('The primary default version cannot be removed while other versions rely on the canonical song.')
  }
  if (!params.isAdmin && params.version.createdBy && params.version.createdBy !== params.userId) {
    throw new Error('You do not have permission to remove another creator’s musical version.')
  }

  const isOnline = typeof navigator === 'undefined' || navigator.onLine
  if (params.version.sourceKind === 'db_version' && supabase && isOnline && import.meta.env?.VITE_ENABLE_SONG_VERSIONS === 'true') {
    const { error, count } = await supabase
      .from('song_versions')
      .delete({ count: 'exact' })
      .eq('id', params.version.id)
    if (error) throw new Error(getSupabaseErrorMessage(error, 'Could not remove song version.'))
    if (count === 0) throw new Error('Version removal blocked by permissions or already deleted.')
  } else if (params.version.sourceKind === 'legacy_variant' && supabase && isOnline && isUuidString(params.version.backingSongId)) {
    const { error, count } = await supabase
      .from('songs')
      .delete({ count: 'exact' })
      .eq('id', params.version.backingSongId)
    if (error) throw new Error(getSupabaseErrorMessage(error, 'Could not remove linked song version.'))
    if (count === 0) throw new Error('Version removal blocked by permissions or already deleted.')
  }

  const localVerKey = userScopedKey(params.userId, 'local_song_versions')!
  const prevVers = (await getBibleLocalKV<SongVersionRecord[]>(localVerKey)) ?? []
  await setBibleLocalKV(localVerKey, prevVers.filter((v) => v.id !== params.version.id))

  const localSongKey = userScopedKey(params.userId, 'local_songs')!
  const prevSongs = (await getBibleLocalKV<Song[]>(localSongKey)) ?? []
  await setBibleLocalKV(localSongKey, prevSongs.filter((s) => s.id !== params.version.backingSongId))
}

export async function getSongDetailUnified(
  idOrSlug: string,
  userId?: string | null,
  options: { client?: SongQueryClient | null; versionId?: string | null } = {}
): Promise<{
  song: Song | null
  canonicalEntry: CanonicalSongEntry | null
  selectedVersion: SongMusicalVersion | null
  sections: LyricSection[]
  chordPro: string
  chordKey: string
  arrangement: string[]
}> {
  const localKey = userScopedKey(userId, 'local_songs')
  const [localAdded, suppressedKeys] = await Promise.all([
    localKey ? getBibleLocalKV<Song[]>(localKey).then((v) => v ?? []) : Promise.resolve([] as Song[]),
    fetchSuppressedSeedSongKeys(),
  ])
  const suppressedSet = new Set(suppressedKeys.map((k) => k.toLowerCase()))
  const isSuppressedOrRemoved = (s: Song | null) =>
    !s ||
    s.moderation_status === 'removed' ||
    s.moderation_status === 'hidden' ||
    Boolean(s.merged_into_song_id) ||
    suppressedSet.has(s.id.toLowerCase()) ||
    Boolean(s.slug && suppressedSet.has(s.slug.toLowerCase()))

  const rawLocalMatch = localAdded.find((s) => s.id === idOrSlug || s.slug === idOrSlug) ?? null
  const localMatch = rawLocalMatch && !isSuppressedOrRemoved(rawLocalMatch) ? rawLocalMatch : null
  const rawSeedMatch = SEED_SONGS.find((s) => s.id === idOrSlug || s.slug === idOrSlug) ?? null
  const seedMatch = rawSeedMatch && !isSuppressedOrRemoved(rawSeedMatch) ? rawSeedMatch : null
  const client = options.client !== undefined ? options.client : (supabase as unknown as SongQueryClient | null)

  let cloudMatch: Song | null = null
  let cloudQuerySucceeded = false
  if (client) {
    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(idOrSlug)
      const { data, error } = await client
        .from('songs')
        .select('*')
        .eq(isUuid ? 'id' : 'slug', idOrSlug)
        .maybeSingle()
      if (!error) {
        cloudQuerySucceeded = true
      }
      if (!error && data) {
        const candidate = data as Song
        if (!isSuppressedOrRemoved(candidate)) {
          cloudMatch = candidate
        }
      }
    } catch {
      // Fallback to seed/local match without recursing
    }
  }

  // If direct lookup missed a seeded song while connected to a cloud DB, verify whether the
  // remote DB holds a trimmed catalog (so pre-030 deleted seeds cannot resurrect via direct URL),
  // OR resolve an active cloud record matching the seed slug / canonical composition.
  let allowSeedFallback = true
  if (
    !cloudMatch &&
    cloudQuerySucceeded &&
    client &&
    seedMatch &&
    isRuntimeOnline()
  ) {
    try {
      const prevSynced = Boolean(await getBibleLocalKV<boolean>(SEED_CATALOG_SYNCED_FLAG))
      const slugLookup = await client.from('songs').select('*').eq('slug', seedMatch.slug).maybeSingle()
      if (!slugLookup.error && slugLookup.data) {
        const cand = slugLookup.data as Song
        if (!isSuppressedOrRemoved(cand)) {
          cloudMatch = cand
        } else {
          allowSeedFallback = false
        }
      }
      if (!cloudMatch && allowSeedFallback) {
        const probe = await client
          .from('songs')
          .select('*')
          .order('popularity_score', { ascending: false })
          .range(0, 199)
        if (!probe.error && Array.isArray(probe.data)) {
          const rows = probe.data as Song[]
          if (rows.length > 0) {
            await setBibleLocalKV(SEED_CATALOG_SYNCED_FLAG, true)
          }
          const activeRows = rows.filter((r) => !isSuppressedOrRemoved(r))
          const sibling = activeRows.find((r) => isSameCanonicalComposition(r, seedMatch))
          if (sibling) {
            cloudMatch = sibling
          } else if (rows.length > 0 || prevSynced) {
            allowSeedFallback = false
          }
        } else if (prevSynced) {
          allowSeedFallback = false
        }
      }
    } catch {
      const prevSynced = Boolean(await getBibleLocalKV<boolean>(SEED_CATALOG_SYNCED_FLAG))
      if (prevSynced) allowSeedFallback = false
    }
  }

  const cloudIsNewer = Boolean(
    cloudMatch &&
      (!localMatch || (cloudMatch.updated_at || '') >= (localMatch.updated_at || ''))
  )
  // Prevent deleted public/seed records from resurrecting via local cache when online DB returns empty
  const safeLocalFallback =
    localMatch && !(client && isRuntimeOnline() && localMatch.is_public === true && !cloudMatch)
      ? localMatch
      : null
  const song = cloudIsNewer
    ? cloudMatch
    : (safeLocalFallback ?? cloudMatch ?? (allowSeedFallback ? seedMatch : null) ?? null)
  if (!song) {
    return {
      song: null,
      canonicalEntry: null,
      selectedVersion: null,
      sections: [],
      chordPro: '',
      chordKey: 'C',
      arrangement: [],
    }
  }

  // Resolve full canonical family & versions cleanly
  let canonicalEntry: CanonicalSongEntry | null = null
  let selectedVersion: SongMusicalVersion | null = null
  let effectiveBackingSong: Song = song
  if (options.client === undefined) {
    try {
      const catalog = await listCanonicalSongsUnified(userId)
      canonicalEntry =
        catalog.find(
          (c) =>
            c.canonicalSong.id === song.id ||
            c.canonicalSong.slug === song.slug ||
            c.memberSongIds.includes(song.id) ||
            c.memberSlugs.includes(song.slug) ||
            c.versions.some((v) => v.id === options.versionId)
        ) ?? null
      if (canonicalEntry) {
        if (options.versionId) {
          selectedVersion =
            canonicalEntry.versions.find(
              (v) => v.id === options.versionId || v.backingSlug === options.versionId || v.backingSongId === options.versionId
            ) ?? null
        }
        if (!selectedVersion && song.id !== canonicalEntry.canonicalSong.id) {
          selectedVersion =
            canonicalEntry.versions.find((v) => v.backingSongId === song.id || v.id === song.id) ?? null
        }
        if (!selectedVersion) {
          selectedVersion = canonicalEntry.defaultVersion
        }
        if (selectedVersion && selectedVersion.backingSongId !== song.id) {
          const allRaw = await listSongsUnified(userId)
          const swapped = allRaw.find((r) => r.id === selectedVersion!.backingSongId)
          if (swapped) effectiveBackingSong = swapped
        }
      }
    } catch {
      // keep single-song detail fallback cleanly
    }
  }

  const targetSong = effectiveBackingSong
  const lyrKey = userScopedKey(userId, 'local_lyrics')
  const chKey = userScopedKey(userId, 'local_chords')
  const arrKey = userScopedKey(userId, 'local_arrangements')
  const ytKey = userScopedKey(userId, 'local_yt')
  const localLyricsMap = lyrKey ? ((await getBibleLocalKV<Record<string, LyricSection[]>>(lyrKey)) ?? {}) : {}
  const localChordsMap = chKey
    ? ((await getBibleLocalKV<Record<string, { key: string; chordPro: string }>>(chKey)) ?? {})
    : {}
  const localArrMap = arrKey ? ((await getBibleLocalKV<Record<string, string[]>>(arrKey)) ?? {}) : {}
  const localYtMap = ytKey ? ((await getBibleLocalKV<Record<string, Song['youtube_videos']>>(ytKey)) ?? {}) : {}

  let sections =
    localLyricsMap[targetSong.id] ??
    localLyricsMap[targetSong.slug] ??
    localLyricsMap[song.id] ??
    []
  let chordPro =
    localChordsMap[targetSong.id]?.chordPro ??
    localChordsMap[targetSong.slug]?.chordPro ??
    localChordsMap[song.id]?.chordPro ??
    ''
  let chordKey =
    selectedVersion?.musicalKey ??
    localChordsMap[targetSong.id]?.key ??
    localChordsMap[targetSong.slug]?.key ??
    targetSong.original_key ??
    'C'
  let arrangement: string[] =
    (selectedVersion?.arrangementOrder.length ? selectedVersion.arrangementOrder : undefined) ??
    localArrMap[targetSong.id] ??
    localArrMap[targetSong.slug] ??
    (Array.isArray(targetSong.arrangement_order) ? targetSong.arrangement_order : [])

  const resolvedSong: Song = {
    ...(canonicalEntry?.canonicalSong ?? targetSong),
    original_key: selectedVersion?.musicalKey ?? targetSong.original_key,
    tempo_bpm: selectedVersion?.tempoBpm ?? targetSong.tempo_bpm,
    time_signature: selectedVersion?.timeSignature ?? targetSong.time_signature,
    language: selectedVersion?.language ?? targetSong.language,
    youtube_videos:
      (!targetSong.youtube_videos || targetSong.youtube_videos.length === 0) && localYtMap[targetSong.id]?.length
        ? localYtMap[targetSong.id]
        : (canonicalEntry?.canonicalSong ?? targetSong).youtube_videos,
  }

  if (client && supabase && options.client === undefined) {
    try {
      if (sections.length === 0 || cloudIsNewer || targetSong.id !== song.id) {
        const { data: secData } = await supabase
          .from('lyric_sections')
          .select('*')
          .eq('song_id', targetSong.id)
          .order('sort_order', { ascending: true })
        if (secData && secData.length > 0) sections = secData as LyricSection[]
      }
      if (arrangement.length === 0 || cloudIsNewer || targetSong.id !== song.id) {
        const { data: lyrMeta } = await supabase
          .from('lyrics')
          .select('notes')
          .eq('song_id', targetSong.id)
          .limit(1)
          .maybeSingle()
        if (lyrMeta && typeof lyrMeta.notes === 'string') {
          const decoded = decodeArrangementNotes(lyrMeta.notes)
          if (decoded.arrangement.length > 0) arrangement = decoded.arrangement
        }
      }
      if (!chordPro || cloudIsNewer || targetSong.id !== song.id) {
        const { data: chData } = await supabase
          .from('chords')
          .select('*')
          .eq('song_id', targetSong.id)
          .limit(1)
          .maybeSingle()
        if (chData) {
          chordPro = (chData.chord_pro_text as string) || ''
          chordKey = selectedVersion?.musicalKey || (chData.musical_key as string) || targetSong.original_key || 'C'
        }
      }
    } catch {
      // Fallback to seed lyrics/chords
    }
  }

  // Override with explicit db/local song_versions lyrics or chords when provided on selectedVersion
  if (selectedVersion?.lyricsText?.trim()) {
    const blocks = parseLyricsToBlocks(selectedVersion.lyricsText)
    sections = blocks.map((b, idx) => ({
      id: `${selectedVersion!.id}-sec-${idx + 1}`,
      lyrics_id: selectedVersion!.id,
      song_id: resolvedSong.id,
      section_type: inferDbSectionType(b.label),
      section_label: b.label,
      sort_order: idx + 1,
      content: b.lines.join('\n'),
      created_at: selectedVersion!.createdAt,
      updated_at: selectedVersion!.updatedAt,
    }))
  }
  if (selectedVersion?.chordProText?.trim()) {
    chordPro = selectedVersion.chordProText
    chordKey = selectedVersion.musicalKey || chordKey
  }

  if (sections.length === 0) {
    const seedLyr = SEED_LYRICS_BY_SLUG[targetSong.slug] ?? SEED_LYRICS_BY_SLUG[song.slug]
    if (seedLyr) sections = seedLyr
  }
  if (!chordPro) {
    const seedCh = SEED_CHORDS_BY_SLUG[targetSong.slug] ?? SEED_CHORDS_BY_SLUG[song.slug]
    if (seedCh) {
      chordPro = seedCh.chordPro
      chordKey = selectedVersion?.musicalKey || seedCh.key
    }
  }

  // Canonical fallback lyrics/chords when switching to a variant row without separate lyric/chord rows
  if (sections.length === 0 && canonicalEntry) {
    for (const altSlug of canonicalEntry.memberSlugs) {
      if (SEED_LYRICS_BY_SLUG[altSlug]) {
        sections = SEED_LYRICS_BY_SLUG[altSlug]
        break
      }
    }
  }
  if (!chordPro && canonicalEntry) {
    for (const altSlug of canonicalEntry.memberSlugs) {
      if (SEED_CHORDS_BY_SLUG[altSlug]) {
        chordPro = SEED_CHORDS_BY_SLUG[altSlug].chordPro
        chordKey = selectedVersion?.musicalKey || SEED_CHORDS_BY_SLUG[altSlug].key
        break
      }
    }
  }

  return { song: resolvedSong, canonicalEntry, selectedVersion, sections, chordPro, chordKey, arrangement }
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
    mood_tags: payload.mood_tags ?? [],
    occasion_tags: payload.occasion_tags ?? ['Sunday Worship'],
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
    is_public: payload.is_public ?? true,
    moderation_status: payload.moderation_status ?? (payload.is_public === false ? 'unpublished' : 'published'),
    popularity_score: 75,
    workspace_id: payload.workspace_id ?? null,
    created_by: userId,
    created_at: now,
    updated_at: now,
  }

  const isOnline = typeof navigator === 'undefined' || navigator.onLine
  let insertedToCloud = false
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
        credits: newSong.credits,
        copyright_info: newSong.copyright_info,
        license_type: newSong.license_type,
        occasion_tags: newSong.occasion_tags,
        mood_tags: newSong.mood_tags,
        has_lyrics: hasLyrics,
        has_chords: hasChords,
        is_public: newSong.is_public,
        moderation_status: newSong.moderation_status ?? 'published',
        workspace_id: newSong.workspace_id,
        created_by: userId,
      })
      .select()
      .single()

    if (insertErr) {
      throw new Error(getSupabaseErrorMessage(insertErr, 'Could not create song in Supabase.'))
    }
    insertedToCloud = Boolean(inserted)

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
            section_type: inferDbSectionType(b.label),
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

  if (insertedToCloud) {
    const syncedKey = userScopedKey(userId, 'cloud_synced_song_ids')!
    const prevSynced = (await getBibleLocalKV<string[]>(syncedKey)) ?? []
    await setBibleLocalKV(syncedKey, Array.from(new Set([newSong.id, ...prevSynced])))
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
      section_type: inferDbSectionType(b.label),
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

export async function saveLocalSongArrangement(songId: string, arrangement: string[], userId?: string | null) {
  if (!userId) return
  const arrKey = userScopedKey(userId, 'local_arrangements')!
  const localArrMap = (await getBibleLocalKV<Record<string, string[]>>(arrKey)) ?? {}
  localArrMap[songId] = arrangement
  await setBibleLocalKV(arrKey, localArrMap)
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

export async function submitPrivateSongForReview(
  song: Song,
  userId?: string | null,
  submissionNote?: string
): Promise<Song> {
  if (!userId) throw new Error('Authentication required to submit a song for review.')
  if (song.created_by && song.created_by !== userId) {
    throw new Error('Only the creator who added this private copy can submit it for review.')
  }
  const meta = parseSongVariantMeta(song)
  const nowIso = new Date().toISOString()
  const nextTags = encodeSongVariantTags(song.occasion_tags, {
    kind: meta.kind,
    parentSongId: meta.parentSongId,
    prevVersionId: meta.prevVersionId,
    remixOfId: meta.remixOfId,
    versionLabel: meta.versionLabel,
    versionNumber: meta.versionNumber,
    changedAspects: meta.changedAspects,
    reviewStatus: 'pending_review',
    reviewPending: true,
    reviewNote: submissionNote?.trim() || meta.reviewNote || '',
    submittedAt: nowIso,
  })
  return updateSongDetailsUnified(
    song,
    {
      occasion_tags: nextTags,
      is_public: false,
      moderation_status: 'unpublished',
    },
    userId
  )
}

export async function submitNewLinkedSongVersion(params: {
  baseSong: Song
  lyricsText: string
  chordProText: string
  versionLabel: string
  changedAspects: string[]
  summaryNote?: string
  key?: string
  tempoBpm?: number | null
  timeSignature?: string
  userId: string
}): Promise<Song> {
  const { baseSong, lyricsText, chordProText, versionLabel, changedAspects, summaryNote, userId } = params
  const baseMeta = parseSongVariantMeta(baseSong)
  const rootOriginalId =
    baseMeta.kind === 'variant' && baseMeta.parentSongId ? baseMeta.parentSongId : baseSong.id
  const nextVersionNumber = Math.max(2, baseMeta.versionNumber + 1)
  const nowIso = new Date().toISOString()
  const cleanLabel = versionLabel.trim() || `v${nextVersionNumber} Update`

  const nextTags = encodeSongVariantTags(baseSong.occasion_tags, {
    kind: 'variant',
    parentSongId: rootOriginalId,
    prevVersionId: baseSong.id,
    versionLabel: cleanLabel,
    versionNumber: nextVersionNumber,
    changedAspects,
    reviewStatus: 'pending_review',
    reviewPending: true,
    reviewNote: summaryNote?.trim() || `New version (${cleanLabel}) submitted from v${baseMeta.versionNumber}.`,
    submittedAt: nowIso,
  })

  const created = await createSongUnified(
    {
      title: `${baseSong.title.replace(/\s+\([^)]+\)$/, '')} (${cleanLabel})`,
      artist_name: baseSong.artist_name,
      worship_band: baseSong.worship_band,
      original_key: params.key || baseSong.original_key,
      tempo_bpm: params.tempoBpm ?? baseSong.tempo_bpm,
      time_signature: params.timeSignature || baseSong.time_signature,
      language: baseSong.language,
      category_name: baseSong.category_name,
      bible_references: baseSong.bible_references,
      description: baseSong.description,
      cover_url: baseSong.cover_url,
      cover_attribution: baseSong.cover_attribution,
      youtube_url: baseSong.youtube_url,
      lyricsText,
      chordProText,
      credits: baseSong.credits,
      copyright_info: baseSong.copyright_info,
      is_public: false,
      moderation_status: 'unpublished',
      occasion_tags: nextTags,
    },
    userId
  )

  // Notify reviewers / original creator cleanly via suggestion record (triggers DB trg_after_insert_song_suggestion)
  if (supabase && /^[0-9a-f-]{36}$/i.test(baseSong.id)) {
    try {
      await supabase.from('song_edit_suggestions').insert({
        song_id: baseSong.id,
        suggested_by: userId,
        suggestion_category: 'metadata',
        summary: `New version submitted: ${cleanLabel} (v${nextVersionNumber})`,
        original_value: { version_id: baseSong.id, version_number: baseMeta.versionNumber },
        proposed_value: { new_version_id: created.id, new_version_slug: created.slug, version_number: nextVersionNumber },
        proposed_payload: { new_version_id: created.id, version_label: cleanLabel },
        explanation:
          summaryNote?.trim() ||
          `Linked updated version submitted without withdrawing v${baseMeta.versionNumber}.`,
        status: 'pending',
      })
    } catch {
      // Non-blocking notification helper
    }
  }

  return created
}

export async function returnSongSubmissionWithFeedback(
  song: Song,
  feedbackNote: string,
  reviewerUserId?: string | null
): Promise<Song> {
  const meta = parseSongVariantMeta(song)
  const nowIso = new Date().toISOString()
  const nextTags = encodeSongVariantTags(song.occasion_tags, {
    kind: meta.kind,
    parentSongId: meta.parentSongId,
    prevVersionId: meta.prevVersionId,
    remixOfId: meta.remixOfId,
    versionLabel: meta.versionLabel,
    versionNumber: meta.versionNumber,
    changedAspects: meta.changedAspects,
    reviewStatus: 'changes_requested',
    reviewPending: false,
    reviewNote: feedbackNote.trim() || 'Reviewer requested updates before publishing.',
    reviewerId: reviewerUserId ?? null,
    reviewedAt: nowIso,
    submittedAt: meta.submittedAt,
  })
  if (supabase && /^[0-9a-f-]{36}$/i.test(song.id)) {
    const { error } = await supabase
      .from('songs')
      .update({
        occasion_tags: nextTags,
        is_public: false,
        moderation_status: 'unpublished',
      })
      .eq('id', song.id)
    if (error) {
      throw new Error(getSupabaseErrorMessage(error, 'Could not return song submission with feedback.'))
    }
    if (song.created_by) {
      try {
        await supabase.from('notifications').insert({
          user_id: song.created_by,
          type: 'song_review_feedback',
          title: `Feedback on "${song.title}"`,
          body: feedbackNote.trim() || 'A reviewer returned feedback. You can update or submit a new version.',
          link_url: `/songs/${song.slug || song.id}`,
          metadata: { song_id: song.id, reviewer_id: reviewerUserId ?? null },
        })
      } catch {
        // Notification is non-blocking
      }
    }
  }
  return {
    ...song,
    occasion_tags: nextTags,
    is_public: false,
    moderation_status: 'unpublished',
    updated_at: nowIso,
  }
}

export async function publishReviewedSongToPublicLibrary(
  song: Song,
  reviewerUserId?: string | null,
  approvalNote?: string
): Promise<Song> {
  const meta = parseSongVariantMeta(song)
  const nowIso = new Date().toISOString()
  const nextTags = encodeSongVariantTags(song.occasion_tags, {
    kind: meta.kind,
    parentSongId: meta.parentSongId,
    prevVersionId: meta.prevVersionId,
    remixOfId: meta.remixOfId,
    versionLabel: meta.versionLabel,
    versionNumber: meta.versionNumber,
    changedAspects: meta.changedAspects,
    reviewStatus: 'published',
    reviewPending: false,
    reviewNote: approvalNote?.trim() || meta.reviewNote || '',
    reviewerId: reviewerUserId ?? meta.reviewerId,
    reviewedAt: nowIso,
    submittedAt: meta.submittedAt,
  })
  if (supabase && /^[0-9a-f-]{36}$/i.test(song.id)) {
    const { error } = await supabase
      .from('songs')
      .update({
        occasion_tags: nextTags,
        is_public: true,
        moderation_status: 'published',
      })
      .eq('id', song.id)
    if (error) {
      throw new Error(getSupabaseErrorMessage(error, 'Could not publish song to the public library.'))
    }
    if (song.created_by && song.created_by !== reviewerUserId) {
      try {
        await supabase.from('notifications').insert({
          user_id: song.created_by,
          type: 'song_review_approved',
          title: `Approved: "${song.title}"`,
          body: approvalNote?.trim() || 'Your worship song submission is now published in the public library.',
          link_url: `/songs/${song.slug || song.id}`,
          metadata: { song_id: song.id, reviewer_id: reviewerUserId ?? null },
        })
      } catch {
        // Non-blocking
      }
    }
  }
  if (reviewerUserId && song.created_by === reviewerUserId) {
    return updateSongDetailsUnified(
      song,
      { occasion_tags: nextTags, is_public: true, moderation_status: 'published' },
      reviewerUserId
    )
  }
  return {
    ...song,
    occasion_tags: nextTags,
    is_public: true,
    moderation_status: 'published',
    updated_at: nowIso,
  }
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

export const SEED_OVERRIDE_PREFIX = 'seed-override:'
const SUPPRESSED_STARTER_TPLS_KEY = 'suppressed_starter_templates_v1'

export function isUuidString(id?: string | null): boolean {
  return Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
}

export function isStarterTemplateId(id?: string | null): boolean {
  return Boolean(id && !isUuidString(id))
}

export function getSeedOverrideTargetId(tpl: Pick<Template, 'tags'>): string | null {
  if (!Array.isArray(tpl.tags)) return null
  const found = tpl.tags.find((t) => typeof t === 'string' && t.startsWith(SEED_OVERRIDE_PREFIX))
  return found ? found.slice(SEED_OVERRIDE_PREFIX.length) : null
}

export async function fetchSuppressedStarterTemplateIds(): Promise<string[]> {
  const local = (await getBibleLocalKV<string[]>(SUPPRESSED_STARTER_TPLS_KEY)) ?? []
  const merged = new Set(local)
  if (supabase && isRuntimeOnline()) {
    try {
      const { data: sessionRes } = await supabase.auth.getSession()
      if (sessionRes.session) {
        const { data, error } = await supabase
          .from('platform_settings')
          .select('value')
          .eq('key', 'suppressed_starter_templates')
          .maybeSingle()
        if (!error && data?.value && typeof data.value === 'object') {
          const ids = (data.value as { ids?: unknown }).ids
          if (Array.isArray(ids)) {
            for (const item of ids) {
              if (typeof item === 'string' && item.trim()) merged.add(item.trim())
            }
          }
        }
      } else if (import.meta.env?.VITE_ENABLE_SHOWCASE_RPC === 'true') {
        const { data, error } = await supabase.rpc('get_public_suppressed_starter_templates')
        if (!error && Array.isArray(data)) {
          for (const item of data) {
            if (typeof item === 'string' && item.trim()) merged.add(item.trim())
          }
        }
      }
    } catch {
      // keep local suppression list cleanly
    }
  }
  return Array.from(merged)
}

export async function suppressStarterTemplateId(templateId: string, actorId?: string): Promise<void> {
  if (!actorId) {
    throw new Error('Sign in required to archive built-in starter templates.')
  }
  const current = await fetchSuppressedStarterTemplateIds()
  const next = Array.from(new Set([...current, templateId]))
  if (supabase && isRuntimeOnline()) {
    const { error: rpcErr } = await supabase.rpc('superadmin_suppress_starter_template', {
      p_starter_id: templateId,
      p_suppress: true,
    })
    if (rpcErr) {
      const code = (rpcErr as { code?: string }).code || ''
      const msg = rpcErr.message || ''
      if (code === '42883' || code === 'PGRST202' || /superadmin_suppress_starter_template/i.test(msg)) {
        const { error: upsertErr } = await supabase.from('platform_settings').upsert(
          {
            key: 'suppressed_starter_templates',
            value: { ids: next },
            description: 'Public list of built-in starter template IDs archived/suppressed by Owner or Superadmins',
            is_public: true,
            updated_by: actorId,
          },
          { onConflict: 'key' }
        )
        if (upsertErr) {
          throw new Error(getSupabaseErrorMessage(upsertErr, 'Only the Owner or Superadmins can archive starter templates.'))
        }
      } else {
        throw new Error(getSupabaseErrorMessage(rpcErr, 'Could not archive starter template.'))
      }
    }
  }
  await setBibleLocalKV(SUPPRESSED_STARTER_TPLS_KEY, next)
}

export function mergeTemplatesCatalog(
  cloud: Template[],
  local: Template[],
  seeds: Template[] = SEED_TEMPLATES,
  suppressedStarterIds: string[] = []
): Template[] {
  const byId = new Map<string, Template>()
  const overriddenSeedIds = new Set<string>(suppressedStarterIds)
  const cloudPlatformTitles = new Set<string>()

  const isArchivedOrMerged = (t: Template) =>
    t.moderation_status === 'removed' || Boolean(t.merged_into_template_id)

  for (const t of cloud) {
    const targetSeed = getSeedOverrideTargetId(t)
    if (targetSeed) overriddenSeedIds.add(targetSeed)
    if (!t.creator_id || t.is_platform_approved || t.is_featured) {
      const norm = (t.title || '').trim().toLowerCase()
      if (norm) cloudPlatformTitles.add(norm)
    }
    if (!isArchivedOrMerged(t)) {
      byId.set(t.id, t)
    }
  }
  for (const lt of local) {
    const targetSeed = getSeedOverrideTargetId(lt)
    if (targetSeed) overriddenSeedIds.add(targetSeed)
    if (!isArchivedOrMerged(lt) && !byId.has(lt.id)) {
      byId.set(lt.id, lt)
    }
  }
  for (const seed of seeds) {
    const seedNormTitle = (seed.title || '').trim().toLowerCase()
    const matchesCloudSeededRecord = Boolean(seedNormTitle && cloudPlatformTitles.has(seedNormTitle))
    if (!byId.has(seed.id) && !overriddenSeedIds.has(seed.id) && !matchesCloudSeededRecord) {
      byId.set(seed.id, seed)
    }
  }
  return Array.from(byId.values())
}

export async function getFavouriteTemplateIds(userId?: string | null): Promise<Set<string>> {
  const favKey = userScopedKey(userId, 'local_template_favs')
  const local = favKey ? new Set((await getBibleLocalKV<string[]>(favKey)) ?? []) : new Set<string>()
  if (supabase && userId) {
    try {
      const { data } = await supabase.from('template_favourites').select('template_id').eq('user_id', userId)
      if (data) data.forEach((r) => local.add(r.template_id as string))
    } catch {
      // fallback cleanly to local favourites
    }
  }
  return local
}

export async function toggleFavouriteTemplateUnified(templateId: string, userId?: string | null): Promise<boolean> {
  if (!userId) return false
  const favs = await getFavouriteTemplateIds(userId)
  const willAdd = !favs.has(templateId)
  if (willAdd) favs.add(templateId)
  else favs.delete(templateId)
  await setBibleLocalKV(userScopedKey(userId, 'local_template_favs')!, Array.from(favs))

  if (supabase && isUuidString(templateId)) {
    try {
      if (willAdd) await supabase.from('template_favourites').insert({ user_id: userId, template_id: templateId })
      else await supabase.from('template_favourites').delete().eq('user_id', userId).eq('template_id', templateId)
    } catch {
      // fallback cleanly to local favourites
    }
  }
  return willAdd
}

export async function listTemplatesUnified(userId?: string | null): Promise<Template[]> {
  const localKey = userScopedKey(userId, 'local_templates')
  const [localTemplates, suppressedIds] = await Promise.all([
    localKey ? ((await getBibleLocalKV<Template[]>(localKey)) ?? []) : Promise.resolve([]),
    fetchSuppressedStarterTemplateIds(),
  ])

  let cloud: Template[] = []
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('templates')
        .select('*')
        .order('updated_at', { ascending: false })
      if (!error && data) cloud = data as Template[]
    } catch {
      // fallback cleanly to local + seed
    }
  }

  return mergeTemplatesCatalog(cloud, localTemplates, SEED_TEMPLATES, suppressedIds)
}

export async function saveUserTemplateUnified(
  input: {
    id?: string
    title: string
    description: string
    category: string
    template_type: Template['template_type']
    aspectRatio: string
    slides: unknown[]
    is_public: boolean
    tags?: string[]
  },
  userId: string,
  options: { isAdmin?: boolean } = {}
): Promise<Template> {
  if (!userId) throw new Error('Sign in required to save custom templates.')
  const now = new Date().toISOString()
  const isSeedTarget = isStarterTemplateId(input.id)
  const isEditingExistingUuid = Boolean(input.id && isUuidString(input.id))
  const id = isEditingExistingUuid ? input.id! : crypto.randomUUID()
  const slideCount = Math.max(1, input.slides.length)
  const baseTags = Array.isArray(input.tags) ? [...input.tags] : []
  if (options.isAdmin && isSeedTarget && input.id) {
    const marker = `${SEED_OVERRIDE_PREFIX}${input.id}`
    if (!baseTags.includes(marker)) baseTags.push(marker)
  }

  const payload: Record<string, unknown> = {
    aspectRatio: input.aspectRatio || '16:9',
    width: input.aspectRatio === '9:16' ? 1080 : input.aspectRatio === '1:1' ? 1080 : 1920,
    height:
      input.aspectRatio === '9:16'
        ? 1920
        : input.aspectRatio === '1:1'
          ? 1080
          : input.aspectRatio === '4:3'
            ? 1440
            : input.aspectRatio === '16:10'
              ? 1200
              : 1080,
    unit: 'px',
    slides: input.slides,
  }

  const shouldPublishGlobally = options.isAdmin ? Boolean(input.is_public) : false

  let savedRecord: Template = {
    id,
    title: input.title.trim(),
    description: input.description.trim(),
    category: input.category.trim() || 'Sunday Worship',
    template_type: input.template_type,
    preview_url: '',
    slide_count: slideCount,
    tags: baseTags,
    included_song_ids: [],
    source_presentation_id: null,
    payload,
    is_featured: false,
    is_public: shouldPublishGlobally,
    is_platform_approved: shouldPublishGlobally,
    use_count: 0,
    creator_id: userId,
    created_at: now,
    updated_at: now,
  }

  const isOnline = typeof navigator === 'undefined' || navigator.onLine
  if (supabase && isOnline) {
    if (isEditingExistingUuid) {
      const updatePatch: Record<string, unknown> = {
        title: savedRecord.title,
        description: savedRecord.description,
        category: savedRecord.category,
        template_type: savedRecord.template_type,
        slide_count: savedRecord.slide_count,
        payload,
      }
      if (baseTags.length > 0) {
        updatePatch.tags = baseTags
      }
      if (options.isAdmin) {
        updatePatch.is_public = shouldPublishGlobally
        updatePatch.is_platform_approved = shouldPublishGlobally
        if (!shouldPublishGlobally) {
          updatePatch.is_featured = false
        }
      }
      let { data, error } = await supabase
        .from('templates')
        .update(updatePatch)
        .eq('id', id)
        .select('*')
        .single()
      if (error && /is_platform_approved/i.test(getSupabaseErrorMessage(error))) {
        const { is_platform_approved: _omit, ...fallbackPatch } = updatePatch
        const retry = await supabase.from('templates').update(fallbackPatch).eq('id', id).select('*').single()
        data = retry.data
        error = retry.error
      }
      if (error || !data) {
        throw new Error(getSupabaseErrorMessage(error, 'Could not update template.'))
      }
      savedRecord = data as Template
    } else {
      const insertRow: Record<string, unknown> = {
        id,
        title: savedRecord.title,
        description: savedRecord.description,
        category: savedRecord.category,
        template_type: savedRecord.template_type,
        slide_count: savedRecord.slide_count,
        tags: baseTags,
        payload,
        is_public: shouldPublishGlobally,
        creator_id: userId,
      }
      if (options.isAdmin) {
        insertRow.is_platform_approved = shouldPublishGlobally
      }
      let { data, error } = await supabase
        .from('templates')
        .insert(insertRow)
        .select('*')
        .single()
      if (error && /is_platform_approved/i.test(getSupabaseErrorMessage(error))) {
        const { is_platform_approved: _omit, ...fallbackInsert } = insertRow
        const retry = await supabase.from('templates').insert(fallbackInsert).select('*').single()
        data = retry.data
        error = retry.error
      }
      if (error || !data) {
        throw new Error(getSupabaseErrorMessage(error, 'Could not save template to cloud.'))
      }
      savedRecord = data as Template
    }
  }

  const localKey = userScopedKey(userId, 'local_templates')!
  const existingLocal = (await getBibleLocalKV<Template[]>(localKey)) ?? []
  const filteredLocal = existingLocal.filter((t) => t.id !== savedRecord.id && t.id !== input.id)
  await setBibleLocalKV(localKey, [savedRecord, ...filteredLocal])

  return savedRecord
}

export async function deleteUserTemplateUnified(
  templateId: string,
  userId: string,
  options: { isAdmin?: boolean; isSuperAdmin?: boolean; isPlatformOwner?: boolean } = {}
): Promise<void> {
  if (!userId) throw new Error('Sign in required to delete templates.')
  if (isStarterTemplateId(templateId)) {
    if (!options.isSuperAdmin && !options.isPlatformOwner) {
      throw new Error('Only the Owner or active Superadmins may archive built-in starter templates.')
    }
    await suppressStarterTemplateId(templateId, userId)
  } else if (supabase && (typeof navigator === 'undefined' || navigator.onLine) && isUuidString(templateId)) {
    let handledViaRpc = false
    try {
      const { error: rpcErr } = await supabase.rpc('delete_template_safe', { p_template_id: templateId })
      if (!rpcErr) {
        handledViaRpc = true
      } else {
        const code = (rpcErr as { code?: string }).code || ''
        const msg = rpcErr.message || ''
        if (code !== '42883' && code !== 'PGRST202' && !/delete_template_safe/i.test(msg)) {
          throw new Error(getSupabaseErrorMessage(rpcErr, 'Could not delete template.'))
        }
      }
    } catch (err) {
      if (err instanceof Error && !/delete_template_safe|could not find the function/i.test(err.message)) {
        throw err
      }
    }

    if (!handledViaRpc) {
      let query = supabase.from('templates').delete({ count: 'exact' }).eq('id', templateId)
      if (!options.isAdmin && !options.isSuperAdmin && !options.isPlatformOwner) {
        query = query.eq('creator_id', userId)
      }
      const { error, count } = await query
      if (error) {
        throw new Error(getSupabaseErrorMessage(error, 'Could not delete template.'))
      }
      if (count === 0) {
        throw new Error(
          'Template deletion blocked by server permissions (you may not own it, or it is platform-approved/featured).'
        )
      }
    }
  }
  const localKey = userScopedKey(userId, 'local_templates')!
  const existingLocal = (await getBibleLocalKV<Template[]>(localKey)) ?? []
  await setBibleLocalKV(
    localKey,
    existingLocal.filter((t) => t.id !== templateId)
  )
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
