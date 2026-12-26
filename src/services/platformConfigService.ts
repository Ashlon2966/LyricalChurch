import {
  DEFAULT_PLATFORM_MINISTRIES,
  DEFAULT_SERVICE_SECTIONS,
  resolveConfiguredMinistries,
  resolveConfiguredServiceSections,
  type PlatformMinistryConfig,
  type ServiceSectionTemplate,
} from '../lib/plannerConfig.ts'
import {
  DEFAULT_SONG_SECTION_PRESETS,
  resolveConfiguredSongSectionPresets,
  type SongSectionPreset,
} from '../lib/songSectionsConfig.ts'
import {
  DEFAULT_STUDIO_BACKDROP,
  sanitizeStudioBackdropConfig,
  type StudioBackdropConfig,
} from '../lib/studioBackdrop.ts'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import { getBibleLocalKV, setBibleLocalKV } from './localCache.ts'

const SECTIONS_KEY = 'service_planner_sections'
const MINISTRIES_KEY = 'platform_ministries'
const SONG_SECTIONS_KEY = 'song_section_presets'
const STUDIO_GLOBAL_BACKDROP_KEY = 'studio_global_backdrop'
const LOCAL_SECTIONS_CACHE = 'lyricalchurch:platform:service_planner_sections'
const LOCAL_MINISTRIES_CACHE = 'lyricalchurch:platform:ministries'
const LOCAL_SONG_SECTIONS_CACHE = 'lyricalchurch:platform:song_sections'
const LOCAL_STUDIO_GLOBAL_BACKDROP_CACHE = 'lyricalchurch:platform:studio_global_backdrop'

export async function fetchConfiguredServiceSections(): Promise<ServiceSectionTemplate[]> {
  if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const { data: sessionRes } = await supabase.auth.getSession()
      if (sessionRes.session) {
        const { data, error } = await supabase
          .from('platform_settings')
          .select('value')
          .eq('key', SECTIONS_KEY)
          .maybeSingle()
        if (!error && data?.value) {
          const resolved = resolveConfiguredServiceSections(data.value)
          await setBibleLocalKV(LOCAL_SECTIONS_CACHE, resolved)
          return resolved
        }
      }
    } catch {
      // Fall back to local cache
    }
  }
  const cached = await getBibleLocalKV<unknown>(LOCAL_SECTIONS_CACHE)
  return cached ? resolveConfiguredServiceSections(cached) : DEFAULT_SERVICE_SECTIONS
}

export async function saveConfiguredServiceSections(
  sections: ServiceSectionTemplate[],
  userId?: string | null
): Promise<{ error: string | null; sections: ServiceSectionTemplate[] }> {
  const normalized = resolveConfiguredServiceSections(sections).map((s, idx) => ({
    ...s,
    order: idx + 1,
  }))
  await setBibleLocalKV(LOCAL_SECTIONS_CACHE, normalized)

  if (supabase && userId) {
    const { error } = await supabase.from('platform_settings').upsert({
      key: SECTIONS_KEY,
      value: normalized,
      description: 'Configurable worship service planner section options & defaults',
      is_public: true,
      updated_by: userId,
    })
    if (error) {
      return {
        error: getSupabaseErrorMessage(error, 'Only Owner and authorized Superadmins can publish global section types.'),
        sections: normalized,
      }
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('lc-planner-config-updated'))
  }
  return { error: null, sections: normalized }
}

export async function fetchConfiguredMinistries(): Promise<PlatformMinistryConfig[]> {
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const { data: sessionRes } = await supabase.auth.getSession()
      if (sessionRes.session) {
        const { data, error } = await supabase
          .from('platform_settings')
          .select('value')
          .eq('key', MINISTRIES_KEY)
          .maybeSingle()
        if (!error && data?.value) {
          const resolved = resolveConfiguredMinistries(data.value)
          await setBibleLocalKV(LOCAL_MINISTRIES_CACHE, resolved)
          return resolved
        }
      } else {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('get_public_platform_ministries')
        if (!rpcErr && Array.isArray(rpcData) && rpcData.length > 0) {
          const resolved = resolveConfiguredMinistries(rpcData)
          await setBibleLocalKV(LOCAL_MINISTRIES_CACHE, resolved)
          return resolved
        }
      }
    } catch {
      // Fall back cleanly
    }
  }
  const cached = await getBibleLocalKV<unknown>(LOCAL_MINISTRIES_CACHE)
  return cached ? resolveConfiguredMinistries(cached) : DEFAULT_PLATFORM_MINISTRIES
}

export async function saveConfiguredMinistries(
  ministries: PlatformMinistryConfig[],
  userId?: string | null
): Promise<{ error: string | null; ministries: PlatformMinistryConfig[] }> {
  const normalized = resolveConfiguredMinistries(ministries).map((m, idx) => ({
    ...m,
    order: idx + 1,
  }))
  await setBibleLocalKV(LOCAL_MINISTRIES_CACHE, normalized)

  if (supabase && userId) {
    const { error } = await supabase.from('platform_settings').upsert({
      key: MINISTRIES_KEY,
      value: normalized,
      description: 'Platform-wide ministry directory & archival statuses',
      is_public: true,
      updated_by: userId,
    })
    if (error) {
      return {
        error: getSupabaseErrorMessage(error, 'Only Owner and authorized Superadmins can update platform ministries.'),
        ministries: normalized,
      }
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('lc-ministries-updated'))
  }
  return { error: null, ministries: normalized }
}

export async function checkMinistryUsageCount(
  ministry: Pick<PlatformMinistryConfig, 'name' | 'ministryType'>,
  userId?: string | null
): Promise<number> {
  let refs = 0
  if (userId) {
    const cachedPlans = (await getBibleLocalKV<Array<{ items?: Array<{ assignedTo?: string; notes?: string }> }>>(`service_plans:${userId}`)) ?? []
    for (const plan of cachedPlans) {
      for (const item of plan.items ?? []) {
        if ((item.assignedTo || '').toLowerCase().includes(ministry.name.toLowerCase())) {
          refs += 1
        }
      }
    }
  }
  if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const { count } = await supabase
        .from('ministries')
        .select('id', { count: 'exact', head: true })
        .ilike('name', ministry.name)
      refs += count ?? 0
    } catch {
      // ignore offline/permission fallback
    }
  }
  return refs
}

export async function fetchConfiguredSongSectionPresets(): Promise<SongSectionPreset[]> {
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const { data: sessionRes } = await supabase.auth.getSession()
      if (sessionRes.session) {
        const { data, error } = await supabase
          .from('platform_settings')
          .select('value')
          .eq('key', SONG_SECTIONS_KEY)
          .maybeSingle()
        if (!error && data?.value) {
          const resolved = resolveConfiguredSongSectionPresets(data.value)
          await setBibleLocalKV(LOCAL_SONG_SECTIONS_CACHE, resolved)
          return resolved
        }
      } else {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('get_public_song_section_presets')
        if (!rpcErr && Array.isArray(rpcData) && rpcData.length > 0) {
          const resolved = resolveConfiguredSongSectionPresets(rpcData)
          await setBibleLocalKV(LOCAL_SONG_SECTIONS_CACHE, resolved)
          return resolved
        }
      }
    } catch {
      // fall back cleanly to local cache
    }
  }
  const cached = await getBibleLocalKV<unknown>(LOCAL_SONG_SECTIONS_CACHE)
  return cached ? resolveConfiguredSongSectionPresets(cached) : DEFAULT_SONG_SECTION_PRESETS
}

export async function saveConfiguredSongSectionPresets(
  presets: SongSectionPreset[],
  userId?: string | null
): Promise<{ error: string | null; presets: SongSectionPreset[] }> {
  const normalized = resolveConfiguredSongSectionPresets(presets).map((p, idx) => ({
    ...p,
    order: idx + 1,
  }))
  await setBibleLocalKV(LOCAL_SONG_SECTIONS_CACHE, normalized)

  if (supabase && userId) {
    const { error: rpcErr } = await supabase.rpc('manage_song_section_presets', {
      p_presets: normalized,
    })
    if (rpcErr) {
      const msg = rpcErr.message || ''
      const missingRpc =
        (rpcErr as { code?: string }).code === '42883' ||
        (rpcErr as { code?: string }).code === 'PGRST202' ||
        /manage_song_section_presets/i.test(msg)
      if (!missingRpc) {
        return {
          error: getSupabaseErrorMessage(rpcErr, 'Only authorized administrators can update custom song sections.'),
          presets: normalized,
        }
      }
      const { error: directErr } = await supabase.from('platform_settings').upsert({
        key: SONG_SECTIONS_KEY,
        value: normalized,
        description: 'Configurable song lyric section presets synchronized globally across editors.',
        is_public: true,
        updated_by: userId,
      })
      if (directErr) {
        return {
          error: getSupabaseErrorMessage(directErr, 'Only Owner and authorized Superadmins can update custom song sections.'),
          presets: normalized,
        }
      }
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('lc-song-sections-updated'))
  }
  return { error: null, presets: normalized }
}

export async function fetchStudioGlobalBackdrop(): Promise<StudioBackdropConfig> {
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const { data: sessionRes } = await supabase.auth.getSession()
      if (sessionRes.session) {
        const { data, error } = await supabase
          .from('platform_settings')
          .select('value')
          .eq('key', STUDIO_GLOBAL_BACKDROP_KEY)
          .maybeSingle()
        if (!error && data?.value) {
          const resolved = sanitizeStudioBackdropConfig(data.value, 'global')
          await setBibleLocalKV(LOCAL_STUDIO_GLOBAL_BACKDROP_CACHE, resolved)
          return resolved
        }
      }
    } catch {
      // Fall back to local cache
    }
  }
  const cached = await getBibleLocalKV<unknown>(LOCAL_STUDIO_GLOBAL_BACKDROP_CACHE)
  return cached ? sanitizeStudioBackdropConfig(cached, 'global') : { ...DEFAULT_STUDIO_BACKDROP, source: 'default' }
}

export async function saveStudioGlobalBackdrop(
  config: StudioBackdropConfig,
  userId?: string | null
): Promise<{ error: string | null; config: StudioBackdropConfig }> {
  const sanitized = {
    ...sanitizeStudioBackdropConfig(config, 'global'),
    source: config.imageUrl ? ('global' as const) : ('default' as const),
    updatedAt: new Date().toISOString(),
  }
  await setBibleLocalKV(LOCAL_STUDIO_GLOBAL_BACKDROP_CACHE, sanitized)

  if (supabase && userId) {
    const { error } = await supabase.from('platform_settings').upsert({
      key: STUDIO_GLOBAL_BACKDROP_KEY,
      value: sanitized,
      description: 'Default Presentation Studio workspace backdrop (UI-only behind canvas, never exported)',
      is_public: true,
      updated_by: userId,
    })
    if (error) {
      return {
        error: getSupabaseErrorMessage(error, 'Only Owner and authorized Superadmins can update the global Studio backdrop.'),
        config: sanitized,
      }
    }
  }
  return { error: null, config: sanitized }
}

export async function loadPersonalStudioBackdrop(userId?: string | null): Promise<StudioBackdropConfig | null> {
  if (!userId) return null
  const cached = await getBibleLocalKV<unknown>(`lyricalchurch:${userId}:studio_backdrop`)
  if (!cached) return null
  const parsed = sanitizeStudioBackdropConfig(cached, 'personal')
  return parsed.imageUrl ? parsed : null
}

export async function savePersonalStudioBackdrop(
  userId: string,
  config: StudioBackdropConfig | null
): Promise<StudioBackdropConfig | null> {
  const key = `lyricalchurch:${userId}:studio_backdrop`
  if (!config || !config.imageUrl) {
    await setBibleLocalKV(key, { ...DEFAULT_STUDIO_BACKDROP, imageUrl: '', source: 'default' })
    return null
  }
  const sanitized: StudioBackdropConfig = {
    ...sanitizeStudioBackdropConfig(config, 'personal'),
    source: 'personal',
    updatedAt: new Date().toISOString(),
  }
  await setBibleLocalKV(key, sanitized)
  return sanitized
}
