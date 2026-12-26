import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import { getBibleLocalKV, setBibleLocalKV } from './localCache.ts'

export type TestimonyModerationStatus = 'draft' | 'pending' | 'approved' | 'rejected'

export interface TestimonyRecord {
  id: string
  author_id: string
  source_journal_id?: string | null
  title: string
  body: string
  scripture_ref: string
  tags: string[]
  video_provider: 'none' | 'google_drive' | 'external_url'
  drive_file_id: string
  drive_file_name: string
  drive_mime_type: string
  drive_thumbnail_url: string
  video_url: string
  explicit_consent: boolean
  consent_at: string | null
  is_published: boolean
  moderation_status: TestimonyModerationStatus
  reviewer_notes: string
  reviewed_by?: string | null
  reviewed_at?: string | null
  created_at: string
  updated_at: string
}

const PUBLIC_FALLBACK_KEY = 'testimonies:public_v1'
let testimoniesSchemaUnavailable = false

function isMissingTableError(err: { code?: string; message?: string; status?: number } | null): boolean {
  if (!err) return false
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    err.code === 'PGRST202' ||
    err.status === 404 ||
    /does not exist|could not find the table/i.test(err.message || '')
  )
}

export function isTestimonyPubliclyVisible(t: Pick<TestimonyRecord, 'is_published' | 'moderation_status' | 'explicit_consent'>): boolean {
  return Boolean(t.is_published && t.moderation_status === 'approved' && t.explicit_consent)
}

export async function fetchPublicTestimonies(): Promise<TestimonyRecord[]> {
  if (!testimoniesSchemaUnavailable && supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      const { data, error } = await supabase
        .from('testimonies')
        .select('*')
        .eq('is_published', true)
        .eq('moderation_status', 'approved')
        .eq('explicit_consent', true)
        .order('created_at', { ascending: false })
      if (!error && data) {
        const clean = (data as TestimonyRecord[]).filter(isTestimonyPubliclyVisible)
        await setBibleLocalKV(PUBLIC_FALLBACK_KEY, clean)
        return clean
      }
      if (isMissingTableError(error)) {
        testimoniesSchemaUnavailable = true
      }
    } catch {
      // Fallback below
    }
  }
  const cached = (await getBibleLocalKV<TestimonyRecord[]>(PUBLIC_FALLBACK_KEY)) ?? []
  return cached.filter(isTestimonyPubliclyVisible)
}

export async function fetchUserTestimonies(userId: string): Promise<TestimonyRecord[]> {
  const local = (await getBibleLocalKV<TestimonyRecord[]>(`testimonies:${userId}`)) ?? []
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      const { data, error } = await supabase
        .from('testimonies')
        .select('*')
        .eq('author_id', userId)
        .order('updated_at', { ascending: false })
      if (!error && data) {
        await setBibleLocalKV(`testimonies:${userId}`, data)
        return data as TestimonyRecord[]
      }
    } catch {
      // Fallback below
    }
  }
  return local.filter((t) => t.author_id === userId)
}

export async function fetchAdminTestimoniesQueue(): Promise<TestimonyRecord[]> {
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      const { data, error } = await supabase
        .from('testimonies')
        .select('*')
        .order('updated_at', { ascending: false })
      if (!error && data) return data as TestimonyRecord[]
    } catch {
      // Fallback
    }
  }
  return (await getBibleLocalKV<TestimonyRecord[]>('testimonies:admin_queue_v1')) ?? []
}

export async function saveTestimonyDraft(params: {
  authorId: string
  existingId?: string | null
  sourceJournalId?: string | null
  title: string
  body: string
  scriptureRef: string
  tags: string[]
  videoProvider: 'none' | 'google_drive' | 'external_url'
  driveFileId?: string
  driveFileName?: string
  driveMimeType?: string
  driveThumbnailUrl?: string
  videoUrl?: string
  explicitConsent: boolean
  submitForModeration: boolean
}): Promise<{ testimony: TestimonyRecord | null; error: string | null }> {
  if (!params.authorId) {
    return { testimony: null, error: 'Authentication required to save a testimony.' }
  }
  if (!params.title.trim() || (!params.body.trim() && params.videoProvider === 'none')) {
    return { testimony: null, error: 'Please include a title and written testimony or attached video.' }
  }
  if (params.submitForModeration && !params.explicitConsent) {
    return {
      testimony: null,
      error: 'Explicit publishing consent is required before submitting a testimony for public review.',
    }
  }

  const now = new Date().toISOString()
  const status: TestimonyModerationStatus = params.submitForModeration ? 'pending' : 'draft'
  const row: TestimonyRecord = {
    id: params.existingId || crypto.randomUUID(),
    author_id: params.authorId,
    source_journal_id: params.sourceJournalId ?? null,
    title: params.title.trim(),
    body: params.body.trim(),
    scripture_ref: params.scriptureRef.trim(),
    tags: params.tags.filter(Boolean),
    video_provider: params.videoProvider,
    drive_file_id: params.driveFileId || '',
    drive_file_name: params.driveFileName || '',
    drive_mime_type: params.driveMimeType || '',
    drive_thumbnail_url: params.driveThumbnailUrl || '',
    video_url: params.videoUrl || '',
    explicit_consent: Boolean(params.explicitConsent),
    consent_at: params.explicitConsent ? now : null,
    is_published: false,
    moderation_status: status,
    reviewer_notes: '',
    created_at: now,
    updated_at: now,
  }

  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const { data, error } = await supabase
      .from('testimonies')
      .upsert({
        id: row.id,
        author_id: row.author_id,
        source_journal_id: row.source_journal_id,
        title: row.title,
        body: row.body,
        scripture_ref: row.scripture_ref,
        tags: row.tags,
        video_provider: row.video_provider,
        drive_file_id: row.drive_file_id,
        drive_file_name: row.drive_file_name,
        drive_mime_type: row.drive_mime_type,
        drive_thumbnail_url: row.drive_thumbnail_url,
        video_url: row.video_url,
        explicit_consent: row.explicit_consent,
        consent_at: row.consent_at,
        is_published: false,
        moderation_status: row.moderation_status,
      })
      .select()
      .single()

    if (!error && data) {
      return { testimony: data as TestimonyRecord, error: null }
    }
    if (error && !isMissingTableError(error)) {
      return { testimony: null, error: getSupabaseErrorMessage(error) }
    }
  }

  const prev = (await getBibleLocalKV<TestimonyRecord[]>(`testimonies:${params.authorId}`)) ?? []
  const next = [row, ...prev.filter((x) => x.id !== row.id)]
  await setBibleLocalKV(`testimonies:${params.authorId}`, next)

  const adminQueue = (await getBibleLocalKV<TestimonyRecord[]>('testimonies:admin_queue_v1')) ?? []
  if (status === 'pending') {
    await setBibleLocalKV('testimonies:admin_queue_v1', [row, ...adminQueue.filter((x) => x.id !== row.id)])
  }
  return { testimony: row, error: null }
}

export async function withdrawOrDeleteTestimony(params: {
  userId: string
  testimonyId: string
  mode: 'unpublish_to_draft' | 'delete'
}): Promise<{ error: string | null }> {
  const { userId, testimonyId, mode } = params
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const query =
      mode === 'delete'
        ? supabase.from('testimonies').delete().eq('id', testimonyId).eq('author_id', userId)
        : supabase
            .from('testimonies')
            .update({ is_published: false, moderation_status: 'draft', explicit_consent: false, consent_at: null })
            .eq('id', testimonyId)
            .eq('author_id', userId)
    const { error } = await query
    if (error && !isMissingTableError(error)) {
      return { error: getSupabaseErrorMessage(error) }
    }
  }

  const prev = (await getBibleLocalKV<TestimonyRecord[]>(`testimonies:${userId}`)) ?? []
  const next =
    mode === 'delete'
      ? prev.filter((x) => x.id !== testimonyId)
      : prev.map((x) =>
          x.id === testimonyId
            ? { ...x, is_published: false, moderation_status: 'draft' as const, explicit_consent: false, consent_at: null }
            : x
        )
  await setBibleLocalKV(`testimonies:${userId}`, next)

  const pub = (await getBibleLocalKV<TestimonyRecord[]>(PUBLIC_FALLBACK_KEY)) ?? []
  await setBibleLocalKV(PUBLIC_FALLBACK_KEY, pub.filter((x) => x.id !== testimonyId))
  return { error: null }
}

export async function adminModerateTestimony(params: {
  testimony: TestimonyRecord
  decision: 'approved' | 'rejected'
  reviewerNotes: string
}): Promise<{ error: string | null }> {
  const { testimony, decision, reviewerNotes } = params
  if (decision === 'approved' && (!testimony.explicit_consent || !testimony.consent_at)) {
    return { error: 'Cannot publish testimony without explicit author consent.' }
  }

  if (supabase && (typeof navigator === 'undefined' || navigator.onLine)) {
    const { error } = await supabase.rpc('admin_moderate_testimony', {
      p_testimony_id: testimony.id,
      p_decision: decision,
      p_reviewer_notes: reviewerNotes.trim(),
    })
    if (!error) return { error: null }
    if (!isMissingTableError(error)) {
      return { error: getSupabaseErrorMessage(error) }
    }
  }

  const updated: TestimonyRecord = {
    ...testimony,
    moderation_status: decision,
    is_published: decision === 'approved',
    reviewer_notes: reviewerNotes.trim(),
    reviewed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }

  const queue = (await getBibleLocalKV<TestimonyRecord[]>('testimonies:admin_queue_v1')) ?? []
  await setBibleLocalKV('testimonies:admin_queue_v1', [updated, ...queue.filter((x) => x.id !== updated.id)])

  const authorList = (await getBibleLocalKV<TestimonyRecord[]>(`testimonies:${testimony.author_id}`)) ?? []
  await setBibleLocalKV(`testimonies:${testimony.author_id}`, [updated, ...authorList.filter((x) => x.id !== updated.id)])

  const pub = (await getBibleLocalKV<TestimonyRecord[]>(PUBLIC_FALLBACK_KEY)) ?? []
  if (decision === 'approved') {
    await setBibleLocalKV(PUBLIC_FALLBACK_KEY, [updated, ...pub.filter((x) => x.id !== updated.id)])
  } else {
    await setBibleLocalKV(PUBLIC_FALLBACK_KEY, pub.filter((x) => x.id !== updated.id))
  }
  return { error: null }
}
