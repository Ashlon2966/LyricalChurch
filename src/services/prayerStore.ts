import {
  SEED_PRAYER_CATEGORIES,
  SEED_PRAYERS,
  type PrayerCategory,
  type PrayerItem,
  type PrayerSuggestion,
} from '../data/seedPrayers.ts'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import { getBibleLocalKV, setBibleLocalKV } from './localCache.ts'

const LOCAL_CATS_KEY = 'prayers:categories_v1'
const LOCAL_PRAYERS_KEY = 'prayers:catalog_v1'
const LOCAL_SUGGESTIONS_KEY = 'prayers:suggestions_v1'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

let prayerSchemaUnavailable = false

function isUuid(val: string | null | undefined): boolean {
  return Boolean(val && UUID_RE.test(val.trim()))
}

async function resolvePrayerCategoryUuid(
  rawCategoryId: string | null | undefined,
  options?: { createIfSeed?: boolean; actorId?: string }
): Promise<string | null> {
  const trimmed = rawCategoryId?.trim() || ''
  if (!trimmed) return null
  if (isUuid(trimmed)) return trimmed
  if (!supabase) return null

  const seedMatch = SEED_PRAYER_CATEGORIES.find((c) => c.id === trimmed || c.slug === trimmed)
  const targetSlug = seedMatch?.slug || trimmed.toLowerCase()

  try {
    const { data: existing } = await supabase
      .from('prayer_categories')
      .select('id')
      .eq('slug', targetSlug)
      .maybeSingle()
    if (existing?.id && isUuid(String(existing.id))) {
      return String(existing.id)
    }

    if (options?.createIfSeed && options.actorId && seedMatch) {
      const { data: inserted } = await supabase
        .from('prayer_categories')
        .upsert(
          {
            slug: seedMatch.slug,
            name: seedMatch.name,
            description: seedMatch.description,
            icon_name: seedMatch.icon_name,
            color_hex: seedMatch.color_hex,
            sort_order: seedMatch.sort_order,
            created_by: options.actorId,
          },
          { onConflict: 'slug' }
        )
        .select('id')
        .single()
      if (inserted?.id && isUuid(String(inserted.id))) {
        return String(inserted.id)
      }
    }
  } catch {
    // Fall back safely to null so PostgreSQL never receives non-UUID strings
  }
  return null
}

function isMissingRelationError(err: { code?: string; message?: string; status?: number } | null): boolean {
  if (!err) return false
  const code = err.code || ''
  const msg = err.message || ''
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    err.status === 404 ||
    /does not exist|could not find the table/i.test(msg)
  )
}

function slugifyPrayer(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return `${base || 'prayer'}-${Math.random().toString(36).slice(2, 7)}`
}

export async function fetchPrayerCatalog(includeUnpublished = false): Promise<{
  categories: PrayerCategory[]
  prayers: PrayerItem[]
  source: 'supabase' | 'local_seed'
}> {
  const cachedCats = await getBibleLocalKV<PrayerCategory[]>(LOCAL_CATS_KEY)
  const cachedPrayers = await getBibleLocalKV<PrayerItem[]>(LOCAL_PRAYERS_KEY)

  if (!prayerSchemaUnavailable && supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      const catQuery = supabase.from('prayer_categories').select('*').order('sort_order', { ascending: true })
      const prayerQuery = includeUnpublished
        ? supabase.from('public_prayers').select('*').order('sort_order', { ascending: true })
        : supabase
            .from('public_prayers')
            .select('*')
            .eq('is_published', true)
            .order('sort_order', { ascending: true })

      const [catsRes, prayersRes] = await Promise.all([catQuery, prayerQuery])
      if (!catsRes.error && !prayersRes.error) {
        prayerSchemaUnavailable = false
        const cats = (catsRes.data as PrayerCategory[] | null) ?? []
        const list = (prayersRes.data as PrayerItem[] | null) ?? []
        if (cats.length > 0 && list.length > 0) {
          await Promise.all([
            setBibleLocalKV(LOCAL_CATS_KEY, cats),
            setBibleLocalKV(LOCAL_PRAYERS_KEY, list),
          ])
          return { categories: cats, prayers: list, source: 'supabase' }
        }
        if (cats.length > 0 || list.length > 0) {
          // Avoid dropping starter prayers or categories while the remote catalog is only partially seeded
          const effectiveCats = cats.length > 0 ? cats : [...SEED_PRAYER_CATEGORIES]
          const dbSlugs = new Set(list.map((p) => p.slug))
          const starterExtras = SEED_PRAYERS.filter((p) => !dbSlugs.has(p.slug) && (includeUnpublished || p.is_published))
          return {
            categories: effectiveCats.sort((a, b) => a.sort_order - b.sort_order),
            prayers: [...list, ...starterExtras].sort((a, b) => a.sort_order - b.sort_order),
            source: 'supabase',
          }
        }
      }
      if (isMissingRelationError(catsRes.error) || isMissingRelationError(prayersRes.error)) {
        prayerSchemaUnavailable = true
      }
    } catch {
      // Offline/fallback below
    }
  }

  const cats = (cachedCats && cachedCats.length > 0 ? cachedCats : [...SEED_PRAYER_CATEGORIES]).sort(
    (a, b) => a.sort_order - b.sort_order
  )
  const rawPrayers = (cachedPrayers && cachedPrayers.length > 0 ? cachedPrayers : [...SEED_PRAYERS]).sort(
    (a, b) => a.sort_order - b.sort_order
  )
  const prayers = includeUnpublished ? rawPrayers : rawPrayers.filter((p) => p.is_published)
  return { categories: cats, prayers, source: 'local_seed' }
}

export async function fetchPrayerFavouriteIds(userId: string | null | undefined): Promise<string[]> {
  if (!userId) return []
  const localFavs = (await getBibleLocalKV<string[]>(`prayers_fav:${userId}`)) ?? []
  if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return localFavs
  }
  try {
    const { data, error } = await supabase
      .from('prayer_favourites')
      .select('prayer_id')
      .eq('user_id', userId)
    if (!error && data) {
      const ids = data.map((r) => String(r.prayer_id))
      await setBibleLocalKV(`prayers_fav:${userId}`, ids)
      return ids
    }
  } catch {
    // Keep local favs
  }
  return localFavs
}

export async function togglePrayerFavourite(
  userId: string,
  prayerId: string,
  currentlyFav: boolean
): Promise<{ ids: string[]; error: string | null }> {
  const existing = (await getBibleLocalKV<string[]>(`prayers_fav:${userId}`)) ?? []
  const next = currentlyFav
    ? existing.filter((id) => id !== prayerId)
    : Array.from(new Set([...existing, prayerId]))
  await setBibleLocalKV(`prayers_fav:${userId}`, next)

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(prayerId)
  if (supabase && isUuid && (typeof navigator === 'undefined' || navigator.onLine)) {
    if (currentlyFav) {
      const { error } = await supabase
        .from('prayer_favourites')
        .delete()
        .eq('user_id', userId)
        .eq('prayer_id', prayerId)
      if (error && !isMissingRelationError(error)) {
        return { ids: next, error: getSupabaseErrorMessage(error) }
      }
    } else {
      const { error } = await supabase.from('prayer_favourites').upsert({
        user_id: userId,
        prayer_id: prayerId,
      })
      if (error && !isMissingRelationError(error)) {
        return { ids: next, error: getSupabaseErrorMessage(error) }
      }
    }
  }
  return { ids: next, error: null }
}

export async function submitPrayerSuggestion(params: {
  userId: string
  categoryId: string | null
  title: string
  body: string
  scriptureRef: string
  language: string
  tags: string[]
}): Promise<{ suggestion: PrayerSuggestion | null; error: string | null }> {
  const row: PrayerSuggestion = {
    id: crypto.randomUUID(),
    submitted_by: params.userId,
    category_id: params.categoryId,
    title: params.title.trim(),
    body: params.body.trim(),
    scripture_ref: params.scriptureRef.trim(),
    language: params.language.trim() || 'English',
    tags: params.tags.filter(Boolean),
    status: 'pending',
    reviewer_notes: '',
    created_at: new Date().toISOString(),
  }

  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const resolvedCategoryId = await resolvePrayerCategoryUuid(row.category_id, { createIfSeed: false })
    const { data, error } = await supabase
      .from('prayer_suggestions')
      .insert({
        submitted_by: params.userId,
        category_id: resolvedCategoryId,
        title: row.title,
        body: row.body,
        scripture_ref: row.scripture_ref,
        language: row.language,
        tags: row.tags,
        status: 'pending',
      })
      .select()
      .single()

    if (!error && data) {
      return { suggestion: data as PrayerSuggestion, error: null }
    }
    if (error && !isMissingRelationError(error)) {
      return { suggestion: null, error: getSupabaseErrorMessage(error) }
    }
  }

  // Fallback local queue if Migration 025 hasn't been executed remotely yet
  const existing = (await getBibleLocalKV<PrayerSuggestion[]>(LOCAL_SUGGESTIONS_KEY)) ?? []
  await setBibleLocalKV(LOCAL_SUGGESTIONS_KEY, [row, ...existing])
  return { suggestion: row, error: null }
}

export async function fetchPrayerSuggestions(forAdmin: boolean, userId?: string): Promise<PrayerSuggestion[]> {
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      let query = supabase.from('prayer_suggestions').select('*').order('created_at', { ascending: false })
      if (!forAdmin && userId) query = query.eq('submitted_by', userId)
      const { data, error } = await query
      if (!error && data) return data as PrayerSuggestion[]
    } catch {
      // Fallback below
    }
  }
  const local = (await getBibleLocalKV<PrayerSuggestion[]>(LOCAL_SUGGESTIONS_KEY)) ?? []
  return forAdmin ? local : local.filter((s) => !userId || s.submitted_by === userId)
}

export async function adminUpsertPrayerCategory(
  category: Partial<PrayerCategory> & { name: string },
  actorId: string
): Promise<{ category: PrayerCategory | null; error: string | null }> {
  const { categories } = await fetchPrayerCatalog(true)
  const existing = category.id ? categories.find((c) => c.id === category.id) : undefined
  const nextItem: PrayerCategory = {
    id: existing?.id || category.id || crypto.randomUUID(),
    slug: category.slug?.trim() || slugifyPrayer(category.name),
    name: category.name.trim(),
    description: (category.description || '').trim(),
    icon_name: category.icon_name || 'sparkles',
    color_hex: category.color_hex || '#8B5CF6',
    sort_order: typeof category.sort_order === 'number' ? category.sort_order : categories.length + 1,
  }

  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const validId = isUuid(nextItem.id)
    const { data, error } = await supabase
      .from('prayer_categories')
      .upsert(
        {
          ...(validId ? { id: nextItem.id } : {}),
          slug: nextItem.slug,
          name: nextItem.name,
          description: nextItem.description,
          icon_name: nextItem.icon_name,
          color_hex: nextItem.color_hex,
          sort_order: nextItem.sort_order,
          created_by: actorId,
        },
        { onConflict: 'slug' }
      )
      .select()
      .single()
    if (!error && data) {
      return { category: data as PrayerCategory, error: null }
    }
    if (error && !isMissingRelationError(error)) {
      return { category: null, error: getSupabaseErrorMessage(error) }
    }
  }

  const nextList = existing
    ? categories.map((c) => (c.id === existing.id ? nextItem : c))
    : [...categories, nextItem]
  await setBibleLocalKV(LOCAL_CATS_KEY, nextList)
  return { category: nextItem, error: null }
}

export async function adminDeletePrayerCategory(categoryId: string): Promise<{ error: string | null }> {
  const { categories, prayers } = await fetchPrayerCatalog(true)
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId)
    if (isUuid) {
      const { error } = await supabase.from('prayer_categories').delete().eq('id', categoryId)
      if (error && !isMissingRelationError(error)) {
        return { error: getSupabaseErrorMessage(error) }
      }
    }
  }
  await Promise.all([
    setBibleLocalKV(LOCAL_CATS_KEY, categories.filter((c) => c.id !== categoryId)),
    setBibleLocalKV(
      LOCAL_PRAYERS_KEY,
      prayers.map((p) => (p.category_id === categoryId ? { ...p, category_id: null } : p))
    ),
  ])
  return { error: null }
}

export async function adminUpsertPrayer(
  prayer: Partial<PrayerItem> & { title: string; body: string },
  actorId: string
): Promise<{ prayer: PrayerItem | null; error: string | null }> {
  const { prayers } = await fetchPrayerCatalog(true)
  const existing = prayer.id ? prayers.find((p) => p.id === prayer.id) : undefined
  const wordCount = Math.max(1, prayer.body.trim().split(/\s+/).length)
  const nextItem: PrayerItem = {
    id: existing?.id || prayer.id || crypto.randomUUID(),
    category_id: prayer.category_id ?? existing?.category_id ?? null,
    slug: prayer.slug?.trim() || existing?.slug || slugifyPrayer(prayer.title),
    title: prayer.title.trim(),
    subtitle: (prayer.subtitle ?? existing?.subtitle ?? '').trim(),
    body: prayer.body.trim(),
    scripture_ref: (prayer.scripture_ref ?? existing?.scripture_ref ?? '').trim(),
    author_attribution: (prayer.author_attribution ?? existing?.author_attribution ?? 'LyricalChurch Ministry').trim(),
    language: (prayer.language ?? existing?.language ?? 'English').trim(),
    tags: Array.isArray(prayer.tags) ? prayer.tags : existing?.tags ?? [],
    sort_order: typeof prayer.sort_order === 'number' ? prayer.sort_order : existing?.sort_order ?? prayers.length + 1,
    is_featured: typeof prayer.is_featured === 'boolean' ? prayer.is_featured : Boolean(existing?.is_featured),
    is_published: typeof prayer.is_published === 'boolean' ? prayer.is_published : existing?.is_published ?? true,
    estimated_seconds: Math.max(10, Math.round(wordCount / 2.2)),
    created_at: existing?.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }

  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const validId = isUuid(nextItem.id)
    const resolvedCatId = await resolvePrayerCategoryUuid(nextItem.category_id, {
      createIfSeed: true,
      actorId,
    })
    const { data, error } = await supabase
      .from('public_prayers')
      .upsert(
        {
          ...(validId ? { id: nextItem.id } : {}),
          category_id: resolvedCatId,
          slug: nextItem.slug,
          title: nextItem.title,
          subtitle: nextItem.subtitle,
          body: nextItem.body,
          scripture_ref: nextItem.scripture_ref,
          author_attribution: nextItem.author_attribution,
          language: nextItem.language,
          tags: nextItem.tags,
          sort_order: nextItem.sort_order,
          is_featured: nextItem.is_featured,
          is_published: nextItem.is_published,
          estimated_seconds: nextItem.estimated_seconds,
          created_by: actorId,
          approved_by: actorId,
        },
        { onConflict: 'slug' }
      )
      .select()
      .single()
    if (!error && data) {
      return { prayer: data as PrayerItem, error: null }
    }
    if (error && !isMissingRelationError(error)) {
      return { prayer: null, error: getSupabaseErrorMessage(error) }
    }
  }

  const nextList = existing ? prayers.map((p) => (p.id === existing.id ? nextItem : p)) : [nextItem, ...prayers]
  await setBibleLocalKV(LOCAL_PRAYERS_KEY, nextList)
  return { prayer: nextItem, error: null }
}

export async function adminDeletePrayer(prayerId: string): Promise<{ error: string | null }> {
  const { prayers } = await fetchPrayerCatalog(true)
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(prayerId)
    if (isUuid) {
      const { error } = await supabase.from('public_prayers').delete().eq('id', prayerId)
      if (error && !isMissingRelationError(error)) {
        return { error: getSupabaseErrorMessage(error) }
      }
    }
  }
  await setBibleLocalKV(LOCAL_PRAYERS_KEY, prayers.filter((p) => p.id !== prayerId))
  return { error: null }
}

export async function adminReorderPrayers(ordered: PrayerItem[]): Promise<{ error: string | null }> {
  const renumbered = ordered.map((p, idx) => ({ ...p, sort_order: idx + 1 }))
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const uuidRows = renumbered.filter((p) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.id)
    )
    if (uuidRows.length > 0) {
      for (const row of uuidRows) {
        const { error } = await supabase
          .from('public_prayers')
          .update({ sort_order: row.sort_order })
          .eq('id', row.id)
        if (error && !isMissingRelationError(error)) {
          return { error: getSupabaseErrorMessage(error) }
        }
      }
    }
  }
  await setBibleLocalKV(LOCAL_PRAYERS_KEY, renumbered)
  return { error: null }
}

export async function adminReorderPrayerCategories(ordered: PrayerCategory[]): Promise<{ error: string | null }> {
  const renumbered = ordered.map((c, idx) => ({ ...c, sort_order: idx + 1 }))
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const uuidRows = renumbered.filter((c) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.id)
    )
    for (const row of uuidRows) {
      const { error } = await supabase
        .from('prayer_categories')
        .update({ sort_order: row.sort_order })
        .eq('id', row.id)
      if (error && !isMissingRelationError(error)) {
        return { error: getSupabaseErrorMessage(error) }
      }
    }
  }
  await setBibleLocalKV(LOCAL_CATS_KEY, renumbered)
  return { error: null }
}

export async function adminModeratePrayerSuggestion(params: {
  suggestion: PrayerSuggestion
  decision: 'approved' | 'rejected'
  categoryId: string | null
  reviewerNotes: string
  actorId: string
}): Promise<{ error: string | null }> {
  const { suggestion, decision, categoryId, reviewerNotes, actorId } = params

  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    if (isUuid(suggestion.id)) {
      const resolvedCatUuid = await resolvePrayerCategoryUuid(categoryId ?? suggestion.category_id, {
        createIfSeed: decision === 'approved',
        actorId,
      })
      const { error } = await supabase.rpc('admin_review_prayer_suggestion', {
        p_suggestion_id: suggestion.id,
        p_decision: decision,
        p_category_id: resolvedCatUuid,
        p_reviewer_notes: reviewerNotes.trim(),
      })
      if (!error) return { error: null }
      if (!isMissingRelationError(error)) {
        return { error: getSupabaseErrorMessage(error) }
      }
    }
  }

  // Local fallback if Migration 025 hasn't run remotely yet
  const localSug = (await getBibleLocalKV<PrayerSuggestion[]>(LOCAL_SUGGESTIONS_KEY)) ?? []
  let publishedPrayerId: string | null = null
  if (decision === 'approved') {
    const res = await adminUpsertPrayer(
      {
        category_id: categoryId ?? suggestion.category_id,
        title: suggestion.title,
        subtitle: 'Community Prayer Submission',
        body: suggestion.body,
        scripture_ref: suggestion.scripture_ref,
        author_attribution: 'Community Contributor',
        language: suggestion.language,
        tags: suggestion.tags,
        is_published: true,
      },
      actorId
    )
    if (res.error) return { error: res.error }
    publishedPrayerId = res.prayer?.id ?? null
  }

  await setBibleLocalKV(
    LOCAL_SUGGESTIONS_KEY,
    localSug.map((s) =>
      s.id === suggestion.id
        ? {
            ...s,
            category_id: categoryId ?? s.category_id,
            status: decision,
            reviewer_notes: reviewerNotes.trim(),
            reviewed_by: actorId,
            reviewed_at: new Date().toISOString(),
            published_prayer_id: publishedPrayerId,
          }
        : s
    )
  )
  return { error: null }
}
